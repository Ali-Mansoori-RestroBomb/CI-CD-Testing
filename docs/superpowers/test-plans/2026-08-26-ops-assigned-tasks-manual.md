# Operations — assigned tasks, compliance and awards: manual test pass

**Branch:** `chain-product`  ·  **DB:** `restrobomb_test`  ·  **Store:** Sip & Kush only

| | |
|---|---|
| Dashboard | http://localhost:5180 |
| API | http://localhost:8010 (test DB, crons off, WhatsApp off) |
| Chain console | http://localhost:5180/group/login |
| COO login | `coo-optest@test.local` / `OpsTest12345!` |

The dashboard on **5174** and the API on **8000** are your existing servers from the
main folder — untouched, still on `test`. Use **5180** for this pass.

---

## A — Outlet: the Tasks tab

**A1. The tab exists.** Sign in as the Sip & Kush owner → **Operations**. Expect four
tabs: Today · Tasks · Report · Build.

**A2. Assign a one-off to a person.** Tasks → New task. Title, pick **a person**
(Rajesh, Priya, Bipin…), due today, proof **Photo**. Assign it.
→ It appears in the list, "To do", the person's name under the title.

**A3. Proof is enforced.** Press **Mark done** without attaching anything.
→ Refused: "This task needs a photo." Attach one, Mark done. → "Done".

**A4. Review and send back.** As owner, on the submitted task press **Send back**
with the reason box empty. → Refused: "Say what is wrong, so it can be fixed."
Type a reason, Send back. → "Sent back", reason shown, **Mark done available again**.

**A5. Resubmit and accept.** Mark done again → Accept. → "Accepted", no further controls.

**A6. The timeline.** Press **History** on that task.
→ created → assigned → marked it done → sent it back → marked it done → accepted,
oldest first, each with a name and a time. **Nothing blank.**

**A7. Reviewing nothing is refused.** On a task still "To do", confirm there is **no**
Accept/Send-back control. (The server refuses it too — this is the record never being
able to say a COO accepted work nobody did.)

---

## B — Outlet: recurring standards

**B1. Create one.** Build tab → the recurring standard form. "Deep clean the fryer",
**Weekly → Sunday only**, assign to Kitchen, proof Photo.

**B2. It refuses a rule that would never run.** Try Weekly with **no day ticked**.
→ "Pick at least one day of the week." *(A weekly rule with no days matches no day at
all — it would sit there looking configured and never once produce a task.)*

**B3. It lands on the right day.** Tasks tab → set the date to the **next Sunday**.
→ the fryer task is there. Set it to a **Monday** → it is not.

**B4. One per day, not two.** On that Sunday, refresh three or four times.
→ still exactly one fryer task.

**B5. Editing the standard does not rewrite history.** Rename the standard, then go
back to that Sunday's already-created task. → it still shows the **old** title.

---

## C — Outlet: the Report tab

**C1. It loads.** Report tab → four headline figures, default range last 30 days.

**C2. Never-fired is outside the percentage.** The **Never fired** figure is its own
number, labelled "not counted in the rate". *(These are tasks fed by a system signal
that never fired — an outlet that never pauses Swiggy never resumes it, so counting
them as misses would peg a branch doing everything right at a permanent ceiling.)*

**C3. Nothing due reads as nothing due.** Set the range to a month with no activity
(e.g. Jan 2026). → **"No work was due"**, *not* 0%.

**C4. Every rate carries its denominator.** In "Who is keeping up" and "Which task
fails most", each row shows `x of y` beside the percentage. Worst first.

**C5. Unclaimed is its own bucket.** Leave a **role**-assigned task undone for a past
day. → it appears under **Unclaimed** against the role, and is **not** counted against
any individual.

**C6. Photo proof.** The Photo section lists one row per photo with the person and date,
and View opens it.

**C7. A cashier cannot read it.** Sign in as a cashier → Operations.
→ Today and Tasks are there; **Report and Build are not**.

---

## D — Outlet: the award (silent)

**D1. Award somebody.** Report tab → a person's row → **Award** → reason → Save award.
→ their row now shows an **Awarded** badge and no second Award button.

**D2. It cannot be double-recorded.** Reload, try again. → still one award, no error.

**D3. It is genuinely silent.** As that employee, check the notification bell and the
Ops screens. → **nothing at all about the award.** That is the decision, not a bug.

---

## E — Chain console

Sign out. Go to **/group/login** as `coo-optest@test.local` / `OpsTest12345!`.

**E1. The COO can see Operations.** The left nav shows **Operations**.
*(Both halves of the fix: the chain module makes the screen visible, and the branch
tick lets them act once inside one.)*

**E2. Assign into a branch.** Operations → Tasks → New task → pick a branch, a role,
a due date, proof Photo. → created; open that branch's own Tasks tab and it is there,
marked as coming from head office.

**E3. Compliance ranks worst first.** Operations → **Compliance**.
→ branches ordered lowest completion first, each with `x of y`, and a chain average
that says **which** branches it is over.

**E4. A branch not using Operations is not 0%.** *(Both test branches have ops on, so
to see this: turn the flag off for Test Branch B —
`USE_DEV_DB=1 node src/scripts/set-store-flag.js ops off "Test Branch B" --apply`,
reload, confirm it reads **"Not using Operations yet"** and is excluded from the
average and sorted last, then turn it back on.)*

**E5. Drill in.** Click **Open <branch>** → the same report the outlet's own Report tab
shows. Award somebody from here → the badge appears, and that award does **not** mark
anyone in the other branch.

**E6. A CFO cannot see any of it.** Sign in as `cfotest@test.com`.
→ **no Operations item in the nav.**

---

## What I most want to hear about

1. Anything in the **timeline** that reads blank, or out of order.
2. A **percentage that feels wrong** — especially one that looks like a miss for work
   that could not have been done.
3. Anywhere the **award leaks to the employee**.
4. Any screen where a branch that failed, or one not using ops, reads as **0%**.
