import { useMemo, useState } from "react";
import { ArrowsOutSimple } from "@phosphor-icons/react";
import { monitorSignals, pvComparisonScale, trendKw, type MonitorProps, type Reading } from "./monitorData";
import { MonitorChart } from "./MonitorChart";
import { MonitorDetail } from "./MonitorDetail";
import { PvTelemetry, StationTelemetry, stationPvMeters } from "./StationTelemetry";
import { StationTopology } from "./StationTopology";
import "./monitor.css";

const sources = ["总开实测", "模型输出", "光伏测点实测合计"];

function Metric({ label, value, unit, missing, title }: {
  label: string; value?: number | null; unit: string; missing: string; title?: string;
}) {
  return <div title={title}><dt>{label}</dt><dd className={value == null ? "mon-unset" : undefined}>
    {value == null ? missing : <>{value.toLocaleString("zh-CN")} <small>{unit}</small></>}
  </dd></div>;
}

export function StationOverview(props: MonitorProps) { return <Overview key={props.stationId} {...props}/>; }

function Overview({ stationId, snapshot }: MonitorProps) {
  const snap = snapshot?.station_id === stationId ? snapshot : null;
  const [detail, setDetail] = useState<{ index: number; initial?: Reading } | null>(null);
  const [minutes, setMinutes] = useState(15);
  const signals = useMemo(() => monitorSignals(snap, minutes), [snap, minutes]);
  const pvScale = useMemo(() => pvComparisonScale(signals), [signals]);
  const pvMeters = useMemo(() => stationPvMeters(snap), [snap]);
  const mainMeters = new Set(snap?.minute_points.filter(row => row.quality_flag !== "missing").map(row => row.source_id).filter(Boolean));
  const model = snap?.model_health;
  const end = snap ? Date.parse(snap.now) : Date.now();
  const missing = snap ? "未登记" : "—";
  return <div className="mon-overview">
    <aside className="mon-overview-left">
      <section className="mon-panel"><h2>台区总览 <span>{stationId}</span></h2>
        <dl className="mon-district-info">
          <Metric label="台区容量" value={snap?.transformer_capacity_kva} unit="kVA" missing={missing}/>
          <Metric label="光伏用户数" value={snap?.pv_user_count} unit="户" missing={missing} title="台区档案登记的光伏用户数"/>
          <Metric label="采集测点" value={snap ? mainMeters.size : null} unit="个" missing="—" title="近 60 分钟有采集记录的台区总开测点数"/>
          <Metric label="光伏测点" value={snap ? pvMeters.length : null} unit="个" missing="—" title="按测点编号去重的已接入光伏测点数"/>
        </dl>
        <div className="mon-model-summary"><small>当前分离模型</small><b title={model?.separation_version ?? undefined}>{model?.separation_version || "未返回"}</b><span className={model?.separation_status==="running"?"mon-on":""}>{model?.separation_status==="running"?"运行中":model?.separation_status==="degraded"?"降级":"等待状态"}</span></div>
      </section>
      <StationTelemetry stationId={stationId} snapshot={snap}/>
      <PvTelemetry stationId={stationId} meters={pvMeters}/>
    </aside>
    <section className="mon-network"><h2>配电台区架构</h2>
      <StationTopology households={snap?.pv_user_count} meters={pvMeters} ready={!!snap}/>
    </section>
    <section className="mon-panel mon-trends">
      <h2>功率趋势 <select aria-label="功率趋势时间范围" value={minutes} onChange={event => setMinutes(Number(event.target.value))}>
        {[15, 30, 60].map(value => <option key={value} value={value}>近 {value} 分钟</option>)}
      </select></h2>
      {signals.map((signal, index) => <article key={signal.name}>
        <button className="mon-graph-title" onClick={() => setDetail({ index })} aria-label={"展开" + signal.name + "详情"}>
          <span><i style={{background: signal.color}}/>{signal.name}</span>
          <b style={{color: signal.color}}>{trendKw(signal.data.at(-1)?.value)}</b><ArrowsOutSimple size={15}/>
        </button>
        <MonitorChart signals={[signal]} end={end} trendMinutes={minutes} sourceLabel={sources[index]} comparisonScale={index > 0 ? pvScale : undefined}
          onSelect={selection => setDetail({ index, initial: selection.samples[0]?.reading })}/>
      </article>)}
    </section>
    {snap && detail && <MonitorDetail stationId={stationId} snapshot={snap} minutes={minutes} index={detail.index}
      initial={detail.initial} onClose={() => setDetail(null)}/>}
  </div>;
}
