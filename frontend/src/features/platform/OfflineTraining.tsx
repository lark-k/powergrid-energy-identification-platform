import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRightIcon, ArrowsClockwiseIcon, UploadSimpleIcon, XIcon } from "@phosphor-icons/react";
import { PlatformApiError } from "../../services/http";
import { Block, cxTime, numeric, PaginatedTable } from "./OfflineControls";
import { OfflineMeasurements } from "./OfflineMeasurements";
import { OfflineTrainingRun } from "./OfflineTrainingRun";
import { acquisitionDay, buildTrainingSamples, featureNames, sourceLabels, type Sample } from "./offlineModel";
import { confirmPvDirection, displayDevice, importedBatch, loadCatalog, loadFileMinutes, loadStationBatch, roleName, uploadHistory, type HistoryFile, type MeterRole } from "./offlineHistory";
import { TrainingPrinciple, trainingSteps } from "./TrainingPrinciple";

function useFileMinutes(station:string, file?:HistoryFile) {
  return useQuery({queryKey:["offline-file",station,file?.import_id], enabled:!!file,
    queryFn:({signal})=>loadFileMinutes(station,file!,signal), staleTime:Infinity, structuralSharing:false});
}

function linkedBatch() {
  const params = new URLSearchParams(window.location.hash.split("?")[1]);
  const step = Number(params.get("step"));
  return {selection:(params.get("batch") ?? "").split("/")[0], partner:params.get("partner") ?? "",
    step:Number.isInteger(step) && step >= 1 && step <= 5 ? step-1 : 0};
}

export function OfflineTraining({stationId}:{stationId:string}) {
  return <TrainingWorkspace key={stationId} stationId={stationId}/>;
}

function FileChip({file,disabled,onRemove}: {file:HistoryFile; disabled:boolean; onRemove:()=>void}) {
  const role=roleName(file.meter_role);
  return <span className="oft-file-chip">
    <span className="oft-file-name" title={file.file_name}>{role} · {file.file_name}</span>
    <button type="button" className="oft-icon" disabled={disabled} aria-label={"移除"+role+"文件"}
      title={"移除 "+file.file_name} onClick={onRemove}><XIcon/></button>
  </span>;
}

function PendingPvDirection({file,station}:{file:HistoryFile; station:string}) {
  const [open,setOpen]=useState(false);
  const client=useQueryClient();
  const confirmation=useMutation({
    mutationFn:(sign:-1|1)=>confirmPvDirection(station,file.import_id,sign),
    onSuccess:()=>Promise.all([
      client.invalidateQueries({queryKey:["offline-file",station,file.import_id]}),
      client.invalidateQueries({queryKey:["offline-catalog",station]}),
    ]),
  });
  return <span className="oft-role-choice">
    {confirmation.error && <span role="alert">{confirmation.error.message}</span>}
    {open ? <>
      <button disabled={confirmation.isPending} onClick={()=>confirmation.mutate(-1)}>负值为发电</button>
      <button disabled={confirmation.isPending} onClick={()=>confirmation.mutate(1)}>正值为发电</button>
      <button className="oft-icon" aria-label="收起方向选择" disabled={confirmation.isPending} onClick={()=>setOpen(false)}><XIcon/></button>
    </> : <button onClick={()=>setOpen(true)}>确认光伏发电方向</button>}
  </span>;
}

function TrainingWorkspace({stationId}:{stationId:string}) {
  const [step,setStep] = useState(()=>linkedBatch().step);
  const [selection,setSelection] = useState(()=>linkedBatch().selection);
  const [partnerId,setPartnerId] = useState(()=>linkedBatch().partner);
  const [inspected,setInspected] = useState("");
  const [mainSource,setMainSource] = useState("");
  const [target,setTarget] = useState("");
  const [minutes,setMinutes] = useState(15);
  const [interpolate,setInterpolate] = useState(true);
  const [role,setRole] = useState<MeterRole>("main_switch");
  const [unassigned,setUnassigned] = useState<File | null>(null);
  const [uploading,setUploading] = useState(false);
  const [message,setMessage] = useState<{text:string; error?:boolean} | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const pairInput = useRef<HTMLInputElement>(null);
  const upload = useRef<AbortController | null>(null);
  const client = useQueryClient();
  useEffect(() => () => upload.current?.abort(), []);
  const catalogKey = ["offline-catalog", stationId];
  const catalog = useQuery({queryKey:catalogKey, queryFn:({signal})=>loadCatalog(stationId,signal), refetchOnWindowFocus:false});
  const files = catalog.data?.files ?? [];
  const days = catalog.data?.collection_dates ?? [];
  const primary = files.find(f=>f.import_id===selection);
  const today = acquisitionDay(new Date().toISOString());
  const waitingForToday = selection===today && !days.includes(today);
  const knownBatch = !!primary || days.includes(selection) || waitingForToday;
  const key = knownBatch ? selection : days[0] ?? "";
  const day = primary ? primary.days[0] : key;
  const period = primary ? primary.days.length+" 个采集日 · "+day+(primary.days.length>1?" 至 "+primary.days.at(-1):"") : day;
  const pairRole:MeterRole = primary?.meter_role==="pv" ? "main_switch" : "pv";
  const partner = primary ? files.find(f=>f.import_id===partnerId && f.meter_role===pairRole) : undefined;
  const pvFile = primary?.meter_role==="pv" ? primary : partner;
  const pendingPv = pvFile?.direction_source==="pending" ? pvFile : undefined;
  const stationQuery = useQuery({queryKey:["offline-batch",stationId,day], enabled:!primary && !!day,
    staleTime:Infinity, refetchOnWindowFocus:false, queryFn:({signal})=>loadStationBatch(stationId,day,signal)});
  const mainFile = useFileMinutes(stationId,primary);
  const pairedFile = useFileMinutes(stationId,partner);
  const batch = useMemo(()=>primary
    ? (mainFile.data && (!partner || pairedFile.data) ? importedBatch(primary,mainFile.data,partner,pairedFile.data) : undefined)
    : stationQuery.data, [primary,mainFile.data,partner,pairedFile.data,stationQuery.data]);
  const loading = catalog.isPending || (primary ? mainFile.isPending || (!!partner && pairedFile.isPending) : !!day && stationQuery.isPending);
  const dataError = catalog.error ?? (primary ? mainFile.error ?? pairedFile.error : stationQuery.error);
  useEffect(()=>{
    if (!knownBatch) return;
    const query = new URLSearchParams({batch:selection, step:String(step+1)});
    if (partner) query.set("partner",partner.import_id);
    window.history.replaceState(window.history.state, "", "#/offline?" + query);
  },[selection,knownBatch,step,partner]);
  useEffect(()=>{
    const navigate = () => {
      if (window.location.hash.split("?")[0] !== "#/offline") return;
      const next=linkedBatch();
      selectBatch(next.selection);
      setPartnerId(next.partner);
      setStep(next.step);
    };
    window.addEventListener("hashchange",navigate);
    return ()=>window.removeEventListener("hashchange",navigate);
  },[]);
  const meters = useMemo(()=>[...new Set(batch?.rows.map(r=>r.source_id ?? "") ?? [])], [batch]);
  const devices = useMemo(()=>{
    const found = new Map<string,{id:string; role:MeterRole}>();
    for (const r of batch?.inspection ?? []) {
      const id = r.source_id ?? "", role = r.meter_role ?? "main_switch";
      found.set(role+"/"+id,{id,role});
    }
    return found;
  },[batch]);
  const labels = useMemo(()=>sourceLabels(batch?.feedback ?? []), [batch]);
  const meter = meters.includes(mainSource) ? mainSource : meters[0] ?? "";
  const label = labels.includes(target) ? target : labels[0] ?? "";
  const defaultDevice = primary && primary.meter_role+"/"+primary.source_id;
  const inspectedKey = devices.has(inspected) ? inspected : defaultDevice && devices.has(defaultDevice) ? defaultDevice : devices.keys().next().value ?? "";
  const inspectDevice = devices.get(inspectedKey);
  const rawRows = useMemo(()=>batch?.inspection.filter(r=>(r.source_id ?? "") === inspectDevice?.id &&
    (r.meter_role ?? "main_switch")===inspectDevice?.role) ?? [],[batch,inspectDevice]);
  const needsSamples = step>=2;
  const samples = useMemo(()=>needsSamples ? buildTrainingSamples({
    rows:batch?.rows.filter(r=>(r.source_id ?? "") === meter) ?? [], feedback:batch?.feedback ?? [],
  }, label, minutes, interpolate) : [], [needsSamples,batch,meter,label,minutes,interpolate]);
  const paired = useMemo(()=>samples.filter(s=>s.y!==null).reverse(), [samples]);
  function selectBatch(next: string, preferred="") {
    upload.current?.abort();
    setSelection(next); setPartnerId(""); setInspected(preferred); setMainSource(""); setTarget(""); setMessage(null); setUnassigned(null);
  }
  function removeFile(remaining?:HistoryFile) {
    if (remaining) {
      selectBatch(remaining.import_id,remaining.meter_role+"/"+remaining.source_id);
      return;
    }
    const currentDay=acquisitionDay(new Date().toISOString());
    selectBatch(currentDay);
    void catalog.refetch();
    void client.invalidateQueries({queryKey:["offline-batch",stationId,currentDay]});
  }
  function changeStep(next:number) {
    setStep(next);
    if (!message?.error) setMessage(null);
  }
  async function importFile(file?:File, expected?:MeterRole, deviceRole:MeterRole|"auto"=expected ?? "auto") {
    if (!file || upload.current) return;
    const controller = new AbortController();
    upload.current = controller; setUploading(true); setMessage(null); setUnassigned(null);
    try {
      const result = await uploadHistory(stationId,file,deviceRole,controller.signal,expected);
      if (controller.signal.aborted) return;
      await client.cancelQueries({queryKey:catalogKey});
      const updated = await client.fetchQuery({queryKey:catalogKey, staleTime:0, queryFn:({signal})=>loadCatalog(stationId,signal)});
      if (controller.signal.aborted) return;
      const item = updated.files.find(f=>f.import_id===result.import_id);
      if (!item) throw new Error("未读取到文件的采集日期，请重新导入");
      if (expected) {
        if (item.meter_role!==expected) throw new Error("请选择"+roleName(expected)+"文件");
        setPartnerId(item.import_id);
      } else {
        setSelection(item.import_id); setPartnerId(""); setMainSource(""); setTarget("");
      }
      setInspected(item.meter_role+"/"+result.source_id);
      setStep(1);
      const noOverlap = expected && primary && !item.days.some(d=>primary.days.includes(d));
      const directionNote = result.direction_source==="profile" ? " · 根据昼夜读数识别为"+(result.pv_direction===-1 ? "负值发电" : "正值发电") : "";
      setMessage({text:(expected ? "已配对 " : "已导入 ")+file.name+" · "+item.days.length+" 个采集日 · "+
        (result.minute_count ?? result.accepted_rows).toLocaleString()+" 个实测分钟"+directionNote+(noOverlap ? " · 两份文件没有重叠的采集日期" : "")});
    } catch (e) {
      if (!controller.signal.aborted) {
        if (!expected && e instanceof PlatformApiError && e.code === "DEVICE_ROLE_REQUIRED") {
          setUnassigned(file); setRole("main_switch");
        }
        setMessage({error:true,text:e instanceof Error ? e.message : "文件导入失败"});
      }
    } finally {
      upload.current = null;
      setUploading(false);
      if (fileInput.current) fileInput.current.value="";
      if (pairInput.current) pairInput.current.value="";
    }
  }
  const selectMain = <label>总开测点 <select value={meter} onChange={e=>setMainSource(e.target.value)}>
    {!meters.length && <option value="">缺少总开数据</option>}{meters.map(id=><option key={id} value={id}>{displayDevice(id)}</option>)}
  </select></label>;
  const selectLabel = <label>光伏实测标签 <select value={label} onChange={e=>setTarget(e.target.value)}>
    {!labels.length && <option value="">缺少光伏实测</option>}{labels.map(id=><option key={id}>{id}</option>)}
  </select></label>;
  const pairHint = !meters.length ? "请导入同一时段的总开测点 CSV，以生成输入窗口" : !labels.length
    ? (pendingPv ? "确认光伏发电方向后可生成实测标签" : "请导入同一时段的光伏参考表数据，以配对实测标签") : "当前窗口没有与光伏实测时间对齐的有效样本";
  return <div className="off-training">
    <TrainingPrinciple step={step} minutes={minutes} interpolate={interpolate} onStep={changeStep}/>
    <div className="oft-batchbar">
      <label>采集批次 <select className="oft-batch-select" aria-label="采集批次" value={primary ? "" : key}
        disabled={!days.length} onChange={e=>selectBatch(e.target.value)}>
        {!days.length && !waitingForToday && <option value="">{catalog.isPending ? "读取中" : "暂无采集批次"}</option>}
        {waitingForToday && <option value={today}>{today} · {catalog.isFetching ? "正在读取今日批次" : "今日暂无采集记录"}</option>}
        {primary && !!days.length && <option value="" disabled hidden>切换到台区采集</option>}
        {days.map(d=><option key={d} value={d}>{d} · 台区采集</option>)}
      </select></label>
      <button className="oft-icon" title="刷新批次" aria-label="刷新批次" disabled={uploading} onClick={()=>{
        void catalog.refetch();
        if (primary) {
          void mainFile.refetch(); if (partner) void pairedFile.refetch();
        } else if (day) void stationQuery.refetch();
      }}><ArrowsClockwiseIcon/></button>
      {primary && <div className="oft-file-context">
        <FileChip file={primary} disabled={uploading} onRemove={()=>removeFile(partner)}/>
        <input ref={pairInput} type="file" aria-label={"配对"+roleName(pairRole)+"文件"} accept=".csv,.json" hidden
          onChange={e=>void importFile(e.target.files?.[0],pairRole)}/>
        <button disabled={uploading} onClick={()=>pairInput.current?.click()}>{partner ? "更换" : "导入"}配对{roleName(pairRole)}</button>
        {partner && <FileChip file={partner} disabled={uploading} onRemove={()=>removeFile(primary)}/>}
      </div>}
      <div className="oft-upload">
      <input ref={fileInput} type="file" aria-label="主文件" accept=".csv,.json" hidden onChange={e=>void importFile(e.target.files?.[0])}/>
      <button className="oft-import-button" disabled={uploading} onClick={()=>fileInput.current?.click()}><UploadSimpleIcon/>{uploading?"正在导入":"导入历史数据"}</button></div>
    </div>
    {(message || dataError || pendingPv) && <div className={"oft-message" + (message?.error || dataError ? " is-error" : "")}
      role={message?.error || dataError ? "alert" : "status"}>
      <span>{dataError?.message || message?.text}{pendingPv && !unassigned && !dataError && !message?.error &&
        (message ? " · " : "")+"光伏方向待确认，可先校验原始读数"}</span>
      {unassigned ? <div className="oft-role-choice"><select aria-label="导入角色" value={role} onChange={e=>setRole(e.target.value as MeterRole)}>
        <option value="main_switch">总开测点</option><option value="pv">光伏测点</option>
      </select><button onClick={()=>void importFile(unassigned,undefined,role)}>按此角色导入</button></div> :
        pendingPv && <PendingPvDirection key={pendingPv.import_id} station={stationId} file={pendingPv}/>}
      {message && <button className="oft-icon" aria-label="关闭提示" onClick={()=>{setMessage(null);setUnassigned(null);}}><XIcon/></button>}
    </div>}
    {step < 4 && !batch ? <div className="oft-stage oft-empty">{loading ? (primary ? "正在读取文件的全部采集日…" : "正在读取采集记录…") : "暂无可用记录，请导入历史数据"}</div> :
      step < 2 ? <OfflineMeasurements key={key+":"+inspectedKey} quality={step===1} rows={rawRows} day={day} source={inspectDevice?.id ?? ""} fileScope={!!primary}
        sourceControl={<label>采集测点 <select value={inspectedKey} onChange={e=>setInspected(e.target.value)}>{[...devices].map(([id,d])=>
          <option key={id} value={id}>{roleName(d.role)} · {displayDevice(d.id)}</option>)}</select></label>}
        interpolate={interpolate} onInterpolate={setInterpolate}/> :
      step === 2 ? <OfflineFeatures key={key+meter} samples={samples} minutes={minutes} onMinutes={setMinutes} sourceControl={selectMain}/> :
      step === 3 ? <div className="oft-stage">
        <div className="oft-toolbar">{selectMain}{selectLabel}<span className="oft-toolbar-meta">{minutes} 分钟窗口 · 1 分钟步长</span></div>
        <PaginatedTable key={key+meter+label+minutes} title="训练样本预览" className="oft-sample-list" side={<span>{period} · {paired.length} 个配对样本</span>}
          columns={["输入时间窗","插值分钟", ...featureNames.map(n=>n+" (kW)"), "实测标签 y (kW)"]} rows={paired} empty={pairHint}
          renderRow={s=><tr key={s.at}><td>{primary && acquisitionDay(s.at)+" "}{cxTime(s.start)} — {cxTime(s.at)}
            <small className="oft-mobile-field-note">总有功 {numeric(s.x[0])} · 窗口均值 {numeric(s.x[1])}<br/>
              前一分钟 {numeric(s.x[2])} · 标准差 {numeric(s.x[3])} kW<br/>插值 {s.fills?.length ?? 0} 分钟</small></td><td>{s.fills?.length ?? 0}</td>
            {s.x.map((v,i)=><td key={i}>{numeric(v)}</td>)}<td className="oft-gold">{numeric(s.y)}</td></tr>}/>
      </div> : <OfflineTrainingRun key={key+meter+label+(partner?.import_id ?? "")} stationId={stationId} day={period} samples={samples}
        source={label} minutes={minutes} interpolate={interpolate} mainImportId={batch?.main_import_id} labelImportId={batch?.label_import_id}/>}
    {step < 4 && <footer className="oft-next"><span>{step+1} / 5　{trainingSteps[step]}</span>
      <button className="oft-primary" disabled={!batch} onClick={()=>changeStep(step+1)}>进入{trainingSteps[step+1]} <ArrowRightIcon/></button></footer>}
  </div>;
}

function OfflineFeatures({samples,minutes,onMinutes,sourceControl}: {
  samples:Sample[]; minutes:number; onMinutes:(n:number)=>void; sourceControl:ReactNode;
}) {
  const [stamp,setStamp] = useState("");
  const shown = samples.slice(-18);
  const selected = shown.find(s=>s.at===stamp) ?? shown.at(-1);
  return <div className="oft-stage oft-features">
    <div className="oft-toolbar">{sourceControl}<label>历史窗口 <select value={minutes} onChange={e=>onMinutes(+e.target.value)}>
      {[5,15,30].map(n=><option key={n} value={n}>{n} 分钟</option>)}</select></label><span className="oft-toolbar-meta">输入通道 TotW_MA · 时间粒度 1 分钟</span></div>
    <Block title="特征热图" side={samples.length+" 个窗口 × "+featureNames.length+" 项特征"}>
      {shown.length ? <div className="oft-heatmap">
        <div className="oft-heat">{featureNames.map((name,i)=>{
          const values = shown.map(s=>s.x[i]);
          const min=Math.min(...values), max=Math.max(...values);
          return <div className="oft-heat-row" key={name}><b>{name}</b><section>{shown.map(s=>{
            const ratio=max===min ? .5 : (s.x[i]-min)/(max-min);
            const title=cxTime(s.at)+" · "+name+" "+numeric(s.x[i])+" kW";
            return <button key={s.at} type="button" aria-label={title} title={title} aria-pressed={s.at===selected?.at}
              onClick={()=>setStamp(s.at)} style={{backgroundColor:"hsl("+(201-ratio*35)+" 51% "+(22+ratio*40)+"%)"}}/>;
          })}</section></div>;
        })}<div className="oft-heat-axis"><span>{cxTime(shown[0].at)}</span><small>各特征窗口内相对值　低 <i/> 高</small><span>{cxTime(shown[shown.length-1].at)}</span></div></div>
        {selected && <div className="oft-feature-values"><strong>{cxTime(selected.at)}</strong>{featureNames.map((name,i)=><div key={name}><span>{name}</span><b>{numeric(selected.x[i])} <small>kW</small></b></div>)}</div>}
      </div> : <p className="oft-empty">尚无满足连续窗口的有效总开读数</p>}
    </Block>
  </div>;
}
