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
