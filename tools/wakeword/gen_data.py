#!/usr/bin/env python3
"""Generate the wake-word training corpus (lean-local).

Positives  = Piper "Suno Chotu" across voices/prosody + augmentation.
Hard negs  = Piper look-alike phrases ("chotu", "chhota", "suno", ...) + augmentation.
Negatives  = your data/negatives_raw/*.wav chopped into windows (+ synthetic noise).

Writes 16 kHz mono wavs under data/{positives,negatives} and data/manifest.csv (path,label).
Light deps only: numpy, soundfile, scipy, pyyaml, and the `piper` CLI on PATH.

Usage: python gen_data.py --config config.yaml [--smoke]
"""
import argparse, csv, os, random, subprocess, sys, wave
from pathlib import Path
import numpy as np
import soundfile as sf
import yaml
from scipy.signal import resample_poly, fftconvolve, butter, sosfilt

SR = 16000

# Non-phrase sentences for SPEECH negatives — connected real speech is the hardest negative.
# Mix of Hindi (restaurant/counter chatter) + English so both voices contribute. None contain
# "suno chotu".
SPEECH_NEG_SENTENCES = [
    "do chai aur ek samosa dena", "table number chaar pe order lagao", "bill kitna hua bhaiya",
    "paneer sizzler ready hai kya", "customer ka naam likh lo", "kitchen mein bhej do jaldi",
    "aaj kitne order aaye", "cappuccino aur ek americano", "thoda kam teekha banana",
    "paisa le lo counter pe", "yeh order cancel kar do", "photo bhej do menu ka",
    "chai thodi zyada meethi", "plate saaf kar do jaldi", "grahak ko bulao andar",
    "kitna time lagega abhi", "do plate biryani pack karo", "extra cheese daal dena",
    "how many orders are pending", "please clean table five", "the bill comes to four hundred",
    "one coffee and two teas", "make it a little less spicy", "send this to the kitchen now",
    "the customer is waiting outside", "add extra sauce on the side", "cancel the last item please",
    "we are out of paneer today", "ready in about ten minutes", "pack it as a takeaway",
]


def norm_sr(wav, sr):
    if wav.ndim > 1:
        wav = wav.mean(axis=1)
    if sr != SR:
        wav = resample_poly(wav, SR, sr)
    return wav.astype(np.float32)


def piper_say(voice, text, length_scale, noise_scale, out_path):
    """Synthesize one clip with Piper → 16 kHz mono wav at out_path. Returns True on success."""
    try:
        subprocess.run(
            ["piper", "-m", str(voice), "-f", str(out_path),
             "--length-scale", str(length_scale), "--noise-scale", str(noise_scale)],
            input=text.encode("utf-8"), check=True,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
    except (subprocess.CalledProcessError, FileNotFoundError) as e:
        print(f"[gen] piper failed for {voice}: {e}", file=sys.stderr)
        return False
    # Piper voices are usually 22.05 kHz — resample to 16 kHz mono.
    wav, sr = sf.read(out_path)
    if wav.ndim > 1:
        wav = wav.mean(axis=1)
    if sr != SR:
        wav = resample_poly(wav, SR, sr)
    sf.write(out_path, wav.astype(np.float32), SR)
    return True


def trim_and_norm(wav, sr, top_db=30, target_peak=0.9):
    """Trim leading/trailing near-silence and peak-normalize, so the phrase is present and
    audible in the 1 s window (Piper adds sentence silence; without this some positives end up
    near-silent after trimming)."""
    x = np.asarray(wav, dtype=np.float32)
    if x.size == 0:
        return x
    # frame energy in dB relative to peak; keep the voiced span
    win = max(1, int(0.02 * sr))
    env = np.sqrt(np.convolve(x ** 2, np.ones(win) / win, mode="same") + 1e-12)
    thresh = env.max() * (10 ** (-top_db / 20))
    voiced = np.where(env > thresh)[0]
    if voiced.size:
        x = x[voiced[0]: voiced[-1] + 1]
    peak = float(np.abs(x).max()) + 1e-9
    return (x * (target_peak / peak)).astype(np.float32)


def rand_ir(decay=0.3):
    """A short exponential-decay impulse response for cheap reverb."""
    n = int(SR * random.uniform(0.05, decay))
    ir = np.random.randn(n) * np.exp(-np.linspace(0, 5, n))
    ir[0] = 1.0
    return ir / (np.abs(ir).sum() + 1e-9)


def augment(wav, cfg, noise_pool):
    a = cfg["augment"]
    x = wav.astype(np.float32)
    # speed perturb (pitch+tempo together)
    lo, hi = a["speed"]
    factor = random.uniform(lo, hi)
    if abs(factor - 1.0) > 1e-3:
        up, dn = (1000, int(1000 * factor))
        x = resample_poly(x, up, dn).astype(np.float32)
    # reverb
    if random.random() < a.get("reverb_prob", 0.0):
        x = fftconvolve(x, rand_ir())[: len(x)].astype(np.float32)
    # additive noise
    if noise_pool is not None and len(noise_pool):
        snr = random.uniform(*a["snr_db"])
        noise = random.choice(noise_pool)
        if len(noise) < len(x):
            noise = np.tile(noise, int(np.ceil(len(x) / len(noise))))
        noise = noise[: len(x)]
        sig_p = np.mean(x ** 2) + 1e-9
        noi_p = np.mean(noise ** 2) + 1e-9
        k = np.sqrt(sig_p / (noi_p * (10 ** (snr / 10))))
        x = x + k * noise
    # gain
    g = 10 ** (random.uniform(*a["gain_db"]) / 20)
    x = np.clip(x * g, -1.0, 1.0).astype(np.float32)
    return x


def load_noise_pool(cfg):
    pool = []
    raw = Path(cfg["negatives"]["raw_dir"])
    if raw.exists():
        for p in list(raw.glob("**/*.wav")):
            try:
                w, sr = sf.read(p)
                if w.ndim > 1:
                    w = w.mean(axis=1)
                if sr != SR:
                    w = resample_poly(w, SR, sr)
                pool.append(w.astype(np.float32))
            except Exception:
                continue
    return pool


def window_samples(cfg):
    return int(SR * cfg["features"]["window_ms"] / 1000)


def band_limit(wav, sr, cutoff_hz=4000):
    """Simulate a narrowband Bluetooth HFP (CVSD) link.

    When Android uses a headset mic it switches to the Hands-Free Profile, and
    classic HFP is 8 kHz — so the wake model can be handed audio with nothing
    above 4 kHz. Training on both the clean and the band-limited version teaches
    it to stop caring which link it got, which turns a narrowband headset from a
    failure into a mild degradation.

    Round-trips through 8 kHz so the decimation artefacts are learned too, not
    just the missing top octave.
    """
    sos = butter(8, cutoff_hz / (sr / 2), btype="low", output="sos")
    filtered = sosfilt(sos, np.asarray(wav, dtype=np.float32))
    down = resample_poly(filtered, 8000, sr)
    up = resample_poly(down, sr, 8000)
    out = np.asarray(up[: len(wav)], dtype=np.float32)
    if len(out) < len(wav):  # resample_poly can come back a sample short
        out = np.pad(out, (0, len(wav) - len(out)))
    return out


def add_bandlimited_twins(rows, win):
    """For every clip, write a band-limited twin and append a manifest row.

    The twin carries the SAME source tag on purpose: split_by_source holds out
    entire sources, so a clip and its twin must land on the same side. If they
    straddle the split the eval leaks and the numbers become meaningless — which
    is the exact trap metrics.md already warns about.
    """
    twins = []
    for path, label, source in rows:
        p = Path(path)
        wav, sr = sf.read(p, dtype="float32")
        out = p.with_name(f"{p.stem}_bl{p.suffix}")
        write_clip(out, band_limit(wav, sr), win)
        twins.append((str(out), label, source))
    rows.extend(twins)
    return len(twins)


def write_clip(path, wav, win):
    """Pad/trim to exactly one window, write 16 kHz mono."""
    wav = np.asarray(wav, dtype=np.float32)
    if len(wav) < win:
        wav = np.pad(wav, (0, win - len(wav)))
    else:
        wav = wav[-win:]
    sf.write(path, wav, SR)


def ingest_real(cfg, rows, win, noise_pool):
    """Ingest real recorded clips from data/real/{positives,hardneg,ambient}. Positives + hard
    negatives get light augmentation; ambient windows are already 1 s and pass through. Every
    row is tagged with a source so eval can hold out entire real sources."""
    r = cfg.get("real")
    if not r:
        return 0
    data = Path("data")
    aug_each = r.get("augment_per_clip", 4)
    added = 0
    specs = [
        (Path(r["positives_dir"]), 1, "real_pos", "positives", aug_each),
        (Path(r["hardneg_dir"]),   0, "real_hardneg", "negatives", aug_each),
        (Path(r["ambient_dir"]),   0, "real_amb", "negatives", 1),   # already windowed; no aug growth
    ]
    for src_dir, label, source, sub, aug in specs:
        if not src_dir.exists():
            continue
        (data / sub).mkdir(parents=True, exist_ok=True)
        for wav_path in sorted(src_dir.glob("*.wav")):
            w, sr = sf.read(wav_path)
            w = norm_sr(w, sr)
            base = trim_and_norm(w, SR) if label == 1 else w
            for a in range(aug):
                clip = augment(base, cfg, noise_pool) if (aug > 1 or label == 1) else base
                if label == 1:
                    pk = float(np.abs(clip).max())
                    if pk < 0.2:
                        clip = (clip * (0.5 / (pk + 1e-9))).astype(np.float32)
                out = data / sub / f"{source}_{wav_path.stem}_{a}.wav"
                write_clip(out, clip, win)
                rows.append((str(out), label, source))
                added += 1
    return added


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", default="config.yaml")
    ap.add_argument("--smoke", action="store_true", help="tiny run to prove the pipeline")
    args = ap.parse_args()
    cfg = yaml.safe_load(open(args.config))
    random.seed(cfg["split"]["seed"]); np.random.seed(cfg["split"]["seed"])
    win = window_samples(cfg)

    data = Path("data"); (data / "positives").mkdir(parents=True, exist_ok=True)
    (data / "negatives").mkdir(parents=True, exist_ok=True)
    (data / "_tmp").mkdir(parents=True, exist_ok=True)
    voices = [v for v in cfg["positives"]["tts_voices"] if Path(v).exists()]
    if not voices:
        print("[gen] no Piper voices found — set positives.tts_voices in config.yaml", file=sys.stderr)
        sys.exit(1)
    print(f"[gen] voices: {[Path(v).name for v in voices]}")

    noise_pool = load_noise_pool(cfg)
    rows = []
    per_voice = 4 if args.smoke else cfg["positives"]["per_voice"]
    aug_pos = 1 if args.smoke else cfg["positives"]["augment_per_clip"]
    ls_opts = cfg["positives"]["length_scales"]; ns_opts = cfg["positives"]["noise_scales"]

    def synth_set(phrase, label, tag, base_per_voice, aug_each, source):
        n = 0
        for vi, voice in enumerate(voices):
            for k in range(base_per_voice):
                tmp = data / "_tmp" / f"{tag}_{vi}_{k}.wav"
                if not piper_say(voice, phrase, random.choice(ls_opts), random.choice(ns_opts), tmp):
                    continue
                base, _ = sf.read(tmp)
                base = trim_and_norm(base, SR)   # phrase present + audible before augmentation
                for a in range(aug_each):
                    aug = augment(base, cfg, noise_pool)
                    # keep positives audible (gain augmentation must not bury the phrase)
                    if label == 1:
                        pk = float(np.abs(aug).max())
                        if pk < 0.2:
                            aug = (aug * (0.5 / (pk + 1e-9))).astype(np.float32)
                    sub = "positives" if label == 1 else "negatives"
                    out = data / sub / f"{tag}_{vi}_{k}_{a}.wav"
                    write_clip(out, aug, win)
                    rows.append((str(out), label, source)); n += 1
        return n

    npos = synth_set(cfg["phrase"], 1, "pos", per_voice, aug_pos, "synthetic_pos")
    print(f"[gen] positives: {npos}")

    hn = cfg["hard_negatives"]
    hn_pv = 2 if args.smoke else hn["per_voice"]
    hn_aug = 1 if args.smoke else hn["augment_per_clip"]
    nhard = 0
    for ph in hn["phrases"]:
        nhard += synth_set(ph, 0, "hardneg_" + ph.replace(" ", "_"), max(1, hn_pv // len(voices) + 1), hn_aug, "synthetic_hardneg")
    print(f"[gen] hard negatives: {nhard}")

    # Speech negatives: Piper non-phrase sentences → chopped into windows (hard negatives).
    nspeech = 0
    sn = cfg.get("speech_negatives", {})
    sn_pv = 3 if args.smoke else sn.get("per_voice", 0)
    if sn_pv:
        sents = SPEECH_NEG_SENTENCES if not args.smoke else SPEECH_NEG_SENTENCES[:3]
        for vi, voice in enumerate(voices):
            for si in range(sn_pv):
                sent = sents[(si + vi) % len(sents)]
                tmp = data / "_tmp" / f"speechneg_{vi}_{si}.wav"
                if not piper_say(voice, sent, random.choice(ls_opts), random.choice(ns_opts), tmp):
                    continue
                wav_data, wav_sr = sf.read(tmp)
                w = norm_sr(wav_data, wav_sr)
                for s in range(0, max(1, len(w) - win), win):
                    aug = augment(w[s:s + win], cfg, noise_pool)
                    out = data / "negatives" / f"speechneg_{vi}_{si}_{s}.wav"
                    write_clip(out, aug, win)
                    rows.append((str(out), 0, "synthetic")); nspeech += 1
        print(f"[gen] speech negatives: {nspeech}")

    # General negatives: chop raw noise/speech + synthetic noise → windows.
    ngen = 0
    hop = win
    for i, w in enumerate(noise_pool):
        max_win = int(cfg["negatives"]["max_hours"] * 3600 * SR / win)
        for s in range(0, max(0, len(w) - win), hop):
            if ngen >= max_win:
                break
            out = data / "negatives" / f"neg_raw_{i}_{s}.wav"
            write_clip(out, w[s:s + win], win)
            rows.append((str(out), 0, "synthetic")); ngen += 1
    syn = 20 if args.smoke else cfg["negatives"]["synthetic_noise_clips"]
    for i in range(syn):
        kind = random.random()
        if kind < 0.5:
            w = np.random.randn(win).astype(np.float32) * random.uniform(0.001, 0.05)  # hiss
        else:
            w = (np.random.randn(win).astype(np.float32) * 0.02)
            w = fftconvolve(w, rand_ir(0.5))[:win].astype(np.float32)                  # room tone
        out = data / "negatives" / f"neg_syn_{i}.wav"
        write_clip(out, w, win)
        rows.append((str(out), 0, "synthetic")); ngen += 1
    print(f"[gen] general negatives: {ngen}")

    nreal = ingest_real(cfg, rows, win, noise_pool)
    print(f"[gen] real clips ingested: {nreal}")

    # Narrowband twins. Done as a single post-pass over everything already
    # generated, so no call site can forget it and every twin inherits its
    # source tag (see add_bandlimited_twins).
    if cfg.get("augment", {}).get("bandlimit", True):
        nbl = add_bandlimited_twins(rows, win)
        print(f"[gen] band-limited twins: {nbl}")

    random.shuffle(rows)
    with open(data / "manifest.csv", "w", newline="") as f:
        wr = csv.writer(f); wr.writerow(["path", "label", "source"]); wr.writerows(rows)
    pos = sum(1 for _, l, _ in rows if l == 1)
    print(f"[gen] manifest.csv: {len(rows)} rows ({pos} pos / {len(rows) - pos} neg)")


if __name__ == "__main__":
    main()
