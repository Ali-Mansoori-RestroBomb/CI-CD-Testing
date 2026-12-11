"""Tests for scripts/enrich_batch.py — the Anthropic Message Batches runner.

EVERYTHING is mocked. NO real Anthropic API calls, NO spend, NO real waiting.
The fake client returns canned batch ids / results; the fake collection records
writes. We assert the request-build, result-parse, and run_batch orchestration
(submit → poll → results → surgical $set, resumable) without any network.
"""
import json
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from scripts import enrich_batch


# ── fixtures ───────────────────────────────────────────────────────────────


def _doc(slug="malvani-spot", reviews=("amazing bombil fry", "best surmai curry")):
    return {
        "_id": "id-" + slug,
        "finderSlug": slug,
        "name": "Malvani Spot",
        "area": "Vile Parle",
        "status": "active",
        "sources": {
            "google": {
                "placeId": "p-1",
                "reviews": [{"text": r} for r in reviews],
            }
        },
    }


_SUCCEEDED_JSON = json.dumps(
    {
        "ambience": ["cozy"],
        "specialty_cuisine": "malvani",
        "confidence": 0.9,
        "why": "bombil + surmai",
    }
)


def _fake_individual_response(custom_id, text=_SUCCEEDED_JSON, kind="succeeded"):
    """Mimic anthropic MessageBatchIndividualResponse with .custom_id + .result."""
    if kind == "succeeded":
        message = SimpleNamespace(content=[SimpleNamespace(text=text, type="text")])
        result = SimpleNamespace(type="succeeded", message=message)
    else:
        result = SimpleNamespace(type=kind, error=SimpleNamespace(type="api_error"))
    return SimpleNamespace(custom_id=custom_id, result=result)


def _fake_client(results):
    """Fake anthropic client: create→batch id, retrieve→ended, results→iterable."""
    client = MagicMock()
    batch = SimpleNamespace(id="batch_abc", processing_status="ended")
    client.messages.batches.create.return_value = batch
    client.messages.batches.retrieve.return_value = SimpleNamespace(
        id="batch_abc", processing_status="ended"
    )
    client.messages.batches.results.return_value = iter(results)
    return client


# ── build_anthropic_request ────────────────────────────────────────────────


def test_build_request_shape_and_caching():
    doc = _doc()
    req = enrich_batch.build_anthropic_request(doc)

    assert req["custom_id"] == enrich_batch._custom_id(doc)
    assert len(req["custom_id"]) == 32
    params = req["params"]
    assert params["max_tokens"] == 2200
    assert "haiku" in params["model"].lower()

    # system carries the static system + cache_control breakpoint
    system = params["system"]
    assert isinstance(system, list)
    assert any(b.get("cache_control") for b in system)

    # messages carry the cached static prefix + the dynamic <reviews> suffix
    content = params["messages"][0]["content"]
    assert any(b.get("cache_control") for b in content)  # static prefix cached
    texts = "\n".join(b["text"] for b in content)
    assert "<reviews>" in texts
    assert "bombil fry" in texts  # the dynamic review made it in
    # the LAST (dynamic) block must NOT be cached
    assert "cache_control" not in content[-1]


def test_build_request_custom_id_uses_id_when_no_slug():
    doc = _doc()
    doc.pop("finderSlug")
    req = enrich_batch.build_anthropic_request(doc)
    assert req["custom_id"] == enrich_batch._custom_id(doc)
    assert len(req["custom_id"]) == 32


# ── parse_batch_result ─────────────────────────────────────────────────────


def test_parse_succeeded_result():
    item = _fake_individual_response("malvani-spot")
    cid, parsed = enrich_batch.parse_batch_result(item)
    assert cid == "malvani-spot"
    assert parsed["specialty_cuisine"] == "malvani"
    assert parsed["confidence"] == 0.9


def test_parse_errored_result_returns_none():
    item = _fake_individual_response("x", kind="errored")
    cid, parsed = enrich_batch.parse_batch_result(item)
    assert cid == "x"
    assert parsed is None


def test_parse_unparseable_json_returns_none():
    item = _fake_individual_response("y", text="not json at all")
    cid, parsed = enrich_batch.parse_batch_result(item)
    assert cid == "y"
    assert parsed is None


# ── run_batch orchestration ────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_run_batch_submits_polls_and_writes():
    docs = [_doc("aaa"), _doc("bbb")]
    results = [
        _fake_individual_response(enrich_batch._custom_id(docs[0])),
        _fake_individual_response(enrich_batch._custom_id(docs[1])),
    ]
    client = _fake_client(results)
    coll = MagicMock()
    coll.update_one = AsyncMock()
    sleep_fn = AsyncMock()

    n = await enrich_batch.run_batch(coll, docs, client=client, sleep_fn=sleep_fn)

    # submitted exactly one batch with two requests
    client.messages.batches.create.assert_called_once()
    sent = client.messages.batches.create.call_args.kwargs["requests"]
    assert len(sent) == 2

    # wrote each doc's attributes via dotted $set keyed by finderSlug
    assert n == 2
    assert coll.update_one.await_count == 2
    written_slugs = {c.args[0]["finderSlug"] for c in coll.update_one.await_args_list}
    assert written_slugs == {"aaa", "bbb"}
    first_set = coll.update_one.await_args_list[0].args[1]["$set"]
    assert "attributes" in first_set
    assert first_set["attributes"]["enrichment"]["schema_version"] == "v7"


@pytest.mark.asyncio
async def test_run_batch_polls_until_ended():
    docs = [_doc("aaa")]
    client = _fake_client([
        _fake_individual_response(enrich_batch._custom_id(docs[0]))
    ])
    # First two retrieves still in_progress, then ended.
    client.messages.batches.retrieve.side_effect = [
        SimpleNamespace(id="batch_abc", processing_status="in_progress"),
        SimpleNamespace(id="batch_abc", processing_status="in_progress"),
        SimpleNamespace(id="batch_abc", processing_status="ended"),
    ]
    coll = MagicMock()
    coll.update_one = AsyncMock()
    sleep_fn = AsyncMock()

    await enrich_batch.run_batch(coll, docs, client=client, sleep_fn=sleep_fn)

    assert client.messages.batches.retrieve.call_count == 3
    assert sleep_fn.await_count >= 2  # slept between polls — no real waiting


@pytest.mark.asyncio
async def test_run_batch_skips_errors_without_aborting():
    docs = [_doc("good"), _doc("bad")]
    results = [
        _fake_individual_response(enrich_batch._custom_id(docs[0])),
        _fake_individual_response(enrich_batch._custom_id(docs[1]), kind="errored"),
    ]
    client = _fake_client(results)
    coll = MagicMock()
    coll.update_one = AsyncMock()

    n = await enrich_batch.run_batch(
        coll, docs, client=client, sleep_fn=AsyncMock()
    )

    # only the good one got written; the errored one was skipped, not raised
    assert n == 1
    assert coll.update_one.await_count == 1
    assert coll.update_one.await_args_list[0].args[0]["finderSlug"] == "good"


@pytest.mark.asyncio
async def test_run_batch_empty_docs_is_noop():
    client = _fake_client([])
    coll = MagicMock()
    coll.update_one = AsyncMock()
    n = await enrich_batch.run_batch(coll, [], client=client, sleep_fn=AsyncMock())
    assert n == 0
    client.messages.batches.create.assert_not_called()


# ── Fix 1: write filter must match the real doc (finderSlug OR _id) ──────────


@pytest.mark.asyncio
async def test_run_batch_slugless_doc_writes_by_id(tmp_path):
    """A doc without finderSlug must use its real _id in the write filter."""
    doc = _doc("malvani-spot")
    doc.pop("finderSlug")  # custom_id is a stable hash of _id when no slug exists
    custom_id = enrich_batch._custom_id(doc)
    client = _fake_client([_fake_individual_response(custom_id)])
    coll = MagicMock()
    coll.update_one = AsyncMock(return_value=SimpleNamespace(matched_count=1))

    n = await enrich_batch.run_batch(
        coll, [doc], client=client, sleep_fn=AsyncMock(),
        checkpoint_path=str(tmp_path / "ckpt.json"),
    )

    assert n == 1
    assert coll.update_one.await_count == 1
    write_filter = coll.update_one.await_args_list[0].args[0]
    assert write_filter == {"_id": "id-malvani-spot"}
    assert "finderSlug" not in write_filter


# ── Fix 2: resume an in-flight checkpointed batch instead of re-submitting ───


@pytest.mark.asyncio
async def test_run_resumes_inflight_batch_without_resubmitting(tmp_path, monkeypatch):
    """A checkpoint with an in-flight batch_id → run() RESUMES that batch
    (retrieve/results on the checkpointed id) and does NOT call batches.create."""
    checkpoint_path = str(tmp_path / "ckpt.json")
    custom_id = enrich_batch._custom_id({"finderSlug": "aaa"})
    # Pre-seed the checkpoint as if a prior run crashed mid-poll.
    with open(checkpoint_path, "w") as f:
        json.dump(
            {
                "batches": [
                    {
                        "batch_id": "batch_inflight",
                        "id_to_filter": {custom_id: {"finderSlug": "aaa"}},
                        "pending": True,
                    }
                ],
                "ts": 0,
            },
            f,
        )

    client = _fake_client([_fake_individual_response(custom_id)])
    client.messages.batches.retrieve.return_value = SimpleNamespace(
        id="batch_inflight", processing_status="ended"
    )

    coll = MagicMock()
    coll.update_one = AsyncMock(return_value=SimpleNamespace(matched_count=1))

    n = await enrich_batch.resume_inflight(
        coll, client=client, sleep_fn=AsyncMock(), checkpoint_path=checkpoint_path
    )

    # Resumed: retrieved + pulled results for the checkpointed id, wrote the doc.
    client.messages.batches.retrieve.assert_called_with("batch_inflight")
    client.messages.batches.results.assert_called_with("batch_inflight")
    # Did NOT submit a new batch.
    client.messages.batches.create.assert_not_called()
    assert n == 1
    assert coll.update_one.await_args_list[0].args[0] == {"finderSlug": "aaa"}
