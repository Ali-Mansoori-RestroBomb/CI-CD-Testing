# Chotu Android client — design

Date: 2026-08-12
Status: design, plan pending
Pairs with: `2026-08-12-chotu-person-centric-voice-spine-design.md` (S0). Parallel track.

## Why a native app at all

The Chotu vision is: phone in the apron, earpiece in the ear, all shift, and Chotu speaks up on
his own. **A browser tab cannot do that.** iOS suspends the mic and WebAudio the moment the
screen locks or the tab backgrounds; Android PWAs are throttled hard. Everything built so far
assumes a POS screen that is awake and in front of someone — fine for a captain at a terminal,
wrong for a chef at the tandoor.

So the voice layer must be a native foreground service. The screens do not have to be.

## The shape: Kotlin shell, web screens, native voice

- **Native (Kotlin):** foreground service, on-device wake word, Bluetooth SCO audio in and out,
  Socket.IO, boot auto-start, playback of on-device template lines.
- **Web (existing React dashboard in a WebView):** every screen — POS, spot map, KDS, inventory,
  reports, settings.

This gives all screens on day one with no port and one UI codebase, while the part that must be
native *is* native. Screens can be converted to Compose later, one at a time, with the WebView
remaining the permanent fallback for anything not yet converted. There is no big-bang migration
and no second UI to maintain in the meantime.

**React Native was considered and rejected.** It would be a third UI stack alongside React web
and the existing Kotlin `print-agent-android`, and it does not let us reuse React *web* screens
— different primitives, and the Tailwind-heavy dashboard does not carry over. It would be a
rewrite in a friendlier language, not a reuse.

### The bridge is the interesting part

A JS bridge lets the native voice layer **drive** the WebView. "Chotu, table 4 ka order lena
hai" is heard natively, and the React spot map navigates to table 4's order screen. Voice and
screen stay in sync, and staff can finish by hand whenever that is faster than talking — which
in practice is often.

Traffic is deliberately narrow and one-directional per concern:

| Direction | Purpose |
|---|---|
| native → web | `navigate(route)`, `applyVoiceAction(action)` |
| web → native | `setSpeaking(ms)` (user is talking — defer routine whispers), `sessionReady(staffId, restaurantId)` |

Anything richer belongs on the server, not in the bridge.

## Precedent to follow

`print-agent-android` already solves most of the hard parts and should be mirrored, not
reinvented: `LifecycleService` with `foregroundServiceType="connectedDevice"`, `BOOT_COMPLETED`
auto-start, Socket.IO with token auth, `UpdateChecker` polling `/print-agent/version`, DataStore
prefs, and a unit-test layout under `app/src/test/kotlin`. Same toolchain: Kotlin 2.0, AGP 8.5,
Gradle 8.7, min SDK 24, target SDK 34, JVM target 17.

**Open decision, to settle before implementation:** whether Chotu ships as a second app or as a
capability inside the existing print-agent app. A single app means one install, one socket, one
foreground notification on a device that may be doing both jobs; two apps keep the printer
bridge (which runs on a fixed counter PC/tablet) separate from a personal staff phone. These are
usually *different devices*, which argues for two apps.

## Audio: the part that will actually be difficult

### Bluetooth SCO

Using a headset mic puts Android into the Hands-Free Profile. Consequences the app must handle:

- **Sample rate.** Classic HFP (CVSD) is 8 kHz; mSBC is 16 kHz. The wake model is trained at
  16 kHz. The app queries the actual negotiated rate at link-open and logs it, so the field
  reports which headsets really do wideband instead of us inferring it from poor accuracy.
- **Exclusivity.** An open SCO link monopolises audio. Incoming phone calls, media and other
  apps will fight it. The service must release and re-acquire cleanly rather than deadlock.
- **Battery.** Always-on wake means SCO stays open, which is what these headsets rate as "talk
  time" — typically 5–8 hours against a 10–12 hour shift. This cost is **accepted deliberately**
  (see S0). The app surfaces headset battery where the profile exposes it, and warns before it
  dies mid-service rather than going silently deaf.
- **Fallback.** The headset's multifunction button is wired to the same code path as the wake
  word from day one. It costs nothing to keep and means a store can switch to push-to-talk
  without a new build if battery proves worse than expected in the pilot.

### Wake word on Android

The shipped model is end-to-end ONNX — waveform in, probability out, log-mel baked into the
graph as conv/matmul ops (`tools/wakeword/mel_conv.py`, verified to prob-diff 0.0 against the
training front-end). So Android feeds raw 16 kHz PCM windows and reads a probability, exactly
as `wakeWord.js` does on the web. **No JS-vs-Kotlin front-end reimplementation, and therefore no
front-end mismatch risk** — this is the single biggest thing that makes the port cheap, and it
must not be undone by "optimising" the mel step natively.

Runtime is `onnxruntime-android`. The model ships in assets, refreshed by the same update
mechanism as the app.

### Output

Two paths, matching the S0 line catalogue:

- **Device lines** — fixed phrases **pre-rendered with Bulbul once and bundled as assets**, plus
  earcons. Free at the point of use, instant, and they still work when kitchen wifi drops.
  **Not** Android's own `TextToSpeech`: the marginal cost is the same, but system TTS is a
  different, more robotic voice on the lines staff hear most often, and the 2026-07-18 spec made
  "no quality regression" a first-class requirement. The bundled set refreshes with the app.
- **Server lines** — base64 audio arriving on `voice:whisper`, played straight out.

Both must duck or queue rather than overlap, mirroring the "one mouth" rule the web already has,
and must not be captured by the mic as a command (own-echo guard).

## Screens

The WebView loads the existing dashboard, authenticated by the same JWT the socket uses. It
needs: JS bridge injection, file upload support (image pickers exist in the dashboard), and a
pull-to-refresh that does not fight the app's own gestures.

The dashboard is not yet comfortable on a phone. The mobile-first admin redesign is already
spec'd (`3cc03ba8`) and unbuilt; this app is what makes it matter, and the two should land near
each other. Ranking by what staff will actually touch on a phone: spot map order screen first,
then KDS, then everything else.

## Testing

- **Unit (JVM, no device)** — SCO state machine, wake gating, whisper queue/ducking, bridge
  message parsing, session registration. Mirrors `print-agent-android`'s existing test layout.
- **Instrumented** — service survives screen lock, survives app backgrounding, restarts on boot,
  reconnects the socket after a network drop.
- **Manual, on hardware, and this is the one that decides it** — a real headset in a real
  kitchen. False-wake count per hour at the pass and at the tandoor, wake hit-rate at 90 dB,
  battery at hour 6, and whether the earpiece is still in the chef's ear at the end of service.
  Sip & Kush only.

## Scope

**In:** the Kotlin shell; foreground service; SCO in/out with rate detection; wake word under
onnxruntime-android; the `voice:whisper` and `voice:register` socket contract from S0; on-device
TTS for template lines; WebView host with the JS bridge; boot auto-start; update check.

**Out:** any screen rewritten in Compose (later, incrementally); iOS; the S0 server work; the
mobile-first admin redesign (separate, adjacent).

## Risks

1. **Wake accuracy over a narrowband link at 90 dB is unmeasured.** S0's band-limit augmentation
   is the mitigation; it stays a risk until measured on hardware.
2. **SCO exclusivity conflicts** with calls and other apps on a personal phone — a staff member's
   phone is not a kiosk, and this is where a device-fleet decision may resurface.
3. **Battery**, accepted but unvalidated against a real shift.
4. **WebView performance** on the low-end Android phones staff actually carry.
5. **Play Store distribution** — an always-listening foreground-service app needs a clear
   disclosure. Sideloading like the print agent avoids review but makes updates manual.
