"""Isolation Forest over window features — EXPERIMENTAL (weight 0; shown for transparency only)."""

from __future__ import annotations

import numpy as np
from sklearn.ensemble import IsolationForest

from .. import config
from ..models import Finding
from ..preprocess import finite_diffs
from .base import Context, finding
from .temporal import noise_index


def isolation_forest(ctx: Context) -> list[Finding]:
    s = ctx.series
    x = s.x
    W = max(5, int(round(600 / s.interval_s)))
    feats, starts = [], []
    for start in range(0, len(x) - W + 1, W):
        w = x[start : start + W]
        if np.isfinite(w).sum() < 0.7 * W:
            continue
        d, _ = finite_diffs(w)
        if d.size < 3:
            continue
        nu, zero = noise_index(w)
        mean = float(np.nanmean(w))
        chat = ctx.chat_rate(float(s.times[start]), float(s.times[min(len(x) - 1, start + W)]))
        feats.append([np.log1p(mean), nu or 0.0, float(np.max(np.abs(d)) / np.sqrt(max(mean, 1))), zero, (chat or 0.0) / max(mean, 1)])
        starts.append(start)
    if len(feats) < 12:
        return []
    X = np.array(feats)
    model = IsolationForest(n_estimators=200, random_state=config.ISOLATION_FOREST_SEED, contamination="auto")
    model.fit(X)
    scores = model.score_samples(X)
    worst = np.argsort(scores)[:2]
    if scores[worst[0]] > -0.6:
        return []
    return [
        finding(
            "isolation_forest",
            "hypothesis",
            s.iso(starts[int(i)]),
            s.iso(min(len(x) - 1, starts[int(i)] + W)),
            float(min(1.0, -scores[int(i)] - 0.4)),
            0.3,
            "Ventana atípica multivariable (experimental)",
            "Isolation Forest aísla esta ventana de 10 minutos antes que las demás usando nivel, índice de ruido, salto máximo, valores repetidos y ritmo del chat. Experimental: no forma parte de la puntuación.",
            ["Cualquier cambio legítimo en la dinámica del directo"],
            {"anomaly_score": float(scores[int(i)]), "features": dict(zip(["log_level", "noise_index", "max_jump_norm", "zero_diff_frac", "chat_per_viewer"], X[int(i)].tolist(), strict=True)), "method": "IsolationForest(n=200, seeded)"},
        )
        for i in worst
        if scores[int(i)] <= -0.6
    ]
