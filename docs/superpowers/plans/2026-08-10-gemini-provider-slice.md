# Gemini Provider Slice Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a working `GeminiProvider` to the brain's `LLMRouter`, with enough vision support (images + PDFs) and structured output that photo→menu extraction can be built on it.

**Architecture:** One new provider file implementing the existing `LLMProvider` ABC, plus two optional kwargs (`attachments`, `response_schema`) threaded through the ABC and the router. A new `vision_extraction` task-routing key isolates all new traffic — no existing route moves. Gemini gets no fallback provider by design.

**Tech Stack:** Python 3.10+, `google-genai` SDK, `tenacity` retries, `structlog`, pytest (`asyncio_mode = auto`).

**Spec:** `docs/superpowers/specs/2026-08-10-gemini-provider-slice-design.md`

## Global Constraints

- **Do not reroute any existing `TASK_ROUTING` entry.** Only the new `vision_extraction` key may point at `gemini`. Task 6 carries a regression test for this.
- **Do not touch** `src/ingest/enrich_vibe.py`, `server/src/services/claudeClient.js`, or any LangChain / `BaseChatModel` code. All out of scope.
- **Keep `google-generativeai` in `requirements.txt`.** It is the legacy package, still used by `enrich_vibe.py:941`, and occupies a different import namespace (`google.generativeai` vs `google.genai`).
- **No network in the default test suite.** Every unit test injects a stub client. The one live test is skipped unless `RUN_GEMINI_LIVE=1`.
- Default model string: `gemini-3.5-flash-lite`. Overridable via `GEMINI_DEFAULT_MODEL`.
- Inline size guard constant: `12 * 1024 * 1024`, measured on **raw** attachment bytes. The SDK base64-encodes inline data (~4/3 inflation) against a 20MB wire cap, so 12MB raw ≈ 16MB encoded and leaves headroom for the prompt.
- **The call is `client.aio.models.generate_content(model=, contents=, config=)`.** Settled by Task 1 against the installed SDK (`google-genai==2.17.0`) — see `.superpowers/sdd/2026-08-10-gemini-provider-slice/task-1-report.md`. Do **not** use `client.aio.interactions.create`; it exists but is an untyped `**body` passthrough to an undocumented next-gen surface.
- Retryable HTTP codes: `{408, 429, 500, 502, 503, 504}`.
- Gemini pricing (USD per 1M tokens): `gemini-3.5-flash-lite` = 0.30 in / 2.50 out; `gemini-3.6-flash` = 1.50 / 7.50; `gemini-2.5-flash-lite` = 0.10 / 0.40.
- Provider default pricing for `gemini` must be **non-zero** (0.30 / 2.50). A zero default would hide runaway spend from the router's session budget guard.
- Work happens in the `super-admin-rework` worktree at `/Users/dashdub/Documents/SaaS/super-admin-rework`, on branch `super-admin-rework`. Never push to `origin/main`.

---

### Task 1: Virtualenv, SDK install, and API-surface verification

The spec has two facts that could not be settled from documentation, and one that
must be confirmed against the installed version. This task settles all three
before any provider code is written. **Its output determines the code in Tasks 4
and 5.**

There is currently **no brain virtualenv** in this worktree or the main checkout
— only a stale `.venv.bak`. Create one.

**Files:**
- Modify: `sling-agentic-module/requirements.txt`
- Create: `sling-agentic-module/.venv/` (git-ignored; not committed)

**Interfaces:**
- Produces: a recorded decision on the async call surface and its kwarg names, consumed by Tasks 4 and 5.

- [ ] **Step 1: Create the virtualenv and install**

```bash
cd /Users/dashdub/Documents/SaaS/super-admin-rework/sling-agentic-module
python3 -m venv .venv
.venv/bin/pip install -q -U pip
.venv/bin/pip install -q -U google-genai
.venv/bin/pip install -q tenacity structlog pytest pytest-asyncio
```

Confirm `.venv` is git-ignored: `git check-ignore -q .venv && echo IGNORED`.
If it is not ignored, add `.venv/` to `sling-agentic-module/.gitignore` and
include that change in this task's commit.

- [ ] **Step 2: Verify the async surface**

```bash
.venv/bin/python - <<'PY'
from google import genai
import inspect
c = genai.Client(api_key="not-a-real-key")
print("has aio.interactions:", hasattr(c.aio, "interactions"))
print("has aio.models.generate_content:", hasattr(getattr(c.aio, "models", None), "generate_content"))
target = None
if hasattr(c.aio, "interactions"):
    target = c.aio.interactions.create
elif hasattr(c.aio, "models"):
    target = c.aio.models.generate_content
print("SIGNATURE:", inspect.signature(target))
PY
```

Record the printed signature verbatim in your report file. Specifically extract
the exact kwarg names for: **system instruction**, **max output tokens**,
**temperature**, and **response format/schema**.

- [ ] **Step 3: Verify the model ID is live**

```bash
.venv/bin/python - <<'PY'
import os
from google import genai
c = genai.Client(api_key=os.environ["GEMINI_API_KEY"])
names = [m.name for m in c.models.list()]
print("flash-lite present:", any("3.5-flash-lite" in n for n in names))
for n in names[:40]:
    print(" ", n)
PY
```

Run with the key from `sling-agentic-module/.env`. If `gemini-3.5-flash-lite`
is absent, record the closest available Flash-Lite ID — Tasks 4–5 use it instead,
and the plan's Global Constraints value is superseded by what you record.

- [ ] **Step 4: Pin the dependency**

Add to `sling-agentic-module/requirements.txt`, directly beneath the existing
`google-generativeai>=0.7` block (keep that line):

```
# Gemini via the current SDK — used by src/llm/gemini_provider.py.
# Distinct namespace from google-generativeai above (google.genai vs
# google.generativeai), so the two coexist. See the 2026-08-10 provider spec.
google-genai>=1.0
```

- [ ] **Step 5: Report and commit**

Write the recorded signature, the chosen call surface, the exact kwarg names, and
the confirmed model ID into your report file. These are the inputs to Task 4.

```bash
git add sling-agentic-module/requirements.txt
git commit -m "chore(brain): pin google-genai for the Gemini provider"
```

---

### Task 2: `Attachment`, ABC extension, and Gemini pricing

**Files:**
- Modify: `sling-agentic-module/src/llm/base.py`
- Test: `sling-agentic-module/tests/test_llm_base_contract.py`

**Interfaces:**
- Produces: `Attachment` dataclass; `LLMProvider.supports_vision` property; `attachments` / `response_schema` kwargs on the abstract `generate`; `"gemini"` entries in `PROVIDER_PRICING` and `PROVIDER_DEFAULT_PRICING`. Consumed by every later task.

- [ ] **Step 1: Write the failing test**

Create `sling-agentic-module/tests/test_llm_base_contract.py`:

```python
"""Contract tests for the LLMProvider base abstractions."""

from __future__ import annotations

import dataclasses

import pytest

from src.llm.base import Attachment, LLMProvider, LLMResponse, compute_cost


class _Dummy(LLMProvider):
    """Minimal concrete provider used to probe ABC defaults."""

    async def generate(self, system, user_msg, **kwargs) -> LLMResponse:
        raise NotImplementedError

    def provider_name(self) -> str:
        return "dummy"

    async def close(self) -> None:
        pass


def test_attachment_carries_bytes_mime_and_optional_filename():
    att = Attachment(data=b"\x89PNG", mime_type="image/png")
    assert att.data == b"\x89PNG"
    assert att.mime_type == "image/png"
    assert att.filename is None


def test_attachment_is_frozen():
    att = Attachment(data=b"x", mime_type="image/png")
    with pytest.raises(dataclasses.FrozenInstanceError):
        att.mime_type = "image/jpeg"


def test_supports_vision_defaults_to_false():
    assert _Dummy().supports_vision is False


def test_gemini_flash_lite_pricing():
    # 1M input at $0.30 + 1M output at $2.50
    assert compute_cost("gemini", "gemini-3.5-flash-lite", 1_000_000, 1_000_000) == pytest.approx(2.80)


def test_gemini_flash_pricing():
    assert compute_cost("gemini", "gemini-3.6-flash", 1_000_000, 0) == pytest.approx(1.50)


def test_unknown_gemini_model_costs_flash_lite_rates_never_zero():
    """A zero default would hide runaway spend from the router's budget guard."""
    cost = compute_cost("gemini", "gemini-model-that-does-not-exist", 1_000_000, 0)
    assert cost == pytest.approx(0.30)
    assert cost > 0
```

- [ ] **Step 2: Run it to make sure it fails**

```bash
cd sling-agentic-module && .venv/bin/python -m pytest tests/test_llm_base_contract.py -q
```
Expected: FAIL — `ImportError: cannot import name 'Attachment' from 'src.llm.base'`.

- [ ] **Step 3: Implement**

In `src/llm/base.py`, add the dataclass directly above `LLMResponse`:

```python
@dataclass(frozen=True)
class Attachment:
    """A binary input (image or PDF) attached to an LLM call.

    Provider-neutral on purpose: callers hand over raw bytes and the provider
    owns any encoding its API requires.
    """

    data: bytes
    mime_type: str                 # e.g. "image/jpeg", "application/pdf"
    filename: str | None = None    # diagnostics only; never sent to the API
```

Add the property and the two kwargs to `LLMProvider`:

```python
class LLMProvider(ABC):
    """Abstract base class for LLM providers. ..."""

    @property
    def supports_vision(self) -> bool:
        """True if this provider's generate() accepts `attachments`.

        Answers the narrow question "does THIS implementation take attachments",
        not "is the vendor's API capable of vision".
        """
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
    ) -> LLMResponse:
        """Generate a completion. Implementations handle retries internally."""
```

Add the pricing rows to `PROVIDER_PRICING`:

```python
    # Google Gemini (via google-genai)
    "gemini": {
        "gemini-3.5-flash-lite": {"input": 0.30, "output": 2.50},
        "gemini-3.6-flash": {"input": 1.50, "output": 7.50},
        "gemini-2.5-flash-lite": {"input": 0.10, "output": 0.40},
    },
```

And extend `PROVIDER_DEFAULT_PRICING`:

```python
PROVIDER_DEFAULT_PRICING: dict[str, dict[str, float]] = {
    "anthropic": {"input": 3.0, "output": 15.0},
    "openai_compatible": {"input": 0.0, "output": 0.0},
    # Non-zero on purpose: an unlisted Gemini model must still cost something,
    # or runaway spend becomes invisible to the router's session budget guard.
    "gemini": {"input": 0.30, "output": 2.50},
}
```

- [ ] **Step 4: Run the tests**

```bash
cd sling-agentic-module && .venv/bin/python -m pytest tests/test_llm_base_contract.py -q
```
Expected: PASS (6 tests).

- [ ] **Step 5: Commit**

```bash
git add sling-agentic-module/src/llm/base.py sling-agentic-module/tests/test_llm_base_contract.py
git commit -m "feat(brain): add Attachment, supports_vision, and Gemini pricing to the LLM base contract"
```

---

### Task 3: Existing providers reject the new kwargs

The ABC now advertises two kwargs the other two providers cannot honour. Python
does not enforce abstract signatures, so without this task the router would call
`AnthropicProvider.generate(..., attachments=[...])` and get a `TypeError` at
runtime. Worse, a signature that silently accepts and ignores attachments would
send a text-only prompt and return confident nonsense.

**Files:**
- Modify: `sling-agentic-module/src/llm/anthropic_provider.py`
- Modify: `sling-agentic-module/src/llm/openai_compatible_provider.py`
- Test: `sling-agentic-module/tests/test_provider_kwarg_rejection.py`

**Interfaces:**
- Consumes: `Attachment` from Task 2.
- Produces: both providers accept the kwargs and raise `NotImplementedError` on non-`None` values.

- [ ] **Step 1: Write the failing test**

Create `sling-agentic-module/tests/test_provider_kwarg_rejection.py`:

```python
"""Non-vision providers must reject attachments loudly, never ignore them."""

from __future__ import annotations

import pytest

from src.llm.anthropic_provider import AnthropicProvider
from src.llm.base import Attachment
from src.llm.openai_compatible_provider import OpenAICompatibleProvider

PNG = Attachment(data=b"\x89PNG", mime_type="image/png")


def _anthropic():
    # Constructing the SDK client makes no network call.
    return AnthropicProvider(api_key="test-key-not-used")


def _openai_compat():
    return OpenAICompatibleProvider(api_base="http://localhost:11434/v1")


async def test_anthropic_rejects_attachments():
    with pytest.raises(NotImplementedError, match="attachments"):
        await _anthropic().generate("sys", "user", attachments=[PNG])


async def test_anthropic_rejects_response_schema():
    with pytest.raises(NotImplementedError, match="response_schema"):
        await _anthropic().generate("sys", "user", response_schema={"type": "object"})


async def test_openai_compatible_rejects_attachments():
    with pytest.raises(NotImplementedError, match="attachments"):
        await _openai_compat().generate("sys", "user", attachments=[PNG])


async def test_openai_compatible_rejects_response_schema():
    with pytest.raises(NotImplementedError, match="response_schema"):
        await _openai_compat().generate("sys", "user", response_schema={"type": "object"})


def test_neither_claims_vision_support():
    assert _anthropic().supports_vision is False
    assert _openai_compat().supports_vision is False
```

- [ ] **Step 2: Run it to make sure it fails**

```bash
cd sling-agentic-module && .venv/bin/python -m pytest tests/test_provider_kwarg_rejection.py -q
```
Expected: FAIL — `TypeError: generate() got an unexpected keyword argument 'attachments'`.

- [ ] **Step 3: Implement**

In **both** `anthropic_provider.py` and `openai_compatible_provider.py`, extend
the `generate` signature and add the guard as the first statements in the body.
Import `Attachment` from `src.llm.base` alongside the existing imports.

For `anthropic_provider.py`:

```python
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
    ) -> LLMResponse:
        if attachments:
            raise NotImplementedError(
                "AnthropicProvider does not accept attachments. Route vision work "
                "to a provider whose supports_vision is True."
            )
        if response_schema is not None:
            raise NotImplementedError(
                "AnthropicProvider does not implement response_schema."
            )

        resolved_model = model or self._default_model
        # ... rest of the existing body unchanged
```

Apply the identical change to `OpenAICompatibleProvider.generate`, swapping the
class name in both messages to `OpenAICompatibleProvider`. Leave the rest of both
method bodies untouched.

- [ ] **Step 4: Run the tests**

```bash
cd sling-agentic-module && .venv/bin/python -m pytest tests/test_provider_kwarg_rejection.py -q
```
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add sling-agentic-module/src/llm/anthropic_provider.py \
        sling-agentic-module/src/llm/openai_compatible_provider.py \
        sling-agentic-module/tests/test_provider_kwarg_rejection.py
git commit -m "feat(brain): non-vision providers reject attachments instead of ignoring them"
```

---

### Task 4: `GeminiProvider` core — text-only generate

**Files:**
- Create: `sling-agentic-module/src/llm/gemini_provider.py`
- Test: `sling-agentic-module/tests/test_gemini_provider.py`

**Interfaces:**
- Consumes: `Attachment`, `LLMProvider`, `LLMResponse`, `compute_cost` from Task 2; the verified call surface and kwarg names from Task 1.
- Produces: `GeminiProvider(api_key=None, default_model=None, client=None)`. The `client` kwarg exists purely so tests inject a stub — production always passes `None`.

> **Task 1 settled the API surface against the installed SDK
> (`google-genai==2.17.0`). The code below reflects what it found — it is no
> longer assumed.** Summary, with the earlier documentation-derived guesses that
> it *replaced*:
>
> | Concern | What the docs implied | **What the SDK actually does** |
> |---|---|---|
> | Call | `client.aio.interactions.create` | **`client.aio.models.generate_content`** |
> | Prompt+media arg | `input=[{...dicts...}]` | **`contents=[types.Part, ...]`** |
> | System / tokens / temp | top-level kwargs | **fields on `types.GenerateContentConfig`** |
> | Structured output | `response_format={...}` | **`response_mime_type` + `response_schema`** |
> | Text out | `interaction.output_text` | **`response.text`** |
> | Usage | `usage.total_input_tokens` | **`usage_metadata.prompt_token_count` / `.candidates_token_count`** |
> | Image bytes | caller base64-encodes | **`types.Part.from_bytes` takes RAW bytes** |
>
> `interactions.create` does exist, but it is an untyped `**body: Any` passthrough
> into a private `_gaos` module with no named parameters. Do not use it.
> `response_schema` accepts a plain `dict`, so JSON Schema passes straight through.

- [ ] **Step 1: Write the failing test**

Create `sling-agentic-module/tests/test_gemini_provider.py`:

```python
"""Unit tests for GeminiProvider. No network: the client is always a stub."""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from src.llm.base import Attachment
from src.llm.gemini_provider import GeminiProvider


class StubUsage:
    """Mirrors google.genai types.GenerateContentResponseUsageMetadata."""

    def __init__(self, tin=100, tout=50):
        self.prompt_token_count = tin
        self.candidates_token_count = tout
        # Real responses carry these too. They must NOT be billed.
        self.thoughts_token_count = 999
        self.cached_content_token_count = 777
        self.tool_use_prompt_token_count = 555
        self.total_token_count = tin + tout


class StubResponse:
    """Mirrors google.genai types.GenerateContentResponse."""

    def __init__(self, text="hello", usage=None):
        self.text = text
        self.usage_metadata = usage or StubUsage()


class StubClient:
    """Records calls so tests can assert on the payload without a network."""

    def __init__(self, response=None, raises=None):
        self.calls: list[dict] = []
        self._response = response or StubResponse()
        self._raises = raises
        self.aio = SimpleNamespace(
            models=SimpleNamespace(generate_content=self._generate_content)
        )

    async def _generate_content(self, **kwargs):
        self.calls.append(kwargs)
        if self._raises is not None:
            raise self._raises
        return self._response


def _provider(client=None, **kw):
    return GeminiProvider(client=client or StubClient(), **kw)


def test_provider_name_and_vision_flag():
    p = _provider()
    assert p.provider_name() == "gemini"
    assert p.supports_vision is True


async def test_text_only_generate_maps_response_fields():
    client = StubClient(StubResponse(text="  extracted  ", usage=StubUsage(1000, 500)))
    resp = await _provider(client).generate("sys", "user msg")

    assert resp.text == "extracted"          # stripped
    assert resp.provider == "gemini"
    assert resp.tokens_in == 1000
    assert resp.tokens_out == 500
    assert resp.latency_ms >= 0


async def test_thought_and_cached_tokens_do_not_leak_into_billed_counts():
    """prompt_token_count / candidates_token_count are the billed figures."""
    client = StubClient(StubResponse(usage=StubUsage(100, 50)))
    resp = await _provider(client).generate("sys", "user")

    assert resp.tokens_in == 100
    assert resp.tokens_out == 50


async def test_none_token_counts_are_treated_as_zero():
    """The SDK leaves these unset on some responses; cost arithmetic must hold."""
    usage = StubUsage()
    usage.prompt_token_count = None
    usage.candidates_token_count = None
    resp = await _provider(StubClient(StubResponse(usage=usage))).generate("s", "u")

    assert resp.tokens_in == 0
    assert resp.tokens_out == 0
    assert resp.cost_usd == 0.0


async def test_cost_uses_the_gemini_pricing_table():
    client = StubClient(StubResponse(usage=StubUsage(1_000_000, 1_000_000)))
    resp = await _provider(client, default_model="gemini-3.5-flash-lite").generate("s", "u")

    assert resp.cost_usd == pytest.approx(2.80)   # 0.30 in + 2.50 out


async def test_user_message_becomes_the_first_content_part():
    client = StubClient()
    await _provider(client).generate("sys", "what is this")

    contents = client.calls[0]["contents"]
    assert contents[0].text == "what is this"


async def test_system_prompt_and_sampling_live_on_the_config():
    client = StubClient()
    await _provider(client).generate("be terse", "u", max_tokens=321, temperature=0.7)

    cfg = client.calls[0]["config"]
    assert cfg.system_instruction == "be terse"
    assert cfg.max_output_tokens == 321
    assert cfg.temperature == pytest.approx(0.7)


async def test_model_override_is_honoured():
    client = StubClient()
    await _provider(client).generate("s", "u", model="gemini-3.6-flash")
    assert client.calls[0]["model"] == "gemini-3.6-flash"


def test_missing_api_key_raises_when_no_client_injected(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    with pytest.raises(ValueError, match="GEMINI_API_KEY"):
        GeminiProvider()
```

- [ ] **Step 2: Run it to make sure it fails**

```bash
cd sling-agentic-module && .venv/bin/python -m pytest tests/test_gemini_provider.py -q
```
Expected: FAIL — `ModuleNotFoundError: No module named 'src.llm.gemini_provider'`.

- [ ] **Step 3: Implement**

Create `sling-agentic-module/src/llm/gemini_provider.py`:

```python
"""Google Gemini provider.

Wraps the google-genai SDK into the LLMProvider interface so Gemini runs under
the router's circuit breaker, session budget, and cost tracking rather than
beside them.

This is the only provider that accepts `attachments` (images / PDFs) and
`response_schema` (Gemini structured output).

Dependencies:
    pip install google-genai tenacity structlog
"""

from __future__ import annotations

import os
import time

import structlog
from google import genai
from google.genai import errors, types
from tenacity import retry, retry_if_exception, stop_after_attempt, wait_exponential

from src.llm.base import Attachment, LLMProvider, LLMResponse, compute_cost

log = structlog.get_logger()

_DEFAULT_MODEL = os.getenv("GEMINI_DEFAULT_MODEL", "gemini-3.5-flash-lite")

# Gemini caps a fully-inline request at 20MB on the wire. The SDK base64-encodes
# inline bytes (~4/3 inflation), so budget RAW bytes: 12MB raw is ~16MB encoded,
# leaving headroom for the prompt and system instruction.
_MAX_INLINE_BYTES = 12 * 1024 * 1024

# The SDK exposes errors.APIError with a .code but no documented per-status
# subclasses, so retry keys on the code rather than the exception class.
_RETRYABLE_CODES = frozenset({408, 429, 500, 502, 503, 504})


def _is_retryable(exc: BaseException) -> bool:
    return isinstance(exc, errors.APIError) and getattr(exc, "code", None) in _RETRYABLE_CODES


class GeminiProvider(LLMProvider):
    """Gemini provider with retries, cost tracking, and vision input."""

    def __init__(
        self,
        api_key: str | None = None,
        default_model: str | None = None,
        client=None,
    ):
        # `client` is injected by tests only; production passes None.
        resolved_key = api_key or os.getenv("GEMINI_API_KEY")
        if client is None and not resolved_key:
            raise ValueError(
                "Gemini API key not found. Set the GEMINI_API_KEY environment "
                "variable or pass api_key= to the constructor."
            )
        self._client = client if client is not None else genai.Client(api_key=resolved_key)
        self._default_model = default_model or _DEFAULT_MODEL

    def provider_name(self) -> str:
        return "gemini"

    @property
    def supports_vision(self) -> bool:
        return True

    @retry(
        retry=retry_if_exception(_is_retryable),
        wait=wait_exponential(multiplier=1, min=2, max=60),
        stop=stop_after_attempt(4),
        reraise=True,
    )
    async def _call(self, **kwargs):
        return await self._client.aio.models.generate_content(**kwargs)

    def _build_contents(self, user_msg: str, attachments: list[Attachment] | None) -> list:
        """Assemble the multimodal contents list, text part first.

        Part.from_bytes takes RAW bytes — the SDK base64-encodes at serialization,
        so do not pre-encode here. Raises before any network call if oversize.
        """
        parts = [types.Part(text=user_msg)]
        raw_total = 0

        for att in attachments or []:
            raw_total += len(att.data)
            parts.append(types.Part.from_bytes(data=att.data, mime_type=att.mime_type))

        if raw_total > _MAX_INLINE_BYTES:
            raise ValueError(
                f"Inline attachments total {raw_total} raw bytes, over the "
                f"{_MAX_INLINE_BYTES} byte budget (the wire payload is ~4/3 this "
                f"size after base64). Use the Files API for inputs this large."
            )
        return parts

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
    ) -> LLMResponse:
        resolved_model = model or self._default_model

        # Built first so an oversize payload raises before any network call.
        contents = self._build_contents(user_msg, attachments)

        config_kwargs: dict = {
            "system_instruction": system,
            "max_output_tokens": max_tokens,
            "temperature": temperature,
        }
        if response_schema is not None:
            # response_schema accepts a plain dict, so JSON Schema passes through.
            config_kwargs["response_mime_type"] = "application/json"
            config_kwargs["response_schema"] = response_schema

        start = time.monotonic()
        response = await self._call(
            model=resolved_model,
            contents=contents,
            config=types.GenerateContentConfig(**config_kwargs),
        )
        latency_ms = int((time.monotonic() - start) * 1000)

        # prompt_token_count / candidates_token_count are the BILLED figures.
        # usage_metadata also carries thoughts/cached/tool-use counts — billing
        # those would inflate every cost report and exhaust the session budget.
        # Either count can be None on some responses, hence the `or 0`.
        usage = response.usage_metadata
        tokens_in = int(getattr(usage, "prompt_token_count", 0) or 0)
        tokens_out = int(getattr(usage, "candidates_token_count", 0) or 0)
        cost = compute_cost("gemini", resolved_model, tokens_in, tokens_out)

        log.debug(
            "gemini_generate",
            model=resolved_model,
            attachments=len(attachments or []),
            structured=response_schema is not None,
            tokens_in=tokens_in,
            tokens_out=tokens_out,
            latency_ms=latency_ms,
            cost_usd=round(cost, 6),
        )

        return LLMResponse(
            text=(response.text or "").strip(),
            model=resolved_model,
            provider="gemini",
            tokens_in=tokens_in,
            tokens_out=tokens_out,
            latency_ms=latency_ms,
            cost_usd=cost,
        )

    async def close(self) -> None:
        close = getattr(self._client, "aclose", None) or getattr(self._client, "close", None)
        if close is None:
            return
        try:
            result = close()
            if hasattr(result, "__await__"):
                await result
        except Exception:
            pass
```

- [ ] **Step 4: Run the tests**

```bash
cd sling-agentic-module && .venv/bin/python -m pytest tests/test_gemini_provider.py -q
```
Expected: PASS (9 tests).

- [ ] **Step 5: Commit**

```bash
git add sling-agentic-module/src/llm/gemini_provider.py \
        sling-agentic-module/tests/test_gemini_provider.py
git commit -m "feat(brain): add GeminiProvider with cost tracking and retries"
```

---

### Task 5: Vision input, structured output, size guard, retry predicate

Task 4 built the plumbing; this task proves the parts that make it a *vision*
provider. All tests extend the same file and reuse Task 4's stubs.

**Files:**
- Modify: `sling-agentic-module/tests/test_gemini_provider.py` (append)
- Modify: `sling-agentic-module/src/llm/gemini_provider.py` (only if a test exposes a defect)

**Interfaces:**
- Consumes: everything from Task 4.
- Produces: verified attachment encoding, `response_format` shape, size-guard behaviour, and retry classification.

- [ ] **Step 1: Write the failing tests**

Append to `sling-agentic-module/tests/test_gemini_provider.py`:

```python
# --- Vision, structured output, guards ---------------------------------------

from google.genai import errors  # noqa: E402

from src.llm.gemini_provider import _MAX_INLINE_BYTES, _is_retryable  # noqa: E402


def _api_error(code: int) -> errors.APIError:
    """errors.APIError(code: int, response_json: Any) — signature confirmed in Task 1."""
    return errors.APIError(code, {"error": {"message": "boom", "status": "ERROR"}})


async def test_attachment_becomes_an_inline_data_part_with_raw_bytes():
    client = StubClient()
    raw = b"\x89PNG\r\n\x1a\n-fake-bytes"
    await _provider(client).generate(
        "sys", "read this", attachments=[Attachment(data=raw, mime_type="image/png")]
    )

    contents = client.calls[0]["contents"]
    assert len(contents) == 2
    assert contents[0].text == "read this"
    # Part.from_bytes stores RAW bytes; the SDK encodes at serialization time.
    assert contents[1].inline_data.data == raw
    assert contents[1].inline_data.mime_type == "image/png"


async def test_pdf_attachment_keeps_its_mime_type():
    client = StubClient()
    await _provider(client).generate(
        "sys", "read", attachments=[Attachment(data=b"%PDF-1.4", mime_type="application/pdf")]
    )
    assert client.calls[0]["contents"][1].inline_data.mime_type == "application/pdf"


async def test_multiple_attachments_preserve_order_after_the_text_part():
    client = StubClient()
    atts = [
        Attachment(data=b"one", mime_type="image/jpeg"),
        Attachment(data=b"two", mime_type="image/jpeg"),
        Attachment(data=b"three", mime_type="image/jpeg"),
    ]
    await _provider(client).generate("sys", "u", attachments=atts)

    contents = client.calls[0]["contents"]
    assert [p.inline_data.data for p in contents[1:]] == [b"one", b"two", b"three"]


async def test_response_schema_sets_json_mime_type_and_schema():
    client = StubClient()
    schema = {"type": "object", "properties": {"name": {"type": "string"}}}
    await _provider(client).generate("sys", "u", response_schema=schema)

    cfg = client.calls[0]["config"]
    assert cfg.response_mime_type == "application/json"
    assert cfg.response_schema == schema


async def test_no_json_mime_type_when_schema_is_omitted():
    client = StubClient()
    await _provider(client).generate("sys", "u")

    cfg = client.calls[0]["config"]
    assert cfg.response_mime_type is None
    assert cfg.response_schema is None


async def test_oversize_attachments_raise_before_any_api_call():
    client = StubClient()
    huge = Attachment(data=b"\x00" * (_MAX_INLINE_BYTES + 1), mime_type="image/jpeg")

    with pytest.raises(ValueError, match="Files API"):
        await _provider(client).generate("sys", "u", attachments=[huge])

    assert client.calls == []          # nothing was sent


async def test_model_override_also_changes_the_pricing_row():
    """A call-time override must be costed at the OVERRIDDEN model's rate.

    Added after the Task 4 review flagged that nothing pinned this: a provider
    that resolved the model for the request but costed it against the default
    would misreport spend silently, and the session budget guard would drift.
    """
    client = StubClient(StubResponse(usage=StubUsage(1_000_000, 0)))
    resp = await _provider(client, default_model="gemini-3.5-flash-lite").generate(
        "s", "u", model="gemini-3.6-flash"
    )

    assert resp.model == "gemini-3.6-flash"
    assert resp.cost_usd == pytest.approx(1.50)   # flash input rate, not flash-lite's 0.30


def test_retry_predicate_classifies_by_status_code():
    assert _is_retryable(_api_error(429)) is True
    assert _is_retryable(_api_error(503)) is True
    assert _is_retryable(_api_error(400)) is False
    assert _is_retryable(ValueError("unrelated")) is False
```

> `errors.APIError`'s constructor is undocumented but was introspected in Task 1:
> `(self, code: int, response_json: Any, response=None)`. It sets `.code` from the
> first positional argument, which is what `_is_retryable` reads. The helper above
> uses that signature directly — no stub class needed.

- [ ] **Step 2: Run to verify failures**

```bash
cd sling-agentic-module && .venv/bin/python -m pytest tests/test_gemini_provider.py -q
```
Expected: the eight new tests fail on import (`_MAX_INLINE_BYTES` / `_is_retryable`
are importable, so most should actually pass if Task 4 was implemented correctly).
**Any that fail reveal a real defect in Task 4's implementation — fix
`gemini_provider.py`, not the test.**

- [ ] **Step 3: Fix any implementation defects the tests expose**

Do not weaken an assertion to make it pass. If `test_oversize_attachments_raise_before_any_api_call`
fails because the guard runs after the call is issued, move the guard.

- [ ] **Step 4: Run the full file**

```bash
cd sling-agentic-module && .venv/bin/python -m pytest tests/test_gemini_provider.py -q
```
Expected: PASS (17 tests).

- [ ] **Step 5: Commit**

```bash
git add sling-agentic-module/src/llm/gemini_provider.py \
        sling-agentic-module/tests/test_gemini_provider.py
git commit -m "test(brain): cover Gemini vision input, structured output, and size guard"
```

---

### Task 6: Register the provider and add the `vision_extraction` route

**Files:**
- Modify: `sling-agentic-module/src/llm/router.py`
- Test: `sling-agentic-module/tests/test_router_vision.py`

**Interfaces:**
- Consumes: `GeminiProvider` from Task 4.
- Produces: `"gemini"` in `LLMRouter._providers` when `GEMINI_API_KEY` is set; `TASK_ROUTING["vision_extraction"] == "gemini"`; `_FALLBACK_ORDER["gemini"] is None`.

- [ ] **Step 1: Write the failing test**

Create `sling-agentic-module/tests/test_router_vision.py`:

```python
"""Router-level guarantees for the Gemini slice."""

from __future__ import annotations

import pytest

from src.llm.router import TASK_ROUTING, _FALLBACK_ORDER, LLMRouter


# The routing table as it stood before this slice. Any change here is a
# production behaviour change and must be deliberate.
_PRE_EXISTING_ROUTES = {
    "summarization": "openai_compatible",
    "classification": "openai_compatible",
    "extraction": "openai_compatible",
    "generation": "anthropic",
    "analysis": "anthropic",
    "code_generation": "anthropic",
    "rewriting": "openai_compatible",
    "conversation": "openai_compatible",
}


def test_vision_extraction_routes_to_gemini():
    assert TASK_ROUTING["vision_extraction"] == "gemini"


@pytest.mark.parametrize("task,provider", sorted(_PRE_EXISTING_ROUTES.items()))
def test_no_pre_existing_route_was_changed(task, provider):
    """Regression guard on the no-reroute promise. Nothing already in
    production may change provider as a side effect of adding Gemini."""
    assert TASK_ROUTING[task] == provider


def test_gemini_has_no_fallback_provider():
    """A silent fallback to a ~100x pricier provider defeats the purpose."""
    assert _FALLBACK_ORDER.get("gemini") is None


def test_gemini_registers_when_key_is_present(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "test-key")
    router = LLMRouter()
    assert "gemini" in router.available_providers


def test_gemini_absent_when_key_is_missing(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    router = LLMRouter()
    assert "gemini" not in router.available_providers
```

> If `_PRE_EXISTING_ROUTES` above does not match the current contents of
> `TASK_ROUTING` exactly, **stop and report it** — do not edit the constant to
> match. A mismatch means either the table drifted or this plan is stale, and
> both are the coordinator's call.

- [ ] **Step 2: Run it to make sure it fails**

```bash
cd sling-agentic-module && .venv/bin/python -m pytest tests/test_router_vision.py -q
```
Expected: FAIL — `KeyError: 'vision_extraction'`.

- [ ] **Step 3: Implement**

In `src/llm/router.py`, add one entry to the end of `TASK_ROUTING`, leaving every
existing line untouched:

```python
    # Vision extraction (images / PDFs -> structured JSON). Gemini-only: it is
    # the sole provider whose supports_vision is True. Deliberately a NEW key
    # rather than rerouting "extraction", so no existing traffic changes path.
    "vision_extraction": "gemini",
```

Add the explicit no-fallback entry to `_FALLBACK_ORDER`:

```python
    # No fallback by design. Vision extraction is async, human-reviewed, and
    # retryable; falling back to a ~100x pricier provider is worse than failing.
    "gemini": None,
```

Register the provider in `_init_providers`, following the existing env-gated
pattern and placed after the Anthropic block:

```python
        # Google Gemini (vision extraction; first slice of the Gemini migration)
        if os.getenv("GEMINI_API_KEY"):
            from src.llm.gemini_provider import GeminiProvider
            try:
                self._providers["gemini"] = GeminiProvider()
            except Exception as e:
                log.warning("gemini_provider_init_failed", error=str(e))
```

- [ ] **Step 4: Run the tests**

```bash
cd sling-agentic-module && .venv/bin/python -m pytest tests/test_router_vision.py -q
```
Expected: PASS (12 tests — 8 parametrized plus 4).

- [ ] **Step 5: Commit**

```bash
git add sling-agentic-module/src/llm/router.py sling-agentic-module/tests/test_router_vision.py
git commit -m "feat(brain): register Gemini and add the vision_extraction route"
```

---

### Task 7: Thread the new kwargs through the router and guard both call sites

`LLMRouter.generate` calls `provider.generate(...)` in **two** places — the
primary attempt and the fallback-on-failure attempt. Both must forward the new
kwargs, and both must refuse to hand attachments to a provider that cannot take
them.

**Files:**
- Modify: `sling-agentic-module/src/llm/router.py`
- Test: `sling-agentic-module/tests/test_router_vision.py` (append)

**Interfaces:**
- Consumes: `supports_vision` from Task 2; registration from Task 6.
- Produces: `LLMRouter.generate(..., attachments=None, response_schema=None)`.

- [ ] **Step 1: Write the failing tests**

Append to `sling-agentic-module/tests/test_router_vision.py`:

```python
# --- Kwarg threading and the vision guard ------------------------------------

from src.llm.base import Attachment, LLMProvider, LLMResponse  # noqa: E402

PNG = Attachment(data=b"\x89PNG", mime_type="image/png")


class _FakeProvider(LLMProvider):
    def __init__(self, name, vision=False, fail=False):
        self._name = name
        self._vision = vision
        self._fail = fail
        self.calls: list[dict] = []

    def provider_name(self):
        return self._name

    @property
    def supports_vision(self):
        return self._vision

    async def generate(self, system, user_msg, *, max_tokens=1024, model=None,
                       temperature=0.3, attachments=None, response_schema=None):
        self.calls.append({"attachments": attachments, "response_schema": response_schema})
        if self._fail:
            raise RuntimeError(f"{self._name} is down")
        return LLMResponse(
            text="ok", model="m", provider=self._name,
            tokens_in=1, tokens_out=1, latency_ms=1, cost_usd=0.0,
        )

    async def close(self):
        pass


def _router_with(providers: dict) -> LLMRouter:
    router = LLMRouter.__new__(LLMRouter)      # bypass _init_providers / env
    from src.llm.base import LLMCostTracker
    router._providers = providers
    router._cost_tracker = LLMCostTracker()
    router._session_budget_usd = 100.0
    return router


async def test_attachments_and_schema_reach_the_provider():
    gem = _FakeProvider("gemini", vision=True)
    router = _router_with({"gemini": gem})

    await router.generate(
        "vision_extraction", "sys", "user",
        attachments=[PNG], response_schema={"type": "object"},
    )

    assert gem.calls[0]["attachments"] == [PNG]
    assert gem.calls[0]["response_schema"] == {"type": "object"}


async def test_router_refuses_attachments_for_a_non_vision_provider():
    text_only = _FakeProvider("openai_compatible", vision=False)
    router = _router_with({"openai_compatible": text_only})

    with pytest.raises(RuntimeError, match="cannot accept attachments"):
        await router.generate("extraction", "sys", "user", attachments=[PNG])

    assert text_only.calls == []      # never called


async def test_router_does_not_fall_back_to_a_non_vision_provider(monkeypatch):
    """With attachments in play, a text-only fallback would silently
    downgrade a vision job — re-raise the primary error instead."""
    from src.llm import router as router_mod

    failing_vision = _FakeProvider("gemini", vision=True, fail=True)
    text_only = _FakeProvider("anthropic", vision=False)
    monkeypatch.setitem(router_mod._FALLBACK_ORDER, "gemini", "anthropic")
    r = _router_with({"gemini": failing_vision, "anthropic": text_only})

    with pytest.raises(RuntimeError, match="gemini is down"):
        await r.generate("vision_extraction", "sys", "user", attachments=[PNG])

    assert text_only.calls == []      # fallback never attempted


async def test_text_only_calls_still_fall_back_normally(monkeypatch):
    from src.llm import router as router_mod

    failing = _FakeProvider("gemini", vision=True, fail=True)
    backup = _FakeProvider("anthropic", vision=False)
    monkeypatch.setitem(router_mod._FALLBACK_ORDER, "gemini", "anthropic")
    r = _router_with({"gemini": failing, "anthropic": backup})

    resp = await r.generate("vision_extraction", "sys", "user")   # no attachments

    assert resp.provider == "anthropic"
    assert len(backup.calls) == 1


async def test_vision_capable_fallback_still_receives_the_attachments(monkeypatch):
    """Primary fails, fallback CAN do vision — the images must reach it.

    This is the ONLY test that exercises the fallback call site WITH attachments.
    Without it, deleting `attachments=`/`response_schema=` from that second
    `fallback.generate(...)` call is invisible: the other attachments+fallback
    test uses a non-vision fallback, where the guard fires and `.generate()` is
    never reached at all. Added after a review mutation-tested exactly that and
    found the whole suite stayed green.
    """
    from src.llm import router as router_mod

    failing = _FakeProvider("gemini", vision=True, fail=True)
    backup = _FakeProvider("anthropic", vision=True)
    monkeypatch.setitem(router_mod._FALLBACK_ORDER, "gemini", "anthropic")
    r = _router_with({"gemini": failing, "anthropic": backup})

    resp = await r.generate(
        "vision_extraction", "sys", "user",
        attachments=[PNG], response_schema={"type": "object"},
    )

    assert resp.provider == "anthropic"
    assert backup.calls[0]["attachments"] == [PNG]
    assert backup.calls[0]["response_schema"] == {"type": "object"}
```

- [ ] **Step 2: Run to verify failure**

```bash
cd sling-agentic-module && .venv/bin/python -m pytest tests/test_router_vision.py -q
```
Expected: FAIL — `generate() got an unexpected keyword argument 'attachments'`.

- [ ] **Step 3: Implement**

In `src/llm/router.py`, add the two kwargs to `LLMRouter.generate`:

```python
    async def generate(
        self,
        task_type: str,
        system: str,
        user_msg: str,
        *,
        max_tokens: int = 1024,
        model: str | None = None,
        temperature: float = 0.3,
        attachments: list[Attachment] | None = None,
        response_schema: dict | None = None,
    ) -> LLMResponse:
```

Import `Attachment` at the top: `from src.llm.base import Attachment, LLMCostTracker, LLMProvider, LLMResponse`.

Immediately **before** the primary `try:` block (after the circuit-breaker
selection has settled which provider will be used), insert the guard:

```python
        if attachments and not provider.supports_vision:
            raise RuntimeError(
                f"Provider '{provider.provider_name()}' cannot accept attachments "
                f"(task '{task_type}'). Route this task to a vision-capable provider."
            )
```

Forward both kwargs in the **primary** call:

```python
            response = await provider.generate(
                system,
                user_msg,
                max_tokens=max_tokens,
                model=model,
                temperature=temperature,
                attachments=attachments,
                response_schema=response_schema,
            )
```

In the `except Exception` fallback branch, refuse a non-vision fallback before
using it. Insert directly after `fallback = self._get_provider(fallback_name) if fallback_name else None`:

```python
            if fallback is not None and attachments and not fallback.supports_vision:
                # Retrying a vision job as text-only would return confident
                # nonsense. Surface the primary failure instead.
                log.warning(
                    "llm_vision_fallback_refused",
                    task=task_type,
                    primary=provider.provider_name(),
                    fallback=fallback_name,
                )
                raise
```

And forward both kwargs in the **fallback** call:

```python
                response = await fallback.generate(
                    system,
                    user_msg,
                    max_tokens=max_tokens,
                    model=model,
                    temperature=temperature,
                    attachments=attachments,
                    response_schema=response_schema,
                )
```

- [ ] **Step 4: Run the tests**

```bash
cd sling-agentic-module && .venv/bin/python -m pytest tests/test_router_vision.py -q
```
Expected: PASS (17 tests).

- [ ] **Step 5: Run every LLM test together**

```bash
cd sling-agentic-module && .venv/bin/python -m pytest \
  tests/test_llm_base_contract.py \
  tests/test_provider_kwarg_rejection.py \
  tests/test_gemini_provider.py \
  tests/test_router_vision.py -q
```
Expected: PASS (45 tests — 6 + 5 + 17 + 17).

> **If a `gemini` test fails only when the whole set runs together**, suspect the
> circuit breaker: `get_breaker("llm_gemini")` is a module-level registry shared
> across tests, and the two deliberately-failing fallback tests each record a
> failure against it. The threshold is 5, so this should not trip — but if it
> ever does, reset the breaker in a fixture rather than reordering the tests.

- [ ] **Step 6: Commit**

```bash
git add sling-agentic-module/src/llm/router.py sling-agentic-module/tests/test_router_vision.py
git commit -m "feat(brain): thread attachments/response_schema through the router with a vision guard"
```

---

### Task 8: Opt-in live smoke test

One real API call, proving the whole path end to end. Skipped by default because
it spends money and needs network.

**Files:**
- Create: `sling-agentic-module/tests/test_gemini_live.py`

**Interfaces:**
- Consumes: everything above.

- [ ] **Step 1: Write the test**

Create `sling-agentic-module/tests/test_gemini_live.py`:

```python
"""Live Gemini smoke test. Costs money; needs network.

Run explicitly:
    RUN_GEMINI_LIVE=1 .venv/bin/python -m pytest tests/test_gemini_live.py -q -s
"""

from __future__ import annotations

import json
import os
import struct
import zlib

import pytest

pytestmark = pytest.mark.skipif(
    os.getenv("RUN_GEMINI_LIVE") != "1",
    reason="live Gemini test: set RUN_GEMINI_LIVE=1 to run",
)


def _red_dot_png() -> bytes:
    """A valid 1x1 red PNG, built in-process so the test needs no fixture file."""
    def chunk(tag: bytes, data: bytes) -> bytes:
        return (
            struct.pack(">I", len(data))
            + tag
            + data
            + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    ihdr = struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)      # 1x1, 8-bit RGB
    raw = b"\x00\xff\x00\x00"                                 # filter byte + red pixel
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(raw))
        + chunk(b"IEND", b"")
    )


async def test_live_vision_call_returns_parseable_json():
    from src.llm.base import Attachment
    from src.llm.gemini_provider import GeminiProvider

    provider = GeminiProvider()      # reads GEMINI_API_KEY from the environment
    schema = {
        "type": "object",
        "properties": {
            "dominant_colour": {"type": "string"},
            "confidence": {"type": "number"},
        },
        "required": ["dominant_colour"],
    }

    resp = await provider.generate(
        system="You identify colours in images. Reply only with JSON.",
        user_msg="What is the dominant colour of this image?",
        attachments=[Attachment(data=_red_dot_png(), mime_type="image/png")],
        response_schema=schema,
        max_tokens=200,
    )
    await provider.close()

    parsed = json.loads(resp.text)
    assert "dominant_colour" in parsed
    assert resp.tokens_in > 0 and resp.tokens_out > 0
    assert resp.cost_usd > 0
    print(f"\nlive: {resp.model} {resp.tokens_in}in/{resp.tokens_out}out "
          f"${resp.cost_usd:.6f} {resp.latency_ms}ms -> {parsed}")
```

- [ ] **Step 2: Verify it skips by default**

```bash
cd sling-agentic-module && .venv/bin/python -m pytest tests/test_gemini_live.py -q
```
Expected: `1 skipped`.

- [ ] **Step 3: Run it live once**

```bash
cd sling-agentic-module && set -a && . .env && set +a && \
  RUN_GEMINI_LIVE=1 .venv/bin/python -m pytest tests/test_gemini_live.py -q -s
```
Expected: PASS. Record the printed model, token counts, and cost in your report —
this is the first real measurement of the §4 cost estimate. If it fails, the
failure is the most valuable output of this whole plan: report the exact error
rather than adjusting the test.

- [ ] **Step 4: Commit**

```bash
git add sling-agentic-module/tests/test_gemini_live.py
git commit -m "test(brain): add opt-in live Gemini vision smoke test"
```

---

## Verification

After Task 8, run the full brain suite to confirm nothing regressed:

```bash
cd sling-agentic-module && .venv/bin/python -m pytest tests/ -q 2>&1 | tail -20
```

Pre-existing failures unrelated to this slice may exist; the branch point is
`5d12c7f6`. If a failure appears, confirm whether it predates this work before
attributing it here — build a scratch checkout at the branch point and compare
rather than assuming. Do **not** pipe a long run through `tail` alone while
watching for progress; it buffers until the stream closes and looks like a hang.

**Not covered by any test, and deliberately so:** whether Gemini's extraction
output is *good enough* for real menus. That is the next spec's problem, and its
answer is mandatory human review before anything is written to `MenuItem`.
