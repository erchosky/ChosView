"""Versioned parameters. Changing any value requires bumping ALGORITHM_VERSION (reproducibility)."""

from __future__ import annotations

# Detector weights in the combined score. Only detectors listed in VALIDATED contribute;
# the rest are reported for transparency with contribution 0 (see tests/test_validation_gates.py).
WEIGHTS: dict[str, float] = {
    "robust_jumps": 0.45,
    "low_variability": 0.6,
    "step_pattern": 0.55,
    "periodicity": 0.35,
    "historical_deviation": 0.3,
    "chat_decoupling": 0.25,
    "chat_repetition": 0.1,
    "increment_entropy": 0.3,
    "isolation_forest": 0.0,
}

VALIDATED: frozenset[str] = frozenset(
    {
        "robust_jumps",
        "low_variability",
        "step_pattern",
        "periodicity",
        "historical_deviation",
        "chat_decoupling",
        "chat_repetition",
    }
)

# Chat-only evidence can never push a session beyond "mild": absence or oddities of chat are not
# proof of artificial audience.
CHAT_ONLY_SCORE_CAP = 30.0

MIN_SAMPLES = 30
MIN_COVERAGE = 0.5
WARMUP_MINUTES = 15.0

JUMP_MZ_THRESHOLD = 6.0
JUMP_MIN_REL_CHANGE = 0.15
JUMP_PERSIST_MINUTES = 10.0

# Noise index nu = std(detrended first difference) / sqrt(mean level), per window.
NOISE_WINDOW_MINUTES = 30.0
NOISE_PRIOR_FLOOR = 0.09  # used only without channel history (lower confidence)
NOISE_MIN_LEVEL = 150.0

STEP_MIN_SEGMENT = 5
STEP_MIN_REL = 0.06
STEP_MIN_COUNT = 3
STEP_MAX_CV = 0.4

PERIOD_MIN_ACF = 0.45
PERIOD_MIN_REPEATS = 3

HIST_MIN_SESSIONS = 5
HIST_MZ_THRESHOLD = 3.5

CHAT_MIN_HISTORY = 5
CHAT_PRIOR_MPV = 0.002  # messages per viewer per minute
CHAT_MIN_VIEWERS = 500

CLASS_THRESHOLDS = {"mild": 15.0, "moderate": 35.0, "significant": 60.0}
LOW_CONFIDENCE_DOWNGRADE = 0.4

ISOLATION_FOREST_SEED = 20261218


def parameters() -> dict[str, object]:
    return {k: v for k, v in globals().items() if k.isupper() and not k.startswith("_")} | {
        "VALIDATED": sorted(VALIDATED)
    }
