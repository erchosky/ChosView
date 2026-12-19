"""Gate: a detector may contribute to public scores only if it passes these checks on labelled
synthetic data (false-positive rate on legitimate scenarios and recall on its target scenario)."""

from collections import defaultdict

import pytest

from chosview_forensics import config
from chosview_forensics.engine import analyze
from chosview_forensics.synthetic import SCENARIOS, generate
from chosview_forensics.validation import run

TARGETS = {
    "low_variability": "flat_plateau",
    "step_pattern": "staircase",
    "periodicity": "periodic_injection",
    "robust_jumps": "sustained_jump",
}
RUNS = 10


@pytest.fixture(scope="module")
def contributions():
    out = defaultdict(lambda: defaultdict(list))
    for sc in SCENARIOS:
        for r in range(RUNS):
            res = analyze(generate(sc.name, 5000 + r, with_history=r % 2 == 0, chat=r % 3 != 0))
            byd = {f.detector: f.contribution for f in res.factors}
            for d in config.WEIGHTS:
                out[d][sc.name].append(byd.get(d, 0.0))
    return out


@pytest.mark.parametrize("detector", sorted(config.VALIDATED))
def test_false_positive_rate_on_legitimate_scenarios(detector, contributions):
    neg = [c for sc in SCENARIOS if not sc.artificial for c in contributions[detector][sc.name]]
    fpr = sum(1 for c in neg if c >= 15) / len(neg)
    assert fpr <= 0.05, f"{detector} FPR {fpr:.2%}"


@pytest.mark.parametrize("detector,scenario", sorted(TARGETS.items()))
def test_recall_on_target_scenario(detector, scenario, contributions):
    hits = [c > 0 for c in contributions[detector][scenario]]
    assert sum(hits) / len(hits) >= 0.7


def test_overall_metrics():
    report = run(runs=6)
    assert report["overall"]["false_positive_rate"] <= 0.05
    assert report["overall"]["f1"] >= 0.85
    assert "Not a definitive validation" in report["disclaimer"]
