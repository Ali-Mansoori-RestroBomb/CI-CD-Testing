from src.models.finder import KNOWN_EVENT_TYPES


def test_all_demand_receipt_events_in_taxonomy():
    required = {"search_impression", "poll_option_impression", "poll_vote", "poll_won",
                "detail_view", "share_card_generated", "deck_opened", "deck_swipe",
                "redemption_screen_shown", "claim_link_clicked",
                "profile_claim_started", "profile_claim_completed"}
    assert required <= KNOWN_EVENT_TYPES
