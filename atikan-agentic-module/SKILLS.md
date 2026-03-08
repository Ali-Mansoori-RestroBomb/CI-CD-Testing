# Agentic Module — Complete Skills Guide

> A production-grade, plug-and-play agentic system framework. Clone it, customize it to your domain, and ship an AI agent with LLM orchestration, tool calling, memory, guardrails, and multi-tier task resolution — without writing the infrastructure from scratch.

---

## Table of Contents

1. [Architecture Overview](#1-architecture-overview)
2. [Module Map](#2-module-map)
3. [Quick Start — How to Plug This Into Your System](#3-quick-start)
4. [Pipeline A: Supervisor Agent (LangGraph)](#4-pipeline-a-supervisor-agent)
5. [Pipeline B: Task Orchestrator](#5-pipeline-b-task-orchestrator)
6. [LLM Abstraction Layer](#6-llm-abstraction-layer)
7. [Tool System](#7-tool-system)
8. [Skills & Dynamic Context Assembly](#8-skills--dynamic-context-assembly)
9. [Memory & Knowledge Graph](#9-memory--knowledge-graph)
10. [Guardrails & Safety](#10-guardrails--safety)
11. [Circuit Breaker & Resilience](#11-circuit-breaker--resilience)
12. [Audit & Tracing](#12-audit--tracing)
13. [Context Window Management](#13-context-window-management)
14. [Services Layer](#14-services-layer)
15. [Assistant Engine (Standalone Alternative)](#15-assistant-engine)
16. [LLM Client (Provider-Agnostic Wrapper)](#16-llm-client)
17. [Config Skills System](#17-config-skills-system)
18. [Customization Checklist](#18-customization-checklist)
19. [Design Principles](#19-design-principles)
20. [Technology Stack](#20-technology-stack)
21. [File Reference](#21-file-reference)
22. [Integration Patterns](#22-integration-patterns)
23. [Extending the Module](#23-extending-the-module)
24. [Common Pitfalls](#24-common-pitfalls)

---

## 1. Architecture Overview

The module provides **two complementary pipelines** that can be used independently or together:

```
                    +--------------------------+
                    |    Your Application      |
                    |  (FastAPI, Django, etc.)  |
                    +------+--------+----------+
                           |        |
              +------------+        +------------+
              v                                  v
  +-------------------+              +---------------------+
  | Pipeline A:       |              | Pipeline B:         |
  | Supervisor Agent  |              | Task Orchestrator   |
  | (Interactive Chat)|              | (Batch Processing)  |
  +-------------------+              +---------------------+
  | LangGraph graph   |              | Multi-tier resolver |
  | Intent routing    |              | Pre-action review   |
  | Tool calling      |              | Confidence gates    |
  | Approval gates    |              | Skills context      |
  | Memory & KG       |              | RAG retrieval       |
  +--------+----------+              +----------+----------+
           |                                    |
           +----------------+-------------------+
                            |
                +-----------v-----------+
                |   Shared Infrastructure |
                |  LLM providers, audit,  |
                |  guardrails, circuit    |
                |  breaker, tracing       |
                +-------------------------+
```

**Pipeline A** is for real-time, user-facing AI chat — the user talks to an agent that can call tools, ask for approval, remember context, and synthesize responses.

**Pipeline B** is for deterministic batch processing — resolve tasks through a 5-tier system that uses LLM only as a last resort (5%), keeping 95% of operations deterministic and cheap.

---

## 2. Module Map

```
atikan-agentic-module/
├── SKILLS.md                          # This file — complete guide
├── config/
│   └── skills/                        # Dynamic context files (Section 17)
│       ├── core/                      # Always-loaded agent identity & rules
│       ├── domains/                   # Domain-specific context (loaded by detection)
│       ├── scenarios/                 # Scenario-specific context (loaded by classification)
│       └── entities/                  # Entity-specific intelligence
├── src/
│   ├── agent/                         # Pipeline A: Supervisor Agent (Section 4)
│   │   ├── state.py                   # State schema (TypedDict)
│   │   ├── graph.py                   # LangGraph graph builder
│   │   ├── llm.py                     # LLM factory with fallback chains
│   │   ├── memory.py                  # Long-term memory (namespaced store)
│   │   ├── knowledge_graph.py         # Cached entity knowledge graph
│   │   ├── profile_context.py         # User/entity profile injection
│   │   ├── context.py                 # Review context & supervision result
│   │   ├── guardrails.py              # Rate limiting, PII, permissions (Section 10)
│   │   ├── circuit_breaker.py         # Service resilience (Section 11)
│   │   ├── trimming.py                # Context window management (Section 13)
│   │   ├── audit.py                   # Audit logging (Section 12)
│   │   ├── tracing.py                 # Langfuse integration (Section 12)
│   │   ├── supervisor.py              # Event bus callbacks
│   │   ├── setup.py                   # Agent initialization
│   │   ├── task_worker.py             # Background task processing
│   │   ├── rag_audit.py               # RAG quality auditing
│   │   ├── nodes/
│   │   │   ├── router.py              # Intent classification
│   │   │   ├── chat.py                # Direct LLM response
│   │   │   ├── tools.py               # Tool calling + approval flow
│   │   │   ├── supervision.py         # Quality review node
│   │   │   └── response.py            # Response synthesis + memory save
│   │   └── tools/
│   │       ├── registry.py            # Tool discovery & management
│   │       └── executors/
│   │           ├── system.py          # Generic system tools
│   │           └── _template.py       # How to add new executors
│   ├── orchestrator/                  # Pipeline B: Task Orchestrator (Section 5)
│   │   ├── orchestrator.py            # Main pipeline coordinator
│   │   ├── resolver.py                # Multi-tier resolution engine
│   │   ├── reviewer.py                # Pre-action validation
│   │   ├── profile.py                 # Entity/user data loader
│   │   ├── skills_loader.py           # Dynamic context assembly
│   │   ├── embedder.py                # Embedding service
│   │   ├── rag_retriever.py           # RAG retrieval
│   │   ├── agent.py                   # Orchestrator agent wrapper
│   │   ├── cache.py                   # Result caching
│   │   └── error_recovery.py          # Error handling & retry strategies
│   ├── llm/                           # LLM Abstraction Layer (Section 6)
│   │   ├── base.py                    # Provider ABC, LLMResponse, CostTracker
│   │   ├── router.py                  # Multi-provider routing + fallbacks
│   │   ├── anthropic_provider.py      # Claude provider
│   │   ├── openai_compatible_provider.py  # OpenAI-compatible (Ollama, vLLM, etc.)
│   │   ├── _template_provider.py      # How to add new providers
│   │   ├── rate_limiter.py            # Rate limiting
│   │   ├── guardrails.py              # I/O validation & PII redaction
│   │   └── prompts/
│   │       ├── __init__.py
│   │       └── _template.py           # Prompt template patterns
│   ├── llm_client/                    # Provider-Agnostic LLM Client (Section 16)
│   │   ├── client.py                  # High-level client with circuit breaker
│   │   ├── prompts.py                 # Task-specific prompt templates
│   │   └── agent_prompts.py           # Agent system prompt templates
│   ├── services/                      # Domain Services (Section 14)
│   │   ├── enhanced_rag.py            # RAG service
│   │   ├── document_parser.py         # Document parsing
│   │   ├── document_indexer.py        # Document indexing for RAG
│   │   ├── entity_intelligence.py     # Entity profiling
│   │   └── analytics.py               # Outcome analytics
│   └── assistant/                     # Standalone Engine (Section 15)
│       ├── engine.py                  # Streaming agentic loop (non-LangGraph)
│       ├── tools.py                   # Tool definitions
│       ├── executors.py               # Tool implementations
│       └── prompts.py                 # System prompts
```

---

## 3. Quick Start

### Step 1: Clone & Install Dependencies

```bash
# Core dependencies (add to your requirements.txt / pyproject.toml)
langgraph>=0.2.0
langchain-core>=0.3.0
langchain-ollama>=0.2.0      # or langchain-openai, langchain-anthropic
pydantic>=2.0
structlog
httpx
```

### Step 2: Define Your Domain

1. **Edit `config/skills/core/identity.md`** — Fill in `{{PLACEHOLDER}}` values with your agent's identity
2. **Edit `config/skills/core/rules.md`** — Adapt behavioral rules for your domain
3. **Create domain files** in `config/skills/domains/` — See `_template.md`
4. **Create scenario files** in `config/skills/scenarios/` — See `_template.md`

### Step 3: Implement Your Tools

1. Copy `src/agent/tools/executors/_template.py` → `your_domain.py`
2. Implement executor functions that call your backend/database
3. Register tools in `src/agent/tools/registry.py`

### Step 4: Configure LLM Providers

1. Set environment variables:
   ```bash
   LOCAL_API_BASE=http://localhost:11434  # Ollama
   PRIMARY_MODEL=qwen2.5:32b
   FALLBACK_MODEL=qwen2.5:7b
   ANTHROPIC_API_KEY=sk-ant-...          # Optional cloud fallback
   ```
2. Or customize `src/agent/llm.py` for your provider setup

### Step 5: Wire Into Your Application

```python
from src.agent.graph import build_graph
from src.agent.setup import initialize_agent

# Build the graph
graph = build_graph()

# Run a conversation turn
result = await graph.ainvoke({
    "messages": [HumanMessage(content="Hello, help me with...")],
    "user_id": "user-123",
})
```

### Step 6: Customize the Orchestrator (Optional)

If you need batch processing:
1. Define your tiers in `src/orchestrator/resolver.py`
2. Define validation rules in `src/orchestrator/reviewer.py`
3. Wire the orchestrator into your task queue

---

## 4. Pipeline A: Supervisor Agent

### How the Graph Works

```
USER INPUT
    │
    v
┌─────────┐     intent=chat     ┌──────┐
│  ROUTER  │ ──────────────────> │ CHAT │ ──> END
└─────────┘                      └──────┘
    │
    │ intent=tools
    v
┌─────────┐     tool results     ┌──────────┐
│  TOOLS  │ ──────────────────> │ RESPONSE │ ──> END
└─────────┘                      └──────────┘
    │
    │ intent=supervision
    v
┌─────────────┐
│ SUPERVISION │ ──> END
└─────────────┘
```

### State Schema (`state.py`)

The `SupervisorState` TypedDict drives all node behavior:

| Field | Type | Purpose |
|-------|------|---------|
| `messages` | `list[BaseMessage]` | Conversation history (dedup by ID) |
| `intent` | `str \| None` | Classified intent (chat, tools, supervision) |
| `thinking_mode` | `bool` | Deep reasoning vs fast response |
| `current_task` | `str \| None` | Active task description |
| `task_status` | `str \| None` | pending \| running \| done \| error |
| `pending_approvals` | `list[dict]` | Queue of actions awaiting user approval |
| `error_count` | `int` | Cumulative errors (triggers circuit breaker) |
| `iteration` | `int` | Loop counter (safety valve) |
| `max_iterations` | `int` | Maximum iterations before forced stop |
| `user_id` | `str` | Tenant isolation key |

**To extend**: Add new fields to the TypedDict. Use `Annotated[list, add]` for accumulating fields, or plain types for overwrite semantics.

### Nodes

**Router** (`nodes/router.py`): Keyword-based intent classification. No LLM call — fast and deterministic. Customize the keyword→intent mapping for your domain.

**Chat** (`nodes/chat.py`): Direct LLM response for simple Q&A. Injects user profile, memory, and knowledge graph into the system prompt. Scans output for PII before returning.

**Tools** (`nodes/tools.py`): LLM with bound tools. Handles the full lifecycle:
1. LLM decides which tool(s) to call
2. Check rate limits and permissions
3. For "confirm" tools: `interrupt()` → user approves → `Command(resume=...)` → execute
4. Execute with timeout guard (30s)
5. Return tool results for synthesis

**Supervision** (`nodes/supervision.py`): Reviews outputs from Pipeline B. The LLM acts as a quality auditor, checking for inconsistencies, implausible values, and missing data.

**Response** (`nodes/response.py`): Synthesizes a final user-facing response from tool results. Saves notable decisions to long-term memory.

### Interrupt-Based Approval Flow

```python
# In tools.py — when a tool requires confirmation:
if tool_def.permission == "confirm":
    approval = interrupt({
        "tool": tool_name,
        "args": tool_args,
        "message": tool_def.confirm_template.format(**tool_args),
    })
    if not approval.get("approved"):
        return "Action cancelled by user."

# In your application — resume the graph:
graph.ainvoke(Command(resume={"approved": True}), config=thread_config)
```

---

## 5. Pipeline B: Task Orchestrator

### The 5-Tier Resolution Engine

This is the crown jewel — a pattern that achieves **95% deterministic resolution** with **minimal LLM cost**:

```
INPUT (field/task to resolve)
    │
    v
┌─────────────────────────────────────────┐
│ TIER 0: Exact Mapping (~30%)            │
│ Known input name → known output value   │
│ Confidence: 1.0                         │
│ Example: field_name="email" → profile.email │
└─────────────┬───────────────────────────┘
              │ unresolved
              v
┌─────────────────────────────────────────┐
│ TIER 1: Pattern Matching (~35%)         │
│ Regex on input label → profile mapping  │
│ Confidence: 0.95                        │
│ Example: "years of exp" → profile.years │
└─────────────┬───────────────────────────┘
              │ unresolved
              v
┌─────────────────────────────────────────┐
│ TIER 2: Fuzzy Matching (~15%)           │
│ Match options against known values      │
│ Confidence: 0.90                        │
│ Example: dropdown has "3-5 years" →     │
│   profile.years=4 → select "3-5 years" │
└─────────────┬───────────────────────────┘
              │ unresolved
              v
┌─────────────────────────────────────────┐
│ TIER 3: Template Matching (~15%)        │
│ Pre-built response templates            │
│ Confidence: 0.85-0.90                   │
│ Example: "Tell us about yourself" →     │
│   template with profile variable fill   │
└─────────────┬───────────────────────────┘
              │ unresolved
              v
┌─────────────────────────────────────────┐
│ TIER 4: LLM Fallback (~5%)             │
│ Only for truly novel inputs             │
│ Confidence: varies (0.50-0.85)          │
│ Uses skills context + RAG for grounding │
└─────────────────────────────────────────┘
```

### Confidence-Based Routing

| Range | Action | Rationale |
|-------|--------|-----------|
| >= 0.85 | Auto-proceed | High confidence, no review needed |
| 0.60 - 0.85 | Queue for review | Medium confidence, agent should check |
| < 0.60 | Reject / flag | Too uncertain, needs human input |

### Orchestrator Pipeline

```
Queue → Resolve (5-tier) → Review → Supervise (if needed) → Act
```

**Files to customize**:
- `resolver.py`: Define your tiers (exact maps, patterns, templates)
- `reviewer.py`: Define your validation rules
- `orchestrator.py`: Define your pipeline stages and confidence thresholds
- `profile.py`: Define how to load entity data for resolution
- `skills_loader.py`: Configure context assembly for your domain

---

## 6. LLM Abstraction Layer

### Provider ABC (`base.py`)

```python
class LLMProvider(ABC):
    async def generate(
        self,
        system: str,
        user_msg: str,
        max_tokens: int = 1024,
        model: str | None = None,
        temperature: float = 0.3,
    ) -> LLMResponse: ...
```

### Unified Response

```python
@dataclass
class LLMResponse:
    text: str
    model: str
    provider: str       # "anthropic" | "openai_compatible" | custom
    tokens_in: int
    tokens_out: int
    latency_ms: int
    cost_usd: float
```

### Multi-Provider Router (`router.py`)

Routes tasks to the best provider based on task type:

```python
# Task → Provider mapping (customize for your setup)
TASK_ROUTING = {
    "summarization": "openai_compatible",    # Fast, local
    "classification": "openai_compatible",
    "generation": "anthropic",               # Higher quality
    "analysis": "anthropic",
}
```

Features:
- **Automatic fallback**: If primary fails, tries next provider
- **Circuit breaker integration**: Skips unhealthy providers
- **Session cost budget**: Stops when spend limit is reached (default $5)
- **Cost tracking**: Running totals with bounded call log

### Adding a New Provider

Copy `_template_provider.py` and implement:
1. `generate()` method
2. Cost calculation
3. Register in `router.py`

---

## 7. Tool System

### Tool Definition

```python
@dataclass
class ToolDef:
    name: str                    # Unique identifier
    description: str             # What the tool does (shown to LLM)
    parameters: dict             # JSON Schema for arguments
    permission: str = "auto"     # "auto" | "confirm" | "bulk"
    confirm_template: str = ""   # Human-readable confirmation message
```

### Permission Levels

| Level | When to Use | Behavior |
|-------|-------------|----------|
| `auto` | Read-only operations | Execute immediately |
| `confirm` | Write operations, side effects | Pause for user approval via `interrupt()` |
| `bulk` | Batch operations | Require explicit consent + stricter rate limits |

### Rate Limiting

Per-tool rate limits prevent abuse:

```python
TOOL_RATE_LIMITS = {
    "execute_write_action": 5,    # 5 per hour
    "search_entities": 30,        # 30 per hour
    "analyze_data": 20,           # 20 per hour
}
```

### Creating New Tools

1. **Define the tool** in `tools/registry.py`:
   ```python
   ToolDef(
       name="my_tool",
       description="Does something useful",
       parameters={"type": "object", "properties": {...}},
       permission="confirm",
       confirm_template="Execute {action} on {target}?",
   )
   ```

2. **Implement the executor** in `tools/executors/your_module.py`:
   ```python
   async def execute_my_tool(args: dict, context: dict) -> dict:
       # Your business logic here
       return {"status": "success", "data": result}
   ```

3. **Register** in the executors `__init__.py`

---

## 8. Skills & Dynamic Context Assembly

The skills system dynamically builds LLM context from markdown files, selecting only what's relevant for the current task.

### How It Works

```
INPUT (task description, entity data)
    │
    v
┌──────────────────────────────────┐
│ 1. Always load: core/rules.md,  │
│    core/identity.md              │
├──────────────────────────────────┤
│ 2. Detect domain from input     │
│    (regex patterns → domain)    │
│    Load top 2 matching domains  │
├──────────────────────────────────┤
│ 3. Detect scenario from input   │
│    (classification → scenario)  │
│    Load matching scenario file  │
├──────────────────────────────────┤
│ 4. Load entity file if exists   │
│    (high priority)              │
├──────────────────────────────────┤
│ 5. Add professional + technical │
│    context from core/           │
├──────────────────────────────────┤
│ 6. Trim to token budget (4000)  │
│    Preserve priority order      │
└──────────────────────────────────┘
```

### File Organization

```
config/skills/
├── core/           # Always loaded — agent identity, rules, strategies
├── domains/        # Loaded by domain detection — domain-specific context
├── scenarios/      # Loaded by scenario classification — task-specific patterns
└── entities/       # Loaded by entity match — per-entity intelligence
```

### Customizing

1. **Domain detection**: Edit the regex patterns in `skills_loader.py` to match your domain vocabulary
2. **Scenario detection**: Edit the classification rules for your task types
3. **Token budget**: Adjust based on your model's context window
4. **Caching**: TTL-based (default 300s) — adjust for your update frequency

---

## 9. Memory & Knowledge Graph

### Long-Term Memory (`memory.py`)

Namespace-based storage using LangGraph's `AsyncPostgresStore`:

```python
# Namespace structure
("user", user_id, "preferences")    # User settings, choices
("user", user_id, "decisions")      # Past decisions, overrides
("user", user_id, "context")        # Accumulated context
("user", user_id, "outcomes")       # Action outcomes for learning
("user", user_id, "patterns")       # Detected patterns, corrections
```

**Cross-session learning**: The agent learns from outcomes — actions that succeeded inform future behavior. Patterns detected across sessions are stored and reused.

### Knowledge Graph (`knowledge_graph.py`)

Cached in-memory snapshot (5-min TTL) with:

| Node Type | Purpose |
|-----------|---------|
| Skills | Proficiency, usage frequency, success rate |
| Entities | Interaction history, preferences, outcomes |
| Patterns | Common sequences, high-confidence shortcuts |
| Proven answers | Responses with high success rates from history |
| Strengths | Capabilities correlating with positive outcomes |

**Strict tenant isolation**: Each user's graph is completely separate. No cross-user data leakage.

---

## 10. Guardrails & Safety

### Layered Protection

```
Layer 1: Input sanitization (strip control chars, length limits, UUID validation)
    │
Layer 2: Permission gates (auto / confirm / bulk)
    │
Layer 3: Per-action rate limiting (customizable per tool)
    │
Layer 4: Conversation depth guard (max 25 tool calls)
    │
Layer 5: Token budget (max 200K per conversation)
    │
Layer 6: PII detection & redaction (SSN, credit card, API keys, JWT)
    │
Layer 7: Dangerous pattern detection (mass operations, data export, system commands)
    │
Layer 8: Output validation (format checks, placeholder detection, hallucination signals)
```

### PII Patterns Detected

- Social Security Numbers
- Credit card numbers
- API keys / secret tokens
- JWT tokens
- Email addresses (optional — configurable)

### Customizing

Edit `guardrails.py` to:
- Add domain-specific PII patterns
- Adjust rate limits per tool
- Change confidence thresholds
- Add custom dangerous pattern detectors

---

## 11. Circuit Breaker & Resilience

### Three-State Circuit Breaker

```
CLOSED (normal) ──[failures >= threshold]──> OPEN (tripped)
    ^                                            │
    │                                    [recovery_timeout]
    │                                            v
    └──────────[success]────────────── HALF_OPEN (probing)
```

### Per-Service Configuration

```python
# Customize thresholds per service
CircuitBreaker(
    failure_threshold=3,       # Failures before opening
    recovery_timeout=30,       # Seconds before probing
    half_open_max_calls=1,     # Probes before closing
)
```

### Usage

```python
from src.agent.circuit_breaker import guarded_ainvoke

# Automatic circuit breaking per service
result = await guarded_ainvoke(llm, messages, service="my_service")
```

---

## 12. Audit & Tracing

### Audit Logging (`audit.py`)

Every LLM call and tool execution is logged:

| Field | Purpose |
|-------|---------|
| `task_type` | What was being done |
| `model` | Which model was used |
| `provider` | Which provider |
| `tokens_in/out` | Token usage |
| `cost_usd` | Cost |
| `latency_ms` | Response time |
| `status` | success / error |
| `input_hash` | Hash of input (no raw PII) |
| `input_length` | Input size |

**Privacy-first**: No raw input/output is stored — only hashes and metadata.

### Tracing (`tracing.py`)

Langfuse integration for end-to-end observability:
- Trace each conversation turn
- Track latency per node
- Monitor cost per session
- Debug tool calling chains

---

## 13. Context Window Management

### Budget-Aware Trimming (`trimming.py`)

```python
# Automatic context trimming using langchain-core
budget = context_window - response_tokens - 1024  # buffer

trim_messages(
    messages,
    max_tokens=budget,
    strategy="last",           # Keep most recent
    include_system=True,       # Always preserve system messages
    token_counter=rough_count, # ~4 chars per token
)
```

Customize:
- `context_window`: Match your model's window
- `response_tokens`: Reserve for response generation
- `strategy`: "last" (most recent) or implement custom

---

## 14. Services Layer

### Available Services

| Service | File | Purpose |
|---------|------|---------|
| RAG | `enhanced_rag.py` | Retrieval-Augmented Generation with recency decay |
| Document Parser | `document_parser.py` | Parse documents into structured sections |
| Document Indexer | `document_indexer.py` | Index documents for RAG retrieval |
| Entity Intelligence | `entity_intelligence.py` | Build rich entity profiles |
| Analytics | `analytics.py` | Track and analyze outcomes |

### Adding New Services

1. Create a new file in `src/services/`
2. Follow the pattern: async class with `structlog` logging
3. Wire into your application's dependency injection

---

## 15. Assistant Engine

An alternative to the LangGraph supervisor — a standalone streaming agentic loop:

```python
# Simpler, self-contained, no graph dependencies
engine = AssistantEngine(llm_client=client, tools=tools)
async for chunk in engine.stream(user_message, context):
    yield chunk  # SSE-compatible streaming
```

**When to use this instead of Pipeline A**:
- You don't need LangGraph's interrupt/resume flow
- You want simpler deployment (fewer dependencies)
- Your tool calling is straightforward (no approval gates)

---

## 16. LLM Client

A high-level, provider-agnostic wrapper over the LLM abstraction layer:

```python
client = LLMClient(provider=your_provider)
result = await client.generate(task_type="review", context=data)
```

Features:
- Circuit breaker integration
- Cost tracking per provider
- Dynamic model selection (fast vs smart)
- Prompt template management

---

## 17. Config Skills System

### Core Files (Always Loaded)

| File | Purpose |
|------|---------|
| `identity.md` | Agent identity (name, contact, education — all `{{PLACEHOLDER}}`) |
| `rules.md` | Behavioral rules (anti-hallucination, tone, prohibited patterns) |
| `strategies.md` | Task execution strategies (field types, experience calc, location handling) |
| `agent_persona.md` | Agent personality and behavior guidelines |
| `professional.md` | Professional context (work history, projects) |
| `technical.md` | Technical skills reference (proficiency scale, tech taxonomy) |
| `writing_quality.md` | Writing quality guidelines (tone, length, formatting) |

### Domain Files (Loaded by Detection)

Create one file per domain your system operates in. The skills loader detects the relevant domain from input and loads the matching file.

See `config/skills/domains/_template.md` for the format.

### Scenario Files (Loaded by Classification)

Create one file per scenario type. The skills loader classifies the current task and loads the matching scenario context.

See `config/skills/scenarios/_template.md` for the format.

### Entity Files (Loaded by Match)

Per-entity intelligence files. Created dynamically or manually for entities the agent frequently interacts with.

See `config/skills/entities/_template.md` for the format.

---

## 18. Customization Checklist

Use this checklist when adapting the module to a new system:

### Phase 1: Identity & Rules
- [ ] Fill in `config/skills/core/identity.md` with your agent's identity
- [ ] Adapt `config/skills/core/rules.md` for your domain
- [ ] Customize `config/skills/core/agent_persona.md` for agent personality
- [ ] Update `config/skills/core/strategies.md` for your task types

### Phase 2: LLM Setup
- [ ] Set environment variables for your LLM provider(s)
- [ ] Customize fallback chain in `src/agent/llm.py`
- [ ] Adjust task routing in `src/llm/router.py`
- [ ] Configure cost thresholds in `src/llm/base.py`

### Phase 3: Tools
- [ ] Define your tools in `src/agent/tools/registry.py`
- [ ] Implement executors in `src/agent/tools/executors/`
- [ ] Set permission levels (auto / confirm / bulk)
- [ ] Configure rate limits per tool

### Phase 4: Orchestrator (if using Pipeline B)
- [ ] Define Tier 0 exact mappings in `src/orchestrator/resolver.py`
- [ ] Define Tier 1 regex patterns
- [ ] Define Tier 2 fuzzy matching rules
- [ ] Create Tier 3 response templates
- [ ] Configure Tier 4 LLM fallback prompts
- [ ] Define validation rules in `src/orchestrator/reviewer.py`
- [ ] Set confidence thresholds in `src/orchestrator/orchestrator.py`

### Phase 5: Context & Skills
- [ ] Create domain files in `config/skills/domains/`
- [ ] Create scenario files in `config/skills/scenarios/`
- [ ] Update domain detection patterns in `src/orchestrator/skills_loader.py`
- [ ] Update scenario detection patterns
- [ ] Adjust token budget for your model

### Phase 6: Infrastructure
- [ ] Configure PostgreSQL connection for memory/audit
- [ ] Set up Langfuse (optional) for tracing
- [ ] Adjust circuit breaker thresholds per service
- [ ] Review guardrails PII patterns for your domain
- [ ] Configure rate limits
- [ ] Set up background task worker queue

### Phase 7: Integration
- [ ] Wire graph into your FastAPI/Django/Flask routes
- [ ] Set up SSE streaming for real-time responses
- [ ] Configure authentication/authorization
- [ ] Set up tenant isolation (user_id propagation)

---

## 19. Design Principles

### 1. Deterministic First, LLM Last
The 5-tier resolver ensures 95% of tasks are handled without LLM calls. This means:
- **Predictable costs** — LLM spend is bounded to 5% of operations
- **Consistent results** — Same input always produces same output for Tiers 0-3
- **Fast execution** — No network round-trip for most operations
- **Debuggable** — You can trace exactly which tier resolved what

### 2. Layered Safety
Every layer adds protection. Even if one fails, the next catches it:
- Input sanitization → Permission gates → Rate limits → PII detection → Output validation

### 3. Tenant Isolation
Every operation is scoped to a `user_id`. Memory, knowledge graph, rate limits, and audit logs are all per-tenant. No data crosses tenant boundaries.

### 4. Graceful Degradation
Circuit breakers ensure the system stays operational even when services fail:
- LLM provider down → fallback to next provider
- All LLMs down → return cached results or graceful error
- Database slow → circuit breaker trips, skip non-essential operations

### 5. Observable by Default
Every LLM call, tool execution, and decision point is logged. You can trace any user interaction end-to-end without adding instrumentation.

### 6. Cost-Aware
The system tracks cost at every level:
- Per-call cost in `LLMResponse`
- Running totals in `LLMCostTracker`
- Session budgets in `LLMRouter`
- Audit log for historical cost analysis

---

## 20. Technology Stack

| Component | Technology | Purpose |
|-----------|-----------|---------|
| Agent graph | LangGraph | State machine, interrupts, checkpointing |
| LLM interface | LangChain Core | Message types, tool schemas |
| Validation | Pydantic v2 | Data validation, schema generation |
| Database | SQLAlchemy (async) | PostgreSQL ORM |
| Memory store | AsyncPostgresStore | LangGraph built-in persistent store |
| Logging | structlog | Structured logging |
| HTTP | httpx | Async HTTP client |
| Tracing | Langfuse | Observability (optional) |
| LLM (local) | Ollama / vLLM | Local inference |
| LLM (cloud) | Anthropic / OpenAI | Cloud inference |

---

## 21. File Reference

### Core Files You'll Edit Most

| File | What You'll Change |
|------|-------------------|
| `config/skills/core/identity.md` | Your agent's identity |
| `config/skills/core/rules.md` | Behavioral boundaries |
| `src/agent/tools/registry.py` | Your tool definitions |
| `src/agent/tools/executors/` | Your tool implementations |
| `src/agent/nodes/router.py` | Intent keywords for your domain |
| `src/orchestrator/resolver.py` | Your resolution tiers |
| `src/llm/router.py` | Task → provider mapping |
| `src/agent/llm.py` | LLM model selection |

### Infrastructure Files (Rarely Need Changes)

| File | What It Does |
|------|-------------|
| `src/agent/state.py` | State schema (extend, don't replace) |
| `src/agent/graph.py` | Graph topology (add nodes, don't restructure) |
| `src/agent/circuit_breaker.py` | Circuit breaker (configure thresholds only) |
| `src/agent/trimming.py` | Context trimming (configure budget only) |
| `src/agent/audit.py` | Audit logging (configure what to log) |
| `src/agent/guardrails.py` | Safety layer (add patterns, adjust limits) |

---

## 22. Integration Patterns

### Pattern 1: FastAPI Chat Endpoint

```python
from fastapi import FastAPI
from fastapi.responses import StreamingResponse

app = FastAPI()

@app.post("/chat")
async def chat(message: str, user_id: str):
    result = await graph.ainvoke({
        "messages": [HumanMessage(content=message)],
        "user_id": user_id,
    })
    return {"response": result["messages"][-1].content}
```

### Pattern 2: Approval Flow with WebSocket

```python
# When graph hits interrupt(), send approval request via WebSocket
# When user responds, resume graph with Command(resume=...)
```

### Pattern 3: Background Batch Processing

```python
# Use the orchestrator for batch tasks
orchestrator = TaskOrchestrator(resolver=resolver, reviewer=reviewer)
results = await orchestrator.process_batch(tasks, entity_id=user_id)
```

### Pattern 4: Hybrid (Agent + Orchestrator)

The supervisor agent delegates to the orchestrator for batch work, then the supervision node reviews the results before acting.

---

## 23. Extending the Module

### Adding a New Node

1. Create `src/agent/nodes/your_node.py`
2. Implement the node function: `async def your_node(state, config, store) -> dict`
3. Register in `src/agent/graph.py`:
   ```python
   graph.add_node("your_node", your_node)
   graph.add_edge("router", "your_node")  # or conditional
   ```

### Adding a New LLM Provider

1. Copy `src/llm/_template_provider.py`
2. Implement `generate()` with cost calculation
3. Register in `src/llm/router.py`

### Adding a New Resolution Tier

1. Implement the tier logic in `src/orchestrator/resolver.py`
2. Insert it in the tier chain (order matters — deterministic tiers first)
3. Set appropriate confidence scores

### Adding a New Service

1. Create `src/services/your_service.py`
2. Follow the pattern: async class + structlog
3. Wire into dependency injection

---

## 24. Common Pitfalls

### 1. Don't Skip the Deterministic Tiers
It's tempting to route everything through the LLM. Don't. The 5-tier system exists to keep costs low and results consistent. Only use Tier 4 (LLM) for truly novel inputs.

### 2. Don't Forget Tenant Isolation
Every query, every memory access, every tool call must include `user_id`. Without it, users can see each other's data.

### 3. Don't Ignore Circuit Breakers
If a service is flapping, the circuit breaker protects you. Don't bypass it — fix the underlying service instead.

### 4. Don't Over-Prompt
The skills system already assembles context. Don't duplicate it in your tool prompts. Let the skills loader handle context injection.

### 5. Don't Store PII in Audit Logs
The audit system stores hashes, not raw content. If you add custom logging, follow the same pattern — hash sensitive data.

### 6. Don't Forget to Set Rate Limits
Every new tool should have a rate limit. Without one, a misbehaving agent can call it thousands of times.

### 7. Watch Your Token Budget
The context trimming system protects against exceeding the window, but large skill files or many tools can eat into your budget. Monitor token usage via audit logs.

### 8. Test Your Tiers Independently
Each resolver tier should be testable in isolation. Write unit tests per tier before integration testing the full pipeline.

---

*Built with extreme care for reusability, safety, and production-grade engineering. Clone, customize, ship.*
