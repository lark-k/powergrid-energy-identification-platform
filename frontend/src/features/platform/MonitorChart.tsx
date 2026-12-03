import { useMemo } from "react";
import type { EChartsOption, LineSeriesOption } from "echarts";
import { EChart } from "../../components/charts/EChart";
import { powerAxisScale, powerAxisTickText, trendPowerAxis, type PowerAxisScale } from "../separation/chartData";
import { powerText } from "../../utils/format";
import { clockText, trendKw, type Reading, type Signal } from "./monitorData";

import { interpolateDisplayMinutes } from "./minuteSeries";

type Selection = {at: number; samples: {name:string; unit:string; reading?:Reading}[]};
type ChartPoint = { value:[number,number]; interpolated:boolean; selection:Selection; symbol:string; symbolSize:number };

function displayPoints(signals: Signal[], detail: boolean): ChartPoint[][] {
  const rows = signals.map(signal => {
    const original = new Map(signal.data.map(r => [r.at, r]));
    return new Map(interpolateDisplayMinutes(signal.data).map(point => [
      point.at, {...original.get(point.at), ...point},
    ]));
  });
  return rows.map(series => [...series.values()].map(reading => ({
    value: [reading.at, reading.value],
    interpolated: reading.interpolated,
    symbol: reading.interpolated ? "emptyDiamond" : "circle",
    symbolSize: reading.interpolated ? (detail ? 8 : 5.5) : (detail ? 4 : 2.8),
    selection: {at:reading.at, samples:signals.map((signal, index) => ({
      name:signal.name, unit:signal.unit, reading:rows[index].get(reading.at),
    }))},
  })));
}
type Props = {
  signals: Signal[]; end: number; detail?: boolean; zoom?: boolean; onSelect?: (selection: Selection) => void;
  trendMinutes?: number; sourceLabel?: string; comparisonScale?: PowerAxisScale;
};
export function MonitorChart({ signals, end, trendMinutes, sourceLabel, comparisonScale, detail = false, onSelect, zoom = false }: Props) {
  const points = useMemo(()=>displayPoints(signals, detail),[signals,detail]);
  const hasEstimates = points.some(series=>series.some(p=>p.interpolated));
  const fit = useMemo(() => comparisonScale ?? (trendMinutes !== undefined
    ? trendPowerAxis(signals.flatMap(signal => signal.data.map(point => point.value))) : undefined), [comparisonScale, signals, trendMinutes]);
  const watts = !!fit && fit.interval < 0.001;
  const option = useMemo<EChartsOption>(() => {
    const unit = signals[0]?.unit ?? "kW";
    const values = signals.flatMap(s => s.data.map(d => d.value));
    const scale = fit ?? (unit === "kW" ? powerAxisScale(values) : { scale: true });
    const series = signals.map((signal,index): LineSeriesOption => ({
      name: signal.name, type: "line", smooth: false, connectNulls: false, showSymbol: true, symbol: "circle", symbolSize: detail ? 4 : 2.8,
      lineStyle: { width: detail ? 2.5 : 1.9, color: signal.color }, itemStyle: { color: signal.color },
      areaStyle: signals.length === 1 ? { color: signal.color, opacity: 0.075 } : undefined,
      markLine: detail && signal.data.some((p,i,list)=>i>0 && p.version && list[i-1].version && p.version!==list[i-1].version) ? {
        silent: true, symbol: "none", lineStyle: {type:"dashed",color:"#8eabc0"},
        label: {formatter:"版本切换",color:"#a9c9d4"},
        data: signal.data.filter((p,i,list)=>i>0 && p.version && list[i-1].version && p.version!==list[i-1].version).map(p=>({xAxis:p.at})),
      } : undefined,
      data: points[index],
    }));
    return {
      animation: false, color: signals.map(s => s.color),
      grid: fit ? { left: 58, right: 23, top: 26, bottom: zoom ? 52 : 23, outerBoundsMode: "none" }
        : { left: 8, right: 12, top: 16, bottom: zoom ? 42 : 4, outerBoundsMode:"same", outerBoundsContain:"axisLabel" },
      tooltip: { trigger: "axis", confine: true, backgroundColor: "#10252e", borderColor: "#367986", textStyle: {color: "#e0eff4"},
        formatter: (items: unknown) => {
          const rows = (Array.isArray(items) ? items : [items]) as Array<{ seriesName: string; data?:ChartPoint; value: [number, number | null] }>;
          const entries = rows.filter(r => Array.isArray(r.value));
          if (!entries.length) return "";
          return [clockText(entries[0].value[0]), ...entries.map(r => {
            const value = r.value[1];
            if (value == null) return r.seriesName + "　缺测";
            const label = fit ? trendKw(value) + (watts ? "（" + (value * 1000).toFixed(3) + " W）" : "") : powerText(value) + " " + unit;
            return r.seriesName + "　" + label + (r.data?.interpolated ? "（线性插值）" : "");
          })].join("<br/>");
        } },
      xAxis: { type: "time", min: end - (trendMinutes ?? 60) * 60_000, max: end, axisLabel: { color: "#9cb9c5", hideOverlap: true, fontSize: 10, formatter: (v: number) => clockText(v) }, splitNumber: detail ? 7 : 4, axisLine: { onZero: !fit, lineStyle: {color: "#47616c"} }, splitLine: {show:false} },
      yAxis: { type: "value", ...scale, splitNumber: 4, axisLabel: { color: "#a7c4ce", fontSize: 10, hideOverlap: true,
        formatter: fit ? (value: number) => (watts ? value * 1000 : value).toFixed(3) : powerAxisTickText }, splitLine: { lineStyle: { color: "#213e49" } } },
      dataZoom: zoom ? [{type:"inside"}, {type:"slider", height:19, bottom:2, borderColor:"#284650", fillerColor:"rgba(60,190,199,.14)", textStyle:{color:"#bce0e7"}}] : undefined,
      series,
    };
  }, [signals, end, trendMinutes, fit, watts, detail, zoom, points]);
  return <div className="mon-plot-area">{fit && <small className="mon-axis-unit">{watts ? "W" : "kW"}{sourceLabel && " · " + sourceLabel}</small>}
    <EChart option={option} className="mon-plot" ariaLabel={signals.map(s=>s.name).join("、") + "趋势图"} preserveTooltipOnUpdate freezeUpdatesOnHover={detail || !comparisonScale} preserveDataZoomOnUpdate={zoom} onClick={event => {
    const selection=(event as {data?:ChartPoint}).data?.selection;
    if (selection) onSelect?.(selection);
  }} />{hasEstimates && <span className="mon-interpolation-key">◇ 线性插值</span>}{!signals.some(s=>s.data.length) && <span className="mon-empty-plot">所选时段暂无数据</span>}</div>;
}
