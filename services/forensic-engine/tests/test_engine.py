from chosview_forensics import ALGORITHM_VERSION
from chosview_forensics.engine import analyze, classify, combine
from chosview_forensics.models import Finding
from chosview_forensics.synthetic import generate
from tests.test_preprocess import req


def test_insufficient_data_has_no_score():
    res = analyze(req([100] * 10))
    assert res.classification == "insufficient_data" and res.score is None
    assert any("Datos insuficientes" in lim for lim in res.limitations)


def test_deterministic_and_hash_stable():
    r = generate("staircase", 42)
    a, b = analyze(r), analyze(r)
    assert a.model_dump() == b.model_dump()
    assert a.input_hash == b.input_hash and len(a.input_hash) == 64
    assert a.algorithm_version == ALGORITHM_VERSION


def test_hash_changes_with_input():
    r = generate("organic", 1)
    h1 = analyze(r).input_hash
    r.samples[5].viewers += 1
    assert analyze(r).input_hash != h1


def test_score_bounds_and_classes():
    for name in ("organic", "flat_plateau", "staircase"):
        res = analyze(generate(name, 3))
        assert res.score is None or 0 <= res.score <= 100
        assert 0 <= res.confidence <= 1


def _f(det, sev, validated=True, weight=0.5):
    return Finding(detector=det, kind="inference", window_start="a", window_end="b", severity=sev, weight=weight, confidence=1.0, title="", explanation="", alternative_explanations=[], evidence={}, validated=validated)


def test_unvalidated_detectors_do_not_contribute():
    score, factors = combine([_f("isolation_forest", 1.0, validated=False)])
    assert score == 0 and factors[0].contribution == 0


def test_chat_only_evidence_is_capped():
    score, _ = combine([_f("chat_decoupling", 1.0, weight=1.0), _f("chat_repetition", 1.0, weight=1.0)])
    assert score <= 30


def test_many_findings_of_one_detector_do_not_accumulate():
    one, _ = combine([_f("robust_jumps", 0.5)])
    many, _ = combine([_f("robust_jumps", 0.5) for _ in range(10)])
    assert one == many


def test_low_confidence_downgrades_significant():
    assert classify(80, 0.3) == "moderate"
    assert classify(80, 0.9) == "significant"
    assert classify(10, 0.9) == "expected"


def test_never_claims_bot_counts():
    res = analyze(generate("flat_plateau", 5))
    text = " ".join([f.explanation + f.title for f in res.findings]).lower()
    assert "bots" not in text and "espectadores falsos" not in text
    assert any("no es la probabilidad" in lim for lim in res.limitations)
