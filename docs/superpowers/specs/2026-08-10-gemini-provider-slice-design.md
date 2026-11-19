# Gemini Provider Slice for `LLMRouter` — Design

**Date:** 2026-08-10
**Status:** Draft — awaiting review
**Branch:** `super-admin-rework`
**Relates to:** `docs/superpowers/specs/2026-07-25-gemini-primary-central-brain-design.md` (Approved, commit `88a2dbfc`)

---

## 1. Goal

Add a working **Gemini provider to `LLMRouter`** in the Sling brain, with enough
vision support to send images and PDFs, so that photo→menu extraction can be
built on top of it.

This is deliberately the *first, smallest* slice of the approved Gemini-primary
migration. That spec's blocking constraint is that `LLMRouter`'s only surface is
`generate(task_type, system, user_msg) -> text`, while the agent / LangGraph /
Finder need a LangChain `BaseChatModel` — "pointing the existing router at Gemini
would leave roughly 80% of the product's AI still outside it."

Menu extraction is the rare consumer that needs **only** the simple `generate()`
surface. So it can land the provider, the pricing table, the cost tracking, and
the vision plumbing without touching the hard `BaseChatModel` work at all.

### 1.1 Why this is worth doing now

The photo→menu feature was blocked on cost. Running menu extraction through
`claudeClient.js` was measured at roughly **$2–4 per store**. The same job on
Gemini Flash-Lite costs about **$0.023 per store** (arithmetic in §4). That is
the entire justification for the approach, so §4 is the section to check hardest.

---

## 2. Non-goals

Explicitly **out of scope**. Each is a separate piece of work:

| Not doing | Why |
|---|---|
| The LangChain `BaseChatModel` surface | The hard 80%. Named as future work in the approved spec. |
| Migrating `src/ingest/enrich_vibe.py` off the legacy SDK | Works today; different package namespace; unrelated blast radius. |
| Migrating `server/src/services/claudeClient.js` | Node-side; the approved spec's own follow-up. |
| Rerouting any existing `TASK_ROUTING` entry | Would change live behaviour for summarization / classification / extraction. |
| The Files API upload path | Menu photos fit inline. See §6.4 for the guard and the escape hatch. |
| The menu-extraction pipeline itself | Its own spec, written next. This slice only makes it possible. |

---

## 3. Verified API facts

> **SUPERSEDED 2026-08-10 by SDK introspection.** The table below was read from
> the published guides. Implementation Task 1 then introspected the *installed*
> SDK (`google-genai==2.17.0`) and found the guides describe a real but **untyped**
> surface. `client.aio.interactions.create` exists, but it is a `**body: Any`
> passthrough into a private `_gaos` module with no named parameters. The typed,
> usable call is `client.aio.models.generate_content`.
>
> **What actually ships:**
>
> | Concern | Guides said | **Installed SDK** |
> |---|---|---|
> | Call | `interactions.create` | `client.aio.models.generate_content(model=, contents=, config=)` |
> | Prompt + media | `input=[{dicts}]` | `contents=[types.Part, ...]` |
> | System / tokens / temp | top-level kwargs | fields on `types.GenerateContentConfig` |
> | Structured output | `response_format={...}` | `response_mime_type="application/json"` + `response_schema` (accepts a plain dict) |
> | Text out | `interaction.output_text` | `response.text` |
> | Usage | `usage.total_input_tokens` | `usage_metadata.prompt_token_count` / `.candidates_token_count` |
> | Image bytes | caller base64-encodes | `types.Part.from_bytes(data=…)` takes **raw** bytes |
> | `APIError` | undocumented ctor | `APIError(code: int, response_json: Any, response=None)` |
>
> Evidence: `.superpowers/sdd/2026-08-10-gemini-provider-slice/task-1-report.md`.
> §7's code sketch is superseded by the plan's Task 4; the design decisions in
> §5, §6, §8 and the cost model in §4 are unaffected — only the call shape moved.
>
> The limits, tokenisation, pricing, and schema-dialect rows below were not
> contradicted and still stand.

Every row below was read from the live docs on 2026-08-10, not recalled. Two of
them contradict the pre-2026 shape that a model or engineer is likely to write
from memory, and are marked ⚠.

| Concern | Verified value | Source |
|---|---|---|
| Package | `pip install -U google-genai` (**not** `google-generativeai`) | quickstart |
| Import | `from google import genai` | quickstart |
| Client | `genai.Client()`, reads `GEMINI_API_KEY` from env | quickstart |
| Call ⚠ | `client.interactions.create(model=…, input=…)` — **not** `models.generate_content` | quickstart, image-understanding, structured-output |
| Async | `client.aio` "exposes all the analogous async methods" | SDK reference |
| Text out | `interaction.output_text` | quickstart |
| Usage ⚠ | `interaction.usage.total_input_tokens` / `.total_output_tokens` — **not** `usage_metadata.prompt_token_count` | tokens |
| Multimodal input | a **list of plain dicts**; no `types.Part` / `types.Blob` helpers | image-understanding |
| Image part | `{"type":"image","data":<base64 str>,"mime_type":"image/jpeg"}` | image-understanding |
| Structured output | `response_format={"type":"text","mime_type":"application/json","schema":<JSON Schema>}` | structured-output |
| Errors | `from google.genai import errors` → `errors.APIError`, has `.code` and `.message` | SDK reference |

**Limits:**

- Total **inline** request (prompt + system + all inline bytes) — **20 MB**.
- Max **3,600 image files** per request.
- PDF native to **50 MB or 1,000 pages**, whichever comes first.
- Image tokens: 258 if both dimensions ≤ 384px; otherwise tiled, **258 tokens per
  tile**, where crop unit = `floor(min(w, h) / 1.5)` and tile count is each
  dimension divided by that unit.
- PDF: flat **258 tokens per page**.

**Structured-output schema dialect** — a documented *subset* of JSON Schema.
Supported: `type`, `enum`, `required`, `properties`, `items`, `description`,
`title`, `format`, `minimum`, `maximum`, `prefixItems`, `minItems`, `maxItems`,
`additionalProperties`, `$ref`, `anyOf`. The docs warn that "very large or deeply
nested schemas may be rejected" without naming a threshold — relevant to menu
extraction, whose schema nests categories → items → variants → modifier groups →
options. §9 carries the mitigation.

---

## 4. Cost model

Default model **`gemini-3.5-flash-lite`** — $0.30 / 1M input, $2.50 / 1M output.

**One phone photo**, 3000 × 4000 px:

```
crop unit = floor(min(3000, 4000) / 1.5) = 2000
tiles     = ceil(3000/2000) x ceil(4000/2000) = 2 x 2 = 4
tokens    = 4 x 258 = 1,032
```

**A 10-page photographed menu**, extracting ~100 items as structured JSON:

```
input  = (10 x 1,032) + ~1,000 prompt   = ~11,320 tokens
output = ~100 items of structured JSON  = ~8,000 tokens

input  cost = 11,320 / 1e6 x $0.30 = $0.0034
output cost =  8,000 / 1e6 x $2.50 = $0.0200
                                      ---------
total per store                       ~$0.023   (~Rs 2)
```

A **digital PDF** is cheaper — flat 258 tokens/page means 10 pages = 2,580 input
tokens instead of 10,320, taking input cost to ~$0.0008.

Against the ~$2–4/store previously measured, this is roughly a **100× reduction**,
which is what makes the feature viable. Even at 10× my item-count estimate the
job stays under $0.25 a store.

Batch pricing exists at half rate ($0.15/$1.25) but is not used here — extraction
is interactive, the operator is waiting.

---

## 5. Architecture

```
menu extraction consumer  (future spec)
        |
        v
LLMRouter.generate(task_type="vision_extraction", ..., attachments=[...])
        |  budget guard -> routing table -> circuit breaker -> vision guard
        v
GeminiProvider.generate(system, user_msg, attachments=, response_schema=)
        |
        v
google-genai  ->  client.aio.interactions.create(...)
```

The router keeps every existing responsibility — session budget, per-provider
circuit breaker, cost tracking, structured logging. Nothing about this slice
routes around them. That is the point: `enrich_vibe.py` and `claudeClient.js` are
already ungoverned LLM entry points, and this must not become a third.

### 5.1 Files

| File | Change |
|---|---|
| `sling-agentic-module/src/llm/base.py` | Modify — `Attachment` dataclass; `attachments` + `response_schema` kwargs on the ABC; `supports_vision` property; Gemini pricing rows |
| `sling-agentic-module/src/llm/gemini_provider.py` | **Create** — the provider |
| `sling-agentic-module/src/llm/router.py` | Modify — register provider; `vision_extraction` route; thread new kwargs; vision guard on both call sites |
| `sling-agentic-module/requirements.txt` | Modify — add `google-genai` |
| `sling-agentic-module/tests/test_gemini_provider.py` | **Create** — unit tests, no network |
| `sling-agentic-module/tests/test_router_vision.py` | **Create** — router guard + fallback tests |
| `sling-agentic-module/tests/test_gemini_live.py` | **Create** — opt-in live smoke, skipped by default |

---

## 6. Interface changes

### 6.1 `Attachment`

Provider-neutral, so the ABC does not leak Gemini's dict shape. Callers pass raw
bytes; the provider owns base64.

```python
@dataclass(frozen=True)
class Attachment:
    """A binary input (image or PDF) attached to an LLM call."""
    data: bytes
    mime_type: str          # e.g. "image/jpeg", "application/pdf"
    filename: str | None = None   # diagnostics only; never sent
```

### 6.2 `LLMProvider` ABC

```python
class LLMProvider(ABC):
    @property
    def supports_vision(self) -> bool:
        """True if this provider's generate() accepts `attachments`."""
        return False

    @abstractmethod
    async def generate(
        self,
        system: str,
        user_msg: str,
        *,
        max_tokens: int = 1024,
        model: str | None = None,
        temperature: float = 0.3,
        attachments: list[Attachment] | None = None,
        response_schema: dict | None = None,
    ) -> LLMResponse: ...
```

Both new kwargs default to `None`, so `AnthropicProvider` and
`OpenAICompatibleProvider` keep working untouched. Each gets the two kwargs added
to its signature and **must raise `NotImplementedError`** if a caller passes a
non-`None` value — silently ignoring attachments would send a text-only prompt
and return confident nonsense.

`supports_vision` stays `False` on Anthropic. Anthropic's API does support vision;
this property answers the narrower question "does *this* implementation accept
`attachments`," and today it does not.

`LLMResponse.text` stays the raw string even when `response_schema` is set. The
caller parses. No contract change.

### 6.3 `LLMRouter.generate`

Same two kwargs, threaded to **both** provider call sites (the primary call and
the fallback-on-failure call), plus one guard before each:

```python
if attachments and not provider.supports_vision:
    raise RuntimeError(
        f"Provider '{provider.provider_name()}' cannot accept attachments "
        f"(task '{task_type}'). Route this task to a vision-capable provider."
    )
```

In the fallback path the same check applies to the *fallback* provider — if
attachments are present and the fallback cannot take them, **re-raise the original
error** rather than falling back. Quietly retrying a vision job as a text-only job
is the worst available outcome.

### 6.4 Size guard

The provider rejects oversize payloads **before** any network call:

```python
_MAX_INLINE_BYTES = 15 * 1024 * 1024   # 20MB API cap, 5MB headroom for prompt+base64 overhead
```

Base64 inflates by ~4/3, so the guard measures **encoded** size. On breach, raise
a `ValueError` naming the Files API as the fix — that is the documented path for
larger inputs and the natural follow-up slice.

---

## 7. Provider implementation

```python
_DEFAULT_MODEL = os.getenv("GEMINI_DEFAULT_MODEL", "gemini-3.5-flash-lite")
_RETRYABLE_CODES = {408, 429, 500, 502, 503, 504}


class GeminiProvider(LLMProvider):
    def __init__(self, api_key=None, default_model=None, client=None):
        # `client` is injectable purely so tests never touch the network.
        resolved = api_key or os.getenv("GEMINI_API_KEY")
        if client is None and not resolved:
            raise ValueError("GEMINI_API_KEY not set")
        self._client = client or genai.Client(api_key=resolved)
        self._default_model = default_model or _DEFAULT_MODEL

    def provider_name(self) -> str:
        return "gemini"

    @property
    def supports_vision(self) -> bool:
        return True
```

**Retry.** The docs expose `errors.APIError` with a `.code` but do not pin down
subclasses for 429 / 5xx. So the retry predicate keys on the code, not the class:

```python
def _is_retryable(exc: BaseException) -> bool:
    return isinstance(exc, errors.APIError) and getattr(exc, "code", None) in _RETRYABLE_CODES
```

Wrapped in the same `tenacity` policy `AnthropicProvider` already uses —
`wait_exponential(multiplier=1, min=2, max=60)`, `stop_after_attempt(4)`,
`reraise=True` — so behaviour is consistent across providers.

**Input assembly.** `input` is a list of dicts, text part first:

```python
parts = [{"type": "text", "text": user_msg}]
for att in attachments or []:
    parts.append({
        "type": "image",
        "data": base64.b64encode(att.data).decode("utf-8"),
        "mime_type": att.mime_type,
    })
```

The `"type": "image"` key is what the docs show for PDFs too; §11 lists confirming
this as a verification step, since a PDF-specific part type would be an easy
silent mismatch.

**Response mapping.**

```python
text       = interaction.output_text
tokens_in  = interaction.usage.total_input_tokens
tokens_out = interaction.usage.total_output_tokens
cost       = compute_cost("gemini", resolved_model, tokens_in, tokens_out)
```

`usage` also carries `total_thought_tokens`, `total_cached_tokens`, and
`total_tool_use_tokens`. **Do not** sum these into `tokens_in`/`tokens_out` —
`total_input_tokens` and `total_output_tokens` are the billed figures, and
double-counting would silently inflate every cost report and eat the session
budget early.

> **CORRECTED post-merge (final review, I1).** The instruction above was
> written against the `interactions.create` surface, where the equivalent
> field was a *rollup* and "do not sum" was correct. §3's SUPERSEDED banner
> moved the implementation to `models.generate_content`, whose
> `usage_metadata` fields are *components*, not rollups — the note above
> migrated verbatim onto the new field names even though the semantics
> flipped for one of them. The SDK's own docstring for `total_token_count`
> settles it: it is "the sum of `prompt_token_count`, `candidates_token_count`,
> `tool_use_prompt_token_count`, and `thoughts_token_count`." Thoughts are a
> **sibling** of candidates, not a subset, and Google bills them at the output
> rate. So of the three counts named above: `cached_content_token_count` is
> correctly excluded (it's already inside `prompt_token_count`); but
> `thoughts_token_count` (called `total_thought_tokens` above, before the
> field-name correction) **must** be added into `tokens_out`, or every
> thinking token is billed and recorded as free. The shipped provider fixes
> this and pins `thinking_config.thinking_budget = 0` so cost stays
> deterministic by default. See `gemini_provider.py`'s usage-mapping comment
> for the corrected version.

### 7.1 Pricing table

Added to `PROVIDER_PRICING` in `base.py`:

```python
"gemini": {
    "gemini-3.5-flash-lite": {"input": 0.30, "output": 2.50},
    "gemini-3.6-flash":      {"input": 1.50, "output": 7.50},
    "gemini-2.5-flash-lite": {"input": 0.10, "output": 0.40},
},
```

and `PROVIDER_DEFAULT_PRICING["gemini"] = {"input": 0.30, "output": 2.50}` so an
unlisted model is costed at Flash-Lite rates rather than falling through to the
`{0.0, 0.0}` default — a zero would make runaway spend invisible to the budget guard.

---

## 8. Routing and fallback

**New task type, no reroute:**

```python
TASK_ROUTING = {
    ...                              # every existing entry unchanged
    "vision_extraction": "gemini",   # new
}
```

`"extraction"` stays on `openai_compatible`. No existing traffic moves. This is
the flag-gate-new-features rule applied at the routing table: the only thing that
can reach Gemini is a caller that asks for `vision_extraction` by name, and today
nothing does.

**No fallback:**

```python
_FALLBACK_ORDER["gemini"] = None
```

`_get_fallback` already returns `None` for unknown keys, so this entry is
documentation of intent as much as behaviour. Rationale: menu extraction is
asynchronous, human-reviewed, and retryable. A silent fallback to a ~100× pricier
provider defeats the only reason the feature exists. Fail loudly; let the operator
retry.

**Circuit breaker** needs no change — `_get_breaker` already applies cloud
defaults (5 failures, 60s recovery) to any provider that is not
`openai_compatible`.

---

## 9. Schema strategy for the first consumer

The docs warn that deeply nested schemas may be rejected without naming a limit.
Menu extraction's natural schema nests four levels
(category → item → variant → modifier group → option).

The provider is agnostic — it passes whatever dict it is given. But the
menu-extraction spec should plan for a **flat schema with parent references**
(each item carrying `category_name`, each variant carrying `item_ref`) rather than
deep nesting, and reassemble the tree in Python. That is more robust against an
undocumented depth limit, and it keeps per-field confidence easy to attach.

Recorded here so the constraint is not rediscovered later. It is a note for the
next spec, not work in this one.

---

## 10. Configuration

`GEMINI_API_KEY` is **already present** in `sling-agentic-module/.env`. No new
secret to provision.

Registration follows the existing env-gated pattern exactly:

```python
if os.getenv("GEMINI_API_KEY"):
    from src.llm.gemini_provider import GeminiProvider
    try:
        self._providers["gemini"] = GeminiProvider()
    except Exception as e:
        log.warning("gemini_provider_init_failed", error=str(e))
```

**Two local gotchas that affect this, both found during research:**

1. **The `os.getenv` gate works — but only because of where the router is built.**
   `src/app.py:23` loads `.env` into `os.environ` at import (added 2026-06-10,
   `9df114d4`), and the only real construction site is a lazy singleton in
   `src/routes/marketing.py:21-25`, built on first request — long after that
   import. So the gate resolves correctly in the running service.

   The nearby comment at `src/config/settings.py:34` — *"the brain has no
   load_dotenv"* — is **not** stale in the way it first appears. It was written
   2026-06-16 (`84db5fe3`), six days *after* `load_dotenv` landed, and it is
   accurate for **standalone entry points**: anything under `scripts/` that
   imports a module directly never executes `app.py`, so `os.environ` is empty
   there. Read it as "any module a script might import must use `settings`, not
   `os.environ`." Leave the comment alone.

   **Consequence for this slice:** if `LLMRouter` is ever constructed outside the
   FastAPI process — a backfill script, a cron worker — the Gemini provider
   silently fails to register and every `vision_extraction` call raises "No LLM
   provider available for task". If menu extraction later moves to a worker, the
   gate must move to `settings`. Not a change for today, but a tripwire worth
   knowing about, and a reason the error message in §6.3 must stay specific.

2. That `load_dotenv` is **skipped under pytest** (`if "pytest" not in sys.modules`).
   So `GEMINI_API_KEY` is absent in the test process and the provider does not
   register — which is the desired deterministic default. Tests that need it set
   it explicitly via `monkeypatch.setenv`.

**Dependency.** Add `google-genai>=1.0` to `requirements.txt`. The existing
`google-generativeai>=0.7` pin stays: it is the superseded package, its only
consumer is `src/ingest/enrich_vibe.py:941`, and the two occupy different import
namespaces (`google.genai` vs `google.generativeai`) so they coexist safely.
Removing it is a separate cleanup.

---

## 11. Verification steps before implementation

Two facts could not be settled from the docs alone, and neither should be guessed:

1. **The async surface.** The guides show `client.interactions.create`; the SDK
   reference site still shows `client.aio.models.generate_content`. The reference
   may simply lag. **First implementation step:** install the package and run

   ```
   python -c "from google import genai; c = genai.Client(api_key='x'); print(hasattr(c.aio, 'interactions'), dir(c.aio))"
   ```

   If `c.aio.interactions` exists, use `client.aio.interactions.create(...)` as
   specified. If it does not, fall back to `client.aio.models.generate_content`
   and adjust three things: `input=` becomes `contents=`, `output_text` becomes
   `response.text`, and the usage path becomes `response.usage_metadata` with its
   own field names. Record which surface was used in the implementation report.

2. **PDF part type.** Confirm a PDF is passed as `{"type": "image", ...}` with
   `mime_type: "application/pdf"` and not a distinct part type. A mismatch here
   fails quietly — the model would receive nothing and still answer.

**Also note:** the model IDs in §7.1 were read from the docs today. Confirm
`gemini-3.5-flash-lite` against `client.models.list()` at implementation time;
Google renames aggressively and a stale ID surfaces as a runtime 404, not a
startup error.

There is no brain virtualenv in this worktree (only a stale `.venv.bak`), so
step 1 needs one created first.

---

## 12. Testing

**Unit — `tests/test_gemini_provider.py`**, no network, via the injected `client`:

1. `provider_name()` returns `"gemini"`; `supports_vision` is `True`.
2. Text-only `generate()` maps `usage.total_input_tokens` / `.total_output_tokens`
   onto `LLMResponse.tokens_in` / `.tokens_out`.
3. Cost is computed from the **gemini** pricing table, not a default — assert an
   exact figure for known token counts.
4. `total_cached_tokens` (`cached_content_token_count`) present in the stub
   response does **not** leak into `tokens_in` / `tokens_out` — it is already
   inside `prompt_token_count`. `total_thought_tokens` (`thoughts_token_count`)
   is the opposite case: it **must** be added into `tokens_out`, since Google
   bills thinking at the output rate. (Corrected post-merge — see the §7 note.)
5. An `Attachment` becomes a part dict with correct `type`, base64 `data`, and
   `mime_type`; the text part comes first.
6. `response_schema` is passed as `response_format={"type":"text","mime_type":"application/json","schema":…}`.
7. Attachments exceeding `_MAX_INLINE_BYTES` raise `ValueError` **before** any
   client call (assert the stub recorded zero calls).
8. Retry predicate: `APIError(code=429)` is retryable, `APIError(code=400)` is not.

**Router — `tests/test_router_vision.py`:**

9. `generate(..., attachments=[...])` to a provider with `supports_vision == False`
   raises, and never calls the provider.
10. With attachments present and the primary failing, the router does **not**
    fall back to a non-vision provider — it re-raises the primary's error.
11. `TASK_ROUTING["vision_extraction"] == "gemini"`, and every pre-existing
    routing entry is unchanged. This is a **regression guard on the no-reroute
    promise in §8** and is the single most valuable test here.

**Live — `tests/test_gemini_live.py`**, skipped unless `RUN_GEMINI_LIVE=1`: one
real call with a small generated test image and a two-field schema, asserting
parseable JSON and non-zero token counts. Not part of the default suite; it
spends money and needs network.

Run with the project's existing invocation; note `MONGOMS_*` settings are
irrelevant here (no Mongo in this slice).

---

## 13. Risks

| Risk | Likelihood | Mitigation |
|---|---|---|
| Async surface differs from the guides (§11.1) | Medium | Explicit first verification step with a specified fallback mapping |
| Model ID renamed / retired | Medium | `GEMINI_DEFAULT_MODEL` env override; confirm via `models.list()` |
| Deep schema rejected | Medium | §9 flat-schema-with-refs strategy for the consumer |
| Extraction quality below usable | Medium | Out of scope here — the consumer spec owns mandatory human review before anything touches `MenuItem` |
| Costs exceed the estimate | Low | Router's existing session budget guard already caps spend; pricing default is Flash-Lite, never zero |
| Vision job silently downgraded to text | Low | §6.3 guard on both call sites plus tests 9 and 10 |

---

## 14. Open question for the reviewer

`OpenAICompatibleProvider` may point at Ollama in local dev, where `generate()`
has effectively zero cost, and at a paid host in production. That is pre-existing
and unchanged by this slice, but it means "fallback is cheap" is not universally
true. Called out only because §8's no-fallback decision is argued partly on cost
asymmetry; the decision also stands on correctness grounds alone.
