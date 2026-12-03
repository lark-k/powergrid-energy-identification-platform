import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Circuitry, SlidersHorizontal, Sun } from "@phosphor-icons/react";
import { useQueryClient } from "@tanstack/react-query";
import type { EChartsOption } from "echarts";
import { EChart } from "../../components/charts/EChart";
import type { ModelTask } from "../../services/modelAdapter";
import type { TrainingProcessRun } from "../../types/domain";
import { dateText, powerText, validationMetricName, validationMetricText } from "../../utils/format";
import { archiveSource, completionDate, evaluateCandidate, readStation, useModelShelf, type Pair } from "./modelsData";
import { interpolateDisplayMinutes } from "./minuteSeries";
import { PaginatedTable } from "./OfflineControls";
import { VoltageValidation } from "./VoltageValidation";
import { checkInBatches, useValidationDay } from "./validationRun";
import "./modelWorkspace.css";

type PlotPoint = [number, number | null] | [number, number, number];
type Line = { name: string; color: string; points: PlotPoint[] };
function ValidationPlot({ lines, time, unit }: { lines: Line[]; time: boolean; unit: string }) {
  const axis = { axisLabel: { color: "#a6c5d2" }, axisLine: { lineStyle: { color: "#446371" } } };
  const option: EChartsOption = {
    animation: false, color: lines.map(v => v.color), textStyle: { color: "#d9e9ef" },
    grid: { left: 48, right: 20, top: 38, bottom: 28, outerBoundsMode: "same" },
    tooltip: { trigger: "axis", renderMode: "richText", confine:true, formatter: params => {
      const values = Array.isArray(params) ? params : [params];
      const first = values[0]?.value;
      if (!Array.isArray(first) || typeof first[0] !== "number") return "";
      const heading = time ? new Date(first[0]).toLocaleTimeString("zh-CN",{timeZone:"Asia/Shanghai",hour12:false}) : "第 " + first[0] + " 轮";
      return [heading, ...values.map(p => {
        const point = Array.isArray(p.value) ? p.value : [];
        const value = typeof point[1] === "number" ? (time ? powerText(point[1]) + " kW" : point[1].toFixed(4)) : "缺测";
        const source = !time ? "" : point[2] === 1 ? " · 线性插值" : p.seriesIndex === 0 ? " · 模型输出" : " · 现场实测";
        return p.seriesName + "  " + value + source;
      })].join("\n");
    } },
    legend: { top: 4, left: "center", type:"scroll", textStyle: { color: "#cadce4" } },
    xAxis: { ...axis, type: time ? "time" : "value", name: time ? "" : "轮", splitLine: { show: false } },
    yAxis: { ...axis, type: "value", name: unit, scale: true, splitLine: { lineStyle: { color: "#233c49" } } },
    series: lines.map(s => ({ name: s.name, type: "line", data: s.points, encode:{x:0,y:1}, showSymbol: s.points.length < 2, symbolSize: 5, connectNulls: false, lineStyle: { width: 2 }, itemStyle: { color: s.color } })),
  };
  return <EChart className="mv-plot" option={option} ariaLabel={time ? "光伏模型输出和实测反馈对照曲线" : "归档模型逐轮验证曲线"} />;
}
function plotPoints(pairs: Pair[], field: "estimated" | "measured"): Line["points"] {
  return interpolateDisplayMinutes(pairs.map(p => ({at:Date.parse(p.at),value:p[field]})))
    .map(p => [p.at,p.value,p.interpolated ? 1 : 0]);
}
export function ValidationCurve({pairs}: {pairs:Pair[]}) {
  const estimates = plotPoints(pairs,"estimated");
  const gaps = estimates.filter(p => p[2] === 1).length;
  return <><ValidationPlot time unit="kW" lines={[{name:"模型分离值",color:"#6cebb2",points:estimates},{name:"分站实测值",color:"#f3bf66",points:plotPoints(pairs,"measured")}]}/>
    {gaps > 0 && <p className="mv-meta">线性插值 {gaps} 分钟。指标使用 {pairs.length} 个实际配对时刻。</p>}</>;
}
const resourceLabels = { pv:"光伏", energy_station:"能源站", ev:"充电桩" } as const;
function ArchiveResult({ run }: { run: TrainingProcessRun }) {
  const src = archiveSource(run);
  const archived = src.sdk_validation;
  const metric = archived?.all;
  const [resource,setResource] = useState<keyof typeof resourceLabels>("pv");
  const byResource = run.model_task === "resource_identification" && (archived?.pv || archived?.energy_station || archived?.ev);
  const scores = archived?.[resource];
  const losses: Line[] = [
    { name: "训练损失", color: "#77e99e", points: run.epochs.map(e => [e.epoch, e.training_loss]) },
    { name: run.validation_series_name || "验证曲线", color: "#49dbe3", points: run.epochs.map(e => [e.epoch, e.validation_loss ?? e.validation_score]) },
  ];
  return <><h3>{run.model_task === "resource_identification" ? "资源辨识归档评估" : "光伏分离归档评估"}</h3><div className="mv-body">
    <p className="mv-meta">{src.model_name || run.model_version} · {run.run_id}</p>
    <p className="mv-scope">{src.evaluation_scope || "归档未提供评估样本的来源说明。"}</p>
    {src.validation_period && <p className="mv-meta">{src.validation_period.start_minute} — {src.validation_period.last_minute}</p>}
    {byResource && <div className="mv-result-controls"><label>辨识对象 <select value={resource} onChange={e=>setResource(e.target.value as keyof typeof resourceLabels)}>
      {Object.entries(resourceLabels).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
      <span className="mv-meta">{scores?.status==="unavailable" ? "该版本缺少此对象的评估记录" : scores?.sample_count != null ? scores.sample_count.toLocaleString()+" 个验证样本" : "归档未提供该对象的样本数"}</span></div>}
    <div className="mv-metrics">{byResource ? (["f1","precision","recall"] as const).map((key) => {
      const value = scores?.[key];
      return <Metric key={key} label={resourceLabels[resource]+"辨识"+({f1:" F1",precision:"精确率",recall:"召回率"})[key]} value={scores?.status!=="unavailable" && typeof value==="number" ? (100*value).toFixed(2)+"%" : "—"}/>;
    }) : metric ? <><Metric label="平均绝对误差 MAE" value={powerText(metric.mae_kw) + " kW"}/><Metric label="均方根误差 RMSE" value={powerText(metric.rmse_kw) + " kW"}/><Metric label="验证样本数" value={metric.sample_count?.toLocaleString() ?? "—"}/></> :
    <Metric label={validationMetricName(run.metric_name)} value={validationMetricText(run.metric_name,run.metric_value)}/>}</div>
    <h4>逐轮验证记录</h4>{run.epochs.length ? <ValidationPlot lines={losses} time={false} unit=""/> : <p className="mv-empty">该版本未归档逐轮曲线。</p>}
  </div></>;
}
function Metric({ label, value }: { label:string; value:string }) { return <div><small>{label}</small><strong>{value}</strong></div>; }

function useCheckedPairs(source: Pair[] | undefined, revision: string) {
  const empty = {revision:"", processed:0, points:[] as Pair[], metrics:null as {mae:number;rmse:number;r2:number|null}|null};
  const [result,setResult] = useState(empty);
  useEffect(() => {
    if (!source?.length) return;
    const checked: Pair[] = [];
    let previous = -Infinity;
    let mean = 0, variance = 0, absolute = 0, squared = 0;
    return checkInBatches(source.length, (start, end) => {
      for (let cursor = start; cursor < end; cursor++) {
        const point = source[cursor], stamp = Date.parse(point.at);
        if (!Number.isFinite(stamp) || stamp <= previous || !Number.isFinite(point.measured) || !Number.isFinite(point.estimated)) continue;
        previous = stamp;
        checked.push(point);
        const delta = point.measured - mean;
        mean += delta / checked.length;
        variance += delta * (point.measured-mean);
        const error = point.estimated-point.measured;
        absolute += Math.abs(error);
        squared += error*error;
      }
      const n = checked.length;
      setResult({revision,processed:end,points:checked.slice(),metrics:n ? {
        mae:absolute/n,rmse:Math.sqrt(squared/n),r2:variance > 1e-10 ? 1-squared/variance : null,
      } : null});
    });
  },[source,revision]);
  return source?.length && result.revision === revision ? result : empty;
}

const scenarios = [
  {id:"pv", name:"台区光伏实时分离", detail:"分离功率与实测反馈", icon:Sun},
  {id:"voltage", name:"台区自主调压", detail:"三相电压与分档策略", icon:SlidersHorizontal},
  {id:"resources", name:"台区资源辨识", detail:"辨识指标与版本归档", icon:Circuitry},
] as const;
function readScenario() {
  const id = window.location.hash.replace(/^#\/?/,"").split("?")[0].split("/")[1];
  return scenarios.find(s => s.id === id)?.id ?? "pv";
}
function subscribeScenario(listener: () => void) {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}
export function ModelValidation({stationId}: {stationId:string}) {
  const scenario = useSyncExternalStore(subscribeScenario, readScenario, () => "pv" as const);
  return <section className="mv-module mv-scenario-module" aria-labelledby="platform-page-title">
    <nav className="mv-scenarios" aria-label="验证场景"><strong>验证场景</strong>
      {scenarios.map(({id,name,detail,icon:Icon}) => <a key={id} href={"#/validation/"+id} aria-label={name} aria-current={scenario===id ? "page" : undefined}>
        <Icon aria-hidden="true"/><span><b>{name}</b><small>{detail}</small></span></a>)}
    </nav>
    {scenario === "voltage" ? <VoltageValidation key={stationId} stationId={stationId}/> :
      <ValidationWorkspace key={stationId+scenario} stationId={stationId} task={scenario==="pv" ? "pv_separation" : "resource_identification"}/>}
  </section>;
}
function ValidationWorkspace({stationId,task}: {stationId:string;task:ModelTask}) {
  const shelf = useModelShelf(stationId);
  const cache = useQueryClient();
  const [target, setTarget] = useState(stationId);
  const [choice,setChoice] = useState(""), [mode,setMode] = useState<"field"|"archive">("field");
  const [details,setDetails] = useState(false);
  const [request,setRequest] = useState<{id:number; config:string; data?:Pair[]; error?:string}|null>(null);
  const requestNumber = useRef(0);
  const inFlight = useRef<AbortController|null>(null);
  const { days:availableDays, date, chooseDay:setDay, error:dateError } = useValidationDay(target, task==="pv_separation");
  const registered = shelf.runs.filter(run => run.model_task === task && shelf.catalog.data?.models.some(m => m.task === task && m.model_version === run.model_version));
  const locals = task === "pv_separation" ? shelf.candidates.data ?? [] : [];
  const active = shelf.catalog.data?.active[task];
  const defaultVersion = active ? registered.find(r => r.model_version === active)?.model_version ?? "" : "";
  const selected = registered.some(r => r.model_version === choice) || locals.some(r => r.model_version === choice) ? choice : defaultVersion;
  const run = registered.find(r => r.model_version === selected);
  const local = locals.find(m => m.model_version === selected);
  const useArchive = task === "resource_identification" || (!local && mode === "archive");
  const configError = shelf.catalog.error || shelf.archive.error || (!useArchive && (shelf.candidates.error || dateError || shelf.stations.error));
  const config = JSON.stringify([stationId,target,task,selected,date,mode]);
  const current = request?.config === config ? request : null;
  const source = current?.data;
  const fetching = !!current && !source && !current.error;
  const checked = useCheckedPairs(source,String(current?.id ?? ""));
  const pairs = checked.points, total = source?.length ?? 0;
  const checking = checked.processed < total;
  const metrics = checking ? null : checked.metrics;
  useEffect(() => () => {inFlight.current?.abort();inFlight.current=null;},[config]);
  const setConfig = () => {
    inFlight.current?.abort();inFlight.current=null;
    setRequest(null);setDetails(false);
  };
  const start = async () => {
    if (!selected || !date || inFlight.current || checking) return;
    const controller = new AbortController();
    inFlight.current = controller;
    const run = {id:++requestNumber.current,config};
    setRequest(run);setDetails(false);
    try {
      const data = local ? await evaluateCandidate(stationId,selected,target,date,controller.signal)
        : await readStation<Pair[]>(target,"model-validation/pairs?" + new URLSearchParams({day:date,version:selected}),controller.signal);
      if (!controller.signal.aborted) {
        setRequest({...run,data});
        if (local) void cache.invalidateQueries({queryKey:["candidate-evaluations",stationId]});
      }
    } catch (error) {
      if (!controller.signal.aborted) setRequest({...run,error:error instanceof Error ? error.message : "读取验证数据失败"});
    } finally {
      if (inFlight.current === controller) inFlight.current=null;
    }
  };
  const resultStatus = !current ? "等待开始" : fetching ? "正在读取实测记录" : current.error ? "核验未完成" : checking ? "正在核对样本" : metrics ? "已完成" : "暂无配对样本";
  return <div className="mv-layout mv-validation"><aside className="mv-panel"><h3>{task==="pv_separation" ? "光伏分离配置" : "资源辨识配置"}</h3><div className="mv-form">
      {!useArchive && <label>目标台区<select value={target} onChange={e => {setTarget(e.target.value);setDay("");setConfig();}}>{(shelf.stations.data ?? [{station_id:stationId,station_name:stationId}]).map(s => <option key={s.station_id} value={s.station_id}>{s.station_name} · {s.station_id}</option>)}</select></label>}
      <label>待验证版本<select value={selected} disabled={!registered.length && !locals.length} onChange={e => {setChoice(e.target.value);setConfig();}}>{!selected && <option value="">{active ? "当前版本缺少可用归档" : "请选择验证版本"}</option>}
        {[...registered.map(r => ({version:r.model_version,date:completionDate(r),label:r.model_version})),...locals.map(m => ({version:m.model_version,date:dateText(m.created_at),label:"离线训练候选 · " + m.model_version}))]
          .sort((a,b) => (b.date ?? "").localeCompare(a.date ?? "")).map(v => <option key={v.version} value={v.version}>{v.date ?? "日期未记录"} · {v.label}</option>)}</select></label>
      {task === "pv_separation" && <label>验证方式<select value={useArchive ? "archive" : "field"} disabled={!!local} onChange={e => {setMode(e.target.value as "archive"|"field");setConfig();}}><option value="field">{local ? "独立时段 · 候选推理" : "现场留存结果核验"}</option>{!local && <option value="archive">训练归档评估</option>}</select></label>}
      {useArchive && <p className="mv-scope">{task === "resource_identification" ? "读取所选辨识版本的归档评分、评估样本范围和逐轮记录。" : "读取所选光伏分离版本归档的评估指标与逐轮曲线。"}</p>}
      {!useArchive && <><label>验证日期（北京时间）<select value={date} onChange={e => {setDay(e.target.value);setConfig();}}>{!availableDays.length && <option value="">暂无采集日期</option>}{availableDays.map(d => <option key={d}>{d}</option>)}</select></label>
      <button className="mv-primary" disabled={!selected || !date || fetching || checking} onClick={() => void start()}>{fetching || checking ? "正在验证…" : "开始验证"}</button>
      <p className="mv-scope">{local ? "在独立日期对离线训练候选重新推理，与对应时刻的光伏实测值核对。" : "按台区、分钟和模型版本，对照已入库的分离结果与同一分钟的实测反馈。"}</p></>}
      {configError && <p role="alert" className="mv-error">{configError.message}</p>}
    </div></aside>
    <section className="mv-panel">{useArchive ? (run ? <ArchiveResult key={run.run_id} run={run}/> : <><h3>版本归档评估</h3><p className="mv-empty">{shelf.archive.isLoading ? "正在读取模型归档…" : "请选择有归档记录的模型版本。"}</p></>) : <><h3>光伏分离核验 <span className="mv-state">{resultStatus}</span></h3><div className="mv-body">
      <p className="mv-meta">{selected || "等待模型归档"} · {target} · {date || "—"}</p>
      <progress aria-label="已核对样本" max={total || 1} value={checked.processed}/>
      {total > 0 && <p className="mv-meta">已核对 {checked.processed.toLocaleString()} / {total.toLocaleString()} 条分钟记录 · {Math.floor(100*checked.processed/total)}%{checked.processed > pairs.length && " · 排除无效或重复记录 " + (checked.processed-pairs.length) + " 条"}</p>}
      <div className="mv-metrics"><Metric label="平均绝对误差 MAE" value={metrics ? powerText(metrics.mae) + " kW" : "—"}/><Metric label="均方根误差 RMSE" value={metrics ? powerText(metrics.rmse) + " kW" : "—"}/><Metric label="决定系数 R²" value={metrics?.r2?.toFixed(4) ?? "—"}/></div>
      <div className="mv-result-heading"><h4>分离功率与实测反馈 <span>{pairs.length.toLocaleString()} 个配对时刻</span></h4>
        {metrics && <button className="mv-link" aria-expanded={details} onClick={() => setDetails(!details)}>{details ? "收起明细" : "查看验证明细"}</button>}
      </div>
      <div className={"mv-results" + (details ? " with-details" : "")}>
        <div className="mv-curve">{!current ? <div className="mv-verification-plan"><dl>
          <div><dt>待核验功率</dt><dd>{local ? "候选模型离线推理" : "已入库的分离光伏"}</dd></div>
          <div><dt>配对依据</dt><dd>同台区、同一分钟</dd></div>
          <div><dt>实测依据</dt><dd>{local ? local.label_source : "分站光伏功率"}</dd></div>
        </dl><p>开始验证后显示逐分钟功率对照。</p></div> : current.error ? <p className="mv-error" role="alert">{current.error}</p> : pairs.length ? <ValidationCurve pairs={pairs}/> : <p className="mv-empty">{fetching ? "正在读取现场记录…" : checking ? "正在核对首批分钟记录…" : "所选条件下暂无具备有效标签的分钟配对记录。"}</p>}</div>
        {details && <PaginatedTable title="分钟验证明细" columns={["采集时刻","分离值 (kW)","实测值 (kW)","差值 (kW)"]} rows={pairs} empty="暂无配对记录"
          renderRow={p => <tr key={p.at}><td>{new Date(p.at).toLocaleTimeString("zh-CN",{timeZone:"Asia/Shanghai"})}</td><td>{powerText(p.estimated)}</td><td>{powerText(p.measured)}</td><td>{powerText(p.estimated-p.measured)}</td></tr>}/>}
      </div>
    </div></>}</section></div>;
}
