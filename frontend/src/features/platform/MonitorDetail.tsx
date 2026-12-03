import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { X } from "@phosphor-icons/react";
import { RestStationAdapter } from "../../services/adapter";
import { SYSTEM_CONFIG } from "../../config/system";
import type { StationSnapshot } from "../../types/domain";
import { HOUR, clockText, trendKw, monitorSignals, pvComparisonScale, stampText, type Reading } from "./monitorData";
import { MonitorChart } from "./MonitorChart";
import { HistoryWindow, type HistorySelection } from "../executive/HistoryWindow";

const api = new RestStationAdapter(SYSTEM_CONFIG.apiBaseUrl);
export function MonitorDetail({ stationId, snapshot, index, minutes, initial, onClose }: { stationId:string; snapshot:StationSnapshot; index:number; minutes:number; initial?:Reading; onClose:()=>void }) {
  const dlg = useRef<HTMLDialogElement>(null);
  const [endAt,setEndAt] = useState<number | null>(null);
  const now = Date.parse(snapshot.now);
  const [chosen,setChosen] = useState<HistorySelection | null>(null);
  const [playing,setPlaying] = useState(false);
  const selection = chosen ?? {start:now-HOUR,end:now};
  const [pinned,setPinned] = useState<Reading | null>(initial ?? null);
  const [zoomKey,setZoomKey] = useState(0);
  const range = useQuery({queryKey:["monitor-data-range",stationId], queryFn:()=>api.getDataRange(stationId), staleTime:30_000});
  const archived = useQuery({queryKey:["monitor-archive",stationId,endAt], enabled:endAt!==null, queryFn:()=>api.getSnapshot(stationId,new Date(endAt!),"1h"), placeholderData:previous=>previous, staleTime:30_000});
  const target = endAt===null ? snapshot : archived.data?.station_id === stationId ? archived.data : null;
  const displayAt=target ? Date.parse(target.now) : endAt ?? now;
  const visibleMinutes = endAt === null ? minutes : 60;
  const signals = useMemo(() => monitorSignals(target, visibleMinutes), [target, visibleMinutes]);
  const signal = signals[index];
  const comparisonScale = useMemo(() => index > 0 ? pvComparisonScale(signals) : undefined, [signals, index]);
  const selected = pinned ?? signal.data.at(-1);
  useLayoutEffect(()=>{ const node=dlg.current; node?.showModal(); return ()=>node?.close(); },[]);
  useEffect(()=>{
    if (!playing || endAt===null || archived.isFetching) return;
    if (archived.isError || endAt >= selection.end) { setPlaying(false); return; }
    const timer=window.setTimeout(()=>setEndAt(Math.min(endAt+60_000,selection.end)),1_000);
    return ()=>window.clearTimeout(timer);
  },[playing,endAt,archived.isFetching,archived.isError,selection.end]);
  const historyReady=Boolean(range.data?.available_dates.length);
  const startReplay=async()=>{
    if (!historyReady) return;
    setChosen(selection);setEndAt(Math.min(selection.start+60_000,selection.end));setPlaying(true);setZoomKey(k=>k+1);
  };
  const resumeLive=async()=>{
    setEndAt(null);setChosen(null);setPlaying(false);setZoomKey(k=>k+1);
  };
  return <dialog aria-label={signal.name+"分钟曲线详查"} className="mon-dialog" ref={dlg} onCancel={onClose} onClick={e=>{if(e.target===dlg.current) onClose();}}>
    <div className="mon-dialog-inner">
      <header><div><small>分钟曲线详查</small><h2>{signal.name}</h2></div><button type="button" className="mon-icon-button" aria-label="关闭曲线详情" onClick={onClose}><X size={20}/></button></header>
      <div className="mon-history-tools"><HistoryWindow dataRange={range.data ?? null} selection={selection} cursor={endAt ?? now}
        viewMode={endAt===null?"live":"history"} liveFollowing={!chosen && endAt===null} busy={!historyReady || archived.isFetching}
        onChange={value=>{setPlaying(false);setChosen(value);}} onApply={startReplay} onGoLive={resumeLive}/>
        <button disabled={!historyReady} onClick={()=>{setChosen(selection);setPlaying(false);setEndAt(selection.end);setZoomKey(k=>k+1);}}>查看窗口末小时</button>
        {playing && <button onClick={()=>setPlaying(false)}>暂停回放</button>}
        {(endAt!==null || chosen) && <button onClick={()=>void resumeLive()}>恢复实时</button>}
      </div>
      <div className="mon-detail-sub"><span>{endAt===null?"实时跟随":playing?"逐分钟回放":"历史窗口"} · {stampText(displayAt-visibleMinutes*60_000)} — {stampText(displayAt)}</span><button onClick={()=>setZoomKey(k=>k+1)}>重置缩放</button></div>
      {range.isError && <p role="status">历史日期读取失败 · {range.error.message}</p>}
      {endAt!==null && archived.isError ? <p role="alert">{archived.error.message}</p> : endAt!==null && archived.isPending ? <p>正在读取历史测量…</p> : <MonitorChart key={zoomKey} signals={[signal]} end={displayAt} trendMinutes={visibleMinutes} comparisonScale={comparisonScale} zoom detail onSelect={selection=>setPinned(selection.samples[0]?.reading ?? null)}/>}
      <div className="mon-detail-info"><span>{pinned?"已锁定分钟":"最新记录"}<strong>{stampText(selected?.at)}</strong></span><span>{selected?.interpolated?"功率（线性插值）":"功率"}<strong>{trendKw(selected?.value)}</strong></span>{selected?.version && <span>推理版本<strong>{selected.version}</strong></span>}{selected?.received && <span>回传时间<strong>{stampText(selected.received)}</strong></span>}{pinned && <button onClick={()=>setPinned(null)}>解锁并跟随</button>}</div>
      <div className="mon-samples" aria-label="选择分钟记录">{signal.data.slice(-12).reverse().map(p=><button key={p.at} aria-pressed={pinned?.at===p.at} onClick={()=>setPinned(p)}>{clockText(p.at)} <b>{trendKw(p.value)}</b></button>)}</div>
    </div>
  </dialog>;
}
