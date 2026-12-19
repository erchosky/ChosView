"""Scientific validation on labelled synthetic data.

Run: python -m chosview_forensics.validation [--runs 20] [--out report.json]
A session is predicted positive when its classification is 'moderate' or 'significant'.
"""

from __future__ import annotations

import argparse
import json
from collections import defaultdict

import numpy as np

from . import ALGORITHM_VERSION, config
from .engine import analyze
from .synthetic import SCENARIOS, generate

POSITIVE_CLASSES = {"moderate", "significant"}


def _metrics(tp: int, fp: int, fn: int, tn: int) -> dict[str, float | int]:
    precision = tp / (tp + fp) if tp + fp else 1.0
    recall = tp / (tp + fn) if tp + fn else 1.0
    f1 = 2 * precision * recall / (precision + recall) if precision + recall else 0.0
    return {"tp": tp, "fp": fp, "fn": fn, "tn": tn, "precision": round(precision, 4), "recall": round(recall, 4), "f1": round(f1, 4), "false_positive_rate": round(fp / (fp + tn), 4) if fp + tn else 0.0}


def run(runs: int = 20, seed0: int = 1000) -> dict:
    per_scenario: dict[str, dict] = {}
    detector_hits: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    totals = {"tp": 0, "fp": 0, "fn": 0, "tn": 0}
    scores_by_label: dict[bool, list[float]] = {True: [], False: []}
    records = []
    for sc in SCENARIOS:
        preds = []
        for r in range(runs):
            req = generate(sc.name, seed0 + r * 17 + hash(sc.name) % 1000, with_history=r % 2 == 0, chat=r % 3 != 0)
            res = analyze(req)
            positive = res.classification in POSITIVE_CLASSES
            preds.append(positive)
            scores_by_label[sc.artificial].append(res.score or 0.0)
            records.append((sc.artificial, res.score or 0.0))
            for f in res.findings:
                if f.severity > 0:
                    detector_hits[f.detector][sc.name] += 1
            key = ("tp" if positive else "fn") if sc.artificial else ("fp" if positive else "tn")
            totals[key] += 1
        hits = sum(preds)
        per_scenario[sc.name] = {
            "artificial": sc.artificial,
            "description": sc.description,
            "runs": runs,
            "flagged": hits,
            "rate": round(hits / runs, 4),
        }
    # Robustness: the same scenarios with 40% of samples randomly dropped.
    rob = {"tp": 0, "fp": 0, "fn": 0, "tn": 0}
    for sc in SCENARIOS:
        for r in range(max(4, runs // 4)):
            req = generate(sc.name, 9000 + r, with_history=True, chat=True)
            rng = np.random.default_rng(r)
            req.samples = [s for i, s in enumerate(req.samples) if i in (0, len(req.samples) - 1) or rng.random() > 0.4]
            res = analyze(req)
            positive = res.classification in POSITIVE_CLASSES
            rob[("tp" if positive else "fn") if sc.artificial else ("fp" if positive else "tn")] += 1
    # Sensitivity: F1 as a function of the score threshold.
    sens = []
    for thr in range(10, 91, 5):
        tp = sum(1 for a, s in records if a and s >= thr)
        fn = sum(1 for a, s in records if a and s < thr)
        fp = sum(1 for a, s in records if not a and s >= thr)
        tn = sum(1 for a, s in records if not a and s < thr)
        sens.append({"threshold": thr} | _metrics(tp, fp, fn, tn))
    return {
        "algorithm_version": ALGORITHM_VERSION,
        "disclaimer": "Synthetic, labelled scenarios. Not a definitive validation on real audiences.",
        "runs_per_scenario": runs,
        "decision_rule": "positive = classification in {moderate, significant}",
        "overall": _metrics(**totals),
        "robustness_40pct_missing": _metrics(**rob),
        "per_scenario": per_scenario,
        "detector_firing_counts": {d: dict(v) for d, v in detector_hits.items()},
        "score_distribution": {
            "artificial_median": float(np.median(scores_by_label[True])),
            "organic_median": float(np.median(scores_by_label[False])),
            "organic_p95": float(np.percentile(scores_by_label[False], 95)),
        },
        "sensitivity": sens,
        "parameters": config.parameters(),
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--runs", type=int, default=20)
    ap.add_argument("--out", type=str, default=None)
    args = ap.parse_args()
    report = run(args.runs)
    text = json.dumps(report, indent=2, default=str)
    if args.out:
        with open(args.out, "w", encoding="utf-8") as fh:
            fh.write(text)
    print(json.dumps({"overall": report["overall"], "robustness": report["robustness_40pct_missing"], "per_scenario": {k: v["rate"] for k, v in report["per_scenario"].items()}}, indent=2))


if __name__ == "__main__":
    main()
