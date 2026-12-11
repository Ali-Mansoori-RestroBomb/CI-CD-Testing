# Sling Operator Tool-belt (Phase 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Let the owner *operate the software by chat* — "20kg pyaaz aa gaya" adds stock, "2kg paneer kharab ho gaya" logs waste, "happy hour 4-6pm 20% off laga do" creates an offer — each with a human read-back, a confirm gate, and an audit trail.

**Architecture:** Ride the propose→confirm→execute rail Phase 1 already built. Each new operation = a **Python write tool** (`owner_tools.py` → `OWNER_WRITE_TOOLS`, wrapped in `ask_graph.py` → `ALL_LC_TOOLS` + `WRITE_TOOL_NAMES`) that proxies to a **Node internal endpoint** (`brain.internal.controller.js`, gated by `X-Brain-Secret`). Inventory writes go through `stockMutator.updateIngredientStock` (the one true write path). The LLM resolves ingredient names (incl. Hindi→English) via the existing `query_inventory` read tool and passes `ingredient_id` to the write tool. A new read-back label makes the confirm card human-readable.

**Tech Stack:** Python 3 / FastAPI / httpx (brain) · Node/Express / Mongoose / `stockMutator` (server) · `pytest` (brain) · `node --test` + `mongodb-memory-server` (`MONGOMS_ARCH=arm64`, server).

## Global Constraints

- **Never auto-execute a write.** Every write tool is in `WRITE_TOOL_NAMES` → the agent loop emits an `action` (confirm) SSE and a `pending_owner_confirmation` ToolMessage; the write runs only on `POST /brain/ask/confirm`. (`sling_agent.py:181-186`, `routes/ask.py:126-152`.)
- **Read-back required.** The confirm card must show a human sentence ("Add 20 kg Onion to stock"), not a tool name.
- **Register every new write tool in all three places:** `OWNER_WRITE_TOOLS` (dispatch), `ALL_LC_TOOLS` (smart-tier binding), `WRITE_TOOL_NAMES` (confirm gate). Do NOT add write tools to `_LOOKUP_TOOL_NAMES` — the cheap lookup tier stays read-only.
- **Confirm dispatch splats params:** `OWNER_WRITE_TOOLS[tool](**req.params)`. A tool's kwargs MUST exactly match the params the LLM emits (incl. the force-injected `restaurant_id`). Extra display-only kwargs (`ingredient_name`, `unit`) are allowed but must be accepted by the function signature.
- **Tenant scope every Mongo op** with `{ ..., restaurantId }`. **Inventory writes only via `stockMutator.updateIngredientStock`** — never `$set`/`$inc` on `currentStock`.
- **Node internal endpoints:** add to `server/src/routes/brain.internal.routes.js` (auto-gated by `requireBrainInternal` / env `BRAIN_INTERNAL_SECRET`), handler in `server/src/controllers/brain.internal.controller.js`, validate params/body manually, return flat JSON incl. `before`/`after` where meaningful (for audit + future undo).
- **Audit:** the confirm path already calls `log_brain_action(rid, f"ask_confirm_{tool}", metadata={action_id, params, result})`. Ensure each write tool returns a rich `result` (incl. `before`/`after`) so the audit blob is meaningful. No new audit code needed.
- **Ingredient names:** the LLM maps Hindi→English (pyaaz→onion) and resolves the id via `query_inventory` before calling the write tool — persona reinforces this. Write tools take `ingredient_id`, never a raw name.
- **Models:** smart tier (`settings.smart_model`, thinking on) handles write requests — `_pick_model` routes them there (no lookup keywords). Keep it that way.

## File Structure

- Modify `sling-agentic-module/src/agent/sling_agent.py` — add `_action_label(name, args)`; use it in the `action` SSE.
- Modify `sling-agentic-module/src/tools/owner_tools.py` — add `add_ingredient_stock`, `log_ingredient_waste`, `create_offer` write functions; register in `OWNER_WRITE_TOOLS`.
- Modify `sling-agentic-module/src/agent/ask_graph.py` — add `tool_add_ingredient_stock`, `tool_log_ingredient_waste`, `tool_create_offer` wrappers; add to `ALL_LC_TOOLS` + `WRITE_TOOL_NAMES`.
- Modify `sling-agentic-module/src/agent/sling_persona.py` — add the "you can also DO things (with confirmation)" operator section.
- Modify `server/src/controllers/brain.internal.controller.js` — add `addIngredientStock`, `logIngredientWaste`, `createChatOffer` handlers.
- Modify `server/src/routes/brain.internal.routes.js` — register the three new routes.
- Tests: `tests/test_operator_tools.py` (brain), `tests/test_operator_label.py` (brain), `server/src/controllers/brainInternalOperator.test.js` (Node).

## Scope note
Phase 2 ships the **three hero operator actions** — add-stock, log-waste, create-offer (the "fill inventory / run an offer by chat" the owner asked for). Purchase-order and send-report (spec §6) are deferred to a Phase 2 extension; they follow the identical tool+endpoint pattern established here.

---

### Task 1: Human read-back labels

**Files:** Modify `sling-agentic-module/src/agent/sling_agent.py`; Test `sling-agentic-module/tests/test_operator_label.py`.

**Interfaces — Produces:** `_action_label(name: str, args: dict) -> str` — a human sentence for the confirm card. Used at the `action` SSE emission (replaces the raw-tool-name label).

- [ ] **Step 1: Write the failing test**
```python
# tests/test_operator_label.py
from src.agent.sling_agent import _action_label

def test_labels_for_operator_actions():
    assert _action_label("tool_add_ingredient_stock",
        {"ingredient_name": "Onion", "quantity": 20, "unit": "kg"}) == "Add 20 kg Onion to stock"
    assert _action_label("tool_log_ingredient_waste",
        {"ingredient_name": "Paneer", "quantity": 1.5, "unit": "kg"}) == "Log 1.5 kg Paneer as waste"
    assert _action_label("tool_create_offer",
        {"label": "Happy Hour", "offer_type": "percentage", "value": 20}) == "Create offer 'Happy Hour' — 20% off"
    assert _action_label("tool_create_offer",
        {"label": "Flat 50", "offer_type": "fixed", "value": 50}) == "Create offer 'Flat 50' — ₹50 off"

def test_labels_for_existing_writes_and_fallback():
    assert _action_label("tool_update_item_price", {"new_price": 120}) == "Change price to ₹120"
    assert _action_label("tool_update_item_availability", {"available": False}) == "Mark item unavailable"
    assert _action_label("tool_create_announcement", {}) == "Send announcement"
    assert _action_label("tool_something_new", {}) == "something new"  # graceful fallback
```

- [ ] **Step 2: Run to verify fail** — `cd sling-agentic-module && <VENV>/python -m pytest tests/test_operator_label.py -q` → FAIL (no `_action_label`).

- [ ] **Step 3: Implement** — add near the other helpers in `sling_agent.py`:
```python
def _action_label(name: str, args: dict) -> str:
    """Human read-back for the confirm card (never the raw tool name)."""
    g = args.get
    if name == "tool_add_ingredient_stock":
        return f"Add {g('quantity', '?')} {g('unit', '')} {g('ingredient_name', 'item')} to stock".replace("  ", " ")
    if name == "tool_log_ingredient_waste":
        return f"Log {g('quantity', '?')} {g('unit', '')} {g('ingredient_name', 'item')} as waste".replace("  ", " ")
    if name == "tool_create_offer":
        symbol = "%" if g("offer_type") == "percentage" else "₹"
        amt = f"{g('value', '?')}{symbol}" if symbol == "%" else f"{symbol}{g('value', '?')}"
        return f"Create offer '{g('label', 'offer')}' — {amt} off"
    if name == "tool_update_item_price":
        return f"Change price to ₹{g('new_price', '?')}"
    if name == "tool_update_item_availability":
        return f"Mark item {'available' if g('available') else 'unavailable'}"
    if name == "tool_create_announcement":
        return "Send announcement"
    return name.replace("tool_", "").replace("_", " ")
```
Then, in `run_sling_agent`, change the write-tool `action` emission (currently `"label": name`) to use it:
```python
    yield sse_event("action", {"type": "confirm", "id": action_id, "label": _action_label(name, args), "tool": name, "params": args})
```

- [ ] **Step 4: Run to verify pass** — `... -m pytest tests/test_operator_label.py -q` → 2 passed. Then run the existing agent suite (`tests/test_sling_agent.py`) to confirm the label change didn't break the write-tool test — it asserts on `tool`, not `label`, so it should still pass.

- [ ] **Step 5: Commit**
```bash
git -C /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/consultant_brain add sling-agentic-module/src/agent/sling_agent.py sling-agentic-module/tests/test_operator_label.py
git -C /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/consultant_brain commit -m "feat(sling): human read-back labels for confirm cards (operator actions)"
```

---

### Task 2: Node — add-stock internal endpoint

**Files:** Modify `server/src/controllers/brain.internal.controller.js`, `server/src/routes/brain.internal.routes.js`; Test `server/src/controllers/brainInternalOperator.test.js`.

**Interfaces — Produces:** `POST /api/v1/internal/restaurants/:restaurantId/ingredients/:ingredientId/add-stock` body `{ quantity: number>0, note?: string }` → `200 { name, unit, before, after }`; 404 if ingredient not found; 400 on bad quantity. Uses `updateIngredientStock(rid, [{ingredientId, delta:+quantity}], {source:'purchase_order', referenceType:'manual', note})`.

- [ ] **Step 1: Write the failing test**
```js
// server/src/controllers/brainInternalOperator.test.js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
function mockRes(){return{statusCode:200,body:null,status(c){this.statusCode=c;return this;},json(b){this.body=b;return this;}};}
const mockReq = (params, body) => ({ params, body, app: { get: () => null }, get: () => 'secret' });

describe('brain-internal operator: add-stock', () => {
  let mongod, Ingredient, StockLog, Restaurant, ctrl, r, ing;
  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY='a'.repeat(64); process.env.BRAIN_INTERNAL_SECRET='secret';
    mongod = await MongoMemoryServer.create({instance:{launchTimeout:60000}}); await mongoose.connect(mongod.getUri());
    Ingredient=(await import('../models/Ingredient.js')).default;
    StockLog=(await import('../models/StockLog.js')).default;
    Restaurant=(await import('../models/Restaurant.js')).default;
    ctrl=await import('./brain.internal.controller.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => {
    await Promise.all([Ingredient.deleteMany({}), StockLog.deleteMany({}), Restaurant.deleteMany({})]);
    r = await Restaurant.create({ name:'C', slug:'c-'+Date.now(), owner:{name:'O',email:'o@x.c',phone:'1',passwordHash:'h'}, plan:{tier:'growth',isActive:true} });
    ing = await Ingredient.create({ restaurantId:r._id, name:'Onion', unit:'kg', currentStock:5, minimumStock:10 });
  });

  test('adds stock and writes a purchase StockLog', async () => {
    const res = mockRes();
    await ctrl.addIngredientStock(mockReq({ restaurantId:String(r._id), ingredientId:String(ing._id) }, { quantity: 20, note:'via chat' }), res, (e)=>{throw e;});
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.before, 5); assert.equal(res.body.after, 25); assert.equal(res.body.unit, 'kg');
    const fresh = await Ingredient.findById(ing._id).lean();
    assert.equal(fresh.currentStock, 25);
    const logs = await StockLog.find({ ingredientId: ing._id }).lean();
    assert.equal(logs.length, 1); assert.equal(logs[0].type, 'purchase'); assert.equal(logs[0].quantity, 20);
  });

  test('rejects non-positive quantity', async () => {
    const res = mockRes();
    await ctrl.addIngredientStock(mockReq({ restaurantId:String(r._id), ingredientId:String(ing._id) }, { quantity: 0 }), res, (e)=>{throw e;});
    assert.equal(res.statusCode, 400);
  });

  test('404 for unknown ingredient', async () => {
    const res = mockRes();
    await ctrl.addIngredientStock(mockReq({ restaurantId:String(r._id), ingredientId:String(new mongoose.Types.ObjectId()) }, { quantity: 5 }), res, (e)=>{throw e;});
    assert.equal(res.statusCode, 404);
  });
});
```

- [ ] **Step 2: Run to verify fail** — `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/brainInternalOperator.test.js` → FAIL (`addIngredientStock` not exported).

- [ ] **Step 3: Implement** — in `brain.internal.controller.js` add the import (top of file) and handler:
```js
import { updateIngredientStock } from '../services/stockMutator.service.js';
import Ingredient from '../models/Ingredient.js';

export async function addIngredientStock(req, res, next) {
  try {
    const { restaurantId, ingredientId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(restaurantId) || !mongoose.Types.ObjectId.isValid(ingredientId)) {
      return res.status(400).json({ error: 'Invalid id' });
    }
    const quantity = Number(req.body?.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      return res.status(400).json({ error: 'quantity (positive number) required' });
    }
    const ing = await Ingredient.findOne({ _id: ingredientId, restaurantId }).select('name unit currentStock').lean();
    if (!ing) return res.status(404).json({ error: 'Ingredient not found' });
    const before = ing.currentStock || 0;
    await updateIngredientStock(
      restaurantId,
      [{ ingredientId, delta: quantity }],
      { source: 'purchase_order', referenceType: 'manual', note: String(req.body?.note || 'Added via Sling chat').slice(0, 200) }
    );
    res.json({ name: ing.name, unit: ing.unit, before, after: before + quantity });
  } catch (err) { next(err); }
}
```
Then register the route in `brain.internal.routes.js` (before `export default`):
```js
router.post(
  '/restaurants/:restaurantId/ingredients/:ingredientId/add-stock',
  validateObjectId('restaurantId', 'ingredientId'),
  brainInternal.addIngredientStock
);
```
Note: `updateIngredientStock` fires a debounced `menu:availability_changed` socket emit — it no-ops when no io is configured (tests pass `app.get(() => null)`). If the test errors on a socket call, confirm the mutator guards a null io.

- [ ] **Step 4: Run to verify pass** — `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/brainInternalOperator.test.js` → 3 passed.

- [ ] **Step 5: Commit**
```bash
git -C /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/consultant_brain add server/src/controllers/brain.internal.controller.js server/src/routes/brain.internal.routes.js server/src/controllers/brainInternalOperator.test.js
git -C /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/consultant_brain commit -m "feat(server): brain-internal add-stock endpoint (via stockMutator, purchase log)"
```

---

### Task 3: Python — `add_ingredient_stock` write tool

**Files:** Modify `sling-agentic-module/src/tools/owner_tools.py`, `sling-agentic-module/src/agent/ask_graph.py`; Test `sling-agentic-module/tests/test_operator_tools.py`.

**Interfaces:**
- Consumes: the Node endpoint from Task 2.
- Produces: `async def add_ingredient_stock(restaurant_id, ingredient_id, quantity, ingredient_name="", unit="") -> dict` in `owner_tools.py`, registered in `OWNER_WRITE_TOOLS["add_ingredient_stock"]`. Wrapper `tool_add_ingredient_stock` in `ask_graph.py`, added to `ALL_LC_TOOLS` + `WRITE_TOOL_NAMES`.

- [ ] **Step 1: Write the failing test**
```python
# tests/test_operator_tools.py
import asyncio
from unittest.mock import patch, AsyncMock, MagicMock
from src.tools.owner_tools import add_ingredient_stock, OWNER_WRITE_TOOLS

def _resp(status, payload):
    r = MagicMock(); r.status_code = status; r.json.return_value = payload; r.text = str(payload); return r

def test_add_ingredient_stock_posts_to_node():
    captured = {}
    async def fake_post(url, json=None, headers=None):
        captured["url"] = url; captured["json"] = json
        return _resp(200, {"name": "Onion", "unit": "kg", "before": 5, "after": 25})
    client = MagicMock(); client.post = AsyncMock(side_effect=fake_post)
    cm = MagicMock(); cm.__aenter__ = AsyncMock(return_value=client); cm.__aexit__ = AsyncMock(return_value=False)
    async def go():
        with patch("src.tools.owner_tools.httpx.AsyncClient", return_value=cm):
            return await add_ingredient_stock("RID", "ING", 20, ingredient_name="Onion", unit="kg")
    out = asyncio.run(go())
    assert out["success"] is True and out["after"] == 25
    assert "/restaurants/RID/ingredients/ING/add-stock" in captured["url"]
    assert captured["json"]["quantity"] == 20

def test_add_ingredient_stock_registered_as_write():
    assert "add_ingredient_stock" in OWNER_WRITE_TOOLS
    from src.agent.ask_graph import WRITE_TOOL_NAMES, ALL_LC_TOOLS
    assert "tool_add_ingredient_stock" in WRITE_TOOL_NAMES
    assert any(t.name == "tool_add_ingredient_stock" for t in ALL_LC_TOOLS)
```

- [ ] **Step 2: Run to verify fail** → FAIL (import error).

- [ ] **Step 3: Implement** — in `owner_tools.py`, alongside the other write tools:
```python
async def add_ingredient_stock(restaurant_id: str, ingredient_id: str, quantity: float,
                               ingredient_name: str = "", unit: str = "") -> dict:
    """Add stock to an ingredient via Node internal API (purchase/stock-in)."""
    base = settings.node_internal_url.rstrip("/")
    url = f"{base}/api/v1/internal/restaurants/{restaurant_id}/ingredients/{ingredient_id}/add-stock"
    try:
        async with httpx.AsyncClient(timeout=TOOL_TIMEOUT_SECONDS) as client:
            resp = await client.post(url, json={"quantity": quantity, "note": "Added via Sling chat"},
                                     headers=_internal_headers())
            if resp.status_code == 200:
                data = resp.json()
                return {"success": True, "name": data.get("name", ingredient_name),
                        "unit": data.get("unit", unit), "before": data.get("before"), "after": data.get("after")}
            return {"success": False, "error": f"HTTP {resp.status_code}: {resp.text[:200]}"}
    except Exception as e:
        log.error("write_tool_failed", tool="add_ingredient_stock", error=str(e))
        return {"success": False, "error": str(e)}
```
Add to the registry: `"add_ingredient_stock": add_ingredient_stock,` inside `OWNER_WRITE_TOOLS`.
In `ask_graph.py`, add the wrapper + registrations:
```python
@langchain_tool
async def tool_add_ingredient_stock(restaurant_id: str, ingredient_id: str, quantity: float,
                                    ingredient_name: str = "", unit: str = "") -> str:
    """Add stock to an ingredient (stock-in / delivery received). ingredient_id comes from query_inventory;
    ingredient_name and unit are for the confirmation card. Requires owner confirmation."""
    result = await add_ingredient_stock(restaurant_id, ingredient_id, quantity, ingredient_name, unit)
    return json.dumps(result, default=str)
```
Add `tool_add_ingredient_stock` to `ALL_LC_TOOLS` and to `WRITE_TOOL_NAMES` (and import `add_ingredient_stock` from `owner_tools` at the top of `ask_graph.py` where the other write funcs are imported).

- [ ] **Step 4: Run to verify pass** → 2 passed. Also run `tests/test_sling_agent.py` (SLING_TOOLS now includes the new tool via ALL_LC_TOOLS — the smart-tier count test uses `len(SLING_TOOLS)` dynamically, so it stays green).

- [ ] **Step 5: Commit**
```bash
git -C /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/consultant_brain add sling-agentic-module/src/tools/owner_tools.py sling-agentic-module/src/agent/ask_graph.py sling-agentic-module/tests/test_operator_tools.py
git -C /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/consultant_brain commit -m "feat(sling): add_ingredient_stock write tool (confirm-gated)"
```

---

### Task 4: Node — waste internal endpoint

**Files:** Modify `server/src/controllers/brain.internal.controller.js`, `server/src/routes/brain.internal.routes.js`; extend `server/src/controllers/brainInternalOperator.test.js`.

**Interfaces — Produces:** `POST /api/v1/internal/restaurants/:restaurantId/ingredients/:ingredientId/waste` body `{ quantity: number>0, note?: string }` → `200 { name, unit, before, after }`. Uses `updateIngredientStock(rid, [{ingredientId, delta:-quantity}], {source:'waste_log', note})`.

- [ ] **Step 1: Write the failing test** (append to the same test file, new `describe`)
```js
describe('brain-internal operator: waste', () => {
  // reuse the same before/after/beforeEach harness as add-stock (create r + ing with currentStock:5)
  test('logs waste and reduces stock with a waste StockLog', async () => {
    const res = mockRes();
    await ctrl.logIngredientWaste(mockReq({ restaurantId:String(r._id), ingredientId:String(ing._id) }, { quantity: 2, note:'spoiled' }), res, (e)=>{throw e;});
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.before, 5); assert.equal(res.body.after, 3);
    const fresh = await Ingredient.findById(ing._id).lean();
    assert.equal(fresh.currentStock, 3);
    const logs = await StockLog.find({ ingredientId: ing._id, type:'waste' }).lean();
    assert.equal(logs.length, 1);
  });
});
```
(Structure it as a sibling `describe` sharing the module-level fixtures, or duplicate the minimal harness — match whatever keeps `node --test` green.)

- [ ] **Step 2: Run to verify fail** → FAIL (`logIngredientWaste` not exported).

- [ ] **Step 3: Implement** — handler (mirrors add-stock, negative delta, `waste_log`):
```js
export async function logIngredientWaste(req, res, next) {
  try {
    const { restaurantId, ingredientId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(restaurantId) || !mongoose.Types.ObjectId.isValid(ingredientId)) {
      return res.status(400).json({ error: 'Invalid id' });
    }
    const quantity = Number(req.body?.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      return res.status(400).json({ error: 'quantity (positive number) required' });
    }
    const ing = await Ingredient.findOne({ _id: ingredientId, restaurantId }).select('name unit currentStock').lean();
    if (!ing) return res.status(404).json({ error: 'Ingredient not found' });
    const before = ing.currentStock || 0;
    await updateIngredientStock(
      restaurantId,
      [{ ingredientId, delta: -quantity }],
      { source: 'waste_log', referenceType: 'waste_log', note: String(req.body?.note || 'Waste via Sling chat').slice(0, 200) }
    );
    res.json({ name: ing.name, unit: ing.unit, before, after: before - quantity });
  } catch (err) { next(err); }
}
```
Register route:
```js
router.post(
  '/restaurants/:restaurantId/ingredients/:ingredientId/waste',
  validateObjectId('restaurantId', 'ingredientId'),
  brainInternal.logIngredientWaste
);
```

- [ ] **Step 4: Run to verify pass** → all operator Node tests pass.

- [ ] **Step 5: Commit**
```bash
git -C /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/consultant_brain add server/src/controllers/brain.internal.controller.js server/src/routes/brain.internal.routes.js server/src/controllers/brainInternalOperator.test.js
git -C /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/consultant_brain commit -m "feat(server): brain-internal waste endpoint (via stockMutator, waste log)"
```

---

### Task 5: Python — `log_ingredient_waste` write tool

**Files:** Modify `sling-agentic-module/src/tools/owner_tools.py`, `sling-agentic-module/src/agent/ask_graph.py`; extend `tests/test_operator_tools.py`.

**Interfaces — Produces:** `async def log_ingredient_waste(restaurant_id, ingredient_id, quantity, ingredient_name="", unit="") -> dict`, registered in `OWNER_WRITE_TOOLS`; wrapper `tool_log_ingredient_waste` in `ALL_LC_TOOLS` + `WRITE_TOOL_NAMES`.

- [ ] **Step 1: Write the failing test**
```python
def test_log_waste_posts_to_node():
    captured = {}
    async def fake_post(url, json=None, headers=None):
        captured["url"] = url; captured["json"] = json
        return _resp(200, {"name": "Paneer", "unit": "kg", "before": 5, "after": 3})
    client = MagicMock(); client.post = AsyncMock(side_effect=fake_post)
    cm = MagicMock(); cm.__aenter__ = AsyncMock(return_value=client); cm.__aexit__ = AsyncMock(return_value=False)
    async def go():
        from src.tools.owner_tools import log_ingredient_waste
        with patch("src.tools.owner_tools.httpx.AsyncClient", return_value=cm):
            return await log_ingredient_waste("RID", "ING", 2, ingredient_name="Paneer", unit="kg")
    out = asyncio.run(go())
    assert out["success"] is True and out["after"] == 3 and "/waste" in captured["url"]
    from src.tools.owner_tools import OWNER_WRITE_TOOLS
    from src.agent.ask_graph import WRITE_TOOL_NAMES
    assert "log_ingredient_waste" in OWNER_WRITE_TOOLS and "tool_log_ingredient_waste" in WRITE_TOOL_NAMES
```

- [ ] **Step 2: Run to verify fail** → FAIL.

- [ ] **Step 3: Implement** — mirror `add_ingredient_stock` in `owner_tools.py` (POST to `.../ingredients/{ingredient_id}/waste`), register `"log_ingredient_waste"` in `OWNER_WRITE_TOOLS`. Add `tool_log_ingredient_waste` wrapper (docstring: "Log wasted/spoiled ingredient stock. ingredient_id from query_inventory. Requires owner confirmation.") to `ask_graph.py` `ALL_LC_TOOLS` + `WRITE_TOOL_NAMES`.

- [ ] **Step 4: Run to verify pass** → passed.

- [ ] **Step 5: Commit** (message: `feat(sling): log_ingredient_waste write tool`)

---

### Task 6: Node — create-offer internal endpoint (chat)

**Files:** Modify `server/src/controllers/brain.internal.controller.js`, `server/src/routes/brain.internal.routes.js`; extend `brainInternalOperator.test.js`.

**Interfaces — Produces:** `POST /api/v1/internal/restaurants/:restaurantId/offers/create` body `{ label, offer_type: 'percentage'|'fixed', value: number, item_ids?: string[], duration_minutes?, daily_start?, daily_end? }` → `200 { success, offer_id, label, type, value }`. Reuses the `createAutoOffer` shape (plan-gate `deadHourOffers`), but tags `autoGenerated: true` (no `autoSource` reliance) and supports an optional daily window.

- [ ] **Step 1: Write the failing test**
```js
describe('brain-internal operator: create offer', () => {
  test('creates a percentage offer', async () => {
    let Offer = (await import('../models/Offer.js')).default;
    const res = mockRes();
    await ctrl.createChatOffer(mockReq({ restaurantId:String(r._id) },
      { label:'Happy Hour', offer_type:'percentage', value:20, duration_minutes:120 }), res, (e)=>{throw e;});
    assert.equal(res.statusCode, 200); assert.ok(res.body.offer_id);
    const o = await Offer.findById(res.body.offer_id).lean();
    assert.equal(o.type, 'percentage'); assert.equal(o.value, 20); assert.equal(o.isActive, true);
  });
  test('rejects bad offer_type/value', async () => {
    const res = mockRes();
    await ctrl.createChatOffer(mockReq({ restaurantId:String(r._id) }, { label:'x', offer_type:'percentage' }), res, (e)=>{throw e;});
    assert.equal(res.statusCode, 400);
  });
});
```
(The `r` fixture already has `plan:{tier:'growth',isActive:true}`. If `hasPlanFeature(r,'deadHourOffers')` is false for `growth` in `config/plans.js`, the test must create the restaurant with a plan/flags that enable it — check `config/plans.js` and set the fixture accordingly, or the handler will 403. Resolve this in Step 3 by reading the plan matrix.)

- [ ] **Step 2: Run to verify fail** → FAIL (`createChatOffer` not exported).

- [ ] **Step 3: Implement** — handler modeled on `createAutoOffer` (`brain.internal.controller.js:150-234`) but chat-flavored:
```js
export async function createChatOffer(req, res, next) {
  try {
    const { restaurantId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(restaurantId)) return res.status(400).json({ error: 'Invalid restaurant id' });
    const { label, offer_type, value: valueRaw, item_ids, duration_minutes, daily_start, daily_end } = req.body ?? {};
    const restaurant = await Restaurant.findById(restaurantId).select('name plan isSuspended').lean();
    if (!restaurant || restaurant.isSuspended) return res.status(404).json({ error: 'Restaurant not found' });
    if (!restaurant.plan?.isActive) return res.status(400).json({ error: 'Plan inactive' });
    if (!hasPlanFeature(restaurant, 'deadHourOffers')) return res.status(403).json({ error: 'deadHourOffers not enabled' });

    const type = offer_type === 'fixed' ? 'fixed' : offer_type === 'percentage' ? 'percentage' : null;
    if (!type) return res.status(400).json({ error: "offer_type must be 'percentage' or 'fixed'" });
    let value = Number(valueRaw);
    if (!Number.isFinite(value) || value <= 0) return res.status(400).json({ error: 'value (positive number) required' });
    if (type === 'percentage') value = Math.min(100, value);

    const itemIds = (Array.isArray(item_ids) ? item_ids : [])
      .filter((id) => mongoose.Types.ObjectId.isValid(String(id)))
      .map((id) => new mongoose.Types.ObjectId(String(id)));
    if (itemIds.length) {
      const count = await MenuItem.countDocuments({ restaurantId, _id: { $in: itemIds } });
      if (count !== itemIds.length) return res.status(400).json({ error: 'One or more item_ids invalid' });
    }
    const duration = Math.min(24 * 60, Math.max(15, Number(duration_minutes) || 120));
    const now = new Date();
    const endAt = new Date(now.getTime() + duration * 60 * 1000);
    const dailyWindow = (Number.isFinite(Number(daily_start)) && Number.isFinite(Number(daily_end)))
      ? { start: Number(daily_start), end: Number(daily_end) } : undefined;
    const code = `RB_CHAT_${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    const offer = await Offer.create({
      restaurantId, label: String(label || 'Offer').slice(0, 200), type, value,
      itemIds: itemIds.length ? itemIds : undefined, code,
      startAt: now, endAt, dailyWindow, isActive: true, maxUses: 200, usageCount: 0, autoGenerated: true,
    });
    res.json({ success: true, offer_id: offer._id.toString(), label: offer.label, type, value });
  } catch (err) { next(err); }
}
```
Register route:
```js
router.post('/restaurants/:restaurantId/offers/create', validateObjectId('restaurantId'), brainInternal.createChatOffer);
```
If `Offer.create` fails schema validation on `autoGenerated`/`dailyWindow`/absent `autoSource`, adjust to match `models/Offer.js` exactly (read it first — the extraction shows `autoGenerated` + `dailyWindow` exist and `value` is required for percentage/fixed).

- [ ] **Step 4: Run to verify pass** → offer tests pass.

- [ ] **Step 5: Commit** (`feat(server): brain-internal chat create-offer endpoint`)

---

### Task 7: Python — `create_offer` write tool + operator persona

**Files:** Modify `sling-agentic-module/src/tools/owner_tools.py`, `sling-agentic-module/src/agent/ask_graph.py`, `sling-agentic-module/src/agent/sling_persona.py`; extend `tests/test_operator_tools.py` and `tests/test_sling_persona.py`.

**Interfaces — Produces:** `async def create_offer(restaurant_id, label, offer_type, value, item_ids=None, duration_minutes=120, daily_start=None, daily_end=None) -> dict`, registered in `OWNER_WRITE_TOOLS`; wrapper `tool_create_offer` in `ALL_LC_TOOLS` + `WRITE_TOOL_NAMES`. Persona gains an operator section.

- [ ] **Step 1: Write the failing tests**
```python
# tests/test_operator_tools.py
def test_create_offer_posts_to_node():
    captured = {}
    async def fake_post(url, json=None, headers=None):
        captured["url"] = url; captured["json"] = json
        return _resp(200, {"success": True, "offer_id": "off1", "label": "Happy Hour", "type": "percentage", "value": 20})
    client = MagicMock(); client.post = AsyncMock(side_effect=fake_post)
    cm = MagicMock(); cm.__aenter__ = AsyncMock(return_value=client); cm.__aexit__ = AsyncMock(return_value=False)
    async def go():
        from src.tools.owner_tools import create_offer
        with patch("src.tools.owner_tools.httpx.AsyncClient", return_value=cm):
            return await create_offer("RID", "Happy Hour", "percentage", 20, duration_minutes=120)
    out = asyncio.run(go())
    assert out["success"] is True and out["offer_id"] == "off1"
    assert "/offers/create" in captured["url"] and captured["json"]["offer_type"] == "percentage"
```
```python
# tests/test_sling_persona.py
def test_persona_mentions_operator_actions():
    p = build_sling_system_prompt(name="Sling", gender="female", restaurant_name="X", segment="cafe", restaurant_id="r")
    low = p.lower()
    assert "stock" in low and "waste" in low and "offer" in low
    assert "confirm" in low  # must promise a confirmation before doing
```

- [ ] **Step 2: Run to verify fail** → FAIL.

- [ ] **Step 3: Implement** — `create_offer` in `owner_tools.py` POSTs to `.../offers/create` with `{label, offer_type, value, item_ids, duration_minutes, daily_start, daily_end}`; register in `OWNER_WRITE_TOOLS`. Add `tool_create_offer` wrapper (docstring covers percentage/fixed + optional item_ids/daily window; "Requires owner confirmation.") to `ALL_LC_TOOLS` + `WRITE_TOOL_NAMES`. In `sling_persona.py`, add an operator block to the prompt, e.g. after the "How you help" list:
```python
    # inside the returned prompt string:
    "\n\nYou can also DO things for the owner (always show a read-back and get confirmation first — never act silently):\n"
    "- Add stock ('20kg pyaaz aa gaya') → find the ingredient with the inventory tool, then add_ingredient_stock.\n"
    "- Log waste ('2kg paneer kharab') → log_ingredient_waste.\n"
    "- Create an offer ('happy hour 4-6pm 20% off') → create_offer.\n"
    "Ingredient names may be Hindi — map them to the English inventory name (pyaaz=onion, tamatar=tomato, aloo=potato, doodh=milk). If unsure which item, ask.\n"
```
(Wire this into the existing f-string so it's part of the returned prompt.)

- [ ] **Step 4: Run to verify pass** — `... -m pytest tests/test_operator_tools.py tests/test_sling_persona.py -q` → all pass.

- [ ] **Step 5: Commit** (`feat(sling): create_offer write tool + operator persona`)

---

## Final verification

```bash
cd sling-agentic-module && <VENV>/python -m pytest tests/test_operator_label.py tests/test_operator_tools.py tests/test_sling_persona.py tests/test_sling_agent.py -q
cd ../server && MONGOMS_ARCH=arm64 node --test src/controllers/brainInternalOperator.test.js
```
Expected: all pass. **Manual (stack running):** "5kg pyaaz aa gaya" → Sling calls `query_inventory("onion")` → proposes **"Add 5 kg Onion to stock"** (confirm card, not executed) → on confirm, stock rises + a `purchase` StockLog appears. Same for "1kg paneer kharab ho gaya" (waste) and "happy hour 6-8pm 15% off" (offer). Verify a write NEVER executes without confirmation, and the confirm card shows the human read-back.

## Notes for later
- **Purchase-order** and **send-report** operator actions (spec §6) follow this exact tool+endpoint pattern — a Phase 2 extension.
- **Undo:** each write returns `before`/`after` in its result (already captured in the `log_brain_action` metadata). A generic "revert last action" tool (reads the last `brain_audit_log` row for the restaurant, re-applies `before`) is a clean follow-up — the data is already there.
- If `hasPlanFeature(growth, 'deadHourOffers')` is false, the chat create-offer endpoint 403s — decide whether operator-offer creation should gate on `deadHourOffers` or a broader feature when wiring Task 6.
