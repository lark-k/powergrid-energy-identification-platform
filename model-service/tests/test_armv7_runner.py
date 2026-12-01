from datetime import timedelta
import json
import os
from pathlib import Path

from fastapi.testclient import TestClient
import pytest

from app.armv7_runner import EPOCH, MODEL_TYPE
from app.main import app


ARTIFACT = Path(__file__).resolve().parents[1] / "artifacts" / "armv7-v1.2.0"
RUNTIME = Path(os.getenv("MODEL_ARMV7_RUNTIME_DIR", "/opt/sgcc-armv7"))


def timestamp(value):
    return (EPOCH + timedelta(microseconds=value)).isoformat() if value is not None else None


@pytest.mark.skipif(not (RUNTIME / "sgcc_bridge").is_file(), reason="ARMv7 bridge is built in the Docker image")
def test_armv7_versions_switch_replay_restore_and_rollback(tmp_path, monkeypatch):
    monkeypatch.setenv("MODEL_ACTIVE_STATE_PATH", str(tmp_path / "active.json"))
    monkeypatch.setenv("MODEL_SERVICE_AUTH_REQUIRED", "false")
    fields = json.loads((ARTIFACT / "bundle/config/feature_config.json").read_bytes())["raw_fields"]
    samples = json.loads((ARTIFACT / "validation/data/input.json").read_bytes())
    expected = json.loads((ARTIFACT / "validation/data/output.json").read_bytes())
    # Exercise the timestamped C entry point, including invalid observations, midnight and short holds.
    rows = [(sample, result) for sample, result in zip(samples, expected, strict=True)
            if "api" not in sample and result["status"] >= 0]
    points = []
    for sample, _ in rows:
        if "values" not in sample:
            continue
        values = sample["values"][:-1] if sample.get("partial") else sample["values"]
        points.append(dict(station_id="A01", event_time=timestamp(sample["t"]), source_id="fixture-meter",
                           active_power_kw=values[0], phase_a_power_kw=values[1], phase_b_power_kw=values[2],
                           phase_c_power_kw=values[3], coverage_ratio=1,
                           quality_flag="missing" if sample.get("unobserved") else "good",
                           electrical_fields=dict(zip(fields, values)),
                           field_validity={fields[sample["invalid"] - 1]: False} if "invalid" in sample else {},
                           measurement_time=timestamp(sample.get("sample")), arrival_time=timestamp(sample.get("arrival"))))

    path = "/internal/v1/model-versions"
    with TestClient(app) as client:
        response = client.get(path)
        assert response.status_code == 200, response.text
        catalog = response.json()
        old = catalog["active"]
        models = {item["task"]: item["model_version"] for item in catalog["models"]
                  if item["status"] == "ready" and item["manifest"]["model_type"] == MODEL_TYPE}
        assert models.keys() == old.keys()
        for task in models:
            response = client.post(f"{path}/{task}/activate", json={"model_version": models[task], "expected_version": old[task]})
            assert response.status_code == 200, response.text
        response = client.post("/internal/v1/inference/replay", json={"request_id": "armv7-reference",
                               "station_id": "A01", "target_times": [timestamp(row["t"]) for row, _ in rows],
                               "points": points, "separation_points": points})
        assert response.status_code == 200, response.text
        for actual, (_, wanted) in zip(response.json(), rows, strict=True):
            assert actual["charger"] == {"score": None, "detected": None}
            if wanted["status"] == 2:
                assert actual["pv_generation_kw"] is None and actual["energy_station"]["score"] is None
                continue
            assert actual["pv_generation_kw"] == pytest.approx(wanted["pv_kw"])
            assert actual["pv"]["score"] == pytest.approx(wanted["pv_prob"])
            assert actual["energy_station"]["score"] == pytest.approx(wanted["ess_prob"], abs=1e-10)
            assert actual["pv"]["detected"] is bool(wanted["pv_state"])
            assert actual["energy_station"]["detected"] is bool(wanted["ess_state"])
            assert actual["recognition_model_version"] == models["resource_identification"]
            assert actual["separation_model_version"] == models["pv_separation"]
    with TestClient(app) as client:
        assert client.get(path).json()["active"] == models
        for task in old:
            response = client.post(f"{path}/{task}/activate", json={"model_version": old[task], "expected_version": models[task]})
            assert response.status_code == 200, response.text
        assert client.get(path).json()["active"] == old
