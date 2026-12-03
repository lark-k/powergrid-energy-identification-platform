import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { SYSTEM_CONFIG } from "../../config/system";
import { apiRequest } from "../../services/http";
import type { TrainingProcessRun } from "../../types/domain";
import { dateTimeText } from "../../utils/format";
import { Block, PaginatedTable, Plot, numeric } from "./OfflineControls";
import { archiveTrainingModel, deleteTrainingModel, exportLocalModel, listTrainingModels, trainLocalModel, type LocalModel, type Sample } from "./offlineModel";

interface Props {stationId:string; day:string; samples:Sample[]; minutes:number; source:string; interpolate:boolean; mainImportId?:string; labelImportId?:string}
interface RunProgress { total:number; loss:number[]; elapsed:number; algorithm:string; firstWeight:number }
const minimumProgressMs = 6_000;
const trainingModel = "光伏功率分离线性模型";

function TrainingLoop({progress,running}: {progress:RunProgress; running:boolean}) {
  const ridge=progress.algorithm==="岭回归";
  const epoch=progress.loss.length;
  return <section className={"oft-loop"+(running?" is-iterating":"")} aria-label="训练代码动画">
    <div className="oft-loop-title"><strong><span aria-hidden="true">›_</span> 参数迭代</strong>
      <code>epoch <b>{epoch}</b> / {progress.total}</code></div>
    <div className="oft-loop-code">
      <i className="oft-loop-cursor" aria-hidden="true"/>
      <code><em>for</em> epoch <em>in</em> <b>range</b>(epochs):</code>
      <code>  pred = X @ w + bias</code>
      <code>  err  = pred - y</code>
      <code>  grad = X.T @ err / n</code>
      <code>  w -= lr * {ridge ? <>(grad + <b>λ</b> * w)</> : "grad"}</code>
    </div>
    <div className="oft-loop-values"><code>w[0] <b>{progress.firstWeight.toPrecision(4)}</b></code>
      <code>MAE <b>{progress.loss.at(-1)?.toPrecision(4) ?? "—"}</b> kW</code></div>
  </section>;
}

function DeleteModelButton({version, disabled, onDelete}: {version:string; disabled:boolean; onDelete:(version:string)=>Promise<void>}) {
  const id=useId();
  const anchor=useRef<HTMLButtonElement>(null);
  const box=useRef<HTMLDivElement>(null);
  const cancel=useRef<HTMLButtonElement>(null);
  const [open,setOpen]=useState(false);
  const [pending,setPending]=useState(false);
  const [error,setError]=useState("");
  useLayoutEffect(()=>{
    if (!open) return;
    function place() {
      if (!anchor.current || !box.current) return;
      const rect=anchor.current.getBoundingClientRect(), panel=box.current;
      const left=Math.min(rect.right-panel.offsetWidth,window.innerWidth-panel.offsetWidth-6);
      const top=rect.top>=panel.offsetHeight+6 ? rect.top-panel.offsetHeight-6 : rect.bottom+6;
      panel.style.left=Math.max(6,left)+"px";
      panel.style.top=Math.max(6,Math.min(top,window.innerHeight-panel.offsetHeight-6))+"px";
      panel.style.visibility="visible";
    }
    place(); cancel.current?.focus();
    const observer=new ResizeObserver(place);
    if (box.current) observer.observe(box.current);
    window.addEventListener("resize",place);
    window.addEventListener("scroll",place,true);
    return ()=>{observer.disconnect();window.removeEventListener("resize",place);window.removeEventListener("scroll",place,true);};
  },[open]);
  async function confirm() {
    if (pending) return;
    setPending(true); setError("");
    try { await onDelete(version); }
    catch (e) {
      setError(e instanceof Error ? e.message : "删除失败");
      if (box.current && !box.current.matches(":popover-open")) box.current.showPopover();
    } finally { setPending(false); }
  }
  return <><button ref={anchor} aria-label="删除模型" className="oft-danger" popoverTarget={id} disabled={disabled || pending}
    onClick={()=>setError("")}>删除<span>模型</span></button>
    <div id={id} ref={box} popover="auto" role="dialog" aria-label="确认删除模型" className="oft-delete-popover"
      onToggle={e=>{const shown=e.newState==="open";setOpen(shown);if (!shown) e.currentTarget.style.visibility="";}}>
      <strong>删除此模型？</strong><small>{version}</small>
      {error && <div role="alert">{error}</div>}
      <div className="oft-confirm-actions"><button ref={cancel} popoverTarget={id} popoverTargetAction="hide" disabled={pending}>取消</button>
        <button className="oft-danger" disabled={pending} onClick={()=>void confirm()}>{pending ? "删除中…" : "确认删除"}</button></div>
    </div></>;
}

async function trainWithVisibleProgress(
  { stationId, samples, minutes, source, interpolate }: Props,
  algorithm: string,
  epochs: number,
  signal: AbortSignal,
  onProgress: (progress: RunProgress) => void,
) {
  const started = performance.now();
  let displayed = 0;
  let firstWeights:number[]=[];
  onProgress({ total: epochs, loss: [], elapsed: 0, algorithm, firstWeight:0 });

  function showCompleted(loss: number[]) {
    signal.throwIfAborted();
    const elapsed = performance.now() - started;
    const epoch = Math.min(loss.length, Math.floor(epochs * elapsed / minimumProgressMs));
    if (epoch <= displayed) return;
    displayed = epoch;
    onProgress({ total: epochs, loss: loss.slice(0, epoch), elapsed, algorithm, firstWeight:firstWeights[epoch-1] });
  }

  const model = await trainLocalModel(samples, stationId, source, minutes, algorithm, epochs,
    interpolate, signal, progress => {firstWeights=progress.firstWeights;showCompleted(progress.loss);});
  showCompleted(model.loss);
  // Fast fits can finish between browser paints. Reveal only their recorded losses.
  while (displayed < model.loss.length) {
    await new Promise<void>(resolve => window.setTimeout(resolve, 100));
    showCompleted(model.loss);
  }
  return model;
}

export function OfflineTrainingRun(props:Props) {
  const {stationId,day,samples}=props;
  const [algorithm,setAlgorithm]=useState("岭回归"),[epochs,setEpochs]=useState(200),[progress,setProgress]=useState<RunProgress|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState("");
  const [pending,setPending]=useState<LocalModel|null>(null);
  const [selected,setSelected]=useState(""),[archives,setArchives]=useState<TrainingProcessRun[]>([]),[archiveError,setArchiveError]=useState("");
  const [archiveId,setArchiveId]=useState("");
  const queryClient=useQueryClient();
  const modelQuery=useQuery({queryKey:["training-candidates",stationId],queryFn:({signal})=>listTrainingModels(stationId,signal)});
  const models=modelQuery.data??[];
  const controller=useRef<AbortController|null>(null);
  useEffect(()=>{
    let active=true;
    apiRequest<TrainingProcessRun[]>(SYSTEM_CONFIG.apiBaseUrl,"/api/v1/stations/"+encodeURIComponent(stationId)+"/training-runs")
      .then(list=>{if(active)setArchives(list);}).catch(e=>{if(active)setArchiveError(e.message);});
    return ()=>{active=false;controller.current?.abort();};
  },[stationId]);
  const model=models.find(m=>m.model_version===selected) ?? models[0];
  const archive=archives.find(r=>r.run_id===archiveId);
  const count=samples.filter(s=>s.y!==null).length;
  async function start(retryModel?:LocalModel){
    if(controller.current) return;
    const ctl=new AbortController();controller.current=ctl;
    setError("");setBusy(true);setArchiveId("");
    if(retryModel)setProgress({total:retryModel.loss.length,loss:retryModel.loss,elapsed:retryModel.elapsed_ms,
      algorithm:retryModel.algorithm,firstWeight:retryModel.weights[0]});
    let result=retryModel;
    try{
      result??=await trainWithVisibleProgress(props,algorithm,epochs,ctl.signal,setProgress);
      ctl.signal.throwIfAborted();
      if (props.mainImportId) result.main_import_id=props.mainImportId;
      if (props.labelImportId) result.label_import_id=props.labelImportId;
      await archiveTrainingModel(result,ctl.signal);
      if(ctl.signal.aborted)return;
      const saved=result;
      queryClient.setQueryData<LocalModel[]>(["training-candidates",stationId],old=>[saved,...(old??[]).filter(m=>m.model_version!==saved.model_version)]);
      void queryClient.invalidateQueries({queryKey:["training-candidates",stationId]});
      setPending(null);setSelected(saved.model_version);setProgress(null);
    }catch(e){if(!ctl.signal.aborted){
      setPending(result??null);setError((result?"计算完成，模型归档失败。":"")+(e instanceof Error?e.message:"训练失败"));
    }}
    finally { if(!ctl.signal.aborted) setBusy(false);if(controller.current===ctl)controller.current=null; }
  }
  function showResult(m:LocalModel){setSelected(m.model_version);setArchiveId("");setProgress(null);}
  async function removeModel(version:string) {
    const key=["training-candidates",stationId];
    await queryClient.cancelQueries({queryKey:key});
    await deleteTrainingModel(stationId,version);
    queryClient.setQueryData<LocalModel[]>(key,old=>old?.filter(m=>m.model_version!==version));
    if (selected===version) setSelected("");
    void queryClient.invalidateQueries({queryKey:key});
  }
  const losses=progress?.loss ?? (archive ? archive.epochs.map(e=>e.training_loss) : model?.loss) ?? [];
  const percent=progress?Math.floor(losses.length*100/progress.total):archive ? (archive.status==="completed"?100:null):model?100:null;
  const fitting=!!progress && losses.length<progress.total;
  const runStatus=busy ? (fitting?"训练中":"正在归档") : pending?"等待重试归档":"训练失败";
  const epochLabels=progress
    ? Array.from({length:progress.total},(_,i)=>String(i+1))
    : losses.map((_,i)=>String(archive?.epochs[i]?.epoch ?? i+1));
  const elapsed=progress?.elapsed ?? (archive ? (archive.started_at && archive.completed_at ? Date.parse(archive.completed_at)-Date.parse(archive.started_at):null) : model?.elapsed_ms);
  const archiveSelect=<label className="oft-archive-select">服务端训练归档 <select disabled={busy} value={archiveId} onChange={e=>{setArchiveId(e.target.value);setProgress(null);}}>
    <option value="">选择归档查看损失曲线</option>{archives.map(r=><option key={r.run_id} value={r.run_id}>{r.model_version} · {r.run_id}</option>)}</select></label>;
  return <div className="oft-stage oft-training-run"><div className="oft-train-grid"><Block title="训练配置"><div className="oft-form">
    <div className="oft-model-name"><span>训练模型</span> <b>{trainingModel}</b></div>
    <div className="oft-form-batch"><span>{day || "暂无批次"}</span><strong>{count} 个配对样本</strong></div>
    <label>训练算法<select value={algorithm} disabled={busy} onChange={e=>setAlgorithm(e.target.value)}><option>岭回归</option><option>线性回归</option></select></label>
    <label>迭代轮数<select value={epochs} disabled={busy} onChange={e=>setEpochs(+e.target.value)}>{[50,100,200,400].map(n=><option key={n}>{n}</option>)}</select></label>
    <button className="oft-primary" disabled={busy || count<12 || !!pending} onClick={()=>void start()}>{busy?runStatus:"开始训练"}</button>
    {count<12 && <small>需要至少 12 个有实测标签的配对样本</small>}</div></Block>
    <Block title={archive?"归档训练结果":progress?"当前训练任务":"候选模型训练结果"} side={archive?.model_version ?? (progress?runStatus:model?.model_version)}>
    {!archive && (progress || model) && <div className="oft-run-method">{trainingModel} <i>·</i> {progress?.algorithm ?? model?.algorithm} <i>·</i> 批量梯度下降</div>}
    <div className="oft-status"><progress aria-label="模型训练进度" value={percent??0} max={100}/><b>{percent===null?"—":percent+"%"}</b><span>{progress?`${losses.length} / ${progress.total} 轮`:`${losses.length} 轮`}</span>
    <span>{progress?"已用时":archive?"归档耗时":"计算耗时"} {elapsed==null?"未记录":(elapsed/1000).toFixed(2)+" 秒"}</span></div>
    <div className={"oft-run-view"+(progress ? " is-running" : "")}>
      <Plot labels={epochLabels} showEmptyAxes={!!progress} unit={archive?"归档损失":"MAE (kW)"} lines={[{name:"训练损失",values:losses,color:"#40e3d5"}]}/>
      {progress && <TrainingLoop progress={progress} running={busy && fitting}/>}
    </div>
    </Block></div>
    {(error || archiveError || modelQuery.isError) && <div className="oft-message is-error" role="alert">{error || archiveError || modelQuery.error?.message}</div>}
    {pending && <div className="oft-toolbar"><button disabled={busy} onClick={()=>void start(pending)}>重试归档</button><button onClick={()=>exportLocalModel(pending)}>导出计算结果</button></div>}
    <PaginatedTable title="训练结果与导出" className="oft-archive-table" side={archiveSelect}
      columns={["模型版本","算法","实测样本","末轮 MAE","完成时间","操作"]} rows={models}
      empty={modelQuery.isPending?"正在读取候选模型…":"当前台区尚无离线训练候选模型"}
      renderRow={m=><tr key={m.model_version} className={!archive&&model?.model_version===m.model_version?"is-chosen":""}>
        <td>{m.model_version}<small className="oft-mobile-model">{m.algorithm} · {m.sample_count} 样本 · MAE {numeric(m.loss.at(-1))} kW<br/>{dateTimeText(m.created_at)}</small></td>
        <td>{m.algorithm}</td><td>{m.sample_count}</td><td>{numeric(m.loss.at(-1))} kW</td><td>{dateTimeText(m.created_at)}</td>
        <td><div className="oft-actions"><button aria-label="查看结果" disabled={busy} onClick={()=>showResult(m)}>查看<span>结果</span></button>
          <button aria-label="导出模型" onClick={()=>exportLocalModel(m)}>导出<span>模型</span></button>
          <DeleteModelButton version={m.model_version} disabled={busy} onDelete={removeModel}/></div></td>
      </tr>}/>
    </div>;
}

