"""Performance budget: a 24-hour session sampled every minute must analyse quickly."""

import time

from chosview_forensics.engine import analyze
from chosview_forensics.synthetic import generate


def test_24h_session_under_budget():
    req = generate("staircase", 3, minutes=1440)
    started = time.perf_counter()
    res = analyze(req)
    elapsed = time.perf_counter() - started
    assert res.sample_count == 1440
    assert elapsed < 5.0, f"analysis took {elapsed:.2f}s"


def test_week_at_one_minute_under_budget():
    req = generate("organic", 4, minutes=7 * 1440, with_history=True)
    started = time.perf_counter()
    analyze(req)
    assert time.perf_counter() - started < 20.0
