"""Print dessert/street-food category coverage for an area — run before & after a
category backfill to see the gap close.

  PYTHONPATH=. python -m scripts.check_category_coverage --area "Mira Road East"
  PYTHONPATH=. python -m scripts.check_category_coverage --mmr   # whole twin-city
"""
import argparse
from pymongo import MongoClient
from src.config.settings import settings

_CHECKS = {
    "ice cream": r"ice\s*cream",
    "dessert": r"dessert",
    "falooda": r"falooda",
    "cafe/coffee": r"\bcafe\b|café|coffee",
    "bakery/cake": r"bakery|cake|pastry",
    "street food/chaat": r"chaat|street food|vada pav|pav bhaji|bhel",
    "juice/shake": r"juice|shake|smoothie",
    "sweets/mithai": r"mithai|sweet shop|halwai",
}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--area", help="Exact area, e.g. 'Mira Road East'")
    ap.add_argument("--mmr", action="store_true", help="Whole Mira/Bhayander twin-city")
    args = ap.parse_args()

    kw = {"serverSelectionTimeoutMS": 8000}
    if getattr(settings, "mongodb_tls_skip_verify", False):
        kw["tlsAllowInvalidCertificates"] = True
    col = MongoClient(settings.mongodb_uri, **kw).get_default_database().finderrestaurants

    base = {"city": "mumbai", "status": "active"}
    if args.mmr:
        base["area"] = {"$regex": r"mira\s*bhayand[ae]r|mira\s*road|bhayand[ae]r", "$options": "i"}
        label = "Mira/Bhayander"
    elif args.area:
        base["area"] = args.area
        label = args.area
    else:
        ap.error("specify --area or --mmr")

    total = col.count_documents(base)
    print(f"{label}: {total} active docs")
    for name, rx in _CHECKS.items():
        n = col.count_documents({**base, "cuisines": {"$regex": rx, "$options": "i"}})
        print(f"  {name:20s}: {n}")


if __name__ == "__main__":
    main()
