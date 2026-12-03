import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { liveStations } from "./modelsData";

export function useValidationDay(stationId: string, enabled = true) {
  const [preferred, chooseDay] = useState("");
  const dates = useQuery({
    queryKey: ["model-eval-dates", stationId],
    enabled,
    queryFn: () => liveStations.getDataRange(stationId),
    staleTime: 60_000,
  });
  const days = dates.data?.available_dates.slice().sort().reverse() ?? [];
  return { days, date: days.includes(preferred) ? preferred : days[0] ?? "", chooseDay, error: dates.error, reloadDays: dates.refetch };
}

/** Advance only after the samples in the batch have actually been checked. */
export function checkInBatches(length: number, check: (start: number, end: number) => void) {
  const batches = Math.min(22, length);
  if (!batches) return () => {};
  const delay = Math.round(4400 / batches);
  let batch = 0, start = 0;
  function next() {
    const end = Math.ceil(++batch * length / batches);
    check(start, end);
    start = end;
    if (start < length) timer = window.setTimeout(next, delay);
  }
  let timer = window.setTimeout(next, delay);
  return () => window.clearTimeout(timer);
}
