"""Generate RestroBomb product-overview deck (12 slides, 16:9 PPTX).

Leave-behind for owners after a sales demo. Run:
    python3 tools/generate-product-overview-deck.py
Output: docs/sales/RestroBomb-Product-Overview.pptx
"""

from pathlib import Path

from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE, MSO_CONNECTOR
from pptx.enum.text import PP_ALIGN, MSO_ANCHOR
from pptx.util import Inches, Pt, Emu

# ── Palette ──────────────────────────────────────────────────────────────────
ORANGE        = RGBColor(0xEA, 0x58, 0x0C)   # primary
ORANGE_DEEP   = RGBColor(0xC2, 0x41, 0x0C)
ORANGE_50     = RGBColor(0xFF, 0xF7, 0xED)
ORANGE_100    = RGBColor(0xFF, 0xED, 0xD5)
ORANGE_200    = RGBColor(0xFE, 0xD7, 0xAA)

SLATE_950     = RGBColor(0x08, 0x0D, 0x1A)
SLATE_900     = RGBColor(0x0F, 0x17, 0x2A)
SLATE_800     = RGBColor(0x1F, 0x29, 0x37)
SLATE_700     = RGBColor(0x33, 0x41, 0x55)
SLATE_600     = RGBColor(0x47, 0x55, 0x69)
SLATE_500     = RGBColor(0x64, 0x74, 0x8B)
SLATE_400     = RGBColor(0x94, 0xA3, 0xB8)
SLATE_200     = RGBColor(0xE2, 0xE8, 0xF0)
SLATE_100     = RGBColor(0xF1, 0xF5, 0xF9)
SLATE_50      = RGBColor(0xF8, 0xFA, 0xFC)
WHITE         = RGBColor(0xFF, 0xFF, 0xFF)

EMERALD_500   = RGBColor(0x10, 0xB9, 0x81)
AMBER_400     = RGBColor(0xFB, 0xBF, 0x24)

SLIDE_W = Inches(13.333)
SLIDE_H = Inches(7.5)

FONT = "Calibri"

# ── Shape helpers ────────────────────────────────────────────────────────────

def no_line(shape):
    shape.line.fill.background()


def fill(shape, color):
    shape.fill.solid()
    shape.fill.fore_color.rgb = color


def rect(slide, left, top, width, height, color, *, outline=False,
         outline_color=None, outline_weight=0.75, shape=MSO_SHAPE.RECTANGLE):
    r = slide.shapes.add_shape(shape, left, top, width, height)
    fill(r, color)
    if outline and outline_color is not None:
        r.line.color.rgb = outline_color
        r.line.width = Pt(outline_weight)
    else:
        no_line(r)
    return r


def rounded(slide, left, top, width, height, color, *, radius=0.08,
            outline_color=None, outline_weight=0.75):
    r = slide.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, left, top, width, height)
    fill(r, color)
    r.adjustments[0] = radius
    if outline_color is not None:
        r.line.color.rgb = outline_color
        r.line.width = Pt(outline_weight)
    else:
        no_line(r)
    return r


def text(slide, left, top, width, height, content, *, size=14, bold=False,
         color=SLATE_800, align=PP_ALIGN.LEFT, anchor=MSO_ANCHOR.TOP,
         font=FONT, letter_space=None, italic=False):
    tb = slide.shapes.add_textbox(left, top, width, height)
    tf = tb.text_frame
    tf.word_wrap = True
    for attr in ("margin_left", "margin_right", "margin_top", "margin_bottom"):
        setattr(tf, attr, 0)
    tf.vertical_anchor = anchor
    p = tf.paragraphs[0]
    p.alignment = align
    run = p.add_run()
    run.text = content
    run.font.name = font
    run.font.size = Pt(size)
    run.font.bold = bold
    run.font.italic = italic
    run.font.color.rgb = color
    return tb


def bullet_lines(slide, left, top, width, height, items, *, size=13,
                 color=SLATE_700, bullet_color=ORANGE, line_gap=6):
    tb = slide.shapes.add_textbox(left, top, width, height)
    tf = tb.text_frame
    tf.word_wrap = True
    for attr in ("margin_left", "margin_right", "margin_top", "margin_bottom"):
        setattr(tf, attr, 0)
    for i, it in enumerate(items):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        p.alignment = PP_ALIGN.LEFT
        p.space_after = Pt(line_gap)
        dot = p.add_run()
        dot.text = "■  "
        dot.font.name = FONT
        dot.font.size = Pt(size - 2)
        dot.font.bold = True
        dot.font.color.rgb = bullet_color
        body = p.add_run()
        body.text = it
        body.font.name = FONT
        body.font.size = Pt(size)
        body.font.color.rgb = color
    return tb


# ── Slide chrome ─────────────────────────────────────────────────────────────

def page_chrome(slide, page_num, total=12, on_dark=False):
    meta = SLATE_400 if on_dark else SLATE_500
    # thin top accent
    rect(slide, Inches(0), Inches(0), SLIDE_W, Inches(0.08), ORANGE)
    # footer brand
    text(slide, Inches(0.7), Inches(7.12), Inches(6), Inches(0.3),
         "RestroBomb  ·  Product Overview",
         size=9, color=meta)
    text(slide, Inches(11.5), Inches(7.12), Inches(1.5), Inches(0.3),
         f"{page_num:02d} / {total:02d}",
         size=9, color=meta, align=PP_ALIGN.RIGHT)


def title_block(slide, eyebrow, title, subtitle=None, *, dark=False):
    eyebrow_color = ORANGE
    title_color = SLATE_900 if not dark else WHITE
    sub_color = SLATE_500 if not dark else SLATE_400

    text(slide, Inches(0.7), Inches(0.55), Inches(12), Inches(0.35),
         eyebrow.upper(),
         size=11, bold=True, color=eyebrow_color)
    text(slide, Inches(0.7), Inches(0.95), Inches(12), Inches(0.95),
         title,
         size=34, bold=True, color=title_color)
    rect(slide, Inches(0.7), Inches(1.82), Inches(0.7), Inches(0.06), ORANGE)
    if subtitle:
        text(slide, Inches(0.7), Inches(2.0), Inches(12), Inches(0.55),
             subtitle,
             size=14, color=sub_color)


# ── Feature card grid ────────────────────────────────────────────────────────

def feature_card(slide, x, y, w, h, letter, title, body):
    # Card surface
    rounded(slide, x, y, w, h, WHITE, radius=0.04,
            outline_color=SLATE_200, outline_weight=0.75)
    # Top-left accent ribbon
    rect(slide, x, y, Inches(0.14), h, ORANGE)
    # Icon tile
    tile_size = Inches(0.5)
    tile_x = x + Inches(0.3)
    tile_y = y + Inches(0.3)
    rounded(slide, tile_x, tile_y, tile_size, tile_size, ORANGE_50,
            radius=0.25, outline_color=ORANGE_200, outline_weight=0.5)
    text(slide, tile_x, tile_y, tile_size, tile_size, letter,
         size=16, bold=True, color=ORANGE,
         align=PP_ALIGN.CENTER, anchor=MSO_ANCHOR.MIDDLE)
    # Title
    text(slide, x + Inches(0.95), tile_y - Inches(0.02), w - Inches(1.1),
         Inches(0.35), title, size=13.5, bold=True, color=SLATE_900)
    # Subtitle rule (tiny)
    rect(slide, x + Inches(0.95), tile_y + Inches(0.38), Inches(0.3),
         Inches(0.025), ORANGE)
    # Body
    text(slide, x + Inches(0.3), y + Inches(1.0), w - Inches(0.45),
         h - Inches(1.15), body,
         size=10.5, color=SLATE_700)


def features_grid(slide, cards, *, top=Inches(2.8)):
    """cards: list of (letter, title, body). Renders 3 columns × up to 2 rows."""
    margin_x = Inches(0.7)
    gutter = Inches(0.2)
    area_w = SLIDE_W - margin_x * 2
    n_cols = 3
    col_w = (area_w - gutter * (n_cols - 1)) / n_cols
    rows = (len(cards) + n_cols - 1) // n_cols
    row_h = Inches(1.7) if rows == 2 else Inches(3.4)
    row_gap = Inches(0.18)
    for i, c in enumerate(cards):
        row = i // n_cols
        col = i % n_cols
        x = margin_x + (col_w + gutter) * col
        y = top + (row_h + row_gap) * row
        feature_card(slide, x, y, col_w, row_h, *c)


# ═════════════════════════════════════════════════════════════════════════════
# Slide 1 — Cover
# ═════════════════════════════════════════════════════════════════════════════

def slide_cover(prs):
    s = prs.slides.add_slide(prs.slide_layouts[6])
    # Base dark
    rect(s, Inches(0), Inches(0), SLIDE_W, SLIDE_H, SLATE_950)

    # Decorative stack: three offset rotated orange rectangles (right edge)
    deco_x = Inches(9.0)
    rounded(s, deco_x + Inches(1.2), Inches(-1.5), Inches(6), Inches(6),
            ORANGE_DEEP, radius=0.08)
    rounded(s, deco_x + Inches(0.4), Inches(1.4), Inches(6), Inches(6),
            ORANGE, radius=0.08)
    rounded(s, deco_x, Inches(4.0), Inches(5.5), Inches(5.5),
            SLATE_900, radius=0.08)

    # Corner triangle accents
    tri = s.shapes.add_shape(MSO_SHAPE.RIGHT_TRIANGLE, Inches(-0.4),
                             Inches(-0.4), Inches(2.6), Inches(2.6))
    fill(tri, ORANGE)
    no_line(tri)

    # Wordmark lockup
    text(s, Inches(0.7), Inches(0.55), Inches(6), Inches(0.4),
         "RESTROBOMB", size=13, bold=True, color=WHITE, letter_space=True)
    text(s, Inches(0.7), Inches(0.95), Inches(6), Inches(0.35),
         "THE RESTAURANT OS", size=10, bold=True, color=ORANGE_200)

    # Hairline separator
    rect(s, Inches(0.7), Inches(1.55), Inches(0.6), Inches(0.05), ORANGE)

    # Hero headline
    text(s, Inches(0.7), Inches(2.35), Inches(8.8), Inches(1.05),
         "One OS for",
         size=48, bold=True, color=WHITE)
    text(s, Inches(0.7), Inches(3.25), Inches(9.5), Inches(1.3),
         "Restaurants & Bars.",
         size=60, bold=True, color=ORANGE)

    # Sub lede
    text(s, Inches(0.7), Inches(4.75), Inches(9), Inches(0.5),
         "Orders, floor, kitchen, bar, POS, inventory, delivery and AI — on one screen.",
         size=15, color=SLATE_400)

    # Module pills
    modules = ["QR Ordering", "Waiter POS", "Bar Ops", "KDS", "Inventory",
               "Delivery", "AI Brain"]
    pill_y = Inches(5.6)
    pill_x = Inches(0.7)
    for m in modules:
        w = Inches(0.11 * len(m) + 0.4)
        rounded(s, pill_x, pill_y, w, Inches(0.38), SLATE_900,
                radius=0.5, outline_color=SLATE_700,
                outline_weight=0.75)
        text(s, pill_x, pill_y, w, Inches(0.38), m,
             size=10, bold=True, color=SLATE_200,
             align=PP_ALIGN.CENTER, anchor=MSO_ANCHOR.MIDDLE)
        pill_x = pill_x + w + Inches(0.08)

    # Bottom meta bar
    rect(s, Inches(0), Inches(7.1), SLIDE_W, Inches(0.4), SLATE_900)
    text(s, Inches(0.7), Inches(7.15), Inches(8), Inches(0.3),
         "Product overview  ·  A leave-behind for owners and operators",
         size=10, color=SLATE_400)
    text(s, Inches(10.5), Inches(7.15), Inches(2.5), Inches(0.3),
         "restrobomb.com",
         size=10, bold=True, color=ORANGE_200,
         align=PP_ALIGN.RIGHT)


# ═════════════════════════════════════════════════════════════════════════════
# Slide 2 — The RestroBomb Loop
# ═════════════════════════════════════════════════════════════════════════════

def slide_loop(prs):
    s = prs.slides.add_slide(prs.slide_layouts[6])
    page_chrome(s, 2)
    title_block(s, "Slide 02  ·  How it works", "The RestroBomb Loop.",
                "Every order flows through one connected system — no toggling between apps.")

    steps = [
        ("SCAN",  "Guest scans the table QR; PWA opens on their phone."),
        ("ORDER", "Browse, open a tab, or join a group cart."),
        ("FIRE",  "Food to the kitchen display, drinks to the bar."),
        ("SERVE", "Mark ready. The guest's phone updates live."),
        ("PAY",   "UPI, card, cash or split — settled at the table."),
        ("LEARN", "Review logged. Brain learns. Tomorrow runs smarter."),
    ]

    # Lay out circles + connectors
    n = len(steps)
    left = Inches(0.9)
    right = SLIDE_W - Inches(0.9)
    span = right - left
    circle_d = Inches(0.95)
    top = Inches(3.15)
    centers_y = top + circle_d / 2
    # compute centers
    centers = []
    for i in range(n):
        cx = left + circle_d / 2 + (span - circle_d) * (i / (n - 1))
        centers.append(cx)

    # Connector bar (horizontal hairline, behind circles)
    bar_y = centers_y - Emu(9000)
    rect(s, centers[0], bar_y, centers[-1] - centers[0], Inches(0.03),
         SLATE_200)

    # Circles
    for i, (label, body) in enumerate(steps):
        cx = centers[i]
        circ_x = cx - circle_d / 2
        # outer ring
        rounded(s, circ_x, top, circle_d, circle_d, WHITE,
                radius=0.5, outline_color=ORANGE, outline_weight=2.25)
        # inner filled dot
        inner_d = Inches(0.55)
        rounded(s, cx - inner_d / 2, top + (circle_d - inner_d) / 2, inner_d,
                inner_d, ORANGE, radius=0.5)
        # number
        text(s, circ_x, top, circle_d, circle_d, str(i + 1),
             size=16, bold=True, color=WHITE,
             align=PP_ALIGN.CENTER, anchor=MSO_ANCHOR.MIDDLE)
        # label below
        text(s, circ_x - Inches(0.5), top + circle_d + Inches(0.15),
             circle_d + Inches(1.0), Inches(0.35), label,
             size=13, bold=True, color=SLATE_900, align=PP_ALIGN.CENTER)
        # body below label — narrow enough to not collide with neighbouring steps
        body_w = Inches(1.9)
        text(s, cx - body_w / 2, top + circle_d + Inches(0.55),
             body_w, Inches(1.3), body,
             size=10.5, color=SLATE_600, align=PP_ALIGN.CENTER)

    # Channels strip (bottom)
    strip_y = Inches(6.1)
    rounded(s, Inches(0.7), strip_y, SLIDE_W - Inches(1.4), Inches(0.75),
            SLATE_50, radius=0.2, outline_color=SLATE_200)
    text(s, Inches(0.95), strip_y + Inches(0.12), Inches(3.5), Inches(0.25),
         "EVERY CHANNEL, SAME LOOP", size=10, bold=True, color=ORANGE)
    channels = ["Dine-in", "Bar Tabs", "Takeaway", "Counter", "Delivery",
                "Swiggy", "Zomato", "Room Service"]
    cx = Inches(0.95)
    cy = strip_y + Inches(0.4)
    for ch in channels:
        w = Inches(0.1 * len(ch) + 0.4)
        rounded(s, cx, cy, w, Inches(0.28), WHITE, radius=0.5,
                outline_color=SLATE_200, outline_weight=0.5)
        text(s, cx, cy, w, Inches(0.28), ch, size=9.5, bold=True,
             color=SLATE_700, align=PP_ALIGN.CENTER, anchor=MSO_ANCHOR.MIDDLE)
        cx = cx + w + Inches(0.08)


# ═════════════════════════════════════════════════════════════════════════════
# Content-slide factory
# ═════════════════════════════════════════════════════════════════════════════

def content_slide(prs, page, eyebrow, title, subtitle, cards, footer_note=None):
    s = prs.slides.add_slide(prs.slide_layouts[6])
    # Faint canvas
    rect(s, Inches(0), Inches(0), SLIDE_W, SLIDE_H, SLATE_50)
    page_chrome(s, page)
    title_block(s, eyebrow, title, subtitle)
    features_grid(s, cards)
    if footer_note:
        rounded(s, Inches(0.7), Inches(6.55), SLIDE_W - Inches(1.4),
                Inches(0.45), SLATE_900, radius=0.3)
        text(s, Inches(0.95), Inches(6.55), Inches(1.9), Inches(0.45),
             "KEY TAKEAWAY", size=9.5, bold=True, color=ORANGE_200,
             align=PP_ALIGN.LEFT, anchor=MSO_ANCHOR.MIDDLE)
        text(s, Inches(2.85), Inches(6.55), SLIDE_W - Inches(3.55),
             Inches(0.45), footer_note, size=11.5, bold=True, color=WHITE,
             anchor=MSO_ANCHOR.MIDDLE)
    return s


# ═════════════════════════════════════════════════════════════════════════════
# Slides 3-11 — content
# ═════════════════════════════════════════════════════════════════════════════

def slide_guest(prs):
    content_slide(
        prs, 3, "Slide 03  ·  Guest experience",
        "Guests Order Without Apps. Without Waiting.",
        "The Customer PWA meets guests where they already are — on their phone, at the table.",
        [
            ("Q", "QR scan to menu",
             "Full menu opens instantly in the browser. No download, no account, no friction."),
            ("V", "Rich menu",
             "Variants (AC/Non-AC, Half/Full), allergens, veg/non-veg markers and photos."),
            ("G", "Group ordering",
             "6-digit join code lets everyone at the table add to one shared cart and split later."),
            ("L", "Live tracking",
             "Received → preparing → ready → served. The guest's phone updates in real time."),
            ("W", "Smart waitlist",
             "When tables are full, guests join the waitlist and get pinged over WhatsApp."),
            ("H", "Installable PWA",
             "Adds a RestroBomb tile to their home screen, works offline, remembers them next visit."),
        ],
        footer_note="Zero app-store friction · works on every phone · guest knows what's happening at every step.",
    )


def slide_floor(prs):
    content_slide(
        prs, 4, "Slide 04  ·  Dine-in floor",
        "Run The Floor Without Chaos.",
        "A visual table map, mobile waiter POS and sessions that manage themselves.",
        [
            ("M", "Live table map",
             "See every table's status, age of session and current bill value at a glance."),
            ("T", "Waiter Take-Order",
             "On any phone: pick a table, add items, fire the KOT — under ten seconds."),
            ("S", "Auto sessions",
             "Sessions open on the first order and auto-close the moment payment clears."),
            ("Z", "Zone pricing",
             "AC, Non-AC and Rooftop each carry their own rates — applied automatically."),
            ("X", "Split / merge / transfer",
             "Split a bill, merge two tables or transfer orders without rewriting a single ticket."),
            ("P", "Thermal printing",
             "KOTs to the kitchen, GST-compliant bills to the guest — via the local print-agent."),
        ],
        footer_note="One screen runs the whole floor · mobile-first for waiters · zero double-entry.",
    )


def slide_bar(prs):
    content_slide(
        prs, 5, "Slide 05  ·  Bar operations",
        "Purpose-Built For Bars.",
        "Tabs, happy hour, bottle service, pour tracking — the things generic POS systems skip.",
        [
            ("T", "Open tabs",
             "Start a running bill at the bar or the table; hold a card on file and close on exit."),
            ("H", "Happy-hour pricing",
             "Time-windowed auto-discounts, zone-aware (bar / lounge / rooftop) with no staff input."),
            ("B", "Bottle service",
             "Assign a bottle to a table, track remaining pegs, flag refills automatically."),
            ("C", "Cocktail modifiers",
             "Neat, rocks, double, salt rim, mixer swap — each with its own price uplift."),
            ("A", "Age verification",
             "Bartender confirms ID in one tap before any liquor item is fired to the bar KDS."),
            ("P", "Pour tracking",
             "Every drink deducts millilitres from the bottle in real time — shrinkage is visible."),
        ],
        footer_note="Tabs and card-on-file · happy hour automation · pour-level inventory down to the peg.",
    )


def slide_kds(prs):
    content_slide(
        prs, 6, "Slide 06  ·  Kitchen & bar display",
        "Stations See Orders The Moment They're Placed.",
        "Separate KDS screens for food and bar — prep happens in parallel, not in sequence.",
        [
            ("K", "Kitchen + Bar KDS",
             "Independent screens so drinks don't wait on food and the kitchen isn't blocked by a cocktail."),
            ("R", "Real-time feed",
             "Socket-powered ticket flow. No refresh, no polling, no missed orders."),
            ("A", "Ageing visuals",
             "Tickets turn amber, then red, as wait time climbs — easy to triage at a glance."),
            ("S", "AI cook-sequence",
             "The brain suggests what to fire next to minimise total table time across tickets."),
            ("B", "Bottleneck alerts",
             "Flags the station dragging prep times so you can re-staff or re-route on the fly."),
            ("I", "Item-level ready",
             "Mark single items ready; the guest's PWA updates the same second you tap."),
        ],
        footer_note="Food and bar in parallel · live without refresh · ageing + bottleneck alerts baked in.",
    )


def slide_fastpos(prs):
    content_slide(
        prs, 7, "Slide 07  ·  Fast POS",
        "Counter POS That Keeps Up With Rush Hour.",
        "One POS for QSR counters, cafes, bar counters and takeaway — same muscle memory everywhere.",
        [
            ("C", "Category + grid UI",
             "Tap chips and large tiles. Tuned for touch screens and mouse equally."),
            ("K", "Keyboard shortcuts",
             "1–9 quick-add, Tab / Enter / Esc / F1 — cashiers who know the menu move at speed."),
            ("M", "Mobile-first",
             "Sticky footer cart + slide-up sheet on phones, full sidebar on desktop. One engine."),
            ("U", "Customer capture",
             "Name + phone inline. Powers SMS receipts, loyalty and repeat-visit signals."),
            ("S", "Split payments",
             "Part UPI, part cash, part card on one bill — reconciled automatically to your books."),
            ("A", "Any format",
             "QSR, cafe, bar counter, cloud kitchen, takeaway — train once, use everywhere."),
        ],
        footer_note="Touch or keyboard · phone, tablet or desktop · split-payment native.",
    )


def slide_inventory(prs):
    content_slide(
        prs, 8, "Slide 08  ·  Inventory & recipes",
        "One Inventory. Food, Bar, Everything.",
        "A single source of truth for every ingredient, every bottle and every recipe.",
        [
            ("B", "Recipe BOM",
             "Bill of Materials per dish and cocktail. Every order auto-deducts the right ingredients."),
            ("L", "Liquor by peg",
             "Track bottles in pegs, shots and millilitres. Low-stock alerts before you run dry."),
            ("O", "Auto sold-out",
             "When a recipe can't be served, the dish or cocktail flips unavailable on the menu."),
            ("P", "AI par levels",
             "Suggested par refreshes nightly. Owners accept with one click — no guessing."),
            ("S", "POs & suppliers",
             "Purchase orders, supplier directory, daily stock, waste log and stock-takes on one screen."),
            ("T", "One mutator, one truth",
             "Every stock change flows through one write path — the books always reconcile."),
        ],
        footer_note="Food + bar in one system · AI-suggested pars · auto sold-out menu.",
    )


def slide_aggregator(prs):
    content_slide(
        prs, 9, "Slide 09  ·  Delivery & aggregator hub",
        "Swiggy, Zomato & Your Own Delivery — In One Screen.",
        "No more tablet juggling. Every channel lands on the same POS and the same KDS.",
        [
            ("S", "Swiggy + Zomato live",
             "Integrated via the Dyno middleware — orders arrive in seconds, not minutes."),
            ("R", "Ring modal",
             "Full-screen alert with sound the moment an aggregator order lands. Accept or reject in one tap."),
            ("M", "Item mapping wizard",
             "Bulk-connect your menu to Swiggy / Zomato IDs — a job that usually takes hours, in one pass."),
            ("P", "One-click pause",
             "Kitchen slammed? Pause a vendor. Resume when you're ready — no phone calls, no missed orders."),
            ("F", "Fleet PWA for riders",
             "Assign, track and confirm deliveries with your own riders — no third-party rider app."),
            ("A", "Alerts, not silences",
             "Unmapped items, parse failures and duplicate orders surface as actionable operator alerts."),
        ],
        footer_note="Swiggy + Zomato + own-brand delivery · one inbox · one team.",
    )


def slide_brain(prs):
    content_slide(
        prs, 10, "Slide 10  ·  AI brain",
        "Your Restaurant, Answering Questions About Itself.",
        "The RestroBomb Brain reads every order, review and stock log — then talks to you in plain English.",
        [
            ("A", "Ask Your Restaurant",
             "Natural-language Q&A: “Why were Tuesday sales low?”, “Top 5 dishes last month?”"),
            ("P", "Daily Pulse",
             "Revenue, orders, alerts and predictions waiting for you before the shutter opens."),
            ("M", "Menu Doctor",
             "Stars, puzzles, dogs and workhorses — know what to promote, re-price or cut."),
            ("F", "Forecasts",
             "7–30 day revenue forecasts, daily prep quantities and expected ingredient stock."),
            ("O", "Offer engine",
             "Dead-hour and expiring-stock discount suggestions — activate in one tap."),
            ("N", "Customer nudges",
             "Idle cart, pre-checkout and post-order prompts that lift average order value automatically."),
        ],
        footer_note="Plain English in · decisions out · every owner becomes a data analyst by Monday morning.",
    )


def slide_dashboard(prs):
    content_slide(
        prs, 11, "Slide 11  ·  Dashboard & analytics",
        "Know Everything. From Anywhere.",
        "Live operational numbers, not end-of-month spreadsheets.",
        [
            ("T", "Today's Report",
             "Totals, pipeline and channel split (dine-in, bar, delivery, counter, room) — live."),
            ("P", "Payment split",
             "UPI vs card vs cash vs unpaid, plus hourly revenue curve and the day's top-5 items."),
            ("W", "Weekly AI digest",
             "Every Monday 8 AM IST — the 5 things that mattered last week, sent to your inbox."),
            ("S", "Staff insights",
             "Who's fastest, who's slipping, who's the MVP — scored on real order data, not vibes."),
            ("A", "Push alerts",
             "New orders, low stock, negative reviews, SLA breaches — on your phone, the moment they happen."),
            ("I", "GST invoices",
             "Compliant PDF invoices, one-click email or WhatsApp share. Multi-outlet superadmin view built-in."),
        ],
        footer_note="Live today, not yesterday · AI-written weekly digest · multi-outlet ready from day one.",
    )


# ═════════════════════════════════════════════════════════════════════════════
# Slide 12 — Get started
# ═════════════════════════════════════════════════════════════════════════════

def slide_closing(prs):
    s = prs.slides.add_slide(prs.slide_layouts[6])
    # Split: left light, right slate
    rect(s, Inches(0), Inches(0), SLIDE_W, SLIDE_H, SLATE_50)
    rect(s, Inches(7.8), Inches(0), SLIDE_W - Inches(7.8), SLIDE_H, SLATE_950)
    page_chrome(s, 12)

    # ── Left column header (manual — capped to left panel width) ──
    text(s, Inches(0.7), Inches(0.55), Inches(6.8), Inches(0.35),
         "SLIDE 12  ·  GET STARTED",
         size=11, bold=True, color=ORANGE)
    text(s, Inches(0.7), Inches(0.95), Inches(6.8), Inches(0.7),
         "Simple to roll out.",
         size=32, bold=True, color=SLATE_900)
    text(s, Inches(0.7), Inches(1.65), Inches(6.8), Inches(0.7),
         "Built for teams.",
         size=32, bold=True, color=ORANGE)
    rect(s, Inches(0.7), Inches(2.45), Inches(0.6), Inches(0.05), ORANGE)
    text(s, Inches(0.7), Inches(2.6), Inches(6.8), Inches(0.6),
         "One week from signature to first live order. Your team trains once and owns it.",
         size=13, color=SLATE_500)

    # Roll-out cards (2x2)
    cards = [
        ("R", "Roles, built in",
         "Owner · Manager · Supervisor · Kitchen · Bartender · Cashier · Rider."),
        ("D", "Any device",
         "Laptop, tablet, phone, KDS screen — everything runs in the browser."),
        ("P", "Thermal printing",
         "Local print-agent bridges ESC/POS printers for KOTs and GST bills."),
        ("O", "Guided onboarding",
         "Menu import, tables, zones, QR codes — generated for you in the wizard."),
    ]
    grid_left = Inches(0.7)
    grid_w = Inches(6.8)
    card_w = (grid_w - Inches(0.2)) / 2
    card_h = Inches(1.55)
    row_gap = Inches(0.18)
    for i, c in enumerate(cards):
        col = i % 2
        row = i // 2
        x = grid_left + (card_w + Inches(0.2)) * col
        y = Inches(3.55) + (card_h + row_gap) * row
        feature_card(s, x, y, card_w, card_h, *c)

    # ── Right column — CTA ──
    # Eyebrow with arrow
    rounded(s, Inches(8.1), Inches(0.7), Inches(0.5), Inches(0.5),
            ORANGE, radius=0.25)
    text(s, Inches(8.1), Inches(0.7), Inches(0.5), Inches(0.5), "→",
         size=18, bold=True, color=WHITE,
         align=PP_ALIGN.CENTER, anchor=MSO_ANCHOR.MIDDLE)
    text(s, Inches(8.75), Inches(0.75), Inches(4.3), Inches(0.4),
         "NEXT STEP", size=11, bold=True, color=ORANGE_200,
         anchor=MSO_ANCHOR.MIDDLE)

    # Headline
    text(s, Inches(8.1), Inches(1.55), Inches(5.0), Inches(0.8),
         "Reply to this deck.",
         size=30, bold=True, color=WHITE)
    text(s, Inches(8.1), Inches(2.35), Inches(5.0), Inches(0.8),
         "We'll schedule your go-live.",
         size=20, bold=True, color=ORANGE_200)

    # Divider
    rect(s, Inches(8.1), Inches(3.45), Inches(5.0), Inches(0.03), SLATE_800)

    # Timeline
    text(s, Inches(8.1), Inches(3.65), Inches(5.0), Inches(0.3),
         "WHAT HAPPENS NEXT", size=10, bold=True, color=ORANGE_200)
    plan = [
        ("Day 1",   "Onboarding call — menu, tables, QR generation."),
        ("Day 2-5", "Team training, printer setup, hardware rollout."),
        ("Day 6",   "Soft-launch with a real service. We're on standby."),
        ("Day 7",   "Full go-live. Owner dashboard, AI brain and all."),
    ]
    line_y = Inches(4.0)
    for label, body in plan:
        rounded(s, Inches(8.1), line_y, Inches(0.8), Inches(0.32),
                ORANGE, radius=0.4)
        text(s, Inches(8.1), line_y, Inches(0.8), Inches(0.32), label,
             size=9, bold=True, color=WHITE, align=PP_ALIGN.CENTER,
             anchor=MSO_ANCHOR.MIDDLE)
        text(s, Inches(9.05), line_y, Inches(4.1), Inches(0.32), body,
             size=10.5, color=SLATE_200, anchor=MSO_ANCHOR.MIDDLE)
        line_y = line_y + Inches(0.46)

    # Wordmark footer
    rect(s, Inches(8.1), Inches(6.2), Inches(5.0), Inches(0.03), SLATE_800)
    text(s, Inches(8.1), Inches(6.35), Inches(5.0), Inches(0.35),
         "RESTROBOMB", size=14, bold=True, color=WHITE)
    text(s, Inches(8.1), Inches(6.65), Inches(5.0), Inches(0.3),
         "restrobomb.com  ·  the restaurant OS",
         size=10, color=SLATE_400)


# ═════════════════════════════════════════════════════════════════════════════

def build(output: Path):
    prs = Presentation()
    prs.slide_width = SLIDE_W
    prs.slide_height = SLIDE_H

    slide_cover(prs)
    slide_loop(prs)
    slide_guest(prs)
    slide_floor(prs)
    slide_bar(prs)
    slide_kds(prs)
    slide_fastpos(prs)
    slide_inventory(prs)
    slide_aggregator(prs)
    slide_brain(prs)
    slide_dashboard(prs)
    slide_closing(prs)

    output.parent.mkdir(parents=True, exist_ok=True)
    prs.save(output)
    print(f"Wrote {output}  ({output.stat().st_size:,} bytes, "
          f"{len(prs.slides)} slides)")


if __name__ == "__main__":
    repo_root = Path(__file__).resolve().parents[1]
    build(repo_root / "docs" / "sales" / "RestroBomb-Product-Overview.pptx")
