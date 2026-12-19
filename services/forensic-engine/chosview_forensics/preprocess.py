"""Turn irregular samples into a regular grid with explicit data-quality masks."""

from __future__ import annotations

import warnings
from dataclasses import dataclass, field
from datetime import UTC, datetime

import numpy as np

from .models import AnalyzeRequest


def parse_ts(s: str) -> float:
    if s.endswith("Z"):
        s = s[:-1] + "+00:00"
    dt = datetime.fromisoformat(s)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=UTC)
    return dt.timestamp()


def iso(ts: float) -> str:
    return datetime.fromtimestamp(ts, tz=UTC).isoformat().replace("+00:00", "Z")


@dataclass
class Series:
    interval_s: int
    times: np.ndarray  # epoch seconds, one per grid slot
    raw: np.ndarray  # observed values (NaN = no sample)
    stale: np.ndarray  # bool: sample flagged stale/cached
    interrupted: np.ndarray  # bool: inside a detected connection drop / restart
    exact_repeat: np.ndarray  # bool: identical to previous value (possible cache)
    observed: int
    expected: int
    notes: list[str] = field(default_factory=list)

    @property
    def coverage(self) -> float:
        return self.observed / self.expected if self.expected else 0.0

    @property
    def stale_fraction(self) -> float:
        return float(self.stale.sum()) / self.observed if self.observed else 0.0

    @property
    def x(self) -> np.ndarray:
        """Values usable for dynamics tests: stale and interrupted slots removed."""
        v = self.raw.copy()
        v[self.stale | self.interrupted] = np.nan
        return v

    def minutes(self) -> np.ndarray:
        return (self.times - self.times[0]) / 60.0

    def iso(self, i: int) -> str:
        return iso(float(self.times[max(0, min(i, len(self.times) - 1))]))

    def per_minute(self) -> float:
        return 60.0 / self.interval_s


def build_series(req: AnalyzeRequest) -> Series:
    interval = req.interval_seconds
    pts: dict[float, tuple[int, bool]] = {}
    for s in req.samples:
        pts[parse_ts(s.t)] = (s.viewers, s.stale)
    if not pts:
        empty = np.array([], dtype=float)
        return Series(interval, empty, empty, empty.astype(bool), empty.astype(bool), empty.astype(bool), 0, 0)
    keys = sorted(pts)
    ts = np.array(keys)
    t0 = ts[0]
    n = int(round((ts[-1] - t0) / interval)) + 1
    times = t0 + np.arange(n) * interval
    raw = np.full(n, np.nan)
    stale = np.zeros(n, dtype=bool)
    # Grid slot of every sample (np.rint rounds half to even, like round()); when several samples
    # land in the same slot the earliest one wins.
    slot = np.rint((ts - t0) / interval).astype(np.int64)
    slots, first = np.unique(slot, return_index=True)
    keep = (slots >= 0) & (slots < n)
    slots, first = slots[keep], first[keep]
    raw[slots] = np.array([pts[keys[k]][0] for k in first], dtype=float)
    stale[slots] = np.array([pts[keys[k]][1] for k in first], dtype=bool)
    observed = int(np.isfinite(raw).sum())

    # Exact repeat: a present value (> 50) identical to the previous present value.
    exact = np.zeros(n, dtype=bool)
    present = np.nonzero(np.isfinite(raw))[0]
    if present.size > 1:
        vals = raw[present]
        exact[present[1:]] = (vals[1:] == vals[:-1]) & (vals[1:] > 50)

    series = Series(interval, times, raw, stale, np.zeros(n, dtype=bool), exact, observed, n)
    _mark_interruptions(series)
    return series


def _mark_interruptions(s: Series) -> None:
    """A drop of >70% that recovers to >=70% of the prior level within 10 minutes is treated as a
    connection drop / stream restart (an observation about data, not about the audience)."""
    # Plain Python lists: this loop is scalar by nature and numpy scalar access is much slower.
    x = s.raw.tolist()
    fin = np.isfinite(s.raw).tolist()
    n = len(x)
    max_len = max(1, int(round(10 * 60 / s.interval_s)))
    i = 1
    while i < n:
        if not fin[i]:
            i += 1
            continue
        j = i - 1
        while j >= 0 and not fin[j]:
            j -= 1
        if j < 0:
            i += 1
            continue
        before = x[j]
        if before >= 50 and x[i] < 0.3 * before:
            end = None
            for k in range(i + 1, min(n, i + max_len + 1)):
                if fin[k] and x[k] >= 0.7 * before:
                    end = k
                    break
            if end is not None:
                s.interrupted[i:end] = True
                s.notes.append(f"Caída de conexión o reinicio enmascarado entre {s.iso(i)} y {s.iso(end)}")
                i = end
                continue
        i += 1


def finite_diffs(x: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """First differences between consecutive grid slots that are both present. Returns (diffs, index)."""
    ok = np.isfinite(x[1:]) & np.isfinite(x[:-1])
    idx = np.nonzero(ok)[0] + 1
    return (x[1:] - x[:-1])[ok], idx


def robust_center_scale(v: np.ndarray) -> tuple[float, float]:
    v = v[np.isfinite(v)]
    if v.size == 0:
        return 0.0, 0.0
    med = float(np.median(v))
    mad = float(np.median(np.abs(v - med)))
    return med, mad


def modified_z(v: np.ndarray) -> np.ndarray:
    """Iglewicz & Hoaglin modified z-score: 0.6745 (x - median) / MAD. Falls back to mean absolute
    deviation when MAD == 0."""
    med, mad = robust_center_scale(v)
    if mad == 0:
        meanad = float(np.mean(np.abs(v[np.isfinite(v)] - med))) if np.isfinite(v).any() else 0.0
        if meanad == 0:
            return np.zeros_like(v)
        return (v - med) / (1.253314 * meanad)
    return 0.6745 * (v - med) / mad


def rolling_median(v: np.ndarray, window: int) -> np.ndarray:
    """Centered rolling median ignoring NaN (edges use the available neighbours). Vectorised."""
    n = v.size
    if n == 0:
        return np.full(0, np.nan)
    h = window // 2
    padded = np.concatenate([np.full(h, np.nan), v.astype(float), np.full(h, np.nan)])
    windows = np.lib.stride_tricks.sliding_window_view(padded, 2 * h + 1)
    with np.errstate(all="ignore"), warnings.catch_warnings():
        warnings.simplefilter("ignore", category=RuntimeWarning)
        return np.nanmedian(windows, axis=1)
