from pathlib import Path
from src.ingest.zomato_scrape import parse_listing_page

HTML = (Path(__file__).parent / "fixtures/zomato_sample.html").read_text()

def test_parse_listing_yields_restaurants():
    results = list(parse_listing_page(HTML, area="Bandra West"))
    assert len(results) == 2  # 2 Restaurant entries; 1 non-restaurant skipped
    r = results[0]
    assert r.source == "zomato"
    assert r.name
    assert r.rating in (4.3, 4.5)
    assert r.review_count in (5421, 8543)

def test_parse_skips_non_restaurant_jsonld():
    html_only_webpage = '''<html><head>
    <script type="application/ld+json">{"@type":"WebPage","name":"X"}</script>
    </head></html>'''
    assert list(parse_listing_page(html_only_webpage, area="X")) == []

def test_parse_extracts_url_slug_as_source_id():
    results = list(parse_listing_page(HTML, area="Bandra West"))
    slugs = {r.source_id for r in results}
    assert any("bombay-canteen" in s for s in slugs)
