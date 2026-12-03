import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { modelAdapter, type ModelTask } from "../../services/modelAdapter";
import type { StationSnapshot } from "../../types/domain";
import { dateText, dateTimeText, powerText, validationMetricName, validationMetricText } from "../../utils/format";
import { archiveSource, completionDate, describeModel, liveStations, modelTaskLabels, readStation, useModelShelf, type CandidateEvaluation, type Pair } from "./modelsData";
import { exportLocalModel } from "./offlineModel";
import { ValidationCurve } from "./ModelValidation";
import { OfflineDialog, PaginatedTable } from "./OfflineControls";
import "./modelWorkspace.css";

interface Deployment { station_id: string | null; deployment_role: string; deployed_at:string; retired_at:string | null }
interface Props {stationId:string; snapshot?:StationSnapshot|null}

export function ModelManagement(props: Props) {
  return <VersionRegister key={props.stationId} {...props}/>;
}
function VersionRegister({stationId,snapshot}: Props) {
  const shelf = useModelShelf(stationId);
  const queryClient = useQueryClient();
  const [task,setTask] = useState<ModelTask>("pv_separation");
  const [selection,setSelection] = useState(""), [filter,setFilter] = useState("");
  const [pending,setPending] = useState(false), [feedback,setFeedback] = useState("");
  const [curve,setCurve] = useState("");
  const busy = useRef(false);
  const state = shelf.catalog.data;
  const active = shelf.catalog.isError ? undefined : state?.active[task];
  const locals = task === "pv_separation" ? shelf.candidates.data ?? [] : [];
  const evaluations = useQuery({queryKey:["candidate-evaluations",stationId],queryFn:({signal}) => readStation<CandidateEvaluation[]>(stationId,"model-evaluations",signal),enabled:locals.length > 0,staleTime:15_000});
  const runs = shelf.runs.filter(run => run.model_task === task);
  const models = new Map(state?.models.filter(m => m.task === task).map(m => [m.model_version, m]));
  const statusOf = (version:string) => {
    if (!active) return "状态未知";
    if (version === active) return "运行中";
    const available = models.get(version);
    if (!available) return "已归档";
    if (available.status === "incompatible") return "不兼容";
    return available.lifecycle_status === "approved" ? "可应用" : "待批准";
  };
  const rows = [
    ...runs.map(run => {
      const manifest = models.get(run.model_version)?.manifest;
      const recordedName = archiveSource(run).model_name;
      const archivedName = typeof recordedName === "string" ? recordedName.trim() : "";
      return {
        id: run.run_id, version: run.model_version, date: completionDate(run), station: run.station_id || "共享归档",
        profile: describeModel(task, archivedName || manifest?.model_type, manifest?.required_history_minutes),
        status: statusOf(run.model_version),
        metric: run.metric_value != null ? validationMetricName(run.metric_name) + " " + validationMetricText(run.metric_name, run.metric_value) : "未记录",
      };
    }),
    ...locals.map(m => {
      const evaluation = evaluations.data?.find(e => e.model_version === m.model_version);
      return {
        id: m.model_version, version: m.model_version, date: dateText(m.created_at), station: m.station_id,
        profile: describeModel(task, m.algorithm, m.window_minutes), status: "离线训练候选",
        metric: evaluation ? "MAE " + powerText(evaluation.mae_kw) + " kW" : evaluations.isError ? "读取失败" : evaluations.isLoading ? "读取中" : "待现场验证",
      };
    }),
  ].sort((a,b) => (b.date ?? "").localeCompare(a.date ?? "")).filter(r => !filter || r.status === filter);
  const row = rows.find(r => r.id === selection) ?? rows.find(r => r.version === active) ?? rows[0];
  const run = runs.find(r => r.run_id === row?.id);
  const local = locals.find(m => m.model_version === row?.id);
  const candidateHistory = local ? evaluations.data?.filter(e => e.model_version === local.model_version) : undefined;
  const curveId = candidateHistory?.find(e => e.evaluation_id === curve)?.evaluation_id;
  const curveData = useQuery({queryKey:["candidate-curve",stationId,curveId],enabled:!!curveId,
    queryFn:({signal}) => readStation<Pair[]>(stationId,"model-evaluations/" + encodeURIComponent(curveId!) + "/points",signal)});
  const source = archiveSource(run);
  const model = run && models.get(run.model_version);
  const history = useQuery({queryKey:["model-deployments",stationId,run?.model_version],enabled:!!run,
    queryFn:({signal}) => readStation<Deployment[]>(stationId,"model-deployments?" + new URLSearchParams({version:run!.model_version}),signal),staleTime:45_000});
  const deployments = history.isError ? [] : history.data ?? [];
  const supplied = snapshot?.station_id === stationId ? snapshot : undefined;
  const latest = useQuery({queryKey:["model-register-readings",stationId],queryFn:() => liveStations.getSnapshot(stationId,new Date(),"1h"),enabled:!supplied,refetchInterval:supplied ? false : 60_000,staleTime:60_000});
  const live = supplied ?? latest.data;
  const minute = live?.minute_points.at(-1);
  const measured = live?.substation_points.at(-1);
  const elapsedHours = measured ? (Date.parse(measured.period_end)-Date.parse(measured.period_start))/3_600_000 : 0;
  const feedbackKw = !measured ? null : measured.value_type === "average_power" ? measured.pv_value : elapsedHours > 0 ? measured.pv_value/elapsedHours : null;
  const changeTask = (s:ModelTask) => {setTask(s);setSelection("");setFilter("");setFeedback("");};
  const operate = async (action:() => Promise<unknown>,success:string) => {
    if (busy.current) return;
    busy.current=true;setPending(true);setFeedback("");
    try { await action();setFeedback(success); }
    catch(e){setFeedback(e instanceof Error ? e.message : "操作未完成，请刷新运行状态");}
    finally {
      await Promise.all([queryClient.invalidateQueries({queryKey:["model-versions"]}),queryClient.invalidateQueries({queryKey:["model-deployments"]}),queryClient.invalidateQueries({queryKey:["training-runs"]})]);
      window.dispatchEvent(new Event("model-runtime-changed"));
      busy.current=false;setPending(false);
    }
  };
  const manageable = !!state?.can_manage && !shelf.catalog.isError && !!active && !pending;
  const ready = manageable && model?.status === "ready" && model.model_version !== active;
  const trainingPeriod = local ? dateTimeText(local.from) + " — " + dateTimeText(local.to) : null;
  return <section className="mv-module" aria-label="模型管理">
    <div className="mv-tools"><div role="group" aria-label="模型任务">{Object.entries(modelTaskLabels).map(([k,v]) => <button key={k} aria-pressed={task===k} disabled={pending} onClick={() => changeTask(k as ModelTask)}>{v}</button>)}</div>
      <label>应用状态 <select value={filter} onChange={e => {setFilter(e.target.value);setFeedback("");}}><option value="">全部</option>{["运行中","可应用","待批准","不兼容","已归档","离线训练候选","状态未知"].map(x => <option key={x}>{x}</option>)}</select></label></div>
    {(shelf.catalog.error || shelf.archive.error || shelf.candidates.error || evaluations.error) && <p className="mv-error" role="alert">{(shelf.catalog.error || shelf.archive.error || shelf.candidates.error || evaluations.error)?.message}</p>}
    <div className="mv-layout mv-register"><div className="mv-stack">
      <PaginatedTable key={task + filter} className="mv-versions" title="模型版本" columns={["模型名称","模型版本","完成时间","关联台区","归档指标","应用状态"]} rows={rows}
        empty={shelf.archive.isLoading ? "正在加载版本归档…" : "当前筛选条件下没有版本记录。"} renderRow={r =>
        <tr key={r.id} className={(r.version===active ? "mv-active " : "") + (r.id===row?.id ? "mv-selected" : "")} onClick={() => {if(!pending){setSelection(r.id);setFeedback("");}}}>
          <td className="mv-name"><strong>{r.profile.chineseName ?? "中文名未记录"}</strong><small lang={r.profile.englishName ? "en" : undefined}>{r.profile.englishName ?? "英文名未记录"}</small></td>
          <td><button type="button" className="mv-version" disabled={pending} aria-pressed={r.id===row?.id} onClick={e => {e.stopPropagation();setSelection(r.id);setFeedback("");}} title={r.version}>{r.version}</button></td>
          <td>{r.date ?? "未记录"}</td><td>{r.station}</td><td>{r.metric}</td><td><span className={"mv-chip " + (r.version===active ? "running" : "")}>{r.status}</span></td>
        </tr>}/>
      <section className="mv-panel"><h3>台区设备运行 <span>{live?.station_name || stationId}</span></h3><div className="mv-body mv-devices">
      <div><small>总开有功 · {minute?.source_id || "总开测点"}</small><strong>{powerText(minute?.active_power_kw)} kW</strong><span>{minute ? dateTimeText(minute.event_time) : "暂无总开数据"}</span></div>
      <div><small>光伏反馈 · {measured?.node_id || "分站测点"}</small><strong>{powerText(feedbackKw)} kW</strong><span>{measured ? dateTimeText(measured.period_start) : "等待测点回传"}</span></div>
      {latest.error && !supplied && <p className="mv-error">{latest.error.message}</p>}</div></section></div>
      <aside className="mv-panel"><h3>版本追溯 <span>{row?.status}</span></h3>{!row ? <p className="mv-empty">请选择版本</p> : <div className="mv-body mv-version-detail">
        <dl className="mv-model-profile" aria-label="所选模型信息">
          <div><dt>中文名称</dt><dd>{row.profile.chineseName ?? "未记录"}</dd></div>
          <div><dt>英文名称</dt><dd lang={row.profile.englishName ? "en" : undefined}>{row.profile.englishName ?? "未记录"}</dd></div>
          <div className="mv-profile-wide"><dt>模型版本</dt><dd><code>{row.version}</code></dd></div>
          <div className="mv-profile-wide"><dt>模型作用</dt><dd>{row.profile.purpose}</dd></div>
        </dl>
        <ol className="mv-trace"><li><strong>训练来源</strong><span>{local ? (local.source_id + " · " + trainingPeriod) : source.trained_meter ? "训练测点 " + source.trained_meter : run?.run_id}</span></li>
        <li><strong>{source.archive_kind === "imported_armv7_sdk" ? "制品交付归档" : "训练记录"}</strong><span>{row.date ?? "日期未记录"} · {local ? local.sample_count.toLocaleString()+" 个训练样本" : run?.run_id}</span></li>
        <li><strong>{local ? "独立时段验证记录" : "归档评估"}</strong><span>{row.metric}</span>
          {source.evaluation_scope && <small>{source.evaluation_scope}</small>}</li>
        {(local || !deployments.length) && <li><strong>应用记录</strong><span>{local ? "已归档的离线训练制品" : history.isError ? history.error.message : history.isLoading ? "读取投运记录…" : "尚无登记的投运记录"}</span></li>}</ol>
        {!!candidateHistory?.length && <PaginatedTable key={row.id} className="mv-evaluations" title="现场验证记录" columns={["验证数据","误差与曲线"]} rows={candidateHistory} empty="暂无验证记录" renderRow={e =>
          <tr key={e.evaluation_id}><td>{e.data_day} · {e.target_station} / {e.label_source}<small>{e.sample_count} 个配对时刻</small><small>{dateTimeText(e.completed_at)} · {e.completed_by}</small></td>
            <td>MAE {powerText(e.mae_kw)} kW<small>RMSE {powerText(e.rmse_kw)} kW</small><button className="mv-link" onClick={() => setCurve(e.evaluation_id)}>查看曲线</button></td></tr>}/>}
        {!local && deployments.length > 0 && <PaginatedTable key={row.id} title="应用记录" columns={["投运时间","应用范围","状态"]} rows={deployments} empty="尚无登记的投运记录" renderRow={d =>
          <tr key={d.deployed_at + d.station_id + d.deployment_role}><td>{dateTimeText(d.deployed_at)}</td><td>{d.station_id || "共享推理服务"}</td><td>{d.retired_at ? "已退出" : d.deployment_role === "active" ? "投运" : "候选"}</td></tr>}/>}
        <div className="mv-version-actions">
        {local ? <button className="mv-primary" onClick={() => exportLocalModel(local)}>导出离线模型</button> : <>
          <p className="mv-scope">版本切换作用于使用共享推理服务的全部台区。历史结果保留其原版本。</p>
          {model && !model.reason && !state?.can_manage && <small className="mv-meta">批准、启用与回退需要管理员权限。</small>}
          {model?.reason && <p className="mv-error">{model.reason}</p>}
          <div className="mv-actions">{model && model.lifecycle_status !== "approved" && model.model_version !== active && <button disabled={!ready} onClick={() => void operate(() => modelAdapter.approve(model.model_version),"该版本已批准")}>批准此版本</button>}
          <button className="mv-primary" disabled={!ready || model?.lifecycle_status !== "approved"} onClick={() => void operate(() => modelAdapter.activate(model!.model_version,active!), "共享推理服务已切换")}>{pending ? "正在更新…" : row.version===active ? "当前已启用" : "启用于共享推理服务"}</button>
          {state?.previous[task] && <button disabled={!manageable} onClick={() => void operate(() => modelAdapter.rollback(task,active!),"共享推理服务已回退")}>回退上一版本</button>}</div></>}
          {feedback && <p className="mv-scope" role="status">{feedback}</p>}
        </div>
      </div>}</aside></div>
      {curveId && <OfflineDialog title="归档验证曲线" onClose={() => setCurve("")}>
        <p className="mv-meta">{row?.version} · {candidateHistory?.find(e => e.evaluation_id === curveId)?.data_day}</p>
        {curveData.data ? <ValidationCurve pairs={curveData.data}/> : <p className="mv-empty">{curveData.error?.message || "正在读取归档曲线…"}</p>}
      </OfflineDialog>}
    </section>;
}
