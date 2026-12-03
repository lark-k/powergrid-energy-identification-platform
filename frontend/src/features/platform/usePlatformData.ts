import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { RestStationAdapter } from "../../services/adapter";
import { SYSTEM_CONFIG } from "../../config/system";
import type { ConnectionState, StationSnapshot } from "../../types/domain";

const api = new RestStationAdapter(SYSTEM_CONFIG.apiBaseUrl);
const selectionKey = "powergrid.selectedStation";

export function usePlatformData() {
  const client = useQueryClient();
  const stations = useQuery({ queryKey: ["platform", "stations"], queryFn: () => api.listStations(), refetchInterval: 60_000 });
  const [selected, setSelected] = useState(() => {
    try { return localStorage.getItem(selectionKey) || ""; } catch { return ""; }
  });
  const station = stations.data?.find((entry) => entry.station_id === selected) ?? stations.data?.[0];
  const stationId = station?.station_id ?? "";
  const [stream, setStream] = useState<{ id: string; status: ConnectionState }>({ id: "", status: "connecting" });
  const key = ["platform", "live", stationId];
  const live = useQuery({
    queryKey: key,
    enabled: !!stationId,
    queryFn: () => api.getSnapshot(stationId, new Date(), "1h"),
    refetchInterval: 30_000,
    structuralSharing(previous: unknown, next: unknown) {
      const old = previous as StationSnapshot | undefined;
      const update = next as StationSnapshot;
      return old && Date.parse(old.now) > Date.parse(update.now) ? old : update;
    },
  });
  useEffect(() => {
    if (!stationId) return;
    let active = true;
    const disconnect = api.connectStream(stationId, (snapshot) => {
      if (active && snapshot.station_id === stationId) client.setQueryData(["platform", "live", stationId], snapshot);
    }, (status) => {
      if (active) setStream({ id: stationId, status });
    }, () => ({ at: new Date(), range: "1h" }));
    return () => { active = false; disconnect(); };
  }, [stationId, client]);
  function chooseStation(id: string) {
    if (!stations.data?.some((entry) => entry.station_id === id)) return;
    setSelected(id);
    try { localStorage.setItem(selectionKey, id); } catch { /* Session still has the selection. */ }
  }
  const snapshot = live.data?.station_id === stationId ? live.data : null;
  return { station, stations, stationId, chooseStation, snapshot, live, stream: stream.id === stationId ? stream.status : "connecting" };
}
