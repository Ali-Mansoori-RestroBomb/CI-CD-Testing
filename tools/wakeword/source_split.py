import random


def split_by_source(rows, val_frac, seed, holdout_sources):
    """Keep selected sources in validation, then split the rest deterministically."""
    holdout = set(holdout_sources or [])
    forced_val = [row for row in rows if row[2] in holdout]
    rest = [row for row in rows if row[2] not in holdout]
    random.Random(seed).shuffle(rest)
    n_val = int(len(rest) * val_frac)
    return rest[n_val:], forced_val + rest[:n_val]
