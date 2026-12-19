"""Temporal detectors on the viewer series itself."""

from __future__ import annotations

import numpy as np

from .. import config
from ..models import Finding
from ..preprocess import finite_diffs, modified_z, robust_center_scale, rolling_median
from .base import CATEGORY_TYPES, RAID_TYPES, Context, finding

ALT_JUMP = [
    "Raid o host entrante desde otro canal",
    "Destacado en la portada o en las recomendaciones de la plataforma",
    "Clip viral o publicación en redes que atrae tráfico",
    "Colaboración, torneo o evento especial anunciado",
    "Cambio a una categoría con mucho tráfico",
    "Retraso del contador de la plataforma liberado en una actualización por lotes",
]
ALT_STABLE = [
    "Caché de la API o cadencia lenta de actualización (contador no refrescado entre muestras)",
    "Audiencia muy fiel con poca rotación (evento largo, emisión 24/7)",
    "Redondeo o suavizado del contador aplicado por la plataforma",
]
ALT_STEPS = [
    "Raids o hosts sucesivos de tamaño parecido",
    "La plataforma actualiza el contador por lotes",
    "Segmentos programados que atraen oleadas similares de espectadores",
]
ALT_PERIOD = [
    "Cadencia de refresco del contador superpuesta al intervalo de muestreo de ChosView",
    "Segmentos recurrentes (rondas, partidas, sorteos a intervalos fijos)",
    "Rotación de reproductores incrustados en sitios de terceros",
]


def _slots(series, minutes: float) -> int:
    return max(1, int(round(minutes * 60 / series.interval_s)))


# --------------------------------------------------------------------------- robust jumps


def robust_jumps(ctx: Context) -> list[Finding]:
    s = ctx.series
    x = s.x
    if np.isfinite(x).sum() < config.MIN_SAMPLES:
        return []
    y = np.log1p(x)
    d, idx = finite_diffs(y)
    mins = s.minutes()
    keep = mins[idx] >= config.WARMUP_MINUTES
    d, idx = d[keep], idx[keep]
    if d.size < 10:
        return []
    # Remove the local trend (ramp-up, slow drift) so that only isolated jumps stand out.
    local = rolling_median(d, 11)
    mz = modified_z(d - local)
    P = _slots(s, config.JUMP_PERSIST_MINUTES)
    cands: list[int] = []
    for k in np.nonzero(np.abs(mz) > config.JUMP_MZ_THRESHOLD)[0]:
        i = int(idx[k])
        prev = x[i - 1]
        change = x[i] - prev
        if abs(np.expm1(d[k])) < config.JUMP_MIN_REL_CHANGE or abs(change) < max(20.0, 3 * np.sqrt(max(prev, 1))):
            continue
        cands.append(int(k))
    # Merge adjacent candidates, keep the strongest.
    merged: list[int] = []
    for k in cands:
        if merged and idx[k] - idx[merged[-1]] <= 3:
            if abs(mz[k]) > abs(mz[merged[-1]]):
                merged[-1] = k
        else:
            merged.append(k)

    out: list[Finding] = []
    for k in merged:
        i = int(idx[k])
        before = x[max(0, i - P) : i]
        after = x[i : min(len(x), i + P)]
        if np.isfinite(before).sum() < 2 or np.isfinite(after).sum() < 2:
            continue
        b_med, a_med = float(np.nanmedian(before)), float(np.nanmedian(after))
        jump = x[i] - x[i - 1]
        # Persistence is judged 20-30 minutes later: raids and viral spikes decay, injected blocks do not.
        late = x[min(len(x), i + 2 * P) : min(len(x), i + 3 * P)]
        ref_after = float(np.nanmedian(late)) if np.isfinite(late).sum() >= 2 else a_med
        persisted = (ref_after - b_med) / jump if jump else 0.0
        persistent = persisted > 0.6
        up = jump > 0
        ts = float(s.times[i])
        raids = ctx.events_near(ts, 300, 300, RAID_TYPES)
        cats = ctx.events_near(ts, 600, 300, CATEGORY_TYPES)
        chat_before = ctx.chat_rate(ts - P * s.interval_s, ts)
        chat_after = ctx.chat_rate(ts, ts + P * s.interval_s)
        chat_consistent = None
        if chat_before is not None and chat_after is not None and b_med > 0:
            viewer_ratio = a_med / b_med
            chat_ratio = (chat_after + 1) / (chat_before + 1)
            chat_consistent = bool(chat_ratio >= 1 + 0.5 * (viewer_ratio - 1)) if up else True

        sev = min(1.0, (abs(mz[k]) - config.JUMP_MZ_THRESHOLD) / (2 * config.JUMP_MZ_THRESHOLD) + 0.3)
        factors = []
        if not persistent:
            sev *= 0.35
            factors.append("transitorio (volvió hacia el nivel anterior)")
        if raids:
            sev *= 0.15
            factors.append("raid registrado en el mismo momento")
        if cats:
            sev *= 0.5
            factors.append("cambio de categoría registrado cerca")
        if chat_consistent:
            sev *= 0.5
            factors.append("la actividad del chat subió de forma coherente")
        if up and a_med > x[i] + 0.25 * jump:
            # Audience kept arriving over the following minutes: typical of organic traffic
            # (viral moment, notification wave), unlike a block appearing in a single step.
            sev *= 0.5
            factors.append("el crecimiento continuó de forma gradual tras el salto")
        if not up:
            sev *= 0.6
        pct = (x[i] / x[i - 1] - 1) * 100 if x[i - 1] else float("inf")
        title = f"{'Subida' if up else 'Caída'} brusca de {jump:+.0f} espectadores ({pct:+.0f} %) entre muestras consecutivas"
        explanation = (
            f"El cambio logarítmico entre muestras consecutivas tiene un z-score modificado de {mz[k]:.1f} "
            f"(umbral {config.JUMP_MZ_THRESHOLD}) respecto a la variabilidad de la propia sesión. "
            f"Nivel mediano {P} muestras antes: {b_med:.0f}; después: {a_med:.0f} "
            f"({'se mantiene' if persistent else 'no se mantiene'} 20–30 min después)."
        )
        if factors:
            explanation += " Contexto atenuante: " + "; ".join(factors) + "."
        out.append(
            finding(
                "robust_jumps",
                "inference",
                s.iso(i - 1),
                s.iso(min(len(x) - 1, i + P)),
                sev,
                0.8 if s.coverage > 0.8 else 0.6,
                title,
                explanation,
                ([f"Raid registrado desde: {raids[0][2].get('from', 'canal desconocido')}"] if raids else []) + ALT_JUMP,
                {
                    "modified_z": mz[k],
                    "viewers_before": x[i - 1],
                    "viewers_after": x[i],
                    "median_before": b_med,
                    "median_after": a_med,
                    "persistence_ratio": persisted,
                    "median_20_30min_after": ref_after,
                    "raid_nearby": bool(raids),
                    "category_change_nearby": bool(cats),
                    "chat_rate_before_per_min": chat_before,
                    "chat_rate_after_per_min": chat_after,
                    "chat_consistent": chat_consistent,
                    "method": "modified z-score (median/MAD) of first log-differences",
                },
            )
        )
    return out


# --------------------------------------------------------------------------- low variability


def noise_index(x: np.ndarray) -> tuple[float | None, float]:
    """nu = std(detrended diffs) / sqrt(mean). Returns (nu, zero_diff_fraction)."""
    d, _ = finite_diffs(x)
    if d.size < 8:
        return None, 0.0
    mean = float(np.nanmean(x))
    if mean <= 0:
        return None, 0.0
    zero = float(np.mean(d == 0))
    resid = d - np.median(d)
    return float(np.std(resid, ddof=1) / np.sqrt(mean)), zero


def low_variability(ctx: Context) -> list[Finding]:
    s = ctx.series
    x = s.x.copy()
    x[s.minutes() < config.WARMUP_MINUTES] = np.nan
    W = _slots(s, config.NOISE_WINDOW_MINUTES)
    hist_nu = [
        h.rel_volatility * np.sqrt(h.avg_viewers)
        for h in ctx.req.history
        if h.rel_volatility is not None and h.avg_viewers > 0
    ]
    use_hist = len(hist_nu) >= 3
    thr = config.NOISE_PRIOR_FLOOR
    if use_hist:
        # Session-level nu from history is not detrended; scale conservatively.
        thr = max(config.NOISE_PRIOR_FLOOR * 0.6, min(config.NOISE_PRIOR_FLOOR * 1.5, 0.35 * float(np.median(hist_nu))))
    windows = []
    cached = 0
    for start in range(0, max(1, len(x) - W + 1), max(1, W // 2)):
        w = x[start : start + W]
        if np.isfinite(w).sum() < 0.7 * W or np.nanmean(w) < config.NOISE_MIN_LEVEL:
            continue
        nu, zero = noise_index(w)
        if nu is None:
            continue
        if zero > 0.5:
            cached += 1  # identical consecutive values: data-quality issue, not evaluated
            continue
        windows.append((start, nu, float(np.nanmean(w))))
    if len(windows) < 2:
        return []
    flagged = [w for w in windows if w[1] < thr]
    frac = len(flagged) / len(windows)
    if not flagged or frac < 0.3:
        return []
    depth = float(np.mean([1 - w[1] / thr for w in flagged]))
    sev = min(1.0, frac * (0.5 + depth))
    first, last = flagged[0][0], flagged[-1][0] + W - 1
    nus = [w[1] for w in windows]
    expl = (
        f"En {len(flagged)} de {len(windows)} ventanas de {config.NOISE_WINDOW_MINUTES:.0f} minutos la fluctuación entre minutos "
        f"fue muy inferior a la que produce la rotación natural de una audiencia de ese tamaño: índice de ruido "
        f"ν = desv(Δ)/√nivel de {np.median([w[1] for w in flagged]):.3f} frente al umbral {thr:.3f} "
        f"({'derivado del histórico del canal' if use_hist else 'prior conservador; aún no hay histórico del canal'})."
    )
    if cached:
        expl += f" Se excluyeron {cached} ventana(s) con valores consecutivos casi siempre idénticos (posible caché)."
    return [
        finding(
            "low_variability",
            "inference",
            s.iso(first),
            s.iso(min(len(x) - 1, last)),
            sev,
            0.85 if use_hist else 0.6,
            "Audiencia anormalmente estable (rotación muy inferior a la esperada)",
            expl,
            ALT_STABLE,
            {
                "noise_index_median": float(np.median(nus)),
                "noise_index_flagged_median": float(np.median([w[1] for w in flagged])),
                "threshold": thr,
                "threshold_source": "channel_history" if use_hist else "prior",
                "windows_evaluated": len(windows),
                "windows_flagged": len(flagged),
                "windows_excluded_cached": cached,
                "mean_level_flagged": float(np.mean([w[2] for w in flagged])),
                "method": "noise index ν = std(detrended Δ)/√mean per window (birth–death churn model)",
            },
        )
    ]


# --------------------------------------------------------------------------- change points / staircase


def binary_segmentation(y: np.ndarray, penalty: float, min_len: int) -> list[int]:
    """Change points (indices into y) for a piecewise-constant mean model, greedy binary segmentation."""
    cps: list[int] = []

    def best_split(a: int, b: int) -> tuple[float, int]:
        seg = y[a:b]
        n = seg.size
        if n < 2 * min_len:
            return 0.0, -1
        cs = np.cumsum(seg)
        cs2 = np.cumsum(seg**2)
        total = cs2[-1] - cs[-1] ** 2 / n
        k = np.arange(min_len, n - min_len + 1)
        left = cs2[k - 1] - cs[k - 1] ** 2 / k
        rs, rs2 = cs[-1] - cs[k - 1], cs2[-1] - cs2[k - 1]
        right = rs2 - rs**2 / (n - k)
        gain = total - left - right
        i = int(np.argmax(gain))
        if gain[i] > 0:
            return float(gain[i]), a + int(k[i])
        return 0.0, -1

    stack = [(0, y.size)]
    while stack:
        a, b = stack.pop()
        gain, k = best_split(a, b)
        if k > 0 and gain > penalty:
            cps.append(k)
            stack.extend([(a, k), (k, b)])
    return sorted(cps)


def cusum_max(y: np.ndarray, ref: float, sd: float, k: float = 0.5) -> float:
    if sd <= 0:
        return 0.0
    hi = 0.0
    best = 0.0
    for v in (y - ref) / sd:
        hi = max(0.0, hi + v - k)
        best = max(best, hi)
    return best


def step_pattern(ctx: Context) -> list[Finding]:
    s = ctx.series
    x = s.x
    ok = np.isfinite(x)
    if ok.sum() < 40:
        return []
    pos = np.nonzero(ok)[0]
    y = np.log1p(x[ok])
    d = np.diff(y)
    _, mad = robust_center_scale(d)
    sigma = 1.4826 * mad / np.sqrt(2) if mad > 0 else float(np.std(d)) / np.sqrt(2)
    if sigma <= 0:
        sigma = 1e-3
    penalty = 3.0 * sigma**2 * np.log(y.size) * 4
    cps = binary_segmentation(y, penalty, config.STEP_MIN_SEGMENT)
    bounds = [0, *cps, y.size]
    levels = [float(np.mean(y[bounds[j] : bounds[j + 1]])) for j in range(len(bounds) - 1)]
    steps = []
    for j, cp in enumerate(cps):
        delta_raw = np.expm1(levels[j + 1]) - np.expm1(levels[j])
        rel = np.expm1(levels[j + 1] - levels[j])
        i = int(pos[cp])
        sharp = abs(x[i] - x[pos[cp - 1]]) >= 0.6 * abs(delta_raw) if cp > 0 else False
        ts = float(s.times[i])
        explained = bool(ctx.events_near(ts, 300, 300, RAID_TYPES | CATEGORY_TYPES))
        steps.append({"i": i, "rel": float(rel), "delta": float(delta_raw), "sharp": bool(sharp), "explained": explained})
    # Longest run of consecutive sharp, unexplained up-steps.
    best: list[dict] = []
    run: list[dict] = []
    for st in steps:
        if st["rel"] >= config.STEP_MIN_REL and st["sharp"] and not st["explained"]:
            run.append(st)
            if len(run) > len(best):
                best = list(run)
        elif st["rel"] <= -config.STEP_MIN_REL:
            run = []
    if len(best) < config.STEP_MIN_COUNT:
        return []
    sizes = np.array([b["delta"] for b in best])
    cv = float(np.std(sizes) / np.mean(sizes)) if np.mean(sizes) > 0 else 9.0
    if cv > config.STEP_MAX_CV:
        return []
    k = len(best)
    sev = min(1.0, 0.35 + 0.15 * (k - config.STEP_MIN_COUNT)) * (1 - cv / (2 * config.STEP_MAX_CV) + 0.25)
    first_hour = y[: max(5, min(y.size, _slots(s, 60)))]
    cus = cusum_max(y, float(np.mean(first_hour)), float(np.std(first_hour)) or sigma)
    return [
        finding(
            "step_pattern",
            "inference",
            s.iso(best[0]["i"] - 1),
            s.iso(best[-1]["i"]),
            sev,
            0.8,
            f"Crecimiento escalonado: {k} saltos de nivel abruptos y de tamaño similar",
            (
                f"La segmentación por cambios de régimen encontró {k} subidas de nivel consecutivas y abruptas de "
                f"≈{np.mean(sizes):.0f} espectadores cada una (coeficiente de variación {cv:.2f}), completadas "
                "en un único intervalo de muestreo y sin raids ni cambios de categoría registrados cerca. "
                "El crecimiento orgánico suele ser gradual e irregular."
            ),
            ALT_STEPS,
            {
                "steps": [{"at": s.iso(b["i"]), "delta_viewers": b["delta"], "relative": b["rel"]} for b in best],
                "step_size_cv": cv,
                "change_points_total": len(cps),
                "cusum_max_vs_first_hour": cus,
                "method": "binary segmentation (piecewise-constant log level, BIC-type penalty) + CUSUM",
            },
        )
    ]


# --------------------------------------------------------------------------- periodicity


def _longest_run(x: np.ndarray, max_gap: int = 2) -> np.ndarray:
    ok = np.isfinite(x)
    best = (0, 0)
    start = None
    gap = 0
    for i, v in enumerate(ok):
        if v:
            if start is None:
                start = i
            gap = 0
            if i + 1 - start > best[1] - best[0]:
                best = (start, i + 1)
        else:
            gap += 1
            if gap > max_gap:
                start = None
    seg = x[best[0] : best[1]].copy()
    if seg.size:
        idx = np.arange(seg.size)
        m = np.isfinite(seg)
        seg[~m] = np.interp(idx[~m], idx[m], seg[m])
    return seg


def acf(v: np.ndarray, max_lag: int) -> np.ndarray:
    v = v - v.mean()
    denom = float(np.dot(v, v))
    if denom == 0:
        return np.zeros(max_lag + 1)
    return np.array([1.0] + [float(np.dot(v[:-k], v[k:]) / denom) for k in range(1, max_lag + 1)])


def periodicity(ctx: Context) -> list[Finding]:
    s = ctx.series
    xs = s.x.copy()
    xs[s.minutes() < config.WARMUP_MINUTES] = np.nan
    seg = _longest_run(xs)
    if seg.size < 60 or np.mean(seg) < config.NOISE_MIN_LEVEL:
        return []
    if s.exact_repeat.mean() > 0.3:
        return []
    d = np.diff(seg)
    d = d - rolling_median(d, 15)
    n = d.size
    max_lag = n // config.PERIOD_MIN_REPEATS
    if max_lag < 4:
        return []
    r = acf(d, max_lag)
    lags = np.arange(3, max_lag + 1)
    k = int(lags[np.argmax(r[3:])])
    thr = max(config.PERIOD_MIN_ACF, 4 / np.sqrt(n))
    if r[k] < thr:
        return []
    # A genuine cycle also correlates at its multiples.
    harmonics = [float(r[m * k]) for m in (2, 3) if m * k <= max_lag]
    if harmonics and min(harmonics) < thr * 0.6:
        return []
    sev = min(1.0, (r[k] - thr) / (1 - thr) + 0.35)
    period_min = k * s.interval_s / 60
    return [
        finding(
            "periodicity",
            "inference",
            s.iso(0),
            s.iso(len(s.times) - 1),
            sev,
            0.75,
            f"Ciclo regular en los cambios de audiencia cada ≈{period_min:.0f} min",
            (
                f"La autocorrelación de los cambios entre minutos alcanza {r[k]:.2f} con un retardo de {k} muestras "
                f"(≈{period_min:.0f} min), por encima del umbral de significación {thr:.2f}, y se repite en sus "
                "múltiplos. Los cambios orgánicos de audiencia están casi incorrelados a estos retardos."
            ),
            ALT_PERIOD,
            {"lag_samples": k, "period_minutes": period_min, "acf_at_lag": float(r[k]), "acf_harmonics": harmonics, "threshold": thr, "n": n, "method": "autocorrelation of first differences"},
        )
    ]


# --------------------------------------------------------------------------- entropy (experimental)


def increment_entropy(ctx: Context) -> list[Finding]:
    """Shannon entropy of binned increments per window (EXPERIMENTAL: not in the public score)."""
    s = ctx.series
    x = s.x
    W = _slots(s, config.NOISE_WINDOW_MINUTES)
    low = []
    total = 0
    for start in range(0, max(1, len(x) - W + 1), W):
        w = x[start : start + W]
        if np.isfinite(w).sum() < 0.7 * W or np.nanmean(w) < 300:
            continue
        d, _ = finite_diffs(w)
        if d.size < 10 or np.mean(d == 0) > 0.5:
            continue
        total += 1
        width = max(1.0, round(np.sqrt(np.nanmean(w)) / 4))
        _, counts = np.unique(np.floor(d / width), return_counts=True)
        p = counts / counts.sum()
        h = float(-(p * np.log2(p)).sum() / np.log2(d.size))
        if h < 0.15:
            low.append((start, h))
    if total < 2 or len(low) / total < 0.3:
        return []
    return [
        finding(
            "increment_entropy",
            "hypothesis",
            s.iso(low[0][0]),
            s.iso(min(len(x) - 1, low[-1][0] + W)),
            min(1.0, len(low) / total),
            0.4,
            "Incrementos muy regulares (baja entropía)",
            f"{len(low)} de {total} ventanas muestran incrementos concentrados en muy pocos valores (entropía normalizada < 0,15).",
            ALT_STABLE,
            {"windows": total, "low_entropy_windows": len(low), "method": "normalised Shannon entropy of binned first differences"},
        )
    ]
