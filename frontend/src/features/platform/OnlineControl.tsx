import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Broadcast } from "@phosphor-icons/react";
import { apiRequest } from "../../services/http";
import { SYSTEM_CONFIG } from "../../config/system";
import { completionDate, modelTaskLabels } from "./modelsData";
import { modelAdapter, type ModelTask } from "../../services/modelAdapter";
import type { TrainingProcessRun } from "../../types/domain";
import { percentText } from "../../utils/format";
import { listTrainingModels, predictLocalSeries } from "./offlineModel";
import { clockText, feedbackReadings, HOUR, kw, monitorSignals, phaseValue, PHASES, stampText, useElectrical, type MonitorProps, type Signal } from "./monitorData";
import { MonitorChart } from "./MonitorChart";
import "./monitor.css";

const tabs=["光伏对照","台区关口","用户侧分解","配变电压","配变功率"] as const;
export function OnlineControl(props:MonitorProps) { return <LiveWorkspace key={props.stationId} {...props}/>; }

function LiveWorkspace({stationId,snapshot}:MonitorProps) {
  const snap=snapshot?.station_id===stationId ? snapshot : null;
  const qc=useQueryClient();
  const [tab,setTab]=useState<typeof tabs[number]>("光伏对照");
  const [task,setTask]=useState<ModelTask>("pv_separation");
  const [candidate,setCandidate]=useState("");
  const [notice,setNotice]=useState(""); const [pending,setPending]=useState(false);
  const [locked,setLocked]=useState<{at:number; readings:string[]}|null>(null);
  const catalog=useQuery({queryKey:["model-versions"],queryFn:modelAdapter.list,refetchInterval:20_000,retry:false});
  const archives=useQuery({queryKey:["online-model-archives",stationId],queryFn:()=>apiRequest<TrainingProcessRun[]>(SYSTEM_CONFIG.apiBaseUrl,"/api/v1/stations/"+encodeURIComponent(stationId)+"/training-runs"),retry:false});
  const active=catalog.data?.active[task] ?? "";
  const dated=new Map((archives.data ?? []).filter(a=>a.status==="completed" && a.model_task===task).map(a=>[a.model_version,completionDate(a) ?? ""]));
  const models=(catalog.data?.models ?? []).filter(m=>m.task===task && m.status==="ready" && dated.has(m.model_version))
    .sort((a,b)=>(dated.get(b.model_version) ?? "").localeCompare(dated.get(a.model_version) ?? "") || a.model_version.localeCompare(b.model_version));
  const pick=models.find(m=>m.model_version===candidate);
  const allowed=!!(pick && pick.model_version!==active && pick.lifecycle_status==="approved" && catalog.data?.can_manage && active && !catalog.isError && !pending);
  const activate=async()=>{
    if (!allowed || !pick) return;
    setPending(true); setNotice("");
    try{
      await modelAdapter.activate(pick.model_version,active);
      await qc.invalidateQueries({queryKey:["model-versions"]});
      await qc.invalidateQueries({queryKey:["training-runs"]});
      window.dispatchEvent(new Event("model-runtime-changed"));
      setNotice("已应用至实时推理服务。");setCandidate("");
    }catch(e){setNotice(e instanceof Error?e.message:"接入失败"); await catalog.refetch();}
    finally{setPending(false);}
  };
  const signals=useMemo(()=>monitorSignals(snap),[snap]);
  const candidates=useQuery({queryKey:["training-candidates",stationId],queryFn:({signal})=>listTrainingModels(stationId,signal),staleTime:0,retry:false});
  const localModels=candidates.data ?? [];
  const [localChoice,setLocalChoice]=useState("");
  const storageKey="powergrid:online-compare:"+encodeURIComponent(stationId);
  const [localVersion,setLocalVersion]=useState(()=>{try{return sessionStorage.getItem(storageKey)??"";}catch{return "";}});
  const local=localModels.find(m=>m.model_version===localVersion);
  const {rows,error}=useElectrical(stationId,snap,60 + (local?.window_minutes ?? 1) - 1);
  const setComparison=(version:string)=>{
    setLocalVersion(version);setLocked(null);setTask("pv_separation");setTab("光伏对照");
    try{if(version) sessionStorage.setItem(storageKey,version);else sessionStorage.removeItem(storageKey);}catch{ /* comparison still works in this tab */ }
  };
  const end=snap?Date.parse(snap.now):Date.now();
  const projected:Signal|undefined=local ? {name:"候选模型对照",color:"#c69afa",unit:"kW",data:predictLocalSeries(local,rows).map(p=>({at:Date.parse(p.at),value:p.estimated,version:local.model_version})).filter(p=>p.at>=end-HOUR && p.at<=end)} : undefined;
  const phaseSeries = (kind:"V"|"kW"):Signal[]=>PHASES.map((p,i)=>({name:p+(kind==="V"?" 相电压":" 相有功"),unit:kind,color:["#69dfea","#96a9ff","#ffcd78"][i],data:rows.flatMap(r=>{
    const value=phaseValue(r,p,kind),at=Date.parse(r.event_time);
    return value==null || at < end-HOUR || at>end ? [] : [{at,value}];
  })}));
  const lastRaw=rows.at(-1);
  const ranking=PHASES.map(p=>({p,v:phaseValue(lastRaw,p,"V")})).filter(r=>r.v!==null).sort((a,b)=>b.v!-a.v!);
  let plotted:Signal[];
  if (tab==="配变电压") plotted=phaseSeries("V");
  else if (tab==="台区关口") plotted=[signals[0]];
  else if (tab==="配变功率") plotted=[signals[0],...phaseSeries("kW")];
  else if (tab==="用户侧分解") plotted=[signals[1],{
    name:"用户侧负荷估计",color:"#bed0ff",unit:"kW",
    data:(snap?.separation_results ?? []).map(r=>({at:Date.parse(r.event_time),value:r.remaining_load_kw,version:r.model_version}))
      .filter(p=>p.at>=end-HOUR && p.at<=end && Number.isFinite(p.value)),
  }];
  else if (projected && local) {
    const targets=(snap?.substation_points ?? []).filter(r=>r.node_id===local.label_source && r.quality_flag==="good" &&
      r.value_type==="average_power" && Date.parse(r.period_end)-Date.parse(r.period_start)===60_000);
    plotted=[signals[1],{...signals[2],name:"训练目标实测",data:feedbackReadings(targets,end-HOUR,end)},projected];
  } else plotted=[signals[1],signals[2]];
  const changeTab=(t:typeof tab)=>{setTab(t);setLocked(null);};
  const latestPV=signals[2].data.at(-1);
  const recognition=snap?.recognition;
  return <div className="mon-online">
    <aside className="mon-online-sidebar">
    <section className="mon-panel"><h2>实时模型接入</h2><div className="mon-form">
      <label>任务选择<select value={task} onChange={e=>{setTask(e.target.value as ModelTask);setCandidate("");setNotice("");setLocked(null);}}>{Object.entries(modelTaskLabels).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
      <div className="mon-active-version"><small>当前服务版本</small><b>{active||"等待版本信息"}</b></div>
      <label>待接入版本<select value={pick?.model_version??""} onChange={e=>{setCandidate(e.target.value);setNotice("");}}><option value="">选择已归档模型</option>{models.map(m=><option key={m.model_version} value={m.model_version}>{dated.get(m.model_version) || "日期未登记"} · {m.model_version}{m.model_version===active?" · 运行中":m.lifecycle_status==="approved"?" · 已批准":" · 待批准"}</option>)}</select></label>
      <button type="button" className="mon-primary" disabled={!allowed} onClick={()=>void activate()}>{pending?"正在接入…":"应用到实时链路"}</button>
      <small className="mon-note">应用范围：共用此推理服务的台区</small>
      {(notice || catalog.error || archives.error) && <p role="status" className="mon-note">{notice || catalog.error?.message || archives.error?.message}</p>}
    </div></section>
    <section className="mon-panel mon-form-section"><h2>候选模型对照</h2><div className="mon-form">
      <label>离线训练候选<select value={localChoice} onChange={e=>setLocalChoice(e.target.value)}><option value="">{candidates.isFetching?"读取训练候选…":candidates.isError?"候选读取失败":localModels.length?"请选择版本":"此台区尚无训练候选"}</option>{localModels.map(m=><option key={m.model_version} value={m.model_version}>{m.algorithm} · {m.model_version}</option>)}</select></label>
      {candidates.isError && <div className="mon-note" role="status">{candidates.error.message} <button onClick={()=>void candidates.refetch()}>重试</button></div>}
      <div className="mon-local-actions"><button disabled={!localModels.some(m=>m.model_version===localChoice) || localChoice===localVersion} onClick={()=>setComparison(localChoice)}>接入在线对照</button>{local && <button onClick={()=>setComparison("")}>退出对照</button>}</div>{local && <small className="mon-note">候选对照中 · {local.model_version} · 目标 {local.label_source}{!projected?.data.length && " · 等待匹配的连续实测窗口"}</small>}
    </div></section>
    <section className="mon-panel mon-readings"><h2>关键实时读数</h2>{signals.map(signal => {
      const reading = signal.data.at(-1);
      return <div className="mon-reading" key={signal.name}>
        <div><span>{signal.name}</span><small>{clockText(reading?.received ?? reading?.at)}</small></div>
        <b style={{color:signal.color}}>{kw(reading?.value)}</b>
      </div>;
    })}</section>
    </aside>
    <section className="mon-online-main"><section className="mon-panel mon-effect"><h2>{task==="resource_identification"?"资源辨识结果":"实时效果曲线"}<span><Broadcast size={14}/> 近 60 分钟</span></h2>
      {task==="resource_identification"?<div className="mon-recognition"><div>最近推理 <b>{recognition?stampText(Date.parse(recognition.result_time)):"—"}</b></div><small>输出版本　{recognition?.model_version || "暂无记录"}</small>{recognition?.items.map(i=><article key={i.kind}><b>{{pv:"光伏",energy_station:"能源站",charger:"充电桩"}[i.kind]}</b><span>{i.label}</span><small>识别评分 {Number.isFinite(i.score)?percentText(i.score):"—"}</small></article>)}</div>:<>
      <div className="mon-tabs">{tabs.map(t=><button aria-pressed={tab===t} key={t} onClick={()=>changeTab(t)}>{t}</button>)}</div>
      <div className="mon-legend"><span>{tab==="配变电压"?"相电压 (V)":tab==="配变功率"?"低压侧总开测点 (kW)":"功率 (kW)"}</span>{plotted.map(s=><b key={s.name}><i style={{background:s.color}}/>{s.name}</b>)}</div>
      <MonitorChart signals={plotted} end={end} detail onSelect={({at,samples})=>setLocked({at,readings:samples.map(({name,unit,reading})=>{
        if (!reading) return name+" 缺测";
        return name+" "+(unit==="kW"?kw(reading.value):reading.value.toFixed(1)+" "+unit)+(reading.interpolated?"（线性插值）":"");
      })})}/>
      {locked && <div className="mon-locked"><span>{stampText(locked.at)} · {locked.readings.join("　")}</span><button onClick={()=>setLocked(null)}>解锁</button></div>}
      </>}</section>
      <div className="mon-online-bottom"><section className="mon-panel"><h2>电压排序<span>{lastRaw?clockText(Date.parse(lastRaw.event_time)):"—"}</span></h2>{ranking.length ? ranking.map(({p,v})=><div className="mon-ranked" key={p}><span>{p} 相</span><meter min={0} max={Math.max(250,ranking[0].v!)} value={v!}/><b>{v!.toFixed(1)} V</b></div>) : <p className="mon-note">{error || "当前窗口暂无分相电压"}</p>}</section>
      <section className="mon-panel"><h2>实时链路</h2><div className="mon-chain"><span>总开采集</span><ArrowRight/><span>模型推理</span><ArrowRight/><span>分离结果</span></div><div className="mon-flow-times">采集 {clockText(signals[0].data.at(-1)?.at)}　推理 {clockText(signals[1].data.at(-1)?.at)}　反馈 {clockText(latestPV?.received)}</div></section></div>
    </section></div>;
}
