from fastapi.testclient import TestClient

from chosview_forensics.app import app
from chosview_forensics.synthetic import generate

client = TestClient(app)


def test_health():
    r = client.get("/health")
    assert r.status_code == 200 and r.json()["status"] == "ok"


def test_analyze_roundtrip():
    body = generate("staircase", 11).model_dump(mode="json")
    r = client.post("/v1/analyze", json=body)
    assert r.status_code == 200
    data = r.json()
    assert data["classification"] in {"moderate", "significant"}
    assert data["findings"]


def test_validation_errors_are_422():
    r = client.post("/v1/analyze", json={"channel_id": "x", "platform": "youtube", "interval_seconds": 60, "samples": []})
    assert r.status_code == 422


def test_algorithm_metadata():
    r = client.get("/v1/algorithm")
    assert r.status_code == 200
    ids = {d["id"] for d in r.json()["detectors"]}
    assert {"robust_jumps", "low_variability", "isolation_forest"} <= ids
