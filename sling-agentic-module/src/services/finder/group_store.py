_ADJ = ["Hungry", "Spicy", "Cheesy", "Crispy", "Tangy", "Smoky", "Buttery", "Zesty",
        "Sweet", "Saucy", "Toasty", "Fizzy"]
_NOUN = ["Tiger", "Panda", "Dosa", "Samosa", "Mango", "Chai", "Biryani", "Kulfi",
         "Paneer", "Falooda", "Vada", "Jalebi"]


def username_or_generate(provided: str | None, existing: set[str], seed: int = 0) -> str:
    """Keep a provided name (trimmed, <=24 chars); else a friendly food handle,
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


import re
import secrets
from datetime import datetime, timedelta, timezone

from src.models.finder_group import DIETARY_VOCAB, ALLERGEN_VOCAB, MOOD_VOCAB

_CROCKFORD = "23456789ABCDEFGHJKMNPQRSTVWXYZ"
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
        "deviceId": None,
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
        return g
    members.append(member)
    set_doc = {"members": members}
    if g.get("solved"):
        set_doc["solved.stale"] = True
    await coll.update_one({"shortCode": code}, {"$set": set_doc})
    return await get_group(coll, code)
