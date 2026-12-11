# Putting the kitchen screen on a TV

For the person standing in the restaurant. No laptop, no cable, no technical knowledge assumed.
Takes about ten minutes the first time, five once you have done it twice.

Version 1.1 is a plain app window (no browser bar, no web-link verification); hardware check of 1.1 is pending.

Engineering setup lives in `RUNBOOK-android-tv-kds-pilot.md` — you do not need it.

---

## Before you leave the office

Check these, because all three fail at the customer's site rather than yours:

- **The outlet has been switched on for kitchen screens.** Ask whoever handles that. If it has not been, the pairing screen in the dashboard will not exist and you cannot pair anything.
- **The TV is an Android TV** and can reach the internet. Google TV counts. A Fire TV stick does not — it is a different store and this will not install.
- **You know the owner's dashboard login**, or the owner will be there with it. You need the dashboard to get a pairing code.

Carry the short link on your phone: **restrobomb.com/tv**

---

## Step 1 — Install Downloader on the TV

Android TVs will not install an app from a link on their own. Downloader is the free app everybody uses for this.

1. On the TV, open the **Play Store**
2. Search for **Downloader** — the orange icon, by AFTVnews
3. **Install**, then **Open**

## Step 2 — Let Downloader install apps

The TV will block the install otherwise. This is a one-time toggle per TV.

1. **Settings → Apps → Special app access → Install unknown apps**
2. Find **Downloader** in the list
3. Turn it **on**

Some TVs word this differently — "Install unknown apps", "Unknown sources", "Install from unknown sources". It is the same setting. If you cannot find it, do Step 3 first: the TV will show you a blocked message with a **Settings** button that takes you straight there.

## Step 3 — Download and install

1. In Downloader, in the URL box, type: **restrobomb.com/tv**
2. Press **Go**. It downloads — a few seconds on decent wifi.
3. When it finishes, press **Install**
4. Press **Open**

You should now see a screen headed **Pair this kitchen screen**.

## Step 4 — Get a code from the dashboard

Do this on your phone or the owner's laptop, not the TV.

1. Log in to the dashboard
2. **Settings → Kitchen screens**
3. Press **Pair a kitchen screen**
4. Give it a name that says where it is — **"Hot kitchen"**, **"Pass"**, **"Cold section"**. Not "TV 1". If they ever add a second screen, this name is the only way to tell them apart when removing one.
5. It shows a code like **F2K-9XQ**

The code is good for **10 minutes**. If you run over, press the button again for a new one.

## Step 5 — Type the code into the TV

1. On the TV, use the remote to type the code into the **Code** box. Hyphen or no hyphen, upper or lower case — it does not care.
2. Leave the **Server address** box alone. If it has been changed, the board runs with a browser address bar stuck across the top of the screen forever, and it looks broken.
3. Press **Pair this screen**

Within a few seconds the kitchen board appears. That is it — the screen is paired for good. It does not ask for a password again, it survives a power cut, and it keeps working through app updates.

---

## What to say when

**"There's a bar with a web address across the top."**
Known, cosmetic, being fixed on our side — the board works normally. Do not try to fix it at the TV. Tell the office which outlet it happened at.

**"It says the code did not work."**
Codes expire after 10 minutes. Generate a new one and type it again. If it fails twice in a row, wait a minute before the next try — pairing more than a few screens in quick succession from the same restaurant makes the system pause briefly. The screen tells you when it is waiting.

**"The screen went to sleep during service."**
Turn off the TV's own screensaver and sleep timer: **Settings → Device Preferences → Screen saver → set to Off**. Do this before you leave; it is the single most common complaint.

**"Nothing is showing on the board."**
Normal if there are no live orders. Have the kitchen punch one order and watch it appear. If it does not, check the TV is on the restaurant's wifi.

**"It says this screen was removed."**
Somebody removed it from the dashboard, or the outlet was switched off for kitchen screens. Pair it again from Step 4.

---

## Removing a screen

If a TV is replaced, stolen, or goes back to the shop, **remove it in the dashboard** — Settings → Kitchen screens → Remove, on the row whose name matches. It stops working within a minute.

Do this before the TV leaves the building. A paired screen keeps working until it is removed, and it can see the restaurant's live orders.

---

## Updates

You only ever do this install once. When a new version is released, the TV itself shows an **Install KDS update** button on screen. The restaurant can press it themselves, or you can on your next visit. No reinstall, no re-pairing.
