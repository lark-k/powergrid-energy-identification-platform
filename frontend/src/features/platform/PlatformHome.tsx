import type { StationSnapshot } from "../../types/domain";
import { ArrowRight } from "@phosphor-icons/react";
import { powerText, timeText } from "../../utils/format";
import { monitorSignals } from "./monitorData";

export const pageLabels = {
  overview: "台区总览", online: "在线验证", models: "模型管理",
  offline: "离线训练", validation: "离线模型仿真验证", home: "返回首页",
} as const;
export type PlatformPage = keyof typeof pageLabels;
export const links = [
  { page: "offline", detail: "数据处理 · 算法训练", symbol: "training" },
  { page: "validation", detail: "目标台区 · 指标对照", symbol: "validation" },
  { page: "online", detail: "实时验证 · 场景观测", symbol: "online" },
  { page: "models", detail: "版本记录 · 应用追溯", symbol: "models" },
] as const;

export function PlatformHome({ snapshot }: { snapshot: StationSnapshot | null }) {
  const model = snapshot?.model_health.separation_version;
  const labels = ["总开有功", "分离光伏", "光伏反馈"];
  const tones = ["cyan", "green", "amber"];
  const measurements = monitorSignals(snapshot).map((signal, index) => {
    const latest = signal.data.at(-1);
    return { name: labels[index], tone: tones[index], value: latest?.value,
      at: latest ? new Date(latest.at).toISOString() : undefined };
  });
  return <main className="platform-lobby">
    <section className="lobby-stage" aria-label="平台业务入口">
      <div className="lobby-scene"><img className="lobby-landscape" src="/assets/platform-home.webp" alt="台区配变连接屋顶光伏、储能设施和充电用户的示意场景" /><span className="lobby-tag tag-transformer">台区配变</span><span className="lobby-tag tag-pv">分布式光伏</span><span className="lobby-tag tag-charging">光储充用户</span></div>
      <div className="lobby-orbit">
        {links.map((link) => <a key={link.page} className={"lobby-node node-" + link.page} href={"#/" + link.page} aria-label={pageLabels[link.page]}>
          <span className="lobby-node-copy"><strong>{pageLabels[link.page]}</strong><small>{link.detail}</small></span>
          <img alt="" src={"/assets/platform-" + link.symbol + ".webp"} />
        </a>)}
      </div>
      <a className="overview-action" href="#/overview">进入{pageLabels.overview} <ArrowRight weight="bold" /></a>
    </section>
    <section className="lobby-readings" aria-label="所选台区最新读数">
      <div className="lobby-station-info"><small>当前台区</small><b>{snapshot?.station_name || "待读取"}</b></div>
      {measurements.map(({name, value, at, tone}) => <div className={"lobby-reading reading-" + tone} key={name}><small>{name}<time>{at && timeText(at)}</time></small><b>{powerText(value)} <em>kW</em></b></div>)}
      <a className="lobby-model" href="#/models" title={model ?? undefined}><small>当前分离模型 <ArrowRight /></small><b>{model || "未取得版本"}</b></a>
    </section>
  </main>;
}
