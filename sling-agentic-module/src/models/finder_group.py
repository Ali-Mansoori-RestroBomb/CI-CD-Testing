from datetime import datetime
from typing import Literal, Optional
from pydantic import BaseModel, Field

GroupStatus = Literal["collecting", "solved", "decided"]

DIETARY_VOCAB = ["pure_veg", "jain_available", "halal_certified", "sattvic",
                 "no_onion_garlic", "eggless_desserts", "vegan_options",
                 "lacto_vegetarian", "brahmin_style"]
ALLERGEN_VOCAB = ["nuts", "dairy", "gluten", "shellfish", "egg", "soy"]
MOOD_VOCAB = ["comfort_food", "celebratory", "casual_hang", "work_friendly", "quiet_conversation"]


class JoinReq(BaseModel):
    username: Optional[str] = None
    dietary: list[str] = Field(default_factory=list)
    allergens: list[str] = Field(default_factory=list)
    budgetMax: Optional[int] = None
    mood: list[str] = Field(default_factory=list)


class CreateGroupReq(BaseModel):
    area: str = Field(..., max_length=120)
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
    votes: dict[str, str] = Field(default_factory=dict)
    pendingRequests: dict[str, list[str]] = Field(default_factory=lambda: {"reopen": [], "resolve": []})
    messages: list[dict] = Field(default_factory=list)
    status: GroupStatus = "collecting"
    finalPick: Optional[str] = None
