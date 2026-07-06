"""Curated keyword lookup over a small how-to corpus (no embeddings, Phase 1)."""

_HELP = [
    (["combo", "bundle"], "To create a combo: Menu → Add Item → toggle 'Combo', pick the items and set the combo price. It shows as one item on the menu and in Fast POS."),
    (["menu doctor", "quadrant", "star", "dog"], "Menu Doctor scores every dish into Star / Workhorse / Puzzle / Dog by how much it sells vs. its margin — so you can promote the winners and fix or drop the losers. Find it under Menu Intelligence / Brain."),
    (["offer", "discount", "happy hour"], "To create an offer: Offers → Add Offer. Pick type (flat/percent/combo), items, and a time window (e.g. a 4–6pm happy hour). It applies automatically at checkout."),
    (["delivery", "rider"], "Enable delivery in Settings → Delivery (set radius + fee). Assign a rider to a delivery order from the Orders screen or the Fast POS spot map."),
    (["whatsapp", "e-bill", "ebill"], "Link your number in Settings → WhatsApp, then turn on 'Send e-bill on settle'. Bills go to the customer automatically when you settle."),
    (["inventory", "stock", "recipe"], "Track stock under Inventory: add ingredients, link them to dishes via Recipes, and the app auto-deducts on each sale and flags low stock."),
    (["gst", "invoice", "tax"], "Set your GST % in Settings → Billing. Every settled bill generates a GST invoice PDF you can download or WhatsApp."),
    (["table", "qr", "spot"], "Add tables/spots under Tables. Each gets a QR the customer scans to order. Transfer a running order between tables from the spot map."),
]


def product_help(query: str) -> str:
    """Answer a how-do-I-use-the-app question (combos, offers, delivery, WhatsApp e-bill, inventory, GST, tables) from a curated keyword lookup."""
    q = (query or "").lower()
    best, best_score = None, 0
    for keywords, answer in _HELP:
        score = sum(1 for k in keywords if k in q)
        if score > best_score:
            best, best_score = answer, score
    if best_score > 0:
        return best
    topics = ", ".join(kw[0] for kw, _ in _HELP)
    return f"I'm not sure about that specific thing — but I can help with topics like: {topics}. Ask me about any of those."
