import numpy as np

from chosview_forensics.models import AnalyzeRequest, Sample
from chosview_forensics.preprocess import build_series, finite_diffs, modified_z


def req(values, interval=60, stale=None):
    samples = []
    for i, v in enumerate(values):
        if v is None:
            continue
        m, s = divmod(i * interval, 60)
        h, m = divmod(m, 60)
        samples.append(Sample(t=f"2026-03-01T{10 + h:02d}:{m:02d}:{s:02d}Z", viewers=v, stale=bool(stale and stale[i])))
    return AnalyzeRequest(channel_id="c", platform="twitch", interval_seconds=interval, samples=samples)


def test_grid_and_coverage():
    s = build_series(req([100, None, 120, 130]))
    assert s.expected == 4 and s.observed == 3
    assert abs(s.coverage - 0.75) < 1e-9
    assert np.isnan(s.raw[1])


def test_duplicate_timestamps_are_deduplicated():
    r = req([100, 110])
    r.samples.append(r.samples[0])
    assert build_series(r).observed == 2


def test_stale_samples_masked_from_dynamics():
    s = build_series(req([100, 100, 100, 140], stale=[False, True, True, False]))
    assert np.isnan(s.x[1]) and np.isnan(s.x[2])
    assert abs(s.stale_fraction - 0.5) < 1e-9


def test_connection_drop_is_masked():
    s = build_series(req([1000, 1010, 5, 3, 990, 1000]))
    assert s.interrupted[2] and s.interrupted[3]
    assert not s.interrupted[4]
    assert any("Caída de conexión" in n for n in s.notes)


def test_finite_diffs_skip_gaps():
    d, idx = finite_diffs(np.array([1.0, 2.0, np.nan, 5.0, 7.0]))
    assert d.tolist() == [1.0, 2.0] and idx.tolist() == [1, 4]


def test_modified_z_robust_to_outlier():
    v = np.array([1.0, 1.1, 0.9, 1.0, 1.05, 50.0])
    z = modified_z(v)
    assert z[-1] > 100 and abs(z[0]) < 2
