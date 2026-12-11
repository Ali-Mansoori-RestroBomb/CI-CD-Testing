# B3 Group Decision — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.
> **STATUS: ready, NOT started.** Build only after the user's app-wide security review. Also: do not run new scrapes — the deep-review + luxury watcher may still be active; this feature touches none of that data.

**Goal:** Let friends jointly decide where to eat — one creates a group, shares a 6-char link, friends join + add prefs, the creator solves (engine intersects everyone's hard constraints + ranks by consensus → ~9 shortlist), the group votes/decides, with real-time in-app chat — every use forces 4–6 app opens (the viral loop).

**Architecture:** Three layers. (1) **Python brain** owns group state + the decision logic, reusing the existing recommend engine (`build_base_filter` + `score_candidates`) over a synthetic group `StructuredQuery`; new `finder_groups` Mongo collection. (2) **Node Socket.IO** owns real-time chat + a `group:touch`→`group:updated` relay so state feels live (brain stays HTTP-only). (3) **React finder-pwa** adds `/group/new` + `/group/:code` and a `groupSocket.js` client. They share MongoDB.

**Tech Stack:** Python 3.10 · FastAPI · Motor (async Mongo) · pytest. Node · Express · Socket.IO (Redis adapter, existing) · vitest/jest. React · Vite · react-router · socket.io-client.

**Spec:** `docs/superpowers/specs/2026-06-02-group-decision-b3-design.md`.

## Conventions
- `PYTEST` ≔ `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest -q -p no:cacheprovider`.
- Brain dir: `sling-agentic-module/`. Node dir: `server/`. PWA dir: `finder-pwa/`. Branch `feat/restaurant-finder-v0`. Commit per task.
- Reuse, don't reinvent: `_db()` (orchestrator.py:42), `build_base_filter` (orchestrator.py:413), `score_candidates` (scoring.py:871), `_to_out`/`why_line`, `getIO()` (server/src/sockets/io.js), the `customerNs` no-auth pattern in `server/src/sockets/order.socket.js`, finder-pwa `useFinderAPI` + `finderStorage`.

## File structure (created / modified)
**Brain:**
- Create `src/models/finder_group.py` — Pydantic models (GroupMember, GroupDoc, request/response shapes) + the dietary/allergen vocab the group endpoints validate against.
- Create `src/services/finder/group_store.py` — Mongo CRUD on `finder_groups` (create/get/add_member/set_solved/vote/decide/reopen/nudge/append_message), shortCode gen, username gen, TTL index.
- Create `src/services/finder/group_solve.py` — constraint-merge (union dietary, allergen-avoid, min-budget, consensus soft) → synthetic `StructuredQuery` → reuse engine → ~9 shortlist + conflict/blocker detection.
- Modify `src/routes/finder.py` — mount `POST /finder/group`, `GET /finder/group/{code}`, `POST .../join|solve|vote|decide|reopen|nudge`.
- Tests: `tests/test_group_store.py`, `tests/test_group_solve.py`, `tests/test_group_endpoints.py`.

**Node:**
- Create `server/src/sockets/finder.socket.js` — group namespace/room: `group:join`, `group:send` (persist+broadcast chat), `group:touch`→`group:updated`.
- Modify `server/server.js` — register it (mirror `attachOrderSocket`).
- Test: `server/src/sockets/finder.socket.test.js`.

**PWA:**
- Create `finder-pwa/src/lib/groupSocket.js` — socket.io-client wrapper (mirror customer-pwa `orderSocket.js`).
- Create `finder-pwa/src/routes/GroupNewRoute.jsx`, `finder-pwa/src/routes/GroupRoute.jsx`, and components under `finder-pwa/src/components/group/` (PrefsForm, MemberList, ChatPanel, PickList, VoteBar).
- Modify `finder-pwa/src/App.jsx` — add `/group/new`, `/group/:code` routes.
- Modify `finder-pwa/package.json` — add `socket.io-client` if absent.

---

## PHASE 1 — Brain: data layer (`finder_groups`)

### Task 1: Group models + vocab

**Files:** Create `sling-agentic-module/src/models/finder_group.py`; Test `sling-agentic-module/tests/test_group_models.py`.

- [ ] **Step 1: Failing test** — `tests/test_group_models.py`:
```python
from src.models.finder_group import GroupMember, GroupDoc, CreateGroupReq, JoinReq


def test_member_defaults_and_validation():
    m = GroupMember(deviceId="d1", username="Aisha")
    assert m.dietary == [] and m.allergens == [] and m.budgetMax is None and m.mood == []


def test_create_req_shape():
    r = CreateGroupReq(area="Bandra West", occasion="friends",
                       creator=JoinReq(username="Aisha", dietary=["pure_veg"], allergens=["nuts"], budgetMax=1200, mood=["casual_hang"]))
    assert r.area == "Bandra West" and r.creator.username == "Aisha"


def test_group_doc_status_default():
    g = GroupDoc(shortCode="ABC-DEF", creatorDeviceId="d1", area="Bandra West",
                 members=[GroupMember(deviceId="d1", username="Aisha")])
    assert g.status == "collecting" and g.votes == {} and g.messages == []
    assert g.pendingRequests == {"reopen": [], "resolve": []}
```

- [ ] **Step 2:** Run `PYTEST tests/test_group_models.py` → FAIL (module missing).

- [ ] **Step 3: Implement** `src/models/finder_group.py`:
```python
from datetime import datetime
from typing import Literal, Optional
from pydantic import BaseModel, Field

GroupStatus = Literal["collecting", "solved", "decided"]

# Closed vocabs the group endpoints validate member prefs against (mirror enrichment).
DIETARY_VOCAB = ["pure_veg", "jain_available", "halal_certified", "sattvic",
                 "no_onion_garlic", "eggless_desserts", "vegan_options",
                 "lacto_vegetarian", "brahmin_style"]
ALLERGEN_VOCAB = ["nuts", "dairy", "gluten", "shellfish", "egg", "soy"]
MOOD_VOCAB = ["comfort_food", "celebratory", "casual_hang", "work_friendly", "quiet_conversation"]


class JoinReq(BaseModel):
    username: Optional[str] = None          # blank → auto-generated
    dietary: list[str] = Field(default_factory=list)
    allergens: list[str] = Field(default_factory=list)
    budgetMax: Optional[int] = None
    mood: list[str] = Field(default_factory=list)


class CreateGroupReq(BaseModel):
    area: str
    occasion: Optional[str] = None
    creator: JoinReq


class GroupMember(BaseModel):
    deviceId: str
    username: str
    dietary: list[str] = Field(default_factory=list)
    allergens: list[str] = Field(default_factory=list)
    budgetMax: Optional[int] = None
    mood: list[str] = Field(default_factory=list)
    joinedAt: Optional[datetime] = None


class SolvedBlock(BaseModel):
    pickSlugs: list[str] = Field(default_factory=list)
    blocker: Optional[dict] = None
    relaxedConstraints: list[str] = Field(default_factory=list)
    stale: bool = False
    solvedAt: Optional[datetime] = None


class GroupDoc(BaseModel):
    shortCode: str
    creatorDeviceId: str
    area: str
    occasion: Optional[str] = None
    members: list[GroupMember] = Field(default_factory=list)
    solved: Optional[SolvedBlock] = None
    votes: dict[str, str] = Field(default_factory=dict)         # deviceId -> slug
    pendingRequests: dict[str, list[str]] = Field(default_factory=lambda: {"reopen": [], "resolve": []})
    messages: list[dict] = Field(default_factory=list)          # {deviceId, username, text, ts}
    status: GroupStatus = "collecting"
    finalPick: Optional[str] = None
```

- [ ] **Step 4:** Run `PYTEST tests/test_group_models.py` → PASS.
- [ ] **Step 5: Commit** `feat(finder): group models + closed vocabs (B3)`.

---

### Task 2: Username generator

**Files:** Modify `src/services/finder/group_store.py` (create); Test `tests/test_group_username.py`.

- [ ] **Step 1: Failing test** — `tests/test_group_username.py`:
```python
from src.services.finder.group_store import username_or_generate


def test_provided_username_kept_and_trimmed():
    assert username_or_generate("  Aisha  ", existing=set(), seed=0) == "Aisha"


def test_blank_generates_handle_unique():
    a = username_or_generate("", existing=set(), seed=0)
    assert a and a != ""
    b = username_or_generate("", existing={a}, seed=0)   # same seed but collision → must differ
    assert b != a


def test_long_username_capped():
    assert len(username_or_generate("x" * 100, existing=set(), seed=0)) <= 24
```

- [ ] **Step 2:** Run → FAIL.

- [ ] **Step 3: Implement** (top of new `src/services/finder/group_store.py`):
```python
_ADJ = ["Hungry", "Spicy", "Cheesy", "Crispy", "Tangy", "Smoky", "Buttery", "Zesty",
        "Sweet", "Saucy", "Toasty", "Fizzy"]
_NOUN = ["Tiger", "Panda", "Dosa", "Samosa", "Mango", "Chai", "Biryani", "Kulfi",
         "Paneer", "Falooda", "Vada", "Jalebi"]


def username_or_generate(provided: str | None, existing: set[str], seed: int = 0) -> str:
    """Keep a provided name (trimmed, ≤24 chars); else a friendly food handle,
    unique within `existing`. `seed` makes the base pick deterministic for tests."""
    name = (provided or "").strip()
    if name:
        return name[:24]
    base = f"{_ADJ[seed % len(_ADJ)]} {_NOUN[(seed // len(_ADJ)) % len(_NOUN)]}"
    cand, n = base, 2
    while cand in existing:
        cand = f"{base} {n}"
        n += 1
    return cand
```

- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `feat(finder): group username generator (B3)`.

---

### Task 3: `group_store` — Mongo CRUD + shortCode + TTL

**Files:** Modify `src/services/finder/group_store.py`; Test `tests/test_group_store.py` (uses `mongomock_motor` if available, else a fake collection).

- [ ] **Step 1: Failing test** — `tests/test_group_store.py` (fake async collection to avoid a live DB):
```python
import pytest
from src.services.finder import group_store as gs


class FakeColl:
    def __init__(self): self.docs = {}
    async def insert_one(self, d): self.docs[d["shortCode"]] = d
    async def find_one(self, q): return self.docs.get(q.get("shortCode"))
    async def update_one(self, q, upd, **kw):
        d = self.docs.get(q.get("shortCode"))
        if not d: return
        for op, body in upd.items():
            if op == "$set":
                for k, v in body.items(): _setpath(d, k, v)
            elif op == "$push":
                for k, v in body.items(): _setpath(d, k, _getpath(d, k, []) + [v])


def _setpath(d, path, v):
    parts = path.split("."); cur = d
    for p in parts[:-1]: cur = cur.setdefault(p, {})
    cur[parts[-1]] = v

def _getpath(d, path, default):
    cur = d
    for p in path.split("."):
        if not isinstance(cur, dict) or p not in cur: return default
        cur = cur[p]
    return cur


@pytest.mark.asyncio
async def test_create_and_get(monkeypatch):
    coll = FakeColl()
    g = await gs.create_group(coll, area="Bandra West", occasion="friends",
                              creator_device="d1",
                              creator={"username": "Aisha", "dietary": ["pure_veg"], "allergens": ["nuts"], "budgetMax": 1200, "mood": ["casual_hang"]},
                              code="ABC-DEF")
    assert g["shortCode"] == "ABC-DEF" and g["creatorDeviceId"] == "d1"
    assert g["members"][0]["username"] == "Aisha" and g["status"] == "collecting"
    got = await gs.get_group(coll, "ABC-DEF")
    assert got["shortCode"] == "ABC-DEF"


@pytest.mark.asyncio
async def test_add_member_idempotent_on_device():
    coll = FakeColl()
    await gs.create_group(coll, area="A", occasion=None, creator_device="d1",
                          creator={"username": "Aisha"}, code="C1")
    await gs.add_member(coll, "C1", device="d2", join={"username": "", "dietary": ["vegan_options"]})
    await gs.add_member(coll, "C1", device="d2", join={"username": "", "dietary": ["jain_available"]})  # update
    g = await gs.get_group(coll, "C1")
    devs = [m["deviceId"] for m in g["members"]]
    assert devs.count("d2") == 1                       # idempotent
    d2 = next(m for m in g["members"] if m["deviceId"] == "d2")
    assert d2["dietary"] == ["jain_available"]         # prefs updated
    assert d2["username"]                               # auto-generated, non-empty
```

- [ ] **Step 2:** Run → FAIL.

- [ ] **Step 3: Implement** in `src/services/finder/group_store.py` (append after `username_or_generate`):
```python
import re
import secrets
from datetime import datetime, timedelta, timezone

from src.models.finder_group import DIETARY_VOCAB, ALLERGEN_VOCAB, MOOD_VOCAB

_CROCKFORD = "23456789ABCDEFGHJKMNPQRSTVWXYZ"   # no 0/O/1/I/L
GROUP_TTL_HOURS = 24
MEMBER_CAP = 8
MSG_CAP = 100


def gen_short_code() -> str:
    pick = lambda n: "".join(secrets.choice(_CROCKFORD) for _ in range(n))
    return f"{pick(3)}-{pick(3)}"


def _clean_list(vals, vocab):
    return [v for v in (vals or []) if v in vocab]


def _norm_join(join: dict, username: str) -> dict:
    return {
        "deviceId": None,  # set by caller
        "username": username,
        "dietary": _clean_list(join.get("dietary"), DIETARY_VOCAB),
        "allergens": _clean_list(join.get("allergens"), ALLERGEN_VOCAB),
        "budgetMax": int(join["budgetMax"]) if isinstance(join.get("budgetMax"), (int, float)) and join["budgetMax"] else None,
        "mood": _clean_list(join.get("mood"), MOOD_VOCAB),
        "joinedAt": datetime.now(timezone.utc),
    }


async def create_group(coll, *, area, occasion, creator_device, creator, code=None) -> dict:
    code = code or gen_short_code()
    uname = username_or_generate(creator.get("username"), existing=set(), seed=0)
    member = _norm_join(creator, uname); member["deviceId"] = creator_device
    now = datetime.now(timezone.utc)
    doc = {
        "shortCode": code, "creatorDeviceId": creator_device, "area": area,
        "occasion": occasion, "members": [member], "solved": None, "votes": {},
        "pendingRequests": {"reopen": [], "resolve": []}, "messages": [],
        "status": "collecting", "finalPick": None,
        "createdAt": now, "expiresAt": now + timedelta(hours=GROUP_TTL_HOURS),
    }
    await coll.insert_one(doc)
    return doc


async def get_group(coll, code) -> dict | None:
    return await coll.find_one({"shortCode": code})


async def add_member(coll, code, *, device, join) -> dict | None:
    g = await get_group(coll, code)
    if not g or g["status"] == "decided":
        return g
    existing_names = {m["username"] for m in g["members"] if m["deviceId"] != device}
    uname = username_or_generate(join.get("username"), existing=existing_names, seed=len(g["members"]))
    member = _norm_join(join, uname); member["deviceId"] = device
    members = [m for m in g["members"] if m["deviceId"] != device]
    if len(members) >= MEMBER_CAP:
        return g  # cap reached — caller surfaces "group full"
    members.append(member)
    # joining/updating after a solve marks it stale
    set_doc = {"members": members}
    if g.get("solved"):
        set_doc["solved.stale"] = True
    await coll.update_one({"shortCode": code}, {"$set": set_doc})
    return await get_group(coll, code)
```

- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `feat(finder): group_store create/get/add_member + shortCode (B3)`.

---

### Task 4: `group_store` — vote / decide / reopen / nudge / message + TTL index

**Files:** Modify `src/services/finder/group_store.py`; Test `tests/test_group_store.py` (extend).

- [ ] **Step 1: Failing test** (append; reuse `FakeColl`):
```python
@pytest.mark.asyncio
async def test_vote_decide_reopen_flow():
    coll = FakeColl()
    await gs.create_group(coll, area="A", occasion=None, creator_device="d1", creator={"username": "Aisha"}, code="C2")
    await gs.set_solved(coll, "C2", pick_slugs=["x", "y", "z"], blocker=None, relaxed=[])
    g = await gs.get_group(coll, "C2"); assert g["status"] == "solved"
    await gs.vote(coll, "C2", device="d1", slug="y")
    g = await gs.get_group(coll, "C2"); assert g["votes"]["d1"] == "y"
    await gs.vote(coll, "C2", device="d1", slug="nope")   # not in shortlist → ignored
    g = await gs.get_group(coll, "C2"); assert g["votes"]["d1"] == "y"
    pick = await gs.decide(coll, "C2")
    g = await gs.get_group(coll, "C2"); assert g["status"] == "decided" and g["finalPick"] == "y" == pick
    await gs.reopen(coll, "C2")
    g = await gs.get_group(coll, "C2"); assert g["status"] == "solved" and g["votes"] == {} and g["finalPick"] is None


@pytest.mark.asyncio
async def test_nudge_and_message():
    coll = FakeColl()
    await gs.create_group(coll, area="A", occasion=None, creator_device="d1", creator={"username": "Aisha"}, code="C3")
    await gs.nudge(coll, "C3", username="Hungry Tiger", type_="reopen")
    g = await gs.get_group(coll, "C3"); assert "Hungry Tiger" in g["pendingRequests"]["reopen"]
    await gs.append_message(coll, "C3", device="d2", username="Hungry Tiger", text="veg or non-veg?")
    g = await gs.get_group(coll, "C3"); assert g["messages"][-1]["text"] == "veg or non-veg?"
```

- [ ] **Step 2:** Run → FAIL.

- [ ] **Step 3: Implement** (append to `group_store.py`):
```python
async def set_solved(coll, code, *, pick_slugs, blocker, relaxed):
    await coll.update_one({"shortCode": code}, {"$set": {
        "solved": {"pickSlugs": pick_slugs, "blocker": blocker, "relaxedConstraints": relaxed,
                   "stale": False, "solvedAt": datetime.now(timezone.utc)},
        "status": "solved", "votes": {}, "finalPick": None,
    }})


async def vote(coll, code, *, device, slug):
    g = await get_group(coll, code)
    if not g or not g.get("solved") or slug not in g["solved"]["pickSlugs"]:
        return g
    votes = dict(g.get("votes") or {}); votes[device] = slug
    await coll.update_one({"shortCode": code}, {"$set": {"votes": votes}})
    return await get_group(coll, code)


async def decide(coll, code) -> str | None:
    g = await get_group(coll, code)
    if not g or not g.get("solved") or not g["solved"]["pickSlugs"]:
        return None
    votes = list((g.get("votes") or {}).values())
    if votes:
        # highest vote count; tie → the suggested #1 (first shortlist slug)
        from collections import Counter
        counts = Counter(votes)
        top = max(counts.items(), key=lambda kv: (kv[1], g["solved"]["pickSlugs"].index(kv[0]) * -1))[0]
    else:
        top = g["solved"]["pickSlugs"][0]
    await coll.update_one({"shortCode": code}, {"$set": {"status": "decided", "finalPick": top}})
    return top


async def reopen(coll, code):
    await coll.update_one({"shortCode": code}, {"$set": {
        "status": "solved", "votes": {}, "finalPick": None, "pendingRequests.reopen": [],
    }})


async def nudge(coll, code, *, username, type_):
    if type_ not in ("reopen", "resolve"):
        return
    g = await get_group(coll, code)
    if not g:
        return
    cur = list((g.get("pendingRequests") or {}).get(type_, []))
    if username not in cur:
        cur.append(username)
    await coll.update_one({"shortCode": code}, {"$set": {f"pendingRequests.{type_}": cur}})


async def append_message(coll, code, *, device, username, text):
    g = await get_group(coll, code)
    if not g:
        return
    msgs = list(g.get("messages") or [])
    msgs.append({"deviceId": device, "username": username, "text": text[:500],
                 "ts": datetime.now(timezone.utc)})
    await coll.update_one({"shortCode": code}, {"$set": {"messages": msgs[-MSG_CAP:]}})


async def ensure_indexes(coll):
    """Unique shortCode + TTL on expiresAt. Call once at startup."""
    await coll.create_index("shortCode", unique=True)
    await coll.create_index("expiresAt", expireAfterSeconds=0)
```

- [ ] **Step 4:** Run → PASS. (Note: the `decide` tie-break test asserts highest count wins; with 1 vote "y", that's "y".)
- [ ] **Step 5: Commit** `feat(finder): group_store vote/decide/reopen/nudge/message + indexes (B3)`.

---

## PHASE 2 — Brain: the solve (constraint-merge)

### Task 5: Constraint-merge → synthetic group query

**Files:** Create `src/services/finder/group_solve.py`; Test `tests/test_group_solve.py`.

- [ ] **Step 1: Failing test** — `tests/test_group_solve.py`:
```python
from src.services.finder.group_solve import merge_constraints
from src.models.finder_group import GroupMember


def _m(**kw): return GroupMember(deviceId=kw.pop("d"), username=kw.pop("u", "x"), **kw).model_dump()


def test_dietary_union_allergen_avoid_budget_min():
    members = [
        _m(d="1", u="A", dietary=["jain_available"], budgetMax=1500),
        _m(d="2", u="B", dietary=["vegan_options"], allergens=["nuts"], budgetMax=1200),
        _m(d="3", u="C", budgetMax=2000),
    ]
    merged = merge_constraints(members, area="Bandra West", occasion="friends")
    assert set(merged["dietary_strict"]) == {"jain_available", "vegan_options"}   # union
    assert merged["avoid_allergens"] == ["nuts"]                                   # union of allergens
    assert merged["budget_max_per_head_inr"] == 1200                              # MIN ceiling
    assert merged["area"] == "Bandra West"


def test_soft_mood_collected_for_consensus():
    members = [_m(d="1", u="A", mood=["comfort_food"]), _m(d="2", u="B", mood=["comfort_food", "casual_hang"])]
    merged = merge_constraints(members, area="A", occasion=None)
    # comfort_food wanted by 2, casual_hang by 1 → weights reflect counts
    assert merged["mood_weights"]["comfort_food"] == 2
    assert merged["mood_weights"]["casual_hang"] == 1
```

- [ ] **Step 2:** Run → FAIL.

- [ ] **Step 3: Implement** `src/services/finder/group_solve.py`:
```python
from collections import Counter


def merge_constraints(members: list[dict], *, area: str, occasion: str | None) -> dict:
    """Union the HARD constraints (dietary, allergens, area), take the MIN budget
    ceiling (nobody priced out), and collect SOFT mood weights (consensus counts)."""
    dietary = sorted({d for m in members for d in (m.get("dietary") or [])})
    allergens = sorted({a for m in members for a in (m.get("allergens") or [])})
    budgets = [m["budgetMax"] for m in members if m.get("budgetMax")]
    mood_weights = dict(Counter(x for m in members for x in (m.get("mood") or [])))
    return {
        "area": area,
        "occasion": occasion,
        "dietary_strict": dietary,
        "avoid_allergens": allergens,
        "budget_max_per_head_inr": min(budgets) if budgets else None,
        "mood_weights": mood_weights,
    }
```

- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `feat(finder): group constraint-merge (union dietary/allergen, min budget, consensus mood) (B3)`.

---

### Task 6: Solve = run the engine + allergen-avoid + ~9 shortlist + conflict/blocker

**Files:** Modify `src/services/finder/group_solve.py`; Test `tests/test_group_solve.py` (extend). Reuses `build_base_filter`, `_find_with_filter`, `score_candidates`, `_to_out` from `orchestrator.py`/`scoring.py`.

- [ ] **Step 1: Failing test** (append). Mock the DB find + scoring so the test is deterministic and offline:
```python
import pytest
from src.services.finder import group_solve as gsv


class _FakeDB:
    def __init__(self, docs): self._docs = docs
    @property
    def finderrestaurants(self): return self


@pytest.mark.asyncio
async def test_solve_returns_shortlist_and_avoids_allergens(monkeypatch):
    # 12 candidate docs; 3 are nut-heavy and must be dropped by allergen-avoid.
    docs = []
    for i in range(12):
        docs.append({"finderSlug": f"s{i}", "name": f"R{i}", "area": "Bandra West",
                     "priceBand": "mid", "cuisines": ["Restaurant"], "geo": {},
                     "attributes": {"dietary_nuance": ["vegan_options", "jain_available"],
                                    "allergen_signals": (["nuts"] if i < 3 else []),
                                    "enrichment": {"confidence": 0.7}},
                     "sources": {"google": {"rating": 4.5 - i*0.05, "reviewCount": 200}}})
    async def fake_find(db, filt, limit=100): return [d for d in docs if _passes(filt, d)]
    monkeypatch.setattr(gsv, "_find_with_filter", fake_find)
    merged = {"area": "Bandra West", "occasion": "friends",
              "dietary_strict": ["vegan_options", "jain_available"], "avoid_allergens": ["nuts"],
              "budget_max_per_head_inr": 1200, "mood_weights": {}}
    res = await gsv.solve_group(_FakeDB(docs), merged)
    assert res["blocker"] is None
    assert len(res["pickSlugs"]) <= 9 and len(res["pickSlugs"]) >= 3
    assert all(not s.startswith("s0") and s not in ("s0", "s1", "s2") for s in res["pickSlugs"])  # nut docs excluded


def _passes(filt, d):  # minimal filter emulation for dietary $all
    need = (filt.get("attributes.dietary_nuance") or {}).get("$all", [])
    have = d["attributes"]["dietary_nuance"]
    return all(n in have for n in need)


@pytest.mark.asyncio
async def test_solve_blocker_when_zero(monkeypatch):
    async def fake_find(db, filt, limit=100): return []   # nothing satisfies
    monkeypatch.setattr(gsv, "_find_with_filter", fake_find)
    merged = {"area": "A", "occasion": None, "dietary_strict": ["jain_available"],
              "avoid_allergens": ["nuts"], "budget_max_per_head_inr": 500, "mood_weights": {}}
    res = await gsv.solve_group(_FakeDB([]), merged)
    assert res["pickSlugs"] == [] and res["blocker"] is not None
    assert res["blocker"]["relaxable"] in ("avoid_allergens", "dietary_strict", "budget")
```

- [ ] **Step 2:** Run → FAIL.

- [ ] **Step 3: Implement** (append to `group_solve.py`). `solve_group(db, merged, relax=None)` takes the **database** (the same `_db()` object — `_find_with_filter` does `db.finderrestaurants` internally). Build a synthetic `StructuredQuery`, reuse the engine, apply allergen-avoid as a post-filter (so we can relax it independently), score with a consensus mood bonus, return top ~9. The `relax` list lets the creator drop a named constraint (`avoid_allergens`/`dietary_strict`/`budget`); it's recorded in `relaxedConstraints`:
```python
from src.models.finder import StructuredQuery
from src.services.finder.orchestrator import build_base_filter, _find_with_filter
from src.services.finder.scoring import score_candidates

SHORTLIST_N = 9


def _synthetic_query(merged: dict) -> StructuredQuery:
    return StructuredQuery(
        raw=f"group in {merged['area']}",
        area=merged["area"],
        occasion=merged.get("occasion"),
        dietary_strict=merged.get("dietary_strict") or [],
        budget_max_per_head_inr=merged.get("budget_max_per_head_inr"),
    )


def _allergen_ok(doc: dict, avoid: list[str]) -> bool:
    sig = set((doc.get("attributes") or {}).get("allergen_signals") or [])
    return not (sig & set(avoid or []))


def _consensus_bonus(doc: dict, mood_weights: dict) -> float:
    moods = set((doc.get("attributes") or {}).get("good_for_mood") or [])
    return float(sum(w for m, w in (mood_weights or {}).items() if m in moods))


async def _run(db, merged, *, drop_allergens=False, drop_dietary=False):
    m = dict(merged)
    if drop_dietary:
        m["dietary_strict"] = []
    q = _synthetic_query(m)
    filt = build_base_filter(q)
    docs = await _find_with_filter(db, filt, limit=100)
    if not drop_allergens:
        docs = [d for d in docs if _allergen_ok(d, merged.get("avoid_allergens"))]
    return docs


async def solve_group(db, merged: dict, relax: list[str] | None = None) -> dict:
    """Return {pickSlugs[<=9], blocker|None, relaxedConstraints[]}. `db` is the
    database. `relax` drops named constraints the creator chose to loosen."""
    relax = relax or []
    relaxed: list[str] = []
    m = dict(merged)
    if "avoid_allergens" in relax:
        m["avoid_allergens"] = []; relaxed.append("avoid_allergens")
    if "dietary_strict" in relax:
        m["dietary_strict"] = []; relaxed.append("dietary_strict")
    if "budget" in relax:
        m["budget_max_per_head_inr"] = None; relaxed.append("budget")
    merged = m
    docs = await _run(db, merged)
    if not docs:
        # find the single relaxation that unblocks: allergens first, then dietary, then budget.
        if await _run(db, merged, drop_allergens=True):
            return {"pickSlugs": [], "relaxedConstraints": [],
                    "blocker": {"reason": "no place avoids everyone's allergens", "relaxable": "avoid_allergens",
                                "wouldYield": len(await _run(db, merged, drop_allergens=True))}}
        if await _run(db, merged, drop_allergens=True, drop_dietary=True):
            return {"pickSlugs": [], "relaxedConstraints": [],
                    "blocker": {"reason": "no place satisfies everyone's dietary needs", "relaxable": "dietary_strict",
                                "wouldYield": len(await _run(db, merged, drop_allergens=True, drop_dietary=True))}}
        return {"pickSlugs": [], "relaxedConstraints": [],
                "blocker": {"reason": "no place in this area fits the group", "relaxable": "budget", "wouldYield": 0}}
    ranked = score_candidates(docs, _synthetic_query(merged))
    mw = merged.get("mood_weights") or {}
    ranked.sort(key=lambda d: d["_score"]["score"] + _consensus_bonus(d, mw), reverse=True)
    return {"pickSlugs": [d["finderSlug"] for d in ranked[:SHORTLIST_N]], "blocker": None, "relaxedConstraints": relaxed}
```
(`solve_group` already carries the `relax` param so Task 9 calls it directly — no later signature change. Task 6's tests don't exercise `relax`; that's fine, the default `None` path is what they cover.)

- [ ] **Step 4:** Run `PYTEST tests/test_group_solve.py` → PASS. Run `PYTEST tests/ -k "group or scoring or orchestrator"` → no regression.
- [ ] **Step 5: Commit** `feat(finder): group solve — engine reuse + allergen-avoid + ~9 shortlist + blocker (B3)`.

---

## PHASE 3 — Brain: endpoints

### Task 7: Pydantic request/response + the create + GET endpoints

**Files:** Modify `src/models/finder_group.py` (response shapes), `src/routes/finder.py`; Test `tests/test_group_endpoints.py` (FastAPI TestClient + a patched `_db()` returning a `FakeColl`-backed db).

- [ ] **Step 1: Failing test** — `tests/test_group_endpoints.py`:
```python
import pytest
from fastapi.testclient import TestClient
from src.app import app
from src.routes import finder as finder_routes


@pytest.fixture
def client(monkeypatch):
    from tests.test_group_store import FakeColl
    coll = FakeColl()
    class DB:
        finder_groups = coll
    monkeypatch.setattr(finder_routes, "_group_db", lambda: DB())
    return TestClient(app)


def test_create_then_get(client):
    r = client.post("/finder/group", headers={"X-Finder-Device-Id": "d1"},
                    json={"area": "Bandra West", "occasion": "friends",
                          "creator": {"username": "Aisha", "dietary": ["pure_veg"], "budgetMax": 1200, "mood": ["casual_hang"]}})
    assert r.status_code == 200
    code = r.json()["shortCode"]; assert "-" in code
    g = client.get(f"/finder/group/{code}").json()
    assert g["status"] == "collecting" and g["members"][0]["username"] == "Aisha"


def test_get_unknown_404(client):
    assert client.get("/finder/group/ZZZ-ZZZ").status_code == 404
```

- [ ] **Step 2:** Run → FAIL.

- [ ] **Step 3: Implement.** In `src/routes/finder.py`, add a `_group_db()` helper (reuse the Mongo client; the `finder_groups` collection) and the endpoints. Add at the top:
```python
from src.models.finder_group import CreateGroupReq, JoinReq
from src.services.finder import group_store as gstore
from src.services.finder import group_solve as gsolve


def _group_db():
    from src.services.finder.orchestrator import _db
    return _db()
```
Then the handlers (append near the other finder routes):
```python
@router.post("/group")
async def create_group(req: CreateGroupReq, x_finder_device_id: str | None = Header(default=None)):
    if not x_finder_device_id:
        raise HTTPException(400, "X-Finder-Device-Id required")
    db = _group_db()
    await gstore.ensure_indexes(db.finder_groups)
    g = await gstore.create_group(db.finder_groups, area=req.area, occasion=req.occasion,
                                  creator_device=x_finder_device_id, creator=req.creator.model_dump())
    return {"shortCode": g["shortCode"], "status": g["status"]}


@router.get("/group/{code}")
async def get_group(code: str):
    g = await gstore.get_group(_group_db().finder_groups, code)
    if not g:
        raise HTTPException(404, "group not found")
    g.pop("_id", None)
    return g
```
(`ensure_indexes` is idempotent; calling on create is fine, or move to app startup — keep here for simplicity.)

- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `feat(finder): group create + get endpoints (B3)`.

---

### Task 8: join endpoint (+ cap + decided guard)

**Files:** Modify `src/routes/finder.py`; Test `tests/test_group_endpoints.py` (extend).

- [ ] **Step 1: Failing test** (append):
```python
def test_join_adds_member_and_autoname(client):
    code = client.post("/finder/group", headers={"X-Finder-Device-Id": "d1"},
                       json={"area": "A", "creator": {"username": "Aisha"}}).json()["shortCode"]
    r = client.post(f"/finder/group/{code}/join", headers={"X-Finder-Device-Id": "d2"},
                    json={"username": "", "dietary": ["vegan_options"], "allergens": ["nuts"]})
    assert r.status_code == 200
    g = client.get(f"/finder/group/{code}").json()
    d2 = next(m for m in g["members"] if m["deviceId"] == "d2")
    assert d2["username"] and d2["dietary"] == ["vegan_options"]
```

- [ ] **Step 2:** Run → FAIL.

- [ ] **Step 3: Implement** (append handler):
```python
@router.post("/group/{code}/join")
async def join_group(code: str, req: JoinReq, x_finder_device_id: str | None = Header(default=None)):
    if not x_finder_device_id:
        raise HTTPException(400, "X-Finder-Device-Id required")
    db = _group_db()
    g = await gstore.get_group(db.finder_groups, code)
    if not g:
        raise HTTPException(404, "group not found")
    if g["status"] == "decided":
        raise HTTPException(409, "group already decided")
    updated = await gstore.add_member(db.finder_groups, code, device=x_finder_device_id, join=req.model_dump())
    if len([m for m in updated["members"] if m["deviceId"] == x_finder_device_id]) == 0:
        raise HTTPException(409, "group is full")
    updated.pop("_id", None)
    return updated
```

- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `feat(finder): group join endpoint (B3)`.

---

### Task 9: solve (creator-only, relax-aware) + vote + decide + reopen + nudge endpoints

**Files:** Modify `src/routes/finder.py`; Test `tests/test_group_endpoints.py` (extend).

- [ ] **Step 1: Failing test** (append):
```python
def test_solve_creator_only_then_vote_decide(client, monkeypatch):
    import src.services.finder.group_solve as gsv
    async def fake_solve(db, merged, relax=None):
        return {"pickSlugs": ["a", "b", "c"], "blocker": None, "relaxedConstraints": relax or []}
    monkeypatch.setattr(gsv, "solve_group", fake_solve)

    code = client.post("/finder/group", headers={"X-Finder-Device-Id": "d1"},
                       json={"area": "A", "creator": {"username": "Aisha"}}).json()["shortCode"]
    client.post(f"/finder/group/{code}/join", headers={"X-Finder-Device-Id": "d2"}, json={"username": "Bo"})
    # non-creator solve → 403
    assert client.post(f"/finder/group/{code}/solve", headers={"X-Finder-Device-Id": "d2"}, json={}).status_code == 403
    # creator solve → 200, shortlist stored
    assert client.post(f"/finder/group/{code}/solve", headers={"X-Finder-Device-Id": "d1"}, json={}).status_code == 200
    g = client.get(f"/finder/group/{code}").json(); assert g["solved"]["pickSlugs"] == ["a", "b", "c"]
    # vote + decide
    client.post(f"/finder/group/{code}/vote", headers={"X-Finder-Device-Id": "d2"}, json={"slug": "b"})
    d = client.post(f"/finder/group/{code}/decide", headers={"X-Finder-Device-Id": "d1"}, json={})
    assert d.status_code == 200 and d.json()["finalPick"] == "b"
```

- [ ] **Step 2:** Run → FAIL.

- [ ] **Step 3: Implement** (append handlers). Note `solve_group` gains an optional `relax` param — update its signature in `group_solve.py` to `async def solve_group(db, merged, relax=None)` and, when `relax` contains `"avoid_allergens"`/`"dietary_strict"`/`"budget"`, drop that from `merged` before solving and record it in `relaxedConstraints`:
```python
from pydantic import BaseModel

class _Relax(BaseModel):
    relax: list[str] = []

class _Vote(BaseModel):
    slug: str

class _Nudge(BaseModel):
    type: str

async def _require_creator(db, code, device):
    g = await gstore.get_group(db.finder_groups, code)
    if not g:
        raise HTTPException(404, "group not found")
    if g["creatorDeviceId"] != device:
        raise HTTPException(403, "only the group creator can do this")
    return g

@router.post("/group/{code}/solve")
async def solve_group(code: str, body: _Relax, x_finder_device_id: str | None = Header(default=None)):
    if not x_finder_device_id:
        raise HTTPException(400, "X-Finder-Device-Id required")
    db = _group_db()
    g = await _require_creator(db, code, x_finder_device_id)
    merged = gsolve.merge_constraints(g["members"], area=g["area"], occasion=g.get("occasion"))
    res = await gsolve.solve_group(db, merged, relax=body.relax)   # db = database; solve does db.finderrestaurants
    await gstore.set_solved(db.finder_groups, code, pick_slugs=res["pickSlugs"],
                            blocker=res["blocker"], relaxed=res.get("relaxedConstraints", []))
    out = await gstore.get_group(db.finder_groups, code); out.pop("_id", None)
    return out

@router.post("/group/{code}/vote")
async def vote_group(code: str, body: _Vote, x_finder_device_id: str | None = Header(default=None)):
    if not x_finder_device_id:
        raise HTTPException(400, "X-Finder-Device-Id required")
    await gstore.vote(_group_db().finder_groups, code, device=x_finder_device_id, slug=body.slug)
    out = await gstore.get_group(_group_db().finder_groups, code); out.pop("_id", None)
    return out

@router.post("/group/{code}/decide")
async def decide_group(code: str, x_finder_device_id: str | None = Header(default=None)):
    db = _group_db()
    await _require_creator(db, code, x_finder_device_id)
    pick = await gstore.decide(db.finder_groups, code)
    return {"finalPick": pick}

@router.post("/group/{code}/reopen")
async def reopen_group(code: str, x_finder_device_id: str | None = Header(default=None)):
    db = _group_db()
    await _require_creator(db, code, x_finder_device_id)
    await gstore.reopen(db.finder_groups, code)
    return {"ok": True}

@router.post("/group/{code}/nudge")
async def nudge_group(code: str, body: _Nudge, x_finder_device_id: str | None = Header(default=None)):
    db = _group_db()
    g = await gstore.get_group(db.finder_groups, code)
    if not g:
        raise HTTPException(404, "group not found")
    me = next((m for m in g["members"] if m["deviceId"] == x_finder_device_id), None)
    if not me:
        raise HTTPException(403, "join the group first")
    await gstore.nudge(db.finder_groups, code, username=me["username"], type_=body.type)
    return {"ok": True}
```
`solve_group` already takes `relax` (Task 6). The same database object is passed to both `gstore.*` (which use `db.finder_groups`) and `gsolve.solve_group` (which uses `db.finderrestaurants` internally) — both off the one `_db()`.

- [ ] **Step 4:** Run `PYTEST tests/test_group_endpoints.py` → PASS. Full `PYTEST tests/ -k group` → green.
- [ ] **Step 5: Commit** `feat(finder): group solve/vote/decide/reopen/nudge endpoints (B3)`.

---

## PHASE 4 — Node: real-time chat (Socket.IO)

### Task 10: `finder.socket.js` — group room, chat, touch relay

**Files:** Create `server/src/sockets/finder.socket.js`; Modify `server/server.js`; Test `server/src/sockets/finder.socket.test.js`.

- [ ] **Step 1: Failing test** — `server/src/sockets/finder.socket.test.js` (use the project's test runner; mirror `order.socket.test.js`). Test the pure helpers + a mocked socket:
```javascript
import { describe, it, expect, vi } from 'vitest';
import { _sanitizeMessage, attachFinderSocket } from './finder.socket.js';

describe('finder socket helpers', () => {
  it('sanitizes + caps message text', () => {
    expect(_sanitizeMessage('  hi  ')).toBe('hi');
    expect(_sanitizeMessage('x'.repeat(999)).length).toBe(500);
    expect(_sanitizeMessage('')).toBe(null);
    expect(_sanitizeMessage(42)).toBe(null);
  });

  it('group:send persists + broadcasts to the room', async () => {
    const emitted = [];
    const room = { emit: (ev, p) => emitted.push([ev, p]) };
    const io = { of: () => ({ on: () => {} }), to: () => room };
    const coll = { updateOne: vi.fn().mockResolvedValue({}), findOne: vi.fn().mockResolvedValue({ members: [{ deviceId: 'd2', username: 'Bo' }], messages: [] }) };
    const handler = attachFinderSocket(io, { groupColl: () => coll });
    await handler._onSend({ shortCode: 'ABC-DEF', deviceId: 'd2', username: 'Bo', text: 'veg or non-veg?' });
    expect(coll.updateOne).toHaveBeenCalled();
    expect(emitted.find(([ev]) => ev === 'group:message')[1].text).toBe('veg or non-veg?');
  });
});
```

- [ ] **Step 2:** Run the Node tests (`cd server && npm test -- finder.socket` or the repo's test command) → FAIL.

- [ ] **Step 3: Implement** `server/src/sockets/finder.socket.js`:
```javascript
import { getIO } from './io.js';

export function _sanitizeMessage(text) {
  if (typeof text !== 'string') return null;
  const t = text.trim();
  if (!t) return null;
  return t.slice(0, 500);
}

// groupColl: () => Mongo collection for finder_groups (shared DB).
export function attachFinderSocket(io, { groupColl }) {
  const nsp = io.of('/finder');

  async function _onSend({ shortCode, deviceId, username, text }) {
    const clean = _sanitizeMessage(text);
    if (!clean || !shortCode || !deviceId) return;
    const coll = groupColl();
    const g = await coll.findOne({ shortCode });
    if (!g) return;
    const isMember = (g.members || []).some((m) => m.deviceId === deviceId);
    if (!isMember) return;
    const msg = { deviceId, username: username || 'Guest', text: clean, ts: new Date() };
    const messages = [...(g.messages || []), msg].slice(-100);
    await coll.updateOne({ shortCode }, { $set: { messages } });
    io.to(`group:${shortCode}`).emit('group:message', { username: msg.username, text: clean, ts: msg.ts });
  }

  nsp.on('connection', (socket) => {
    socket.on('group:join', ({ shortCode }) => {
      if (shortCode) socket.join(`group:${shortCode}`);
    });
    socket.on('group:send', (payload) => { _onSend(payload).catch(() => {}); });
    socket.on('group:touch', ({ shortCode }) => {
      if (shortCode) io.to(`group:${shortCode}`).emit('group:updated', { shortCode });
    });
  });

  return { _onSend };
}
```
Then in `server/server.js`, after the existing socket attach (mirror `attachOrderSocket`):
```javascript
import { attachFinderSocket } from './src/sockets/finder.socket.js';
// ...after io is created + mongoose connected:
attachFinderSocket(io, { groupColl: () => mongoose.connection.db.collection('finder_groups') });
```
(Use the existing Mongoose connection's raw collection so Node and the brain share the same `finder_groups`.)

- [ ] **Step 4:** Run the Node test → PASS. Boot the server locally; confirm no startup error.
- [ ] **Step 5: Commit** `feat(server): finder group Socket.IO — real-time chat + touch relay (B3)`.

---

## PHASE 5 — PWA

### Task 11: `groupSocket.js` + group API helpers

**Files:** Create `finder-pwa/src/lib/groupSocket.js`; Modify `finder-pwa/package.json` (add `socket.io-client` if missing); Test `finder-pwa/src/lib/groupSocket.test.js`.

- [ ] **Step 1:** Confirm `socket.io-client` is a dependency: `grep socket.io-client finder-pwa/package.json`. If absent: `cd finder-pwa && npm i socket.io-client`.
- [ ] **Step 2: Failing test** — `finder-pwa/src/lib/groupSocket.test.js` (mock socket.io-client):
```javascript
import { describe, it, expect, vi } from 'vitest';
vi.mock('socket.io-client', () => ({ io: () => ({ on: vi.fn(), emit: vi.fn(), close: vi.fn() }) }));
import { createGroupSocket } from './groupSocket.js';

describe('groupSocket', () => {
  it('joins room on connect + exposes send/touch/close', () => {
    const gs = createGroupSocket('ABC-DEF', 'd2');
    expect(typeof gs.send).toBe('function');
    expect(typeof gs.touch).toBe('function');
    expect(typeof gs.onMessage).toBe('function');
    expect(typeof gs.onUpdated).toBe('function');
    gs.close();
  });
});
```
- [ ] **Step 3: Implement** `finder-pwa/src/lib/groupSocket.js` (mirror customer-pwa `orderSocket.js`):
```javascript
import { io } from 'socket.io-client';

const URL = import.meta.env.VITE_SOCKET_URL || '';

export function createGroupSocket(shortCode, deviceId) {
  const socket = io(`${URL}/finder`, { transports: ['websocket'], autoConnect: true });
  socket.on('connect', () => socket.emit('group:join', { shortCode }));
  return {
    send: (username, text) => socket.emit('group:send', { shortCode, deviceId, username, text }),
    touch: () => socket.emit('group:touch', { shortCode }),
    onMessage: (cb) => socket.on('group:message', cb),
    onUpdated: (cb) => socket.on('group:updated', cb),
    close: () => socket.close(),
  };
}
```
- [ ] **Step 4:** Run `cd finder-pwa && npm test -- groupSocket` → PASS.
- [ ] **Step 5: Commit** `feat(finder-pwa): groupSocket client (B3)`.

---

### Task 12: `/group/new` route — create + share

**Files:** Create `finder-pwa/src/routes/GroupNewRoute.jsx`, `finder-pwa/src/components/group/PrefsForm.jsx`; Modify `finder-pwa/src/App.jsx`.

- [ ] **Step 1:** Add the route to `App.jsx`:
```jsx
import GroupNewRoute from './routes/GroupNewRoute';
import GroupRoute from './routes/GroupRoute';
// inside <Routes>:
<Route path="/group/new" element={<GroupNewRoute />} />
<Route path="/group/:code" element={<GroupRoute />} />
```
- [ ] **Step 2: Implement** `PrefsForm.jsx` — a small controlled form for `{username, dietary[], allergens[], budgetMax, mood[]}` using the same vocab chips the finder uses (dietary: pure_veg/jain_available/halal_certified/vegan_options; allergens: nuts/dairy/gluten/shellfish/egg/soy; mood: comfort_food/celebratory/casual_hang/work_friendly/quiet_conversation), `onSubmit(prefs)`.
- [ ] **Step 3: Implement** `GroupNewRoute.jsx`: area input + occasion chips + `<PrefsForm>` → `useFinderAPI().post('/group', {area, occasion, creator: prefs})` → on success, navigate to `/group/${shortCode}` and show the Web-Share / WhatsApp link (`https://<origin>/group/${code}`). Reuse the existing share pattern (`navigator.share` with a `wa.me` fallback). Nudge (not force) login if a Plate profile exists (auto-fill prefs).
- [ ] **Step 4:** Manual check — `cd finder-pwa && npm run dev`, open `/group/new`, create a group, confirm redirect + share link. (Component test optional; keep light.)
- [ ] **Step 5: Commit** `feat(finder-pwa): /group/new create + share (B3)`.

---

### Task 13: `/group/:code` route — join, member list, real-time chat, picks, vote, decide

**Files:** Create `finder-pwa/src/routes/GroupRoute.jsx` + components `MemberList.jsx`, `ChatPanel.jsx`, `PickList.jsx`, `VoteBar.jsx` under `finder-pwa/src/components/group/`.

- [ ] **Step 1: Implement `GroupRoute.jsx`** — the orchestrator screen:
  - On mount: `GET /group/:code`. If the deviceId isn't a member → show `<PrefsForm>` → `POST /group/:code/join` → then `touch()`.
  - `createGroupSocket(code, deviceId)`: `onMessage` → append to chat; `onUpdated` → re-`GET` state. Plus a 10s fallback poll. Close on unmount.
  - `<MemberList>` (usernames + ready ticks + the live "N joined" count).
  - `<ChatPanel>` (message list from state.messages + live socket messages; input → `socket.send(myUsername, text)`).
  - Creator sees **"Find our spot"** → `POST /group/:code/solve` → `touch()`. Non-creator sees "waiting for <creator>…" + **"nudge"** → `POST /group/:code/nudge {type:'resolve'}`.
  - When `solved`: `<PickList>` top-3 + "show more" (reveal up to 9 from `solved.pickSlugs`; fetch each slug's card via `GET /finder/restaurant/:slug` or a batch). Per-pick allergen "confirm with staff" flag if any member has allergens. `<VoteBar>` → `POST /group/:code/vote` + `touch()`.
  - `blocker` present → honest message + "relax <relaxable> & retry" (creator only) → `POST /solve {relax:[relaxable]}`.
  - Creator **"Lock it in"** → `POST /group/:code/decide` → final pick card + WhatsApp "let's go" (reuse the pick's `bookingUrls`). After decided: members see **"ask to reopen"** (`nudge {type:'reopen'}`); creator sees **"reopen"** (`POST /group/:code/reopen` + `touch()`).
- [ ] **Step 2:** Manual end-to-end on `npm run dev` with two browser profiles (deviceId differs): create → join from 2nd → chat appears live both sides → creator solves → both see picks → vote → decide → WhatsApp draft. Confirm non-creator can't solve (button absent) and chat is instant.
- [ ] **Step 3: Commit** `feat(finder-pwa): /group/:code — join, live chat, picks, vote, decide, reopen (B3)`.

---

### Task 14: events + final wiring

**Files:** Modify `finder-pwa/src/lib/track.js` call sites (in the group routes); optional brain event logging.

- [ ] **Step 1:** Fire `track('group_created'|'group_joined'|'group_solved'|'group_voted'|'group_decided', {...})` at the corresponding moments (reuse the existing `/finder/events` pipeline — no backend change; the event taxonomy is open).
- [ ] **Step 2:** Manual smoke: confirm events flush (network tab → `/finder/events`).
- [ ] **Step 3: Commit** `feat(finder-pwa): group lifecycle events (B3)`.

---

## Final: end-to-end verification (after all tasks)
- **Brain:** `PYTEST tests/ -k "group"` all green; full finder suite shows no new failures (the known pre-existing 16 stay).
- **Node:** finder.socket test green; server boots.
- **Live (local):** brain (:8080) + node (:5000) + `finder-pwa npm run dev`. Two browser profiles → the **acceptance test**: member A (Jain) + B,C (non-veg ok) + D (vegan), all budget ₹1200 → creator solves → 3+ picks all satisfying the unioned dietary + ≤₹1200, OR an honest blocker naming the clash; real-time chat works both sides; non-creator can't solve; vote→decide→WhatsApp draft; reopen works.

## Self-review notes (gaps to watch when executing)
- **Mongo collection name** `finder_groups` must be identical in the brain (`_db().finder_groups`) and Node (`mongoose.connection.db.collection('finder_groups')`) — shared DB. Verified both reference the same name.
- **`solve_group(db, merged, relax=None)`** — defined with `relax` from Task 6; takes the **database** (not a collection), since `_find_with_filter(db,…)` does `db.finderrestaurants` internally. Task 9 passes `db` (not `db.finderrestaurants`).
- **`_find_with_filter`** is `async` and lives in `orchestrator.py`; `group_solve` imports it — watch for an import cycle (orchestrator imports scoring, not group_solve, so it's safe).
- **Rate-limiting:** the group endpoints + the socket should ride the existing finder rate-limit at the Node proxy; confirm the proxy covers `/finder/group/*` and the `/finder` socket namespace during the security review the user is doing first.
- **Auth/abuse (defer to the user's security pass):** short codes are unguessable; membership is deviceId-claimed (spoofable like the rest of finder) — note for the security review whether group writes need stronger identity.
