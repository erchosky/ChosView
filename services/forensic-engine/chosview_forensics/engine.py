"""Orchestrates preprocessing, detectors and scoring. Deterministic for a given input."""

from __future__ import annotations

import hashlib
import json

import numpy as np

from . import ALGORITHM_VERSION, ENGINE_VERSION, config
from .detectors.base import build_context
from .detectors.context import baseline, chat_decoupling, chat_repetition, historical_deviation
from .detectors.multivariate import isolation_forest
from .detectors.temporal import increment_entropy, low_variability, periodicity, robust_jumps, step_pattern
from .models import AnalyzeRequest, AnalyzeResponse, Factor, Finding
from .preprocess import build_series, finite_diffs

DETECTORS = [
    robust_jumps,
    low_variability,
    step_pattern,
    periodicity,
    increment_entropy,
    historical_deviation,
    chat_decoupling,
    chat_repetition,
    isolation_forest,
]

CHAT_DETECTORS = {"chat_decoupling", "chat_repetition"}

GENERIC_EXPLANATIONS = [
    "Los raids, hosts y colaboraciones mueven audiencias grandes en menos de un minuto.",
    "Los destacados en portada, clips virales y eventos anunciados crean picos legítimos.",
    "Los contadores de las plataformas se cachean o actualizan por lotes; los valores repetidos o retrasados pueden parecer artificiales.",
    "Cada plataforma cuenta espectadores de forma distinta (sin sesión, incrustados, móvil o TV).",
]

BASE_LIMITATIONS = [
    "La Audience Anomaly Score mide desviación estadística; no es la probabilidad de viewbotting ni un porcentaje de espectadores falsos.",
    "ChosView solo observa el contador público de espectadores a su intervalo de muestreo; no puede ver espectadores individuales.",
    "Los umbrales se calibraron con datos sintéticos etiquetados; esa validación no demuestra la precisión con audiencias reales.",
]


def input_hash(req: AnalyzeRequest) -> str:
    canonical = json.dumps(req.model_dump(mode="json"), sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(canonical.encode()).hexdigest()


def classify(score: float | None, confidence: float) -> str:
    if score is None:
        return "insufficient_data"
    t = config.CLASS_THRESHOLDS
    cls = "expected"
    if score >= t["significant"]:
        cls = "significant"
    elif score >= t["moderate"]:
        cls = "moderate"
    elif score >= t["mild"]:
        cls = "mild"
    if cls == "significant" and confidence < config.LOW_CONFIDENCE_DOWNGRADE:
        cls = "moderate"
    return cls


def combine(findings: list[Finding]) -> tuple[float, list[Factor]]:
    """score = 100 * (1 - Π(1 - w_d · s_d · c_d)) over validated detectors, using each detector's
    strongest finding so that many small findings of one kind cannot accumulate."""
    best: dict[str, Finding] = {}
    for f in findings:
        if f.detector not in best or f.severity * f.confidence > best[f.detector].severity * best[f.detector].confidence:
            best[f.detector] = f
    prod = 1.0
    factors = []
    for det, f in sorted(best.items()):
        c = f.weight * f.severity * f.confidence if f.validated else 0.0
        prod *= 1 - c
        factors.append(Factor(detector=det, contribution=round(c * 100, 2), validated=f.validated))
    score = 100 * (1 - prod)
    contributing = {f.detector for f in factors if f.contribution > 0}
    if contributing and contributing <= CHAT_DETECTORS:
        score = min(score, config.CHAT_ONLY_SCORE_CAP)
    return round(score, 2), factors


def analyze(req: AnalyzeRequest) -> AnalyzeResponse:
    series = build_series(req)
    ctx = build_context(req, series)
    limitations = list(BASE_LIMITATIONS) + series.notes
    stale_frac = series.stale_fraction
    sample_count = series.observed
    x = series.x
    findings: list[Finding] = []
    insufficient = sample_count < config.MIN_SAMPLES or series.coverage < config.MIN_COVERAGE
    if insufficient:
        limitations.append(
            f"Datos insuficientes: {sample_count} muestras, cobertura {series.coverage:.0%} "
            f"(mínimo {config.MIN_SAMPLES} muestras y {config.MIN_COVERAGE:.0%} de cobertura)."
        )
    else:
        for det in DETECTORS:
            findings.extend(det(ctx))
    if not req.chat_available:
        limitations.append("Sin métricas de chat en esta sesión: no se ejecutaron las comprobaciones basadas en chat.")
    if len(req.history) < config.HIST_MIN_SESSIONS:
        limitations.append(
            f"Solo hay {len(req.history)} sesiones previas en la línea base del canal (se necesitan {config.HIST_MIN_SESSIONS} para las comprobaciones históricas); se usan priors conservadores."
        )
    if stale_frac > 0.1:
        limitations.append(f"El {stale_frac:.0%} de las muestras se marcó como posible caché y se excluyó de las pruebas de dinámica.")

    hist_factor = 0.6 + 0.4 * min(1.0, len(req.history) / 10)
    confidence = (
        min(1.0, series.coverage / 0.9)
        * min(1.0, sample_count / 120)
        * hist_factor
        * (1 - min(0.9, stale_frac))
        * (1.0 if req.chat_available else 0.9)
    )
    confidence = round(float(np.clip(confidence, 0, 1)), 4)

    if insufficient:
        score, factors = None, []
    else:
        score, factors = combine(findings)
    cls = classify(score, confidence)
    if cls == "moderate" and score is not None and score >= config.CLASS_THRESHOLDS["significant"]:
        limitations.append("Clasificación rebajada de «significativa» a «moderada» por baja confianza.")

    d, _ = finite_diffs(x)
    finite = x[np.isfinite(x)]
    mins = series.minutes()
    slope = None
    if finite.size >= 10:
        m = np.isfinite(x)
        slope = float(np.polyfit(mins[m] / 60.0, np.log1p(x[m]), 1)[0])
    ewma = None
    if finite.size:
        e = float(finite[0])
        for v in finite:
            e = 0.2 * float(v) + 0.8 * e
        ewma = e
    summary = {
        "mean": float(np.mean(finite)) if finite.size else None,
        "median": float(np.median(finite)) if finite.size else None,
        "std": float(np.std(finite, ddof=1)) if finite.size > 1 else None,
        "peak": float(np.max(finite)) if finite.size else None,
        "min": float(np.min(finite)) if finite.size else None,
        "iqr": float(np.subtract(*np.percentile(finite, [75, 25]))) if finite.size else None,
        "cv": float(np.std(finite) / np.mean(finite)) if finite.size and np.mean(finite) > 0 else None,
        "rel_volatility": float(np.std(d) / np.mean(finite)) if d.size > 1 and finite.size and np.mean(finite) > 0 else None,
        "log_growth_per_hour": slope,
        "ewma_last": ewma,
        "duration_minutes": float(mins[-1]) if mins.size else 0.0,
        "interrupted_samples": float(series.interrupted.sum()),
        "exact_repeat_fraction": float(series.exact_repeat.sum() / sample_count) if sample_count else None,
    }

    return AnalyzeResponse(
        algorithm_version=ALGORITHM_VERSION,
        engine_version=ENGINE_VERSION,
        input_hash=input_hash(req),
        score=score,
        confidence=confidence,
        classification=cls,  # type: ignore[arg-type]
        coverage=round(series.coverage, 4),
        sample_count=sample_count,
        expected_samples=series.expected,
        history_sessions=len(req.history),
        stale_fraction=round(stale_frac, 4),
        factors=factors,
        findings=sorted(findings, key=lambda f: f.window_start),
        legitimate_explanations=GENERIC_EXPLANATIONS,
        limitations=limitations,
        summary_stats={k: (None if v is None or not np.isfinite(v) else round(v, 6)) for k, v in summary.items()},
        baseline=baseline(ctx),
    )
