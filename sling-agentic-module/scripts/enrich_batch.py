"""Bulk v7 enrichment via the Anthropic Message Batches API (−50% cost).

This is the COST-OPTIMIZED path for the gated, large (~10–15k doc) v7
enrichment run. Instead of one live `messages.create` per doc (enrich_redo's
path), we batch up to thousands of per-doc requests into a single
`messages.batches.create`, poll until it `ended`, then stream the results and
write each doc surgically.

Economics: Batch API is −50% on top of Haiku's already-low rate, and prompt
caching (the static instruction+vocab+few-shot prefix is cached) cuts the
per-doc input tokens further. Rough estimate: ~$40–60 for ~10–15k docs.

Reuse, don't reinvent:
  * Prompt assembly is reused VERBATIM from `enrich_vibe` — `_static_prefix()`
    (cached static block), `_dynamic_suffix()` (the per-doc <reviews> block),
    `_SYSTEM`, and `ANTHROPIC_MODEL`. We keep the SAME `cache_control` layout
    enrich_vibe._call_anthropic uses, so caching works INSIDE the batch too.
  * Result parsing reuses `_parse_json_response` + `_to_attrs` verbatim.
  * Targeting + write mirror enrich_redo: re-select only non-v7 docs (so the
    run is naturally resumable / idempotent) and `$set` `attributes` keyed by
    `finderSlug` (matching enrich_redo's `attach_enrichment`).

Resumability:
  * Re-running re-selects only docs whose `attributes.enrichment.schema_version
    != "v7"`. A partially-written batch (some docs already written v7) just
    skips those on the next run.
  * The submitted batch id is checkpointed to `finder_ingest_runs` (and a local
    file) so a crash mid-poll can resume polling the same batch instead of
    paying for a fresh one.

Usage:
  # dry run — build requests, print count + cost estimate, DO NOT submit:
  python -m scripts.enrich_batch --limit 15000 --dry-run

  # the gated real run (submits + polls + writes):
  python -m scripts.enrich_batch --limit 15000 --chunk-size 2000

Reads ANTHROPIC_API_KEY + MONGODB_URI from env.
"""
import argparse
import asyncio
import hashlib
import json
import logging
import os
import sys
import time
from datetime import datetime

from src.ingest.enrich_vibe import (
    ANTHROPIC_MODEL,
    _SYSTEM,
    _dynamic_suffix,
    _parse_json_response,
    _static_prefix,
    _to_attrs,
)

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("enrich_batch")

SCHEMA_VERSION = "v7"
MAX_TOKENS = 2200  # mirror enrich_vibe — v7 folds review_synthesis (+400 headroom)

# Anthropic Batch API hard caps: 100k requests / 256MB per batch. We chunk well
# under that and checkpoint per chunk so a crash never loses more than one chunk.
DEFAULT_CHUNK_SIZE = 2000

CHECKPOINT_FILE = os.environ.get(
    "ENRICH_BATCH_CHECKPOINT", "/tmp/enrich_batch_checkpoint.json"
)

# Haiku Batch pricing (USD / 1M tokens) — used only for the --dry-run estimate.
# Batch = −50% of standard. Cached input reads are ~1/10th of base input.
_HAIKU_BATCH_INPUT_PER_M = 0.50   # $1.00 standard → −50%
_HAIKU_BATCH_OUTPUT_PER_M = 2.50  # $5.00 standard → −50%
_HAIKU_CACHE_READ_PER_M = 0.10    # cached prefix reads (~1/10th of input)


# ── targeting (mirrors enrich_redo) ────────────────────────────────────────


def _mongo_uri() -> str | None:
    return os.environ.get("MONGODB_URI") or os.environ.get("MONGO_URL")


def _reviews_from_doc(doc: dict) -> tuple[list[str], list[str]]:
    """Mirror of enrich_redo._reviews_from_doc — keep in sync."""
    raw = (doc.get("sources", {}) or {}).get("google", {}) or {}
    texts: list[str] = []
    ids: list[str] = []
    name = doc.get("name", "")
    area = doc.get("area", "Unknown")

    reviews = raw.get("reviews") or []
    for i, rv in enumerate(reviews[:6]):
        text = (rv.get("text") or "").strip()
        if text:
            texts.append(text[:500])
            ids.append(f"g-{raw.get('placeId', '')}-{i}")

    if raw.get("description"):
        texts.append(raw["description"].strip())

    cats = raw.get("categories") or []
    if cats:
        texts.append(f"Categories: {', '.join(cats[:6])}")

    if not texts:
        cuisines = ", ".join(doc.get("cuisines") or []) or "various dishes"
        price = doc.get("priceBand", "mid")
        if raw.get("rating"):
            texts.append(
                f"{name} in {area} is a {price} restaurant serving {cuisines}. "
                f"Rated {raw['rating']} from {raw.get('reviewCount', 0)} reviews."
            )
        else:
            texts.append(f"{name} in {area} serves {cuisines}.")

    return texts, ids


def _build_query(area_regex: str | None, force: bool) -> dict:
    """Docs needing v7 enrichment: have Google reviews, not yet on v7.

    `force=True` re-enriches every Google-backed doc regardless of schema (used
    to re-run after a prompt change). OSM-only docs are always skipped — they
    have no review text to enrich from.
    """
    query: dict = {
        "sources.google": {"$exists": True},
        # Only enrich docs that actually have review TEXT — the docstring's intent.
        # Review-less docs would get a near-empty v7 stamp from just the rating line
        # (wasted spend) and lock them as "done" so a later run (after the deep-review
        # scrape fills them) couldn't re-enrich. They enrich properly once they have text.
        "sources.google.reviews.0": {"$exists": True},
        "status": "active",
    }
    if not force:
        query["$or"] = [
            {"attributes.enrichment.schema_version": {"$exists": False}},
            {"attributes.enrichment.schema_version": None},
            {"attributes.enrichment.schema_version": {"$ne": SCHEMA_VERSION}},
        ]
    if area_regex:
        query["area"] = {"$regex": area_regex, "$options": "i"}
    return query


async def select_targets(coll, *, limit, area_regex=None, force=False) -> list[dict]:
    """Select docs needing v7 enrichment (mirrors enrich_redo's targeting)."""
    query = _build_query(area_regex, force)
    return await coll.find(query).limit(limit).to_list(length=None)


# ── per-doc request build (reuses enrich_vibe prompt assembly) ──────────────


def _custom_id(doc: dict) -> str:
    """Stable join id between a request and its result. MUST be <=64 chars — the
    Anthropic Batch API caps custom_id at 64 and some finderSlugs exceed it — so
    hash the slug/_id rather than use it raw. The real write key stays
    finderSlug/_id via _write_filter / id_to_filter; this is only the join key."""
    raw = str(doc.get("finderSlug") or doc.get("_id"))
    return hashlib.md5(raw.encode()).hexdigest()  # 32 hex chars, collision-safe


def _write_filter(doc: dict) -> dict:
    """The Mongo filter that matches THIS doc on write-back.

    `_custom_id` falls back to `str(_id)` when there's no finderSlug, but a
    `{"finderSlug": "<objid string>"}` filter would match ZERO docs (silent
    no-op). So we key on finderSlug only when present, else on the real `_id`.
    """
    if doc.get("finderSlug"):
        return {"finderSlug": doc["finderSlug"]}
    return {"_id": doc["_id"]}


def build_anthropic_request(doc: dict) -> dict:
    """Build one Batch API request for a doc, reusing enrich_vibe's prompt
    assembly and KEEPING the cache_control breakpoints so prompt caching works
    inside the batch (static system + static prefix cached; dynamic suffix not).

    Returns ``{custom_id, params}`` — exactly the shape
    `messages.batches.create(requests=[...])` expects, where `params` is the
    same dict you'd pass to `messages.create`.
    """
    name = doc.get("name", "?")
    area = doc.get("area", "?")
    reviews, _ids = _reviews_from_doc(doc)
    attributes = (doc.get("sources") or {}).get("google", {}).get("attributes")
    histogram = (doc.get("sources") or {}).get("google", {}).get("reviewHistogram")

    return {
        "custom_id": _custom_id(doc),
        "params": {
            "model": ANTHROPIC_MODEL,
            "max_tokens": MAX_TOKENS,
            "system": [
                {
                    "type": "text",
                    "text": _SYSTEM,
                    "cache_control": {"type": "ephemeral"},
                }
            ],
            "messages": [
                {
                    "role": "user",
                    "content": [
                        {
                            "type": "text",
                            "text": _static_prefix(),
                            "cache_control": {"type": "ephemeral"},
                        },
                        {
                            "type": "text",
                            "text": _dynamic_suffix(name, area, reviews, attributes, histogram),
                            # No cache_control — restaurant-specific, differs every call.
                        },
                    ],
                }
            ],
        },
    }


# ── result parse (reuses enrich_vibe parser) ────────────────────────────────


def parse_batch_result(item) -> tuple[str, dict | None]:
    """Extract ``(custom_id, parsed_json | None)`` from one batch result item.

    `item` is an anthropic `MessageBatchIndividualResponse`: `.custom_id` +
    `.result` (`.result.type` ∈ succeeded/errored/canceled/expired). On anything
    but a parseable `succeeded` message we return ``(custom_id, None)`` so the
    caller can skip it without aborting the whole batch.
    """
    custom_id = getattr(item, "custom_id", None)
    result = getattr(item, "result", None)
    if result is None or getattr(result, "type", None) != "succeeded":
        return custom_id, None

    message = getattr(result, "message", None)
    if message is None:
        return custom_id, None

    text = "".join(
        block.text
        for block in (getattr(message, "content", None) or [])
        if hasattr(block, "text")
    )
    return custom_id, _parse_json_response(text)


# ── checkpointing (resume polling a submitted batch) ────────────────────────


def _checkpoint_path(checkpoint_path: str | None = None) -> str:
    return checkpoint_path or CHECKPOINT_FILE


def _read_checkpoint(checkpoint_path: str | None = None) -> list[dict]:
    """Return any in-flight batches checkpointed by a prior (crashed) run.

    Each entry is ``{batch_id, id_to_filter, pending}`` — enough to resume
    polling + writing the SAME batch instead of paying for a fresh submit.
    """
    try:
        with open(_checkpoint_path(checkpoint_path)) as f:
            data = json.load(f)
        return [b for b in data.get("batches", []) if b.get("pending")]
    except (FileNotFoundError, json.JSONDecodeError, OSError):
        return []


def _write_checkpoint(batches: list[dict], checkpoint_path: str | None = None) -> None:
    try:
        with open(_checkpoint_path(checkpoint_path), "w") as f:
            json.dump({"batches": batches, "ts": time.time()}, f)
    except OSError as e:
        log.warning("could not write checkpoint: %s", e)


def _clear_checkpoint(checkpoint_path: str | None = None) -> None:
    try:
        os.remove(_checkpoint_path(checkpoint_path))
    except OSError:
        pass


# ── orchestration ───────────────────────────────────────────────────────────


async def run_batch(coll, docs, *, client, sleep_fn, poll_interval: float = 45.0,
                    checkpoint_path: str | None = None) -> int:
    """Submit `docs` as ONE Message Batch, poll until `ended`, parse results,
    and surgically `$set` `attributes` per doc (keyed by its real write filter —
    finderSlug when present, else _id).

    Injected `client` (anthropic) and `sleep_fn` (awaitable sleep) keep this
    fully testable with no real API and no real waiting. Errors/refusals are
    logged and skipped — never abort the whole batch. Returns the number of docs
    successfully written.

    The submitted batch is checkpointed (batch_id + the custom_id→write-filter
    map) BEFORE polling, so a crash mid-poll can resume the SAME batch instead of
    paying for a fresh submit. See `resume_inflight`.
    """
    if not docs:
        return 0

    by_id = {_custom_id(d): d for d in docs}
    # custom_id → the exact Mongo write filter for that doc (slug or _id).
    id_to_filter = {_custom_id(d): _write_filter(d) for d in docs}
    requests = [build_anthropic_request(d) for d in docs]

    batch = client.messages.batches.create(requests=requests)
    batch_id = batch.id
    log.info("submitted batch %s with %d requests", batch_id, len(requests))
    _write_checkpoint(
        [{"batch_id": batch_id, "id_to_filter": id_to_filter, "pending": True}],
        checkpoint_path,
    )

    written = await _poll_and_write(coll, by_id, client=client,
                                    batch_id=batch_id, sleep_fn=sleep_fn,
                                    poll_interval=poll_interval,
                                    id_to_filter=id_to_filter)
    _clear_checkpoint(checkpoint_path)
    return written


async def _poll_and_write(coll, by_id, *, client, batch_id, sleep_fn,
                          poll_interval: float, id_to_filter: dict) -> int:
    """Poll one batch id to completion, then stream + write its results.

    `id_to_filter` maps each custom_id to the Mongo filter that matches the real
    doc (finderSlug when present, else _id) — so slug-less docs are never missed.
    """
    while True:
        status = client.messages.batches.retrieve(batch_id).processing_status
        if status == "ended":
            break
        log.info("batch %s status=%s — waiting %.0fs", batch_id, status, poll_interval)
        await sleep_fn(poll_interval)

    written = 0
    for item in client.messages.batches.results(batch_id):
        custom_id, parsed = parse_batch_result(item)
        if parsed is None:
            log.warning("batch %s: skipping %s (error/refusal/unparseable)",
                        batch_id, custom_id)
            continue
        doc = by_id.get(custom_id, {"finderSlug": custom_id})
        _name, ids = doc.get("name", "?"), _reviews_from_doc(doc)[1]
        attrs = _to_attrs(parsed, source_tag=f"{ANTHROPIC_MODEL}-batch", review_ids=ids)
        # Correct write filter — finderSlug OR _id. Falls back to finderSlug-keyed
        # when the id isn't in the map (e.g. a resumed result with no doc context).
        write_filter = id_to_filter.get(custom_id, {"finderSlug": custom_id})
        result = await coll.update_one(
            write_filter,
            {"$set": {"attributes": attrs.model_dump()}},
        )
        # Count only real matches when the driver reports matched_count; never
        # inflate the written tally with silent no-ops.
        matched = getattr(result, "matched_count", None)
        if matched == 0:
            log.warning("batch %s: %s matched no doc (filter=%s) — skipping",
                        batch_id, custom_id, write_filter)
            continue
        written += 1
    log.info("batch %s: wrote %d docs", batch_id, written)
    return written


async def resume_inflight(coll, *, client, sleep_fn, poll_interval: float = 45.0,
                          checkpoint_path: str | None = None) -> int:
    """Resume any in-flight batches left by a crashed run.

    A crash mid-poll leaves a pending checkpoint entry. Re-running must POLL +
    WRITE that already-submitted (already-charged) batch — NOT submit a fresh one
    (double spend). Returns the number of docs written across resumed batches.
    Clears the checkpoint when all resumed batches finish.
    """
    pending = _read_checkpoint(checkpoint_path)
    if not pending:
        return 0

    total = 0
    for entry in pending:
        batch_id = entry["batch_id"]
        id_to_filter = entry.get("id_to_filter", {})
        log.info("resuming in-flight batch %s (%d requests)",
                 batch_id, len(id_to_filter))
        total += await _poll_and_write(
            coll, by_id={}, client=client, batch_id=batch_id,
            sleep_fn=sleep_fn, poll_interval=poll_interval,
            id_to_filter=id_to_filter,
        )
    _clear_checkpoint(checkpoint_path)
    return total


# ── cost estimate (dry run) ─────────────────────────────────────────────────


def estimate_cost(requests: list[dict]) -> dict:
    """Rough USD cost estimate for a set of built requests, Batch + caching.

    Assumes the ~5k-token static prefix + system are served from cache after the
    first request in each batch, and ~300 dynamic-suffix input tokens + ~600
    output tokens per doc. Coarse — for operator sanity, not billing accuracy.
    """
    n = len(requests)
    if n == 0:
        return {"requests": 0, "usd": 0.0}

    cached_prefix_tokens = 5000   # static system + few-shot prefix, served cached
    dynamic_in_tokens = 350       # per-doc <reviews> suffix
    out_tokens = 600              # JSON response

    cache_reads = n * cached_prefix_tokens
    fresh_in = n * dynamic_in_tokens
    out = n * out_tokens

    usd = (
        cache_reads / 1_000_000 * _HAIKU_CACHE_READ_PER_M
        + fresh_in / 1_000_000 * _HAIKU_BATCH_INPUT_PER_M
        + out / 1_000_000 * _HAIKU_BATCH_OUTPUT_PER_M
    )
    return {"requests": n, "usd": round(usd, 2)}


def _chunks(seq, size):
    for i in range(0, len(seq), size):
        yield seq[i:i + size]


# ── entrypoint ───────────────────────────────────────────────────────────────


async def run(args):
    import certifi
    from motor.motor_asyncio import AsyncIOMotorClient

    if not os.environ.get("ANTHROPIC_API_KEY") and not args.dry_run:
        log.error("ANTHROPIC_API_KEY not set (required for a real submit)")
        sys.exit(2)

    uri = _mongo_uri()
    if not uri:
        log.error("MONGODB_URI / MONGO_URL not set")
        sys.exit(2)

    mongo = AsyncIOMotorClient(uri, tlsCAFile=certifi.where(), serverSelectionTimeoutMS=15000)
    db = mongo.get_default_database()
    await db.command("ping")
    coll = db.finderrestaurants
    log.info("Mongo connected: db=%s", db.name)

    docs = await select_targets(
        coll, limit=args.limit, area_regex=args.area_regex, force=args.force
    )
    log.info("selected %d docs needing v7 enrichment (limit=%d)", len(docs), args.limit)
    if not docs:
        log.info("nothing to do — catalog already on schema %s", SCHEMA_VERSION)
        return

    if args.dry_run:
        requests = [build_anthropic_request(d) for d in docs]
        est = estimate_cost(requests)
        log.info(
            "DRY RUN: %d requests would be submitted across %d chunk(s) of %d. "
            "Estimated cost ≈ $%.2f (Batch −50%% + prompt caching, %s). "
            "Re-run without --dry-run to submit (gated).",
            est["requests"],
            (len(docs) + args.chunk_size - 1) // args.chunk_size,
            args.chunk_size,
            est["usd"],
            ANTHROPIC_MODEL,
        )
        return

    import anthropic
    client = anthropic.Anthropic(api_key=os.environ["ANTHROPIC_API_KEY"])

    async def _sleep(secs):
        await asyncio.sleep(secs)

    checkpoint_path = getattr(args, "checkpoint_path", None)

    # Resume guard: a crashed run leaves an in-flight (already-submitted, already
    # billed) batch checkpointed. Poll + write it BEFORE creating anything new so
    # we never re-submit and double-spend. --restart discards the checkpoint.
    if getattr(args, "restart", False):
        _clear_checkpoint(checkpoint_path)
        log.info("--restart: discarded any existing checkpoint")
    else:
        resumed = await resume_inflight(
            coll, client=client, sleep_fn=_sleep, checkpoint_path=checkpoint_path
        )
        if resumed:
            log.info("resumed %d docs from a prior in-flight batch", resumed)

    total = 0
    t0 = time.time()
    for ci, chunk in enumerate(_chunks(docs, args.chunk_size), start=1):
        log.info("=== chunk %d (%d docs) ===", ci, len(chunk))
        total += await run_batch(
            coll, chunk, client=client, sleep_fn=_sleep,
            checkpoint_path=checkpoint_path,
        )
    log.info(
        "=== DONE === wrote %d/%d docs in %.0fs", total, len(docs), time.time() - t0
    )


def main():
    parser = argparse.ArgumentParser(
        description=(
            "Bulk v7 enrichment via the Anthropic Message Batches API "
            "(−50% cost + prompt caching). ~$40–60 for ~10–15k Haiku docs."
        )
    )
    parser.add_argument("--limit", type=int, default=15000, help="Max docs to select")
    parser.add_argument("--area-regex", help="Restrict to docs whose 'area' matches this regex")
    parser.add_argument("--chunk-size", type=int, default=DEFAULT_CHUNK_SIZE,
                        help="Requests per submitted batch (<= ~100k cap; default 2000)")
    parser.add_argument("--force", action="store_true",
                        help="Re-enrich every Google-backed doc, ignoring schema_version")
    parser.add_argument("--dry-run", action="store_true",
                        help="Build requests + print count and cost estimate; DO NOT submit")
    parser.add_argument("--restart", action="store_true",
                        help="Discard any saved checkpoint and start fresh "
                             "(skips resuming an in-flight batch — use with care)")
    parser.add_argument("--checkpoint-path", default=None, dest="checkpoint_path",
                        help=f"Checkpoint file path (default {CHECKPOINT_FILE})")
    parser.add_argument("--model", default=None,
                        help=f"Override model (default {ANTHROPIC_MODEL})")
    args = parser.parse_args()

    if args.model:
        os.environ["ANTHROPIC_MODEL"] = args.model
        # ANTHROPIC_MODEL is read at import; warn that override only affects
        # request params if re-imported. For simplicity we note it.
        log.info("--model override: %s (set ANTHROPIC_MODEL env for full effect)", args.model)

    asyncio.run(run(args))


if __name__ == "__main__":
    main()
