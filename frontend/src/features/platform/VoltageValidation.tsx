import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { EChartsOption } from "echarts";
import { EChart } from "../../components/charts/EChart";
import { readStation } from "./modelsData";
import { clockText, PHASES, type Phase } from "./monitorData";
import { dayBounds, type MeterMinute } from "./offlineModel";
import { PaginatedTable } from "./OfflineControls";
import { checkInBatches, useValidationDay } from "./validationRun";
import { defaultVoltagePolicy, validVoltagePolicy, voltageMinutes, voltageStep, type VoltageMinute, type VoltagePolicy, type VoltageStep } from "./voltageSimulation";

interface Replay {
  context: string;
  minutes: VoltageMinute[];
  policy: VoltagePolicy;
}

function useVoltageReplay(run: Replay | null) {
  const [progress, setProgress] = useState<{
    run: Replay; steps: VoltageStep[]; valid: number; before: number; after: number; changes: number;
  } | null>(null);
  useEffect(() => {
    if (!run) return;
    const steps: VoltageStep[] = [];
    let valid = 0, before = 0, after = 0, changes = 0;
    return checkInBatches(run.minutes.length, (start, end) => {
      for (let i = start; i < end; i++) {
        const step = voltageStep(run.minutes[i], steps.at(-1), run.policy);
        steps.push(step);
        if (step.simulated) {
          valid++;
          if (step.measuredInBand) before++;
          if (step.simulatedInBand) after++;
          if (step.change) changes++;
        }
      }
      setProgress({ run, steps: steps.slice(), valid, before, after, changes });
    });
  }, [run]);
  return progress?.run === run ? progress : null;
}

function chartPoints<T extends VoltageMinute>(rows: T[], value: (row: T) => number | null) {
  const points: [number, number | null][] = [];
  for (const row of rows) {
    const last = points.at(-1);
    if (last && row.at - last[0] > 60_000) points.push([last[0] + 60_000, null]);
    points.push([row.at, value(row)]);
  }
  return points;
}

function VoltageChart({ minutes, steps, phase, band }: {
  minutes: VoltageMinute[]; steps?: VoltageStep[]; phase: Phase; band?: VoltagePolicy;
}) {
  const index = PHASES.indexOf(phase);
  const option = useMemo<EChartsOption>(() => ({
    animation: false, color: ["#efbd71", "#68e0db"], textStyle: {color:"#cbdfe8"},
    grid: {left:44, right:18, top:35, bottom:25, outerBoundsMode:"same"},
    legend: {top:0, textStyle:{color:"#cbdfe8"}},
    tooltip: {trigger:"axis", renderMode:"richText", confine:true, formatter: params => {
      const items = Array.isArray(params) ? params : [params];
      const first = items[0]?.value;
      if (!Array.isArray(first) || typeof first[0] !== "number") return "";
      return [clockText(first[0]), ...items.map(item => {
        const v = Array.isArray(item.value) ? item.value[1] : null;
        return item.seriesName + "　" + (typeof v === "number" ? v.toFixed(2) + " V" : "缺测");
      })].join("\n");
    }},
    xAxis: {type:"time", axisLabel:{color:"#a6c5d2", formatter:at=>clockText(at)}, splitLine:{show:false}},
    yAxis: {type:"value",name:"V",scale:true,axisLabel:{color:"#a6c5d2"},splitLine:{lineStyle:{color:"#253e4a"}},
      min:band ? range=>Math.floor(Math.min(band.lower,range.min)-1) : undefined,
      max:band ? range=>Math.ceil(Math.max(band.upper,range.max)+1) : undefined},
    series: [
      {name:phase+" 相实测",type:"line",showSymbol:true,symbolSize:3,connectNulls:false,
        data:chartPoints(minutes, m=>m.measured[index]),
        markArea:band ? {silent:true,itemStyle:{color:"#66dbb21c"},data:[[{yAxis:band.lower},{yAxis:band.upper}]]} : undefined},
      ...(steps ? [{name:phase+" 相仿真",type:"line" as const,showSymbol:true,symbolSize:3,connectNulls:false,
        data:chartPoints(steps, s=>s.simulated?.[index] ?? null)}] : []),
    ],
  }), [minutes,steps,phase,index,band]);
  return <EChart className="mv-plot" ariaLabel={phase+" 相实测与离线调压仿真曲线"} option={option}/>;
}

export function VoltageValidation({ stationId }: { stationId: string }) {
  const { days, date, chooseDay, error: dateError, reloadDays } = useValidationDay(stationId);
  const data = useQuery({
    queryKey:["voltage-validation-minutes", stationId, date], enabled:!!date, staleTime:60_000,
    queryFn:({signal}) => readStation<MeterMinute[]>(stationId, "electrical-minutes?" + new URLSearchParams(dayBounds(date)), signal),
  });
  const [sourceChoice,setSourceChoice] = useState("");
  const sources = useMemo(() => [...new Set((data.data ?? []).filter(r => r.station_id === stationId).map(r => r.source_id ?? ""))].sort(), [data.data,stationId]);
  const source = sources.includes(sourceChoice) ? sourceChoice : sources[0] ?? "";
  const inputs = useMemo(() => voltageMinutes(data.data ?? [], stationId, source), [data.data,stationId,source]);
  const [lower,setLower] = useState(String(defaultVoltagePolicy.lower));
  const [upper,setUpper] = useState(String(defaultVoltagePolicy.upper));
  const [stepPercent,setStepPercent] = useState(defaultVoltagePolicy.stepPercent);
  const [limit,setLimit] = useState(defaultVoltagePolicy.limit);
  const policy = useMemo(() => ({lower:Number(lower),upper:Number(upper),stepPercent,limit}), [lower,upper,stepPercent,limit]);
  const validPolicy = validVoltagePolicy(policy);
  const context = JSON.stringify([stationId,date,source,policy]);
  const [run,setRun] = useState<Replay|null>(null);
  const [phase,setPhase] = useState<Phase>("A");
  const [details,setDetails] = useState(false);
  const active = run?.context === context ? run : null;
  const progress = useVoltageReplay(active);
  const minutes = active?.minutes ?? inputs;
  const usable = useMemo(() => minutes.filter(r => r.measured.every(v => v !== null)).length, [minutes]);
  const processed = progress?.steps.length ?? 0;
  const running = !!active && processed < minutes.length;
  const done = !!progress && !running;
  const reset = () => { setRun(null); setDetails(false); };
  const start = () => { setDetails(false); setRun({context,minutes:inputs,policy}); };
  const percent = (count: number) => done && progress.valid ? (100 * count / progress.valid).toFixed(1) + "%" : "—";
  const index = PHASES.indexOf(phase);
  const state = running ? "正在回放" : done ? "已完成" : data.isFetching ? "读取电压记录" : "等待仿真";
  return <div className="mv-layout mv-validation mv-voltage">
    <aside className="mv-panel"><h3>调压仿真配置</h3><div className="mv-form">
      <label>回放日期（北京时间）<select value={date} onChange={e => {chooseDay(e.target.value);setSourceChoice("");reset();}}>
        {!days.length && <option value="">暂无采集日期</option>}{days.map(d=><option key={d}>{d}</option>)}</select></label>
      <label>总开测点<select value={source} onChange={e=>{setSourceChoice(e.target.value);reset();}}>
        {!sources.length && <option value="">暂无总开记录</option>}{sources.map(s=><option key={s} value={s}>{s || "测点标识未记录"}</option>)}</select></label>
      <fieldset className="mv-policy"><legend>分档调压基线 · 仿真参数</legend>
        <label>电压下限 (V)<input type="number" step="0.1" value={lower} onChange={e=>{setLower(e.target.value);reset();}}/></label>
        <label>电压上限 (V)<input type="number" step="0.1" value={upper} onChange={e=>{setUpper(e.target.value);reset();}}/></label>
        <label>每档调幅<select value={stepPercent} onChange={e=>{setStepPercent(Number(e.target.value));reset();}}>
          {[0.5,1,1.25,2.5].map(n=><option value={n} key={n}>{n}%</option>)}</select></label>
        <label>虚拟档位范围<select value={limit} onChange={e=>{setLimit(Number(e.target.value));reset();}}>
          {[2,4,8].map(n=><option value={n} key={n}>−{n} 至 +{n} 档</option>)}</select></label>
      </fieldset>
      <button className="mv-primary" disabled={!validPolicy || !usable || running || data.isError} onClick={start}>{running ? "正在回放…" : "开始调压仿真"}</button>
      <p className="mv-scope">三相共用虚拟档位，每分钟最多调一档，以减小最大越限幅度。按档位比例估算电压，采集中断后从零档重新回放。</p>
      {!validPolicy && <p className="mv-error" role="alert">请填写正电压，且下限须小于上限。</p>}
      {(dateError || data.error) && <p className="mv-error" role="alert">{(dateError || data.error)?.message} <button className="mv-link" onClick={()=>{if (dateError) void reloadDays(); else void data.refetch();}}>重试</button></p>}
    </div></aside>
    <section className="mv-panel"><h3>调压策略回放 <span>{state}</span></h3><div className="mv-body">
      <p className="mv-meta">{stationId} · {date || "日期待选"} · 已采集 {minutes.length} 分钟 · 三相有效 {usable} 分钟{active && " · 已回放 " + processed + " / " + minutes.length}</p>
      {active && <progress aria-label="已回放电压记录" max={minutes.length} value={processed}/>}
      <div className="mv-metrics">
        <div><small>实测三相带内率</small><strong>{percent(progress?.before ?? 0)}</strong></div>
        <div><small>仿真三相带内率</small><strong>{percent(progress?.after ?? 0)}</strong></div>
        <div><small>模拟调档次数</small><strong>{done ? progress.changes + " 次" : "—"}</strong></div>
      </div>
      <div className="mv-result-heading"><h4>相电压对照 {validPolicy && <span>目标带 {policy.lower}–{policy.upper} V</span>}</h4>
        <div className="mv-result-controls"><label>观察相别 <select value={phase} onChange={e=>setPhase(e.target.value as Phase)}>{PHASES.map(p=><option key={p} value={p}>{p} 相</option>)}</select></label>
        {done && <button className="mv-link" aria-expanded={details} onClick={()=>setDetails(!details)}>{details ? "收起明细" : "查看调压明细"}</button>}</div>
      </div>
      <div className={"mv-results"+(details ? " with-details" : "")}><div className="mv-curve">
        {minutes.some(m=>m.measured[index]!==null) ? <VoltageChart minutes={minutes} steps={progress?.steps} phase={phase} band={validPolicy ? policy : undefined}/>
          : <p className="mv-empty">{data.isLoading ? "正在读取分钟相电压…" : "当前日期和测点暂无该相的有效电压记录。"}</p>}
        <p className="mv-meta">{usable ? "三相同时满足上下限的有效分钟计入带内率。" : "仿真需要同一分钟的 A、B、C 三相有效电压。"}</p>
      </div>{details && done && <PaginatedTable title="分钟调压明细" columns={["采集时刻",phase+" 相实测 (V)",phase+" 相仿真 (V)","虚拟档位"]} rows={progress.steps} empty="暂无回放记录" renderRow={s=>
        <tr key={s.at}><td>{clockText(s.at)}</td><td>{s.measured[index]?.toFixed(2) ?? "缺测"}</td><td>{s.simulated?.[index]?.toFixed(2) ?? "—"}</td><td>{s.tap===null ? "跳过" : s.tap+(s.change>0?" ↑":s.change<0?" ↓":"")}</td></tr>}/>}</div>
    </div></section>
  </div>;
}
