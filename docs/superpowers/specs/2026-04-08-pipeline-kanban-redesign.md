# Pipeline Kanban Board Redesign

## Problem

The current Pipeline page in the superadmin dashboard uses a flat `grid-cols-7` layout with tiny quick-stage buttons. It doesn't feel like a real Kanban board (Trello/Jira). Columns aren't independently scrollable, cards can't be moved intuitively, and the UX is subpar.

## Solution

Redesign `PipelinePage.jsx` into a full-height Kanban board with independently scrollable columns, hover-based arrow navigation for prev/next stage, and a "..." dropdown for jumping to any stage. No new dependencies. No backend changes.

## Scope

**Single file change:** `client/src/pages/superadmin/PipelinePage.jsx`

**No changes to:** FunnelBar metrics, filters, CreateLeadModal, LostReasonModal, LeadDetailDrawer, API endpoints.

---

## Design

### 1. Layout Structure

- Header (title + "Add Lead"), FunnelBar, and Filters remain at top — unchanged.
- Below filters: Kanban board fills remaining viewport height using `calc(100vh - offset)`.
- Board wrapper: `display: flex`, `overflow-x: auto` for horizontal scroll on small screens.
- Each column: `min-w-[220px]`, `flex: 1` to share space evenly on wide screens.
- Each column is a flex-col with:
  - **Sticky header:** colored dot + stage label + count badge, light tinted background at ~5% opacity matching stage color, subtle bottom border.
  - **Scrollable card area:** `overflow-y: auto`, `flex: 1` fills remaining column height.
- Empty columns: dashed border rounded box with "No leads" in muted text.

### 2. Card Design

Each LeadCard displays:
- **Row 1:** Restaurant/lead name (truncated, bold) + "..." menu icon (top-right, visible on hover)
- **Row 2:** Segment badge (colored pill) + city
- **Row 3:** Days-in-stage (left) + follow-up indicator with overdue styling (right)
- **Row 4:** Assignee dropdown (unchanged)

**On hover:**
- Card shadow lifts (`shadow-sm` → `shadow-lg`)
- **Left/right arrow buttons** appear at card edges (vertically centered, small circular `bg-white shadow` buttons). Left hidden on first stage, right hidden on last stage.
- **"..." icon** becomes visible in top-right corner

**Removed:** The current tiny 9px quick-stage buttons below each card are eliminated.

### 3. Interactions

**Arrow buttons (prev/next stage):**
- Click right arrow → move lead to next stage in STAGES sequence
- Click left arrow → move lead to previous stage
- Moving to "lost" always opens LostReasonModal
- Optimistic UI: card moves immediately, API call in background, re-fetch on success/failure

**"..." dropdown menu:**
- Click opens a positioned dropdown listing all stages (except current) with colored dots
- Clicking a stage triggers the move (or LostReasonModal for "lost")
- Closes on click or outside click

**Card body click:** Opens LeadDetailDrawer (unchanged)

### 4. Visual Polish

- Column headers: light tinted background matching stage color (e.g., `bg-blue-500/5` for Contacted)
- Empty columns: slightly more muted appearance
- Card transitions: subtle CSS transition on opacity/transform when appearing
- No animations library needed — pure Tailwind + inline styles

---

## Technical Notes

- STAGES array and stage colors already defined — reuse them
- `handleStageChange` already handles the API call — reuse, add optimistic update
- "..." dropdown is a new local component (StageDropdown) inside PipelinePage.jsx
- Arrow button stage logic: find current stage index in STAGES, +1/-1 for next/prev
- Board height calculation: use a ref or CSS `calc()` based on the elements above
