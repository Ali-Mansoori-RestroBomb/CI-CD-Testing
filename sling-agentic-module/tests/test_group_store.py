import pytest
from src.services.finder import group_store as gs


class FakeColl:
    def __init__(self): self.docs = {}
    async def create_index(self, *a, **kw): pass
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
    await gs.add_member(coll, "C1", device="d2", join={"username": "", "dietary": ["jain_available"]})
    g = await gs.get_group(coll, "C1")
    devs = [m["deviceId"] for m in g["members"]]
    assert devs.count("d2") == 1
    d2 = next(m for m in g["members"] if m["deviceId"] == "d2")
    assert d2["dietary"] == ["jain_available"]
    assert d2["username"]


@pytest.mark.asyncio
async def test_vote_decide_reopen_flow():
    coll = FakeColl()
    await gs.create_group(coll, area="A", occasion=None, creator_device="d1", creator={"username": "Aisha"}, code="C2")
    await gs.set_solved(coll, "C2", pick_slugs=["x", "y", "z"], blocker=None, relaxed=[])
    g = await gs.get_group(coll, "C2"); assert g["status"] == "solved"
    await gs.vote(coll, "C2", device="d1", slug="y")
    g = await gs.get_group(coll, "C2"); assert g["votes"]["d1"] == "y"
    await gs.vote(coll, "C2", device="d1", slug="nope")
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


@pytest.mark.asyncio
async def test_solve_clears_resolve_nudges():
    coll = FakeColl()
    await gs.create_group(coll, area="A", occasion=None, creator_device="d1", creator={"username": "Aisha"}, code="C4")
    await gs.nudge(coll, "C4", username="Bo", type_="resolve")
    g = await gs.get_group(coll, "C4"); assert g["pendingRequests"]["resolve"] == ["Bo"]
    await gs.set_solved(coll, "C4", pick_slugs=["x"], blocker=None, relaxed=[])
    g = await gs.get_group(coll, "C4"); assert g["pendingRequests"]["resolve"] == []
