"""How-to corpus lookup: keyword match first, then a free-local-embedding semantic pass.

Semantic matching is SAFE here (unlike the factual answer cache) — a near-match help doc is a
good answer, so a paraphrased how-to ("combo kaise banau?") still finds the right topic.
"""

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


_EMBEDS = None  # lazy: [(vec, answer)] per help entry
_SEMANTIC_THRESHOLD = 0.62


def _ensure_embeds():
    global _EMBEDS
    if _EMBEDS is not None:
        return
    try:
        from src.agent import embeddings as emb
        if not emb.is_available():
            _EMBEDS = []
            return
        texts = [" ".join(kw) + " — " + ans[:140] for kw, ans in _HELP]
        vecs = emb.embed_batch(texts)
        _EMBEDS = [(v, ans) for (v, (_, ans)) in zip(vecs, _HELP) if v]
    except Exception:
        _EMBEDS = []


def product_help(query: str) -> str:
    """Answer a how-do-I-use-the-app question (combos, offers, delivery, WhatsApp e-bill, inventory, GST, tables) from a curated corpus."""
    q = (query or "").lower()
    best, best_score = None, 0
    for keywords, answer in _HELP:
        score = sum(1 for k in keywords if k in q)
        if score > best_score:
            best, best_score = answer, score
    if best_score > 0:
        return best  # keyword hit is precise — prefer it

    # semantic pass — catches paraphrases the keywords missed
    try:
        from src.agent import embeddings as emb
        _ensure_embeds()
        if _EMBEDS:
            qv = emb.embed(query)
            if qv:
                s_best, s_score = None, _SEMANTIC_THRESHOLD
                for vec, answer in _EMBEDS:
                    sim = emb.cosine(qv, vec)
                    if sim >= s_score:
                        s_best, s_score = answer, sim
                if s_best:
                    return s_best
    except Exception:
        pass

    topics = ", ".join(kw[0] for kw, _ in _HELP)
    return f"I'm not sure about that specific thing — but I can help with topics like: {topics}. Ask me about any of those."
