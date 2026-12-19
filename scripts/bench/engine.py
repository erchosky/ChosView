"""Engine benchmark. Usage: cd services/forensic-engine && uv run python ../../scripts/bench/engine.py"""

import time

from chosview_forensics.engine import analyze
from chosview_forensics.synthetic import generate


def best_of(req, n=3):
    times = []
    for _ in range(n):
        s = time.perf_counter()
        analyze(req)
        times.append(time.perf_counter() - s)
    return min(times)


for name, minutes in [("organic", 240), ("staircase", 1440), ("organic", 10080), ("staircase", 10080)]:
    req = generate(name, 7, minutes=minutes)
    print(f"{name:10s} {minutes:6d} samples: {best_of(req) * 1000:8.1f} ms")
