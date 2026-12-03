import { useId } from "react";
import type { PvMeter } from "./StationTelemetry";

interface Branch {
  label: string;
  detail: string;
}

function topologyBranches(households: number | null, meters: PvMeter[]): Branch[] {
  const count = households ?? meters.length;
  const individual = count > 4 ? 3 : count;
  const branches = Array.from({ length: individual }, (_, index) => {
    if (households !== null) return { label: "光伏用户 " + (index + 1), detail: "" };
    return { label: "光伏测点", detail: meters[index].id };
  });
  if (count > individual) {
    const remaining = count - individual;
    branches.push({ label: "其余 " + remaining + (households !== null ? " 户" : " 个测点"), detail: "" });
  }
  return branches;
}

export function StationTopology({ households, meters, ready }: { households?: number | null; meters: PvMeter[]; ready: boolean }) {
  const art = useId();
  const house = useId();
  const count = households != null && Number.isSafeInteger(households) && households >= 0 ? households : null;
  const branches = topologyBranches(count, meters);
  const spacing = Math.min(168, 600 / Math.max(branches.length, 1));
  const xAt = (index: number) => 320 + (index - (branches.length - 1) / 2) * spacing;
  const summary = count === null ? meters.length + " 个光伏测点" : count.toLocaleString("zh-CN") + " 户光伏用户";
  return <figure className="mon-topology">
    <svg viewBox="0 0 640 485" role="img" aria-label={ready ? "配电台区架构，" + summary : "配电台区架构"}>
      <defs>
        <image id={art} href="/assets/platform-network.png" width="1122" height="1402"/>
        <clipPath id={house}>
          <path d="M335 1146 L342 1109 L362 1086 L362 1046 L416 1018 L482 976 L510 975 L647 987 L659 1029 L654 1059 L676 1047 L698 1085 L697 1130 L605 1181 L567 1184 Z"/>
        </clipPath>
      </defs>
      <svg x="16" y="0" width="520" height="330.2" viewBox="0 115 1000 635" overflow="hidden">
        <use href={"#" + art}/>
      </svg>
      <g className="mon-bus" fill="none">
        <path d="M320 328 V351"/>
        {branches.length > 1 && <path d={`M${xAt(0)} 351 H${xAt(branches.length - 1)}`}/>}
      </g>
      <circle className="mon-bus-tap" cx="320" cy="351" r="4"/>
      {branches.map((branch, index) => <g key={branch.detail || branch.label} transform={`translate(${xAt(index)} 351)`}>
        <title>{branch.label} {branch.detail}</title>
        <path className="mon-bus" d="M0 0 V24"/>
        <circle className="mon-bus-tap" cy="24" r="2.8"/>
        <svg x="-60" y="28" width="120" height="69" viewBox="331 970 371 217" overflow="hidden">
          <use href={"#" + art} clipPath={"url(#" + house + ")"}/>
        </svg>
        <text className="mon-branch-label" y="113" textAnchor="middle">{branch.label}</text>
        {branch.detail && <text className="mon-branch-id" y="131" textAnchor="middle">
          {branch.detail.length > 18 ? "…" + branch.detail.slice(-16) : branch.detail}
        </text>}
      </g>)}
      {!branches.length && <text className="mon-topology-empty" x="320" y="405" textAnchor="middle">
        {!ready ? "等待台区数据" : count === 0 ? "暂无登记光伏用户" : "暂无接入光伏测点"}
      </text>}
    </svg>
  </figure>;
}
