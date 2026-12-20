"""Regression guard: optimisations must not change any analysis output for a fixed version.

The snapshot (tests/snapshots/cfe-1.0.0.json) stores SHA-256 hashes of full analysis responses for
a fixed set of synthetic inputs. Output changes for the same inputs require an ALGORITHM_VERSION
bump. When the input fixtures themselves change, verify the engine separately before regenerating:
    uv run python -m tests.test_regression_snapshot --update
"""

from __future__ import annotations

import hashlib
import json
import pathlib
import sys

from chosview_forensics import ALGORITHM_VERSION
from chosview_forensics.engine import analyze
from chosview_forensics.synthetic import SCENARIOS, generate

SNAPSHOT = pathlib.Path(__file__).parent / "snapshots" / f"{ALGORITHM_VERSION}.json"


def cases():
    for sc in SCENARIOS:
        for seed, hist, chat in ((11, True, True), (12, False, False)):
            req = generate(sc.name, seed, with_history=hist, chat=chat)
            # NumPy's synthetic history can differ in the last decimal places across platforms.
            # Stabilize the input fixture while keeping the full response comparison exact.
            for session in req.history:
                session.avg_viewers = round(session.avg_viewers, 9)
                session.peak_viewers = round(session.peak_viewers, 9)
                session.median_viewers = round(session.median_viewers, 9)
                session.rel_volatility = round(session.rel_volatility, 12)
                session.msgs_per_viewer = round(session.msgs_per_viewer, 12)
            yield f"{sc.name}-{seed}", req


def digest(req) -> str:
    out = analyze(req).model_dump(mode="json")
    return hashlib.sha256(json.dumps(out, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def compute() -> dict[str, str]:
    return {name: digest(req) for name, req in cases()}


def test_outputs_unchanged():
    expected = json.loads(SNAPSHOT.read_text())
    got = compute()
    changed = [k for k in expected if expected[k] != got.get(k)]
    assert not changed, f"analysis outputs changed for {changed}; bump ALGORITHM_VERSION and regenerate the snapshot"


if __name__ == "__main__" and "--update" in sys.argv:
    SNAPSHOT.parent.mkdir(exist_ok=True)
    SNAPSHOT.write_text(json.dumps(compute(), indent=1, sort_keys=True))
    print(f"wrote {SNAPSHOT}")
