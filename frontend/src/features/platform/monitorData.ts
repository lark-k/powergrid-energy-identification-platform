import { useQuery } from "@tanstack/react-query";
import { SYSTEM_CONFIG } from "../../config/system";
import { apiRequest } from "../../services/http";
import type { MainSwitchMinutePoint, PVSubstationPoint, StationSnapshot } from "../../types/domain";
import { powerText } from "../../utils/format";
import { trendPowerAxis } from "../separation/chartData";

export interface MonitorProps {
  stationId: string;
  snapshot: StationSnapshot | null;
}
type PhaseChannels = Pick<MainSwitchMinutePoint, "quality_flag" | "phase_a_power_kw" | "phase_b_power_kw" | "phase_c_power_kw"> & {
  electrical_fields?: Record<string, number | null>;
  field_validity?: Record<string, boolean>;
};
export type ElectricalRecord = MainSwitchMinutePoint & PhaseChannels;
export type Reading = { at: number; value: number; received?: number; version?: string; interpolated?: boolean };
export type Signal = { name: string; color: string; data: Reading[]; unit: string };
export const HOUR = 3_600_000;
export const PHASES = ["A", "B", "C"] as const;
export type Phase = typeof PHASES[number];
const clock = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit", hour12: false });
const dateTime = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", year:"numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
export const clockText = (ms?: number) => ms != null && Number.isFinite(ms) ? clock.format(ms) : "—";
export const stampText = (ms?: number) => ms != null && Number.isFinite(ms) ? dateTime.format(ms) : "—";
export const kw = (value?: number | null) => value != null && Number.isFinite(value) ? powerText(value) + " kW" : "—";
export const trendKw = (value?: number | null) => value != null && Number.isFinite(value) ? value.toFixed(3) + " kW" : "—";

export function useElectrical(stationId: string, snapshot: StationSnapshot | null, historyMinutes = 60) {
  const last = snapshot?.minute_points.at(-1)?.event_time;
  const latest = last ? Date.parse(last) : null;
  const q = useQuery({
    queryKey: ["monitor-electrical", stationId, latest, historyMinutes],
    enabled: latest !== null && snapshot?.station_id === stationId,
    queryFn: () => {
      const query = new URLSearchParams({ from: new Date(latest! - (historyMinutes - 1) * 60_000).toISOString(), to: new Date(latest! + 60_000).toISOString() });
      return apiRequest<ElectricalRecord[]>(SYSTEM_CONFIG.apiBaseUrl, "/api/v1/stations/" + encodeURIComponent(stationId) + "/electrical-minutes?" + query);
    },
    retry: false, staleTime: 10_000, gcTime: 120_000,
  });
  return { rows: (q.data ?? []).filter(r => r.station_id === stationId), error: q.error?.message };
}

export function phaseValue(row: PhaseChannels | undefined, phase: Phase, kind: "V" | "A" | "kW") {
  if (!row || row.quality_flag === "missing") return null;
  const key = kind === "V" ? "PhV_phs" + phase : kind === "A" ? "A_phs" + phase : "PhW_phs" + phase + "_MA";
  if (row.field_validity?.[key] === false) return null;
  const fallbackKey = { A: "phase_a_power_kw", B: "phase_b_power_kw", C: "phase_c_power_kw" } as const;
  const value = row.electrical_fields?.[key] ?? (kind === "kW" ? row[fallbackKey[phase]] : null);
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function feedbackPower(row: PVSubstationPoint) {
  if (row.quality_flag === "missing" || !Number.isFinite(row.pv_value)) return null;
  if (row.value_type === "average_power") return row.pv_value;
  const hours = (Date.parse(row.period_end) - Date.parse(row.period_start)) / HOUR;
  return row.value_type === "energy" && hours > 0 ? row.pv_value / hours : null;
}

export function feedbackReadings(rows: PVSubstationPoint[], start: number, end: number): Reading[] {
  // A retry may contain a newer reading of the same node and period. Sum distinct reporting nodes only.
  const minutes = new Map<number, Map<string, Reading>>();
  for (const row of rows) {
    const at = Date.parse(row.period_start), received = Date.parse(row.arrival_time);
    if (!Number.isFinite(at) || !Number.isFinite(received) || at < start || at > end || received > end) continue;
    const value = feedbackPower(row);
    if (value === null || !Number.isFinite(value)) continue;
    const nodes = minutes.get(at) ?? new Map<string, Reading>();
    const prev = nodes.get(row.node_id);
    if (!prev || received >= (prev.received ?? 0)) nodes.set(row.node_id, { at, received, value });
    minutes.set(at, nodes);
  }
  return [...minutes].sort(([a], [b]) => a-b).map(([at, nodes]) => {
    const points = [...nodes.values()];
    return { at, received: Math.max(...points.map(p => p.received!)), value: points.reduce((total, p) => total + p.value, 0) };
  });
}
export function monitorSignals(snapshot: StationSnapshot | null, minutes = 60): [Signal, Signal, Signal] {
  const end = snapshot ? Date.parse(snapshot.now) : 0, start = end - minutes * 60_000;
  const inPeriod = (r: Reading) => r.at >= start && r.at <= end && Number.isFinite(r.value);
  const total = (snapshot?.minute_points ?? []).filter(r => r.quality_flag !== "missing").map(r => ({ at: Date.parse(r.event_time), value: r.active_power_kw })).filter(inPeriod);
  const solar = (snapshot?.separation_results ?? []).map(r => ({ at: Date.parse(r.event_time), value: r.initial_pv_kw, version: r.model_version })).filter(inPeriod);
  return [
    { name: "台区总功率", unit: "kW", color: "#5ce9f0", data: total },
    { name: "分离光伏", unit: "kW", color: "#73e89a", data: solar },
    { name: "用户侧光伏功率", unit: "kW", color: "#ffca67", data: feedbackReadings(snapshot?.substation_points ?? [], start, end) },
  ];
}

/** The model and meters share a kW domain fitted to both series in the same time window. */
export function pvComparisonScale([, model, measured]: [Signal, Signal, Signal]) {
  return trendPowerAxis([...model.data, ...measured.data].map(reading => reading.value));
}
