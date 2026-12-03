const MINUTE_MS = 60_000;

type TimedValue = { at: number; value: number };
export type DisplayMinute = TimedValue & { interpolated: boolean };

/** Fill interior minute ticks for a plotted series. The source records remain the metric inputs. */
export function interpolateDisplayMinutes(points: readonly TimedValue[]): DisplayMinute[] {
  const observations = new Map<number, number>();
  for (const { at, value } of points) {
    if (Number.isFinite(at) && Number.isFinite(value)) observations.set(at, value);
  }

  const result: DisplayMinute[] = [];
  let previous: TimedValue | undefined;
  for (const [at, value] of [...observations].sort(([a], [b]) => a - b)) {
    if (previous) {
      const firstMissing = Math.floor(previous.at / MINUTE_MS) + 1;
      const currentMinute = Math.floor(at / MINUTE_MS);
      for (let minute = firstMissing; minute < currentMinute; minute++) {
        const tick = minute * MINUTE_MS;
        const fraction = (tick - previous.at) / (at - previous.at);
        result.push({ at: tick, value: previous.value + fraction * (value - previous.value), interpolated: true });
      }
    }
    previous = { at, value };
    result.push({ at, value, interpolated: false });
  }
  return result;
}
