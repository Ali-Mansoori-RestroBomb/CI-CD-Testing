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
