from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np

from .. import config
from ..models import AnalyzeRequest, Finding
from ..preprocess import Series, parse_ts

RAID_TYPES = {"raid.incoming", "channel.raid", "raid"}
CATEGORY_TYPES = {"category_change"}
TITLE_TYPES = {"title_change"}


@dataclass
class Context:
    req: AnalyzeRequest
    series: Series
    events: list[tuple[float, str, dict]]
    chat_t: np.ndarray  # bucket start epochs
    chat_msgs: np.ndarray  # messages per minute
    chat_users: np.ndarray  # unique chatters per bucket
    chat_rep: np.ndarray
    chat_sim: np.ndarray
    _chat_sorted: bool = field(init=False, default=False)

    def __post_init__(self) -> None:
        # Buckets are sorted by their timestamp string; binary search is valid only if that order is
        # also chronological (it is unless timestamps mix UTC offsets).
        self._chat_sorted = bool(self.chat_t.size < 2 or np.all(np.diff(self.chat_t) >= 0))

    def events_near(self, ts: float, before_s: float, after_s: float, types: set[str]) -> list[tuple[float, str, dict]]:
        return [e for e in self.events if e[1] in types and ts - before_s <= e[0] <= ts + after_s]

    def chat_rate(self, start: float, end: float) -> float | None:
        if not self.chat_t.size:
            return None
        if self._chat_sorted:
            lo, hi = np.searchsorted(self.chat_t, (start, end), side="left")
            if hi <= lo:
                return None
            return float(np.mean(self.chat_msgs[lo:hi]))
        m = (self.chat_t >= start) & (self.chat_t < end)
        if m.sum() == 0:
            return None
        return float(np.mean(self.chat_msgs[m]))


def build_context(req: AnalyzeRequest, series: Series) -> Context:
    events = sorted(((parse_ts(e.t), e.type, e.data) for e in req.events), key=lambda e: e[0])
    chat = sorted(req.chat, key=lambda c: c.t)
    chat_t = np.array([parse_ts(c.t) for c in chat], dtype=float)
    chat_msgs = np.array([c.messages * 60.0 / c.bucket_seconds for c in chat], dtype=float)
    chat_users = np.array([c.unique_chatters for c in chat], dtype=float)
    chat_rep = np.array([c.repeated_messages for c in chat], dtype=float)
    chat_sim = np.array([np.nan if c.avg_similarity is None else c.avg_similarity for c in chat], dtype=float)
    return Context(req, series, events, chat_t, chat_msgs, chat_users, chat_rep, chat_sim)


def finding(
    detector: str,
    kind: str,
    ws: str,
    we: str,
    severity: float,
    confidence: float,
    title: str,
    explanation: str,
    alternatives: list[str],
    evidence: dict,
) -> Finding:
    return Finding(
        detector=detector,
        kind=kind,  # type: ignore[arg-type]
        window_start=ws,
        window_end=we,
        severity=round(float(np.clip(severity, 0, 1)), 4),
        weight=config.WEIGHTS.get(detector, 0.0),
        confidence=round(float(np.clip(confidence, 0, 1)), 4),
        title=title,
        explanation=explanation,
        alternative_explanations=alternatives,
        evidence={k: _clean(v) for k, v in evidence.items()},
        validated=detector in config.VALIDATED,
    )


def _clean(v):
    if isinstance(v, (np.floating, float)):
        f = float(v)
        return None if not np.isfinite(f) else round(f, 6)
    if isinstance(v, (np.integer,)):
        return int(v)
    if isinstance(v, (list, tuple)):
        return [_clean(x) for x in v]
    if isinstance(v, dict):
        return {k: _clean(x) for k, x in v.items()}
    return v
