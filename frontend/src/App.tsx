import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { ArrowsIn, ArrowsOut, CaretDown, MapPin, ArrowsClockwise } from "@phosphor-icons/react";
import { PlatformHome, pageLabels, type PlatformPage } from "./features/platform/PlatformHome";
import { usePlatformData } from "./features/platform/usePlatformData";
import { StationHierarchyPicker } from "./features/platform/StationHierarchyPicker";

const Overview = lazy(() => import("./features/platform/StationOverview").then(m => ({ default: m.StationOverview })));
const Online = lazy(() => import("./features/platform/OnlineControl").then(m => ({ default: m.OnlineControl })));
const Offline = lazy(() => import("./features/platform/OfflineTraining").then(m => ({ default: m.OfflineTraining })));
const Validation = lazy(() => import("./features/platform/ModelValidation").then(m => ({ default: m.ModelValidation })));
const Models = lazy(() => import("./features/platform/ModelManagement").then(m => ({ default: m.ModelManagement })));
const leftPages = ["overview", "online", "models"] as const;
const rightPages = ["offline", "validation", "home"] as const;
function resolvePage(): PlatformPage {
  const id = window.location.hash.replace(/^#\/?/, "").split(/[/?]/)[0];
  return Object.hasOwn(pageLabels, id) ? id as PlatformPage : "home";
}

class PageBoundary extends Component<{ children: ReactNode }, { error: boolean }> {
  state = { error: false };
  static getDerivedStateFromError() { return { error: true }; }
  render() { return this.state.error
    ? <section className="platform-notice" role="alert">页面载入失败 <button onClick={() => window.location.reload()}>重新载入</button></section>
    : this.props.children; }
}

export function App() {
  const [page, setPage] = useState<PlatformPage>(resolvePage);
  const [full, setFull] = useState(Boolean(document.fullscreenElement));
  const [fullscreenError, setFullscreenError] = useState("");
  const data = usePlatformData();
  const { stationId, snapshot, station, stations, chooseStation } = data;
  useEffect(() => {
    const onChange = () => { setPage(resolvePage()); window.scrollTo(0, 0); };
    const onFull = () => setFull(Boolean(document.fullscreenElement));
    window.addEventListener("hashchange", onChange);
    document.addEventListener("fullscreenchange", onFull);
    return () => { window.removeEventListener("hashchange", onChange); document.removeEventListener("fullscreenchange", onFull); };
  }, []);
  useEffect(() => { document.title = (page === "home" ? "平台首页" : pageLabels[page]) + " · 配电台区网格自主决策管控验证平台"; }, [page]);
  const stamp = snapshot?.minute_points.at(-1)?.event_time;
  const fresh = stamp && Date.now() - Date.parse(stamp) < 180_000;
  const liveLabel = data.live.isError ? "数据更新失败" : !snapshot ? "正在连接" : !stamp ? "等待采集" : !fresh ? "采集延迟" : data.stream === "online" ? "实时接入" : "接口轮询";
  const status = <span className={"platform-status " + (fresh && !data.live.isError ? "is-live" : "")} title={stamp ? "最近采集 " + new Date(stamp).toLocaleString("zh-CN", {timeZone:"Asia/Shanghai",hour12:false}) : liveLabel}><i />{liveLabel}</span>;
  const picker = <label className="platform-picker"><MapPin aria-hidden="true"/><select aria-label="选择台区" disabled={!stations.data?.length} value={stationId} onChange={e => chooseStation(e.target.value)}>
    {!station && <option value="">{stations.isLoading ? "正在读取台区" : "暂无可访问台区"}</option>}
    {stations.data?.map(s => <option key={s.station_id} value={s.station_id}>{s.station_name} · {s.station_id}</option>)}
    </select><CaretDown aria-hidden="true"/></label>;
  const fullToggle = <button className="platform-fullscreen" title={full ? "退出全屏" : "进入全屏"} aria-label={full ? "退出全屏" : "进入全屏"} onClick={async () => { try { setFullscreenError(""); if (document.fullscreenElement) await document.exitFullscreen(); else await document.documentElement.requestFullscreen(); } catch { setFullscreenError("当前浏览器未能切换全屏"); } }}>{full ? <ArrowsIn/> : <ArrowsOut/>}</button>;
  const nav = (id: PlatformPage) => <a key={id} href={"#/" + id} aria-current={page === id ? "page" : undefined} className={"platform-nav-link" + (page === id ? " active" : "")}><span>{pageLabels[id]}</span></a>;
  const error = stations.error || data.live.error;
  const singleScreen = page === "online" || page === "validation" || page === "models";
  return <div className={"grid-platform" + (page === "home" ? " is-entrance" : singleScreen ? " single-screen" : "")}>
    <header className="platform-masthead">
      <nav aria-label={page === "home" ? "台区选择" : "台区、在线验证与模型管理"} className="head-left">{page === "home" ? picker : leftPages.map(nav)}</nav>
      <h1><a href="#/home">配电台区网格自主决策管控验证平台</a></h1>
      <nav aria-label={page === "home" ? "平台状态与显示" : "离线训练、仿真验证与首页"} className="head-right">{page === "home" ? <>{status}{fullToggle}</> : rightPages.map(nav)}</nav>
      {page !== "home" && fullToggle}
    </header>
    {page !== "home" && <div className="platform-context"><h2 id="platform-page-title">{pageLabels[page]}</h2>
      {page === "overview"
        ? <StationHierarchyPicker stations={stations.data ?? []} stationId={stationId} loading={stations.isLoading} onChange={chooseStation}/>
        : picker}
      <div className="context-right">{status}{stamp && <time dateTime={stamp}>最近采集 {new Date(stamp).toLocaleTimeString("zh-CN", {timeZone:"Asia/Shanghai",hour12:false})}</time>}</div></div>}
    {(error || fullscreenError) && <div className="platform-notice" role="status">{fullscreenError || error?.message}<button onClick={() => { setFullscreenError(""); void stations.refetch(); if (stationId) void data.live.refetch(); }}><ArrowsClockwise/>重试</button></div>}
    {page === "home" ? <PlatformHome snapshot={snapshot}/> : <main className="platform-workspace" key={stationId + page}>
      <PageBoundary><Suspense fallback={<div className="platform-pending">正在载入{pageLabels[page]}…</div>}>
        {!stationId ? <div className="platform-pending">{stations.isLoading ? "正在读取授权台区…" : "当前账号暂无可查看的台区"}</div>
          : page === "overview" ? <Overview stationId={stationId} snapshot={snapshot}/>
          : page === "online" ? <Online stationId={stationId} snapshot={snapshot}/>
          : page === "offline" ? <Offline stationId={stationId}/>
          : page === "validation" ? <Validation stationId={stationId}/>
          : <Models stationId={stationId} snapshot={snapshot ?? undefined}/>}
      </Suspense></PageBoundary>
    </main>}
  </div>;
}
