import numpy as np

from chosview_forensics.detectors.base import build_context
from chosview_forensics.detectors.temporal import (
    acf,
    binary_segmentation,
    low_variability,
    periodicity,
    robust_jumps,
    step_pattern,
)
from chosview_forensics.preprocess import build_series
from chosview_forensics.synthetic import generate, organic_path
from tests.test_preprocess import req


def ctx_for(values, **kw):
    r = req([int(v) for v in values])
    for k, v in kw.items():
        setattr(r, k, v)
    return build_context(r, build_series(r))


def organic(n=240, level=2000, seed=1):
    rng = np.random.default_rng(seed)
    return organic_path(np.full(n, float(level)), rng)


def test_binary_segmentation_finds_known_change_points():
    y = np.concatenate([np.zeros(30), np.ones(30) * 5, np.ones(30) * 10]) + np.random.default_rng(0).normal(0, 0.1, 90)
    cps = binary_segmentation(y, penalty=5.0, min_len=5)
    assert any(abs(c - 30) <= 1 for c in cps) and any(abs(c - 60) <= 1 for c in cps)


def test_acf_white_noise_is_small():
    r = acf(np.random.default_rng(3).normal(size=500), 20)
    assert np.all(np.abs(r[1:]) < 0.15)


def test_organic_triggers_nothing():
    v = organic()
    c = ctx_for(v)
    assert robust_jumps(c) == [] and low_variability(c) == [] and step_pattern(c) == [] and periodicity(c) == []


def test_flat_plateau_detected_as_low_variability():
    v = organic(level=150) + 4000
    f = low_variability(ctx_for(v))
    assert f and f[0].detector == "low_variability" and f[0].severity > 0.3
    assert f[0].evidence["threshold_source"] == "prior"


def test_identical_values_are_treated_as_cache_not_stability():
    v = np.full(240, 3000)
    assert low_variability(ctx_for(v)) == []


def test_sustained_unexplained_jump_detected():
    v = organic(level=800)
    v[120:] += 2500
    f = robust_jumps(ctx_for(v))
    assert f and f[0].severity >= 0.5 and f[0].evidence["persistence_ratio"] > 0.6


def test_raid_event_mitigates_jump():
    r = generate("raid", 7, with_history=False, chat=True)
    c = build_context(r, build_series(r))
    for f in robust_jumps(c):
        if f.evidence["raid_nearby"]:
            assert f.severity < 0.2


def test_staircase_detected():
    v = organic(level=900)
    for k in range(1, 8):
        v[k * 30 :] += 400
    f = step_pattern(ctx_for(v))
    assert f and len(f[0].evidence["steps"]) >= 3


def test_periodic_injection_detected():
    v = organic(level=2000)
    t = np.arange(v.size)
    v = v + np.where((t // 10) % 2 == 1, 1200, 0)
    f = periodicity(ctx_for(v))
    assert f and abs(f[0].evidence["period_minutes"] - 20) <= 1
