import { PHASES } from "./monitorData";
import { fieldValue, invalidField, type MeterMinute } from "./offlineModel";

export interface VoltagePolicy {
  lower: number;
  upper: number;
  stepPercent: number;
  limit: number;
}

export const defaultVoltagePolicy: VoltagePolicy = { lower: 209, upper: 231, stepPercent: 1.25, limit: 4 };

export interface VoltageMinute {
  at: number;
  measured: (number | null)[];
}

export interface VoltageStep extends VoltageMinute {
  simulated: number[] | null;
  tap: number | null;
  change: number;
  measuredInBand: boolean;
  simulatedInBand: boolean;
}

export function validVoltagePolicy({lower, upper, stepPercent, limit}: VoltagePolicy) {
  return Number.isFinite(lower) && Number.isFinite(upper) && lower > 0 && lower < upper &&
    Number.isFinite(stepPercent) && stepPercent > 0 && Number.isInteger(limit) && limit > 0 && stepPercent * limit < 100;
}

export function voltageMinutes(rows: MeterMinute[], stationId: string, source: string): VoltageMinute[] {
  const byTime = new Map<number, VoltageMinute>();
  for (const row of rows) {
    if (row.station_id !== stationId || (row.source_id ?? "") !== source) continue;
    const at = Date.parse(row.event_time);
    if (!Number.isFinite(at)) continue;
    const measured = PHASES.map(phase => {
      const key = "PhV_phs" + phase;
      const value = fieldValue(row, key);
      return invalidField(row, key, value) ? null : value;
    });
    // Keep a complete observation when a duplicate minute contains partial telemetry.
    const previous = byTime.get(at);
    if (!previous || measured.every(v => v !== null) || previous.measured.some(v => v === null)) {
      byTime.set(at, { at, measured });
    }
  }
  return Array.from(byTime.values()).sort((a, b) => a.at - b.at);
}

/** The virtual tap scales all three observed phase voltages by the same ratio. */
export function voltageStep(minute: VoltageMinute, previous: VoltageStep | undefined, policy: VoltagePolicy): VoltageStep {
  const values = minute.measured;
  if (values.length !== PHASES.length || !values.every((v): v is number => v !== null && Number.isFinite(v))) {
    return { ...minute, simulated: null, tap: null, change: 0, measuredInBand: false, simulatedInBand: false };
  }
  const startingTap = previous && minute.at - previous.at === 60_000 ? previous.tap ?? 0 : 0;
  const low = Math.min(...values), high = Math.max(...values);
  const ratio = (tap: number) => 1 + tap * policy.stepPercent / 100;
  const violation = (tap: number) => Math.max(0, policy.lower - low * ratio(tap), high * ratio(tap) - policy.upper);
  let tap = startingTap;
  for (const adjacent of [startingTap - 1, startingTap + 1]) {
    if (Math.abs(adjacent) <= policy.limit && violation(adjacent) < violation(tap) - 1e-8) tap = adjacent;
  }
  return {
    ...minute, tap, change: tap - startingTap, simulated: values.map(v => v * ratio(tap)),
    measuredInBand: violation(0) < 1e-8, simulatedInBand: violation(tap) < 1e-8,
  };
}
