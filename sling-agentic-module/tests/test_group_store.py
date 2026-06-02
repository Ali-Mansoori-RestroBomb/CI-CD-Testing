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
    await gs.add_member(coll, "C1", device="d2", join={"username": "", "dietary": ["jain_available"]})
    g = await gs.get_group(coll, "C1")
    devs = [m["deviceId"] for m in g["members"]]
    assert devs.count("d2") == 1
    d2 = next(m for m in g["members"] if m["deviceId"] == "d2")
    assert d2["dietary"] == ["jain_available"]
    assert d2["username"]
