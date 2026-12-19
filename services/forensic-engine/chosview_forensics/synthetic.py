"""Labelled synthetic scenarios for validation. These are SIMULATIONS: results on them are not a
definitive validation on real audiences.

Organic audiences are modelled as a birth–death process: each minute new viewers arrive
(Poisson, rate chosen to track a target curve) and each current viewer leaves with probability μ.
This produces the √N churn noise that real counters exhibit; artificial components are added on top.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

import numpy as np

from .models import AnalyzeRequest, ChatBucket, Event, Sample, SessionSummary

MU = 1 / 40  # mean watch time ≈ 40 min


@dataclass(frozen=True)
class Scenario:
    name: str
    artificial: bool
    description: str


SCENARIOS: list[Scenario] = [
    Scenario("organic", False, "Steady organic audience with slow drift"),
    Scenario("organic_growth", False, "Organic audience doubling over the session"),
    Scenario("raid", False, "Organic + incoming raid (event recorded, chat burst) that decays"),
    Scenario("special_event", False, "Announced event: organic tripling with proportional chat"),
    Scenario("legit_peak", False, "Short viral spike that decays, chat rises with it"),
    Scenario("connection_drop", False, "Stream reconnect: counter falls near zero and recovers"),
    Scenario("stale_data", False, "Counter cached for long runs (samples flagged stale)"),
    Scenario("missing_samples", False, "Organic with 35% of samples missing"),
    Scenario("category_change", False, "Level shift right after a recorded category change"),
    Scenario("flat_plateau", True, "Small organic audience + large constant artificial block"),
    Scenario("staircase", True, "Artificial blocks added in equal steps every 30 min"),
    Scenario("periodic_injection", True, "Artificial block toggled on/off every 10 min"),
    Scenario("sustained_jump", True, "Large unexplained permanent jump with flat chat"),
]


def organic_path(target: np.ndarray, rng: np.random.Generator, mu: float = MU) -> np.ndarray:
    n = np.empty(target.size)
    cur = max(1.0, target[0])
    for i, tgt in enumerate(target):
        lam = max(0.0, mu * tgt + (tgt - cur) * 0.08)
        cur = cur + rng.poisson(lam) - rng.binomial(int(cur), mu)
        cur = max(0, cur)
        n[i] = cur
    return n


def _ramp(minutes: np.ndarray, tau: float = 12) -> np.ndarray:
    return 1 - np.exp(-minutes / tau)


def generate(name: str, seed: int, minutes: int = 240, with_history: bool = True, chat: bool = True) -> AnalyzeRequest:
    rng = np.random.default_rng(seed)
    t = np.arange(minutes, dtype=float)
    base = float(rng.uniform(400, 4000))
    events: list[Event] = []
    stale = np.zeros(minutes, dtype=bool)
    chat_ratio = rng.uniform(0.01, 0.05)
    target = base * _ramp(t) * (1 + 0.1 * np.sin(t / rng.uniform(30, 80)))
    artificial = np.zeros(minutes)
    chat_extra = np.zeros(minutes)
    start = datetime(2026, 1, 1, 18, tzinfo=UTC) + timedelta(days=int(seed % 300))

    def at(m: int) -> str:
        return (start + timedelta(minutes=int(m))).isoformat().replace("+00:00", "Z")

    if name == "organic_growth":
        target = base * _ramp(t) * (1 + t / minutes)
    elif name == "raid":
        r0 = int(rng.integers(60, 180))
        size = base * rng.uniform(0.8, 2.5)
        events.append(Event(t=at(r0), type="raid.incoming", data={"viewers": int(size), "from": "synthetic"}))
        chat_extra[r0 : r0 + 8] = size * 0.08
    elif name == "special_event":
        target = base * _ramp(t) * (1 + 2 * _ramp(np.maximum(0, t - 60), 30))
    elif name == "legit_peak":
        p0 = int(rng.integers(60, 180))
        target = target + np.where(t >= p0, base * 1.5 * np.exp(-(t - p0) / 15), 0)
    elif name == "category_change":
        c0 = int(rng.integers(80, 160))
        target = np.where(t >= c0, target * rng.uniform(1.6, 2.2), target)
        events.append(Event(t=at(c0), type="category_change", data={"to": "synthetic"}))

    organic = organic_path(target, rng)
    if name == "raid":
        # Raiders arrive in one batch and then leave stochastically (departures only).
        raiders = np.zeros(minutes)
        cur = int(size)
        for i in range(r0, minutes):
            raiders[i] = cur
            cur -= rng.binomial(cur, 1 / 30)
        organic = organic + raiders
    if name == "flat_plateau":
        small = organic_path(np.full(minutes, rng.uniform(80, 250)) * _ramp(t), rng)
        organic = small
        block = rng.uniform(2500, 6000)
        artificial = np.where(t >= 8, block, block * t / 8)
    elif name == "staircase":
        step = base * rng.uniform(0.25, 0.6)
        artificial = np.floor(t / 30) * step
    elif name == "periodic_injection":
        artificial = np.where((t // 10) % 2 == 1, base * rng.uniform(0.4, 0.9), 0)
    elif name == "sustained_jump":
        j0 = int(rng.integers(60, 160))
        artificial = np.where(t >= j0, base * rng.uniform(1.5, 3.0), 0)

    viewers = np.round(organic + artificial).astype(int)
    if name == "connection_drop":
        d0 = int(rng.integers(60, 200))
        viewers[d0 : d0 + 3] = np.round(viewers[d0 : d0 + 3] * rng.uniform(0.0, 0.1)).astype(int)
    if name == "stale_data":
        for _ in range(4):
            s0 = int(rng.integers(20, minutes - 20))
            viewers[s0 : s0 + 8] = viewers[s0]
            stale[s0 + 2 : s0 + 8] = True
    keep = np.ones(minutes, dtype=bool)
    if name == "missing_samples":
        keep = rng.random(minutes) > 0.35
        keep[0] = keep[-1] = True

    samples = [Sample(t=at(i), viewers=int(max(0, viewers[i])), stale=bool(stale[i])) for i in range(minutes) if keep[i]]
    chat_buckets: list[ChatBucket] = []
    if chat:
        msgs = rng.poisson(np.maximum(0, organic * chat_ratio + chat_extra))
        for i in range(minutes):
            if keep[i]:
                m = int(msgs[i])
                chat_buckets.append(ChatBucket(t=at(i), bucket_seconds=60, messages=m, unique_chatters=int(m * 0.6), repeated_messages=int(m * 0.1), avg_similarity=0.2))
    history: list[SessionSummary] = []
    if with_history:
        for h in range(10):
            hb = base * rng.uniform(0.8, 1.2)
            mean_nu = np.sqrt(2 * MU) * 1.3
            history.append(
                SessionSummary(
                    session_id=f"hist-{h}",
                    started_at=(start - timedelta(days=h + 1)).isoformat(),
                    duration_minutes=float(minutes),
                    avg_viewers=float(hb),
                    peak_viewers=float(hb * 1.3),
                    median_viewers=float(hb),
                    rel_volatility=float(mean_nu * rng.uniform(0.8, 1.2) / np.sqrt(hb)),
                    msgs_per_viewer=float(chat_ratio * rng.uniform(0.8, 1.2)),
                )
            )
    return AnalyzeRequest(
        channel_id=f"synthetic-{name}",
        platform="twitch",
        session_id=f"{name}-{seed}",
        interval_seconds=60,
        samples=samples,
        chat=chat_buckets,
        events=events,
        history=history,
        chat_available=chat,
    )
