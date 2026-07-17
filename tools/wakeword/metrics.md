# Wake-word eval — Suno Chotu

held-out positives: 214  negatives: 309  (window 1.00s)

| threshold | false-reject | false-accepts/hr |
|---|---|---|
| 0.30 | 0.000 | 11.65 |
| 0.35 | 0.000 | 11.65 |
| 0.40 | 0.000 | 11.65 |
| 0.45 | 0.000 | 11.65 |
| 0.50 | 0.000 | 11.65 |
| 0.55 | 0.000 | 0.00 |
| 0.60 | 0.000 | 0.00 |
| 0.65 | 0.000 | 0.00 |
| 0.70 | 0.000 | 0.00 |
| 0.75 | 0.000 | 0.00 |
| 0.80 | 0.000 | 0.00 |
| 0.85 | 0.000 | 0.00 |
| 0.90 | 0.000 | 0.00 |
| 0.95 | 0.005 | 0.00 |

**Operating threshold = 0.55** → false-reject 0.000, false-accepts 0.00/hr — **PASS**
Set `VITE_WAKEWORD_THRESHOLD=0.55` in the client.

## Caveats (read before trusting the PASS)

This gate is measured on a **held-out split of the synthetic training distribution**, so it
overstates real-world performance. Specifically:

- **Only 2 Piper voices** (hi_IN-pratham, en_US-lessac). The val split contains the *same 2
  voices* (different augmentations) — this is NOT an unseen-speaker test. Real human "Suno
  Chotu" from many staff is untested.
- **Negatives are synthetic** (Piper look-alikes/sentences + noise), easier than real
  restaurant chatter. `features.py` per-example log-mel normalization neutralizes loudness as a
  cue (good), but the synthetic↔real gap remains.
- Training was **cut short by OOM** on this 8 GB M1 (checkpoint saved mid-run); it still
  separated the classes cleanly, but wasn't run to the configured 25 epochs.

**Verdict:** the pipeline + model are a valid **baseline to test the on-device path live**
(Task 7 on Sip & Kush). Before shipping broadly, add more Piper voices + real ambient negatives
(`data/negatives_raw/`) and, ideally, hold out an entire voice to measure speaker
generalization. The true acceptance test is the live-mic false-wake rate over a real shift.
