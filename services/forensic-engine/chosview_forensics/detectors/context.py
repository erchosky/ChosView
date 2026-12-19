"""Detectors that compare the session against the channel's own history and its chat."""

from __future__ import annotations

import numpy as np
from scipy import stats

from .. import config
from ..models import Finding
from ..preprocess import robust_center_scale
from .base import Context, finding

ALT_HIST = [
    "Evento especial, colaboración o torneo",
    "Destacado en la plataforma o momento viral",
    "Cambio de horario, idioma o categoría",
    "Fase natural de crecimiento del canal",
]
ALT_CHAT = [
    "Restricciones del chat (solo seguidores, solo suscriptores, modo lento o solo emotes)",
    "Contenido con chat tranquilo por naturaleza (música, ASMR, co-streams de e-sports, canales 24/7)",
    "Espectadores en televisores, consolas, reproductores incrustados o pestañas silenciadas que nunca escriben",
    "Captura incompleta del chat por ChosView (cortes de conexión, límites de entrega de la plataforma)",
    "La ausencia de participación en el chat nunca es, por sí sola, una prueba de audiencia artificial",
]


def _mz_against(value: float, ref: np.ndarray) -> float:
    med, mad = robust_center_scale(ref)
    if mad == 0:
        sd = float(np.std(ref))
        return 0.0 if sd == 0 else (value - med) / sd
    return 0.6745 * (value - med) / mad


def baseline(ctx: Context) -> dict[str, float | None] | None:
    h = ctx.req.history
    if not h:
        return None

    def med(vals):
        v = [x for x in vals if x is not None and np.isfinite(x)]
        return float(np.median(v)) if v else None

    return {
        "sessions": float(len(h)),
        "avg_viewers_median": med([s.avg_viewers for s in h]),
        "peak_viewers_median": med([s.peak_viewers for s in h]),
        "duration_minutes_median": med([s.duration_minutes for s in h]),
        "rel_volatility_median": med([s.rel_volatility for s in h]),
        "msgs_per_viewer_median": med([s.msgs_per_viewer for s in h]),
    }


def historical_deviation(ctx: Context) -> list[Finding]:
    h = ctx.req.history
    x = ctx.series.x
    if len(h) < config.HIST_MIN_SESSIONS or np.isfinite(x).sum() < config.MIN_SAMPLES:
        return []
    avg = float(np.nanmean(x))
    peak = float(np.nanmax(x))
    ref = np.log1p(np.array([s.avg_viewers for s in h], dtype=float))
    mz = _mz_against(np.log1p(avg), ref)
    q1, q3 = np.percentile(np.expm1(ref), [25, 75])
    fence = q3 + 3 * (q3 - q1)
    if abs(mz) < config.HIST_MZ_THRESHOLD:
        return []
    up = mz > 0
    sev = min(1.0, (abs(mz) - config.HIST_MZ_THRESHOLD) / 7 + 0.25) * (1.0 if up else 0.5)
    hist_med = float(np.median(np.expm1(ref)))
    return [
        finding(
            "historical_deviation",
            "inference",
            ctx.series.iso(0),
            ctx.series.iso(len(ctx.series.times) - 1),
            sev,
            min(0.9, 0.5 + len(h) / 40),
            f"Audiencia media {'muy por encima' if up else 'muy por debajo'} del histórico del canal",
            (
                f"Media de la sesión {avg:.0f} frente a la mediana histórica {hist_med:.0f} en {len(h)} sesiones "
                f"(z-score modificado de la media logarítmica {mz:.1f}; valla exterior de Tukey {fence:.0f})."
            ),
            ALT_HIST,
            {"session_avg": avg, "session_peak": peak, "history_median_avg": hist_med, "modified_z_log_avg": mz, "tukey_outer_fence": fence, "history_sessions": len(h), "method": "modified z-score + IQR fences vs channel baseline"},
        )
    ]


def _aligned_chat(ctx: Context) -> tuple[np.ndarray, np.ndarray, np.ndarray] | None:
    if not ctx.req.chat_available or ctx.chat_t.size < 10:
        return None
    s = ctx.series
    x = s.x
    vals, msgs, users = [], [], []
    for t, m, u in zip(ctx.chat_t, ctx.chat_msgs, ctx.chat_users, strict=True):
        i = int(round((t - s.times[0]) / s.interval_s))
        if 0 <= i < len(x) and np.isfinite(x[i]):
            vals.append(x[i])
            msgs.append(m)
            users.append(u)
    if len(vals) < 10:
        return None
    return np.array(vals), np.array(msgs), np.array(users)


def chat_decoupling(ctx: Context) -> list[Finding]:
    al = _aligned_chat(ctx)
    if al is None:
        return []
    viewers, msgs, users = al
    mean_v = float(np.mean(viewers))
    mpv = float(np.mean(msgs) / mean_v) if mean_v > 0 else None
    if mpv is None:
        return []
    rho = None
    if np.std(viewers) > 0 and np.std(users) > 0:
        rho = float(stats.spearmanr(viewers, users).statistic)
    hist = np.array([h.msgs_per_viewer for h in ctx.req.history if h.msgs_per_viewer is not None and h.msgs_per_viewer > 0])
    evidence = {"msgs_per_viewer_per_min": mpv, "mean_viewers": mean_v, "spearman_viewers_vs_chatters": rho, "chat_buckets": len(msgs)}
    if hist.size >= config.CHAT_MIN_HISTORY:
        med = float(np.median(hist))
        mz = _mz_against(np.log(mpv + 1e-6), np.log(hist))
        if not (mpv < 0.25 * med and mz < -config.HIST_MZ_THRESHOLD):
            return []
        sev = min(1.0, 0.3 + (1 - mpv / (0.25 * med)) * 0.7)
        conf = 0.7
        expl = f"Los mensajes por espectador ({mpv:.4f}/min) son el {mpv / med:.0%} de la mediana histórica del canal ({med:.4f}), z modificado {mz:.1f}."
        evidence |= {"history_median_mpv": med, "modified_z_log": mz}
    else:
        if mean_v < config.CHAT_MIN_VIEWERS or mpv >= config.CHAT_PRIOR_MPV:
            return []
        sev = min(1.0, 0.2 + (1 - mpv / config.CHAT_PRIOR_MPV) * 0.5)
        conf = 0.4
        expl = f"Los mensajes por espectador ({mpv:.4f}/min) están por debajo del prior conservador de {config.CHAT_PRIOR_MPV}/min para una audiencia de ≈{mean_v:.0f}. Aún no hay histórico de chat del canal."
    return [
        finding(
            "chat_decoupling",
            "observation",
            ctx.series.iso(0),
            ctx.series.iso(len(ctx.series.times) - 1),
            sev,
            conf,
            "Participación en el chat inusualmente baja respecto a los espectadores declarados",
            expl + " Espectadores, usuarios conectados al chat y personas que escriben son poblaciones distintas.",
            ALT_CHAT,
            evidence | {"method": "messages per viewer vs channel history (robust z) / prior"},
        )
    ]


def chat_repetition(ctx: Context) -> list[Finding]:
    if not ctx.req.chat_available or ctx.chat_t.size < 10:
        return []
    total = float(sum(c.messages for c in ctx.req.chat))
    if total < 200:
        return []
    rep = float(ctx.chat_rep.sum()) / total
    sim = float(np.nanmean(ctx.chat_sim)) if np.isfinite(ctx.chat_sim).any() else None
    if rep < 0.5 or (sim is not None and sim < 0.6):
        return []
    return [
        finding(
            "chat_repetition",
            "observation",
            ctx.series.iso(0),
            ctx.series.iso(len(ctx.series.times) - 1),
            min(1.0, (rep - 0.5) * 2 + 0.2),
            0.6,
            "Mensajes de chat muy repetitivos",
            f"El {rep:.0%} de {total:.0f} mensajes repitió un mensaje de los 5 minutos anteriores; similitud MinHash media {sim if sim is None else round(sim, 2)}.",
            ["Copypastas o cultura de emotes", "Sorteos o spam de comandos", "Automatizaciones del chat sin relación con el contador de audiencia"],
            {"repeated_fraction": rep, "mean_similarity": sim, "messages": total, "method": "salted content hashes + MinHash similarity (no message text stored)"},
        )
    ]
