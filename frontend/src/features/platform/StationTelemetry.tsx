import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { SYSTEM_CONFIG } from "../../config/system";
import { apiRequest } from "../../services/http";
import type { PVSubstationPoint, StationSnapshot } from "../../types/domain";
import { HOUR, PHASES, clockText, feedbackPower, phaseValue, stampText, trendKw, useElectrical, type ElectricalRecord, type MonitorProps } from "./monitorData";

export interface PvMeter {
  id: string;
  name: string;
  latest?: PVSubstationPoint;
}

export function stationPvMeters(snapshot: StationSnapshot | null): PvMeter[] {
  if (!snapshot) return [];
  const end = Date.parse(snapshot.now);
  const meters = new Map<string, PvMeter>();
  for (const node of snapshot.node_statuses) {
    meters.set(node.node_id, { id: node.node_id, name: node.name || node.node_id });
  }
  for (const row of snapshot.substation_points) {
    const at = Date.parse(row.period_start);
    const received = Date.parse(row.arrival_time);
    if (!row.node_id || !Number.isFinite(at) || !Number.isFinite(received) || at > end || received > end) continue;
    const meter = meters.get(row.node_id) ?? { id: row.node_id, name: row.node_id };
    const previous = meter.latest;
    if (at >= end - HOUR && (!previous || at > Date.parse(previous.period_start) ||
        (at === Date.parse(previous.period_start) && received >= Date.parse(previous.arrival_time)))) {
      meter.latest = row;
    }
    meters.set(meter.id, meter);
  }
  return [...meters.values()].sort((a, b) => a.id.localeCompare(b.id, "zh-CN", { numeric: true }));
}

function PhaseTable({ row }: { row?: ElectricalRecord | PVSubstationPoint }) {
  return <table className="mon-phase">
    <thead><tr><th scope="col">相别</th><th scope="col">电压 (V)</th><th scope="col">电流 (A)</th>
      <th scope="col" title="分相有功按表计原始方向显示">有功 (kW)</th></tr></thead>
    <tbody>{PHASES.map(phase => <tr key={phase}>
      <td>{phase} 相</td><td>{phaseValue(row, phase, "V")?.toFixed(1) ?? "—"}</td>
      <td>{phaseValue(row, phase, "A")?.toFixed(2) ?? "—"}</td>
      <td>{phaseValue(row, phase, "kW")?.toFixed(3) ?? "—"}</td>
    </tr>)}</tbody>
  </table>;
}

function SampleTime({ time }: { time?: string | null }) {
  return <span>{time ? <time dateTime={time} title={stampText(Date.parse(time))}>{clockText(Date.parse(time))}</time> : "—"}</span>;
}

export function StationTelemetry({ stationId, snapshot }: MonitorProps) {
  const minute = snapshot?.minute_points.at(-1);
  const { rows, error } = useElectrical(stationId, snapshot, 1);
  const raw = rows.find(row => minute && Date.parse(row.event_time) === Date.parse(minute.event_time) && row.source_id === minute.source_id) ?? minute;
  return <section className="mon-panel">
    <h2>台区实时采集 <SampleTime time={minute?.measurement_time ?? minute?.event_time}/></h2>
    <p className="mon-source">总开测点　{minute?.source_id?.replace(/^mqtt:/, "") || "等待采集"}</p>
    <PhaseTable row={raw}/>
    <div className="mon-total"><span>总有功</span><b>{trendKw(minute?.quality_flag === "missing" ? null : minute?.active_power_kw)}</b></div>
    {error && <small className="mon-note" role="status">三相通道读取失败 · {error}</small>}
  </section>;
}

export function PvTelemetry({ stationId, meters }: { stationId: string; meters: PvMeter[] }) {
  const [selected, setSelected] = useState("");
  const meter = meters.find(item => item.id === selected) ?? meters.find(item => item.latest) ?? meters[0];
  const latest = meter?.latest;
  const batch = latest?.batch_id;
  const details = useQuery({
    queryKey: ["pv-meter-channels", stationId, batch],
    enabled: !!batch && !latest?.electrical_fields,
    queryFn: ({ signal }) => apiRequest<PVSubstationPoint[]>(SYSTEM_CONFIG.apiBaseUrl,
      "/api/v1/stations/" + encodeURIComponent(stationId) + "/feedback-batches/" + encodeURIComponent(batch!) + "/points", { signal }),
    staleTime: Infinity, gcTime: 120_000,
  });
  const raw = latest && (details.data?.find(row => row.node_id === latest.node_id && Date.parse(row.period_start) === Date.parse(latest.period_start)) ?? latest);
  const hasChannels = PHASES.some(phase => phaseValue(raw, phase, "V") !== null ||
    phaseValue(raw, phase, "A") !== null || phaseValue(raw, phase, "kW") !== null);

  return <section className="mon-panel mon-pv-acquisition">
    <h2>光伏实时采集 <SampleTime time={latest?.measurement_time ?? latest?.period_start}/></h2>
    <div className="mon-source mon-pv-source"><span>光伏测点</span>
      {meters.length > 1 ? <select aria-label="选择光伏测点" value={meter.id} onChange={event => setSelected(event.target.value)}>
        {meters.map(item => <option key={item.id} value={item.id}>{item.name === item.id ? item.id : item.name + " · " + item.id}</option>)}
      </select> : <span>{meter?.id ?? "等待接入"}</span>}
      {latest && <small title={stampText(Date.parse(latest.arrival_time))}>回传 {clockText(Date.parse(latest.arrival_time))}</small>}
    </div>
    <PhaseTable row={raw}/>
    <div className="mon-total"><span title="按光伏表配置的发电方向统计">测点光伏功率</span><b>{trendKw(latest ? feedbackPower(latest) : null)}</b></div>
    {!hasChannels && <small className="mon-note" role="status">{!latest ? "近 60 分钟暂无测点回传"
      : details.isError ? "测点电气通道读取失败" : details.isFetching ? "正在读取测点电气通道…" : "本次回传未提供有效分相电气量"}</small>}
  </section>;
}
