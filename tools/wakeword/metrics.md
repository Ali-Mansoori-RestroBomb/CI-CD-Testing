# Wake-word eval — Suno Chotu

> **SUPERSEDED — do not tune from the table below.**
>
> This file was last regenerated for the 57 KB baseline of 2026-07-17. The model
> actually shipped in `client/public/wake/suno_chotu.onnx` is ~1.1 MB after three
> retrains since (source-aware holdout split, the fixed-norm + energy-gate silence
> fix, and the real "suno"-alone hard-negative pass). **The numbers here describe a
> model that no longer exists.**
>
> They must be regenerated after the band-limit augmentation retrain
> (`gen_data.band_limit`, which teaches the model narrowband Bluetooth HFP as well
> as wideband). Until that run happens, no threshold in this file should be trusted
> in production.
>
> For the regenerated numbers to mean anything, the eval also needs the two things
> the interpretation section below already asks for and never got: **real kitchen
> negatives** and **an entire held-out speaker**. Thresholds are tuned on held-out
> real pilot data, never on synthetic.


held-out positives: 214  negatives: 309  (window 1.00s)

| threshold | false-reject | false-accepts/hr |
|---|---|---|
| 0.30 | 0.000 | 0.00 |
| 0.35 | 0.000 | 0.00 |
| 0.40 | 0.000 | 0.00 |
| 0.45 | 0.000 | 0.00 |
| 0.50 | 0.000 | 0.00 |
| 0.55 | 0.000 | 0.00 |
| 0.60 | 0.000 | 0.00 |
| 0.65 | 0.000 | 0.00 |
| 0.70 | 0.000 | 0.00 |
| 0.75 | 0.000 | 0.00 |
| 0.80 | 0.000 | 0.00 |
| 0.85 | 0.000 | 0.00 |
| 0.90 | 0.000 | 0.00 |
| 0.95 | 0.000 | 0.00 |

**Operating threshold = 0.30** → false-reject 0.000, false-accepts 0.00/hr — **PASS**
Set `VITE_WAKEWORD_THRESHOLD=0.30` in the client.

## Interpretation of the full 25-epoch run (2026-07-17)

Converged to val_loss ~0.001 and passes at EVERY threshold (0.30–0.95) with 0 false-accepts/hr.
**This near-perfection is an overfitting/leakage signal, not a success metric.** The held-out
val is the SAME synthetic distribution as train (2 voices on both sides, synthetic negatives,
augmentations of shared base clips), so it measures memorization, not generalization. It says
NOTHING reliable about real-world false-wakes.

**Do not trust threshold 0.30 in production.** For the live test, start CONSERVATIVE
(`VITE_WAKEWORD_THRESHOLD=0.7`) to suppress false wakes, then tune from the real false-wake rate.

To get a trustworthy number: add more Piper voices + real ambient negatives (data/negatives_raw/)
and hold out an ENTIRE voice for eval (train on A, test on B). Until then this model is a
LIVE-TEST BASELINE only.
