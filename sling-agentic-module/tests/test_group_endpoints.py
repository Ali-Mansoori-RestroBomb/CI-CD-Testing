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


def test_join_adds_member_and_autoname(client):
    code = client.post("/finder/group", headers={"X-Finder-Device-Id": "d1"},
                       json={"area": "A", "creator": {"username": "Aisha"}}).json()["shortCode"]
    r = client.post(f"/finder/group/{code}/join", headers={"X-Finder-Device-Id": "d2"},
                    json={"username": "", "dietary": ["vegan_options"], "allergens": ["nuts"]})
    assert r.status_code == 200
    g = client.get(f"/finder/group/{code}").json()
    d2 = next(m for m in g["members"] if m["deviceId"] == "d2")
    assert d2["username"] and d2["dietary"] == ["vegan_options"]


def test_vote_requires_membership(client, monkeypatch):
    import src.services.finder.group_solve as gsv
    async def fake_solve(db, merged, relax=None):
        return {"pickSlugs": ["a", "b", "c"], "blocker": None, "relaxedConstraints": []}
    monkeypatch.setattr(gsv, "solve_group", fake_solve)
    code = client.post("/finder/group", headers={"X-Finder-Device-Id": "d1"},
                       json={"area": "A", "creator": {"username": "Aisha"}}).json()["shortCode"]
    client.post(f"/finder/group/{code}/solve", headers={"X-Finder-Device-Id": "d1"}, json={})
    # a device that never joined tries to vote → 403
    r = client.post(f"/finder/group/{code}/vote", headers={"X-Finder-Device-Id": "stranger"}, json={"slug": "a"})
    assert r.status_code == 403
    # the creator (a member) can vote → 200
    r2 = client.post(f"/finder/group/{code}/vote", headers={"X-Finder-Device-Id": "d1"}, json={"slug": "a"})
    assert r2.status_code == 200


def test_solve_creator_only_then_vote_decide(client, monkeypatch):
    import src.services.finder.group_solve as gsv
    async def fake_solve(db, merged, relax=None):
        return {"pickSlugs": ["a", "b", "c"], "blocker": None, "relaxedConstraints": relax or []}
    monkeypatch.setattr(gsv, "solve_group", fake_solve)

    code = client.post("/finder/group", headers={"X-Finder-Device-Id": "d1"},
                       json={"area": "A", "creator": {"username": "Aisha"}}).json()["shortCode"]
    client.post(f"/finder/group/{code}/join", headers={"X-Finder-Device-Id": "d2"}, json={"username": "Bo"})
    assert client.post(f"/finder/group/{code}/solve", headers={"X-Finder-Device-Id": "d2"}, json={}).status_code == 403
    assert client.post(f"/finder/group/{code}/solve", headers={"X-Finder-Device-Id": "d1"}, json={}).status_code == 200
    g = client.get(f"/finder/group/{code}").json(); assert g["solved"]["pickSlugs"] == ["a", "b", "c"]
    client.post(f"/finder/group/{code}/vote", headers={"X-Finder-Device-Id": "d2"}, json={"slug": "b"})
    d = client.post(f"/finder/group/{code}/decide", headers={"X-Finder-Device-Id": "d1"}, json={})
    assert d.status_code == 200 and d.json()["finalPick"] == "b"
