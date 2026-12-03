import { CaretDown } from "@phosphor-icons/react";
import type { StationSummary } from "../../types/domain";

interface Props {
  stations: StationSummary[];
  stationId: string;
  loading: boolean;
  onChange: (stationId: string) => void;
}

const regionOf = (station?: StationSummary) => station?.region_name?.trim() || "";
const feederOf = (station?: StationSummary) => station?.feeder_name?.trim() || "";
const uniqueNames = (names: string[]) => [...new Set(names)].sort((a, b) =>
  a && b ? a.localeCompare(b, "zh-CN", { numeric: true }) : Number(!a) - Number(!b));

export function StationHierarchyPicker({ stations, stationId, loading, onChange }: Props) {
  const station = stations.find(item => item.station_id === stationId);
  const region = regionOf(station);
  const feeder = feederOf(station);
  const regionalStations = stations.filter(item => regionOf(item) === region);
  const feederStations = regionalStations.filter(item => feederOf(item) === feeder);

  return <div className="station-hierarchy" role="group" aria-label="台区范围">
    <label className="platform-picker"><span>区域</span>
      <select aria-label="选择区域" value={region} disabled={!stations.length} onChange={event => {
        const first = stations.find(item => regionOf(item) === event.target.value);
        if (first) onChange(first.station_id);
      }}>
        {!stations.length && <option value="">—</option>}
        {uniqueNames(stations.map(regionOf)).map(name => <option key={name} value={name}>{name || "未登记"}</option>)}
      </select><CaretDown aria-hidden="true"/>
    </label>
    <label className="platform-picker"><span>线路</span>
      <select aria-label="选择线路" value={feeder} disabled={!regionalStations.length} onChange={event => {
        const first = regionalStations.find(item => feederOf(item) === event.target.value);
        if (first) onChange(first.station_id);
      }}>
        {!regionalStations.length && <option value="">—</option>}
        {uniqueNames(regionalStations.map(feederOf)).map(name => <option key={name} value={name}>{name || "未登记"}</option>)}
      </select><CaretDown aria-hidden="true"/>
    </label>
    <label className="platform-picker"><span>台区</span>
      <select aria-label="选择台区" value={stationId} disabled={!feederStations.length} onChange={event => onChange(event.target.value)}>
        {!station && <option value="">{loading ? "正在读取" : "暂无可访问台区"}</option>}
        {feederStations.map(item => <option key={item.station_id} value={item.station_id}>{item.station_name} · {item.station_id}</option>)}
      </select><CaretDown aria-hidden="true"/>
    </label>
  </div>;
}
