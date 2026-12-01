"""Run the supplied ARMv7 SDK against independent, closed arrival-minute windows."""
from __future__ import annotations

import hashlib
import json
import math
import os
from pathlib import Path
import select
import struct
import subprocess
from threading import Lock
from time import monotonic
from datetime import datetime, timedelta, timezone

from .runner import ModelContractError, TaskInference, WindowUnavailable
from .schemas import MinutePoint, ModelHealth, ModelManifest, ModelTask, QualityFlag


MODEL_TYPE = "LightGBM ARMv7 SDK 1.2.0"
HISTORY_MINUTES = 15
HOLD_MINUTES = 3
MINUTE = timedelta(minutes=1)
EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)
MICROSECOND = timedelta(microseconds=1)
COUNT = struct.Struct("<I")
MINUTE_RECORD = struct.Struct("<qqqQ56d")
RESULT = struct.Struct("<i6I4f4xd")
MISSING = (math.nan,) * 56


class Armv7Bundle:
    def __init__(self, root: Path, runtime: Path, digest: str, timeout: int):
        self.digest = digest
        self.timeout = timeout
        self.loaded_at = datetime.now(timezone.utc)
        for line in (root / "SHA256SUMS").read_text(encoding="ascii").splitlines():
            checksum, name = line.split("  ", 1)
            if hashlib.sha256((root / name).read_bytes()).hexdigest() != checksum:
                raise ModelContractError(f"ARMv7 SDK checksum mismatch: {name}")
        config = json.loads((root / "bundle/config/feature_config.json").read_bytes())
        self.fields = config["raw_fields"]
        if len(set(self.fields)) != 56 or self.fields[0] != "TotW_MA":
            raise ModelContractError("ARMv7 SDK has an incompatible field order")
        spec = json.loads((root / "bundle/config/model_config.json").read_bytes())
        self.thresholds = dict(zip(("pv_detected", "energy_station_detected"), spec["thresholds"], strict=True))
        self.command = [str(runtime / "qemu-arm-static"), "-cpu", "cortex-a7",
                        str(runtime / "ld-linux-armhf.so.3"), "--library-path", f"{runtime}:{root / 'lib'}",
                        str(runtime / "sgcc_bridge"), str(root / "bundle")]
        self._lock = Lock()
        self._worker: subprocess.Popen | None = None
        row = json.loads((root / "validation/data/input.json").read_bytes())[0]
        expected = json.loads((root / "validation/data/output.json").read_bytes())[0]
        probe = COUNT.pack(1) + MINUTE_RECORD.pack(row["t"], row["sample"], row["arrival"], 1, *row["values"])
        try:
            completed = subprocess.run(self.command, input=probe, stdout=subprocess.PIPE, check=True, timeout=timeout)
            status, resource_ready, pv_ready, pv, ess, ev, _, pv_prob, ess_prob, ev_prob, kw, _ = RESULT.unpack(completed.stdout)
        except (OSError, subprocess.SubprocessError, struct.error) as exc:
            raise ModelContractError(f"ARMv7 SDK runtime check failed: {exc}") from exc
        if (status != expected["status"] or (resource_ready, pv_ready, ev) != (1, 1, 2)
                or not math.isnan(ev_prob) or (pv, ess) != (expected["pv_state"], expected["ess_state"])
                or any(not math.isclose(actual, expected[key], rel_tol=1e-6, abs_tol=1e-7)
                       for actual, key in ((pv_prob, "pv_prob"), (ess_prob, "ess_prob"), (kw, "pv_kw")))):
            raise ModelContractError("ARMv7 SDK output differs from the supplied reference")

    def close(self):
        with self._lock:
            self._stop_worker()

    def _stop_worker(self):
        if self._worker is not None:
            self._worker.kill()
            self._worker.communicate()
            self._worker = None

    def predict(self, payload: bytes) -> tuple:
        with self._lock:
            try:
                if self._worker is None:
                    self._worker = subprocess.Popen(self.command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, bufsize=0)
                    os.set_blocking(self._worker.stdin.fileno(), False)
                stdin, stdout = self._worker.stdin.fileno(), self._worker.stdout.fileno()
                deadline = monotonic() + self.timeout
                remaining = memoryview(payload)
                while remaining:
                    if not select.select([], [stdin], [], max(0, deadline - monotonic()))[1]:
                        raise TimeoutError("ARMv7 SDK input timed out")
                    remaining = remaining[os.write(stdin, remaining):]
                output = bytearray()
                while len(output) < RESULT.size:
                    if not select.select([stdout], [], [], max(0, deadline - monotonic()))[0]:
                        raise TimeoutError("ARMv7 SDK output timed out")
                    chunk = os.read(stdout, RESULT.size - len(output))
                    if not chunk:
                        raise BrokenPipeError("ARMv7 SDK exited before returning a result")
                    output.extend(chunk)
                return RESULT.unpack(output)
            except OSError:
                self._stop_worker()
                raise

    def window(self, points: list[MinutePoint], target: datetime) -> tuple[datetime, bytes]:
        candidates = []
        for point in points:
            # Older minute requests without source timestamps cannot supply these features.
            sample, arrival = point.measurement_time, point.arrival_time
            if (sample is not None and arrival is not None and sample <= arrival < target + MINUTE
                    and point.quality_flag == QualityFlag.GOOD):
                candidates.append((arrival, sample, point))
        if not candidates:
            raise WindowUnavailable("target_not_available", "no valid source timestamps for ARMv7 SDK")
        if len({point.source_id for _, _, point in candidates}) != 1:
            raise WindowUnavailable("target_not_available", "ARMv7 SDK input mixes main-meter sources")
        seen, minutes = set(), {}
        for arrival, sample, point in sorted(candidates, key=lambda row: row[0]):
            if sample in seen:
                continue
            seen.add(sample)
            minutes[arrival.replace(second=0, microsecond=0)] = (arrival, sample, point)
        # Include the previous 15 bins plus three extra bins for the initial causal hold.
        start = max(min(minutes), target - (HISTORY_MINUTES + HOLD_MINUTES) * MINUTE)
        count = (target - start) // MINUTE + 1
        records = [COUNT.pack(count)]
        for index in range(count):
            minute = start + index * MINUTE
            arrival, sample, point = minutes.get(minute, (minute, minute, None))
            observed = point is not None and point.coverage_ratio >= .999
            values = MISSING
            if observed:
                values = tuple(value if value is not None and point.field_validity.get(field, True) else math.nan
                               for field in self.fields for value in (point.electrical_fields.get(field),))
            records.append(MINUTE_RECORD.pack((minute - EPOCH) // MICROSECOND, (sample - EPOCH) // MICROSECOND,
                                              (arrival - EPOCH) // MICROSECOND, observed, *values))
        return start, b"".join(records)


class Armv7ModelRunner:
    uses_arrival_minutes = True

    def __init__(self, task: ModelTask, model_version: str, bundle: Armv7Bundle):
        self.task = task
        self.model_version = model_version
        self.bundle = bundle
        self.artifact_sha256 = bundle.digest

    def health(self) -> ModelHealth:
        return ModelHealth(task=self.task, status="ready", loaded_at=self.bundle.loaded_at)

    def manifest(self) -> ModelManifest:
        recognition = self.task == ModelTask.RESOURCE_IDENTIFICATION
        return ModelManifest(
            model_id=f"sgcc-{self.task.value}-armv7", task=self.task, model_version=self.model_version,
            artifact_sha256=self.artifact_sha256, model_type=MODEL_TYPE,
            input_schema_version="sgcc-56-field-arrival-minute.v1", output_schema_version="inference-result.v1",
            required_history_minutes=HISTORY_MINUTES, input_fields=self.bundle.fields,
            output_fields=["pv", "energy_station", "charger"] if recognition else ["pv_generation_kw", "pv_activity_probability"],
            thresholds=self.bundle.thresholds, trained_at=datetime.fromisoformat("2026-12-01T00:00:00+08:00"),
            loaded_at=self.bundle.loaded_at, runtime_version="sgcc-armv7-sdk/1.2.0", health_status="ready",
            limitations=["使用已闭合到达分钟的完整 56 项总开电量及真实采样和到达时间。",
                         "充电桩始终为未知；其他台区的精度须以分表实测验证。"],
        )

    def infer_points(self, points: list[MinutePoint], target_time: datetime) -> TaskInference:
        if target_time + MINUTE > datetime.now(timezone.utc):
            raise WindowUnavailable("target_not_available", "ARMv7 SDK requires a closed arrival minute")
        start, payload = self.bundle.window(points, target_time)
        status, resource_ready, pv_ready, pv, ess, _, flags, pv_prob, ess_prob, _, kw, input_kw = self.bundle.predict(payload)
        if self.task == ModelTask.RESOURCE_IDENTIFICATION and resource_ready:
            values = {"pv_detected.score": pv_prob, "pv_detected.detected": pv == 1,
                      "energy_station_detected.score": ess_prob, "energy_station_detected.detected": ess == 1}
        elif self.task == ModelTask.PV_SEPARATION and pv_ready:
            values = {"pv_generation_kw": kw, "pv_activity_probability": pv_prob}
            if math.isfinite(input_kw):
                values["separation_input_power_kw"] = input_kw
        else:
            raise WindowUnavailable("target_not_available", "ARMv7 SDK marked this minute unavailable")
        warnings = []
        if status == 1:
            warnings.append(f"{self.task.value}:armv7_warmup")
        if flags & 0x08:  # SGCC_OUTPUT_PV_SHORT_HOLD applies to both tasks.
            warnings.append(f"{self.task.value}:armv7_short_hold")
        return TaskInference(start, target_time, 0, values, self.model_version, warnings)
