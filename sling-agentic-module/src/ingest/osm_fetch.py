"""OpenStreetMap Overpass fetcher — free POI base layer."""
import httpx
from typing import Iterator
from src.ingest.schemas import IngestedRestaurant

OVERPASS_URL = "https://overpass-api.de/api/interpreter"
USER_AGENT = "Restrobomb-Finder/0.1 (contact: ops@restrobomb.com)"
QUERY_TPL = """[out:json][timeout:60];
area[name="{area}"]->.searchArea;
(
  node["amenity"="restaurant"](area.searchArea);
  node["amenity"="cafe"](area.searchArea);
  node["amenity"="bar"](area.searchArea);
  node["amenity"="fast_food"](area.searchArea);
);
out body;
"""


def fetch_area(area: str, city: str = "mumbai") -> list[IngestedRestaurant]:
    query = QUERY_TPL.format(area=area)
    return _run_query(query, city=city)


BBOX_QUERY_TPL = """[out:json][timeout:180];
(
  node["amenity"="restaurant"]({bbox});
  node["amenity"="cafe"]({bbox});
  node["amenity"="bar"]({bbox});
  node["amenity"="fast_food"]({bbox});
);
out body;
"""

# Pre-set bboxes (south, west, north, east).
# "mumbai" now covers the full Mumbai Metropolitan Region: Mumbai city +
# Thane + Vasai/Virar + Mira-Bhayander. Users in any of these geolocate
# as "mumbai" for v0; we can split into separate city facets later.
CITY_BBOX = {
    "mumbai": "18.85,72.75,19.55,73.15",
}


def fetch_bbox(bbox: str, city: str = "mumbai") -> list[IngestedRestaurant]:
    """Fetch by raw bbox string 'south,west,north,east'. More reliable than
    area[name] for cities where OSM area tagging is sparse."""
    query = BBOX_QUERY_TPL.format(bbox=bbox)
    return _run_query(query, city=city)


def fetch_city(city: str = "mumbai") -> list[IngestedRestaurant]:
    """Convenience: bbox for a pre-known city."""
    if city not in CITY_BBOX:
        raise ValueError(f"no bbox configured for city '{city}' — add to CITY_BBOX")
    return fetch_bbox(CITY_BBOX[city], city=city)


def _run_query(query: str, city: str) -> list[IngestedRestaurant]:
    # Overpass requires a non-default User-Agent and the data= form body.
    headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
    with httpx.Client(timeout=240, headers=headers) as c:
        r = c.post(
            OVERPASS_URL,
            content=f"data={query}".encode(),
            headers={"Content-Type": "application/x-www-form-urlencoded"},
        )
        r.raise_for_status()
    return list(parse_osm_elements(r.json()["elements"], city=city))


def parse_osm_elements(elements: list[dict], city: str = "mumbai") -> Iterator[IngestedRestaurant]:
    for el in elements:
        tags = el.get("tags") or {}
        name = tags.get("name") or tags.get("name:en")
        if not name:
            continue
        if el.get("type") != "node":
            continue
        cuisines = [c.strip() for c in (tags.get("cuisine") or "").split(";") if c.strip()]
        yield IngestedRestaurant(
            name=name,
            area=tags.get("addr:suburb") or tags.get("addr:city") or "Unknown",
            city=city,
            lat=el["lat"],
            lng=el["lon"],
            cuisines=cuisines,
            source="osm",
            source_id=str(el["id"]),
            raw=el,
        )
