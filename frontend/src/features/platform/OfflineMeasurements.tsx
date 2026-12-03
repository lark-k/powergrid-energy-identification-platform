import { useMemo, useState, type ReactNode } from "react";
import { ArrowsOutSimpleIcon, WaveformIcon } from "@phosphor-icons/react";
import { cxTime, numeric, OfflineDialog, PaginatedTable, Plot } from "./OfflineControls";
import { dailyTimelines, fields, fieldValue, gridForDay, maxGapMinutes, summarizeField, type MeterMinute } from "./offlineModel";
import { displayDevice } from "./offlineHistory";

const categories = ["全部", "功率", "电压与电流", "波动统计", "功率变化", "谐波与不平衡", "事件与趋势"];
const pvOutput = {key:"PvMeasuredKw", label:"光伏实测出力", unit:"kW"};
const statusText = {observed:"正常", "missing-minute":"整分钟未上报", "missing-field":"字段缺失", invalid:"无效读数"};
function categoryOf(key: string) {
  if (key === "A_SCC" || key.startsWith("ImbNg_")) return "谐波与不平衡";
  if (key.startsWith("PhV_") || key.startsWith("A_phs")) return "电压与电流";
  if (key.endsWith("_PSD")) return "波动统计";
  if (/_(MCU|MCD|AAC)$/.test(key)) return "功率变化";
  if (/_(MEC|MTS)$/.test(key)) return "事件与趋势";
  return "功率";
}
interface Props {
  rows: MeterMinute[]; quality:boolean; day:string; source:string; sourceControl:ReactNode;
  fileScope:boolean; interpolate:boolean; onInterpolate:(value:boolean)=>void;
}
export function OfflineMeasurements({rows, quality, day, source, sourceControl, fileScope, interpolate, onInterpolate}: Props) {
  const [category,setCategory] = useState("全部");
  const [selected,setSelected] = useState("TotW_MA");
  const [stamp,setStamp] = useState("");
  const [expanded,setExpanded] = useState(false);
  const [anomalies,setAnomalies] = useState(false);
  const [wholeDay,setWholeDay] = useState(false);
  const [waveDay,setWaveDay] = useState("");
  const days = useMemo(()=>dailyTimelines(rows),[rows]);
  const dates = useMemo(()=>[...days.keys()],[days]);
  const shownDay = days.has(waveDay) ? waveDay : dates[0] ?? day;
  const expected = useMemo(()=>[...days.values()].reduce((sum,d)=>sum+d.slots.length,0),[days]);
  const catalog = useMemo(() => rows.some(r => r.electrical_fields && "PvMeasuredKw" in r.electrical_fields)
    ? [pvOutput, ...fields] : fields, [rows]);
  const grouped = useMemo(() => categories.map(name => ({name, items:name === "全部" ? catalog : catalog.filter(f => categoryOf(f.key) === name)})), [catalog]);
  const items = grouped.find(c => c.name === category)!.items;
  const field = items.find(f=>f.key === selected) ?? items[0];
  const allQuality = useMemo(() => new Map(quality ? items.map(f =>
    [f.key,summarizeField(days.values(),f.key,interpolate)] as const) : []), [quality,items,days,interpolate]);
  const grid = useMemo(()=>gridForDay(days.get(shownDay),field.key,quality && interpolate),[days,shownDay,field.key,quality,interpolate]);
  const idx = grid.findIndex(m => m.at === stamp);
  const index = idx === -1 ? grid.length - 1 : idx;
  const current = grid[index];
  const view = wholeDay ? grid : grid.slice(Math.max(0,index-15),index+16);
  const qualityEntries = useMemo(() => (anomalies ? grid.filter(m => m.status !== "observed") : [...grid]).reverse(), [grid,anomalies]);
  const values = view.flatMap(m=>m.raw == null ? [] : [m.raw]);
  const chooseCategory = (name:string) => {
    setCategory(name);
    setSelected(grouped.find(c=>c.name===name)!.items[0].key);
  };
  const timeControl = <label>采集时刻 <select value={current?.at ?? ""} onChange={e=>setStamp(e.target.value)}>
    {!grid.length && <option value="">无读数</option>}
    {grid.map(m=><option key={m.at} value={m.at}>{cxTime(m.at)}{!m.reading ? " · 未上报" : ""}</option>)}
  </select></label>;
  const dayControl = fileScope && <label>波形日期 <select value={shownDay} onChange={e=>{setWaveDay(e.target.value);setStamp("");}}>
    {dates.map(d=><option key={d}>{d}</option>)}
  </select></label>;
  const rangeControl = <select className="oft-range" aria-label="波形时间范围" value={wholeDay ? "day" : "window"}
    onChange={e=>setWholeDay(e.target.value === "day")}><option value="window">局部分钟</option><option value="day">当日波形</option></select>;
  const plot = () => <Plot unit={field.unit} labels={view.map(m=>cxTime(m.at))} selected={current && cxTime(current.at)}
    lines={quality ? [{name:"原始值", color:"#edbc73",values:view.map(m=>m.raw)}, {name:"校验后",color:"#57ded8",values:view.map(m=>m.value)}]
      : [{name:"原始值",color:"#55dfdf",values:view.map(m=>m.raw)}]}
    onSelect={i=>{if(view[i])setStamp(view[i].at);}}/>;
  const heading = quality ? "质量校验" : "原始数据";
  const plotTitle = quality ? "校验前后波形" : "原始波形";
  const cols = quality ? ["采集数据项","有效分钟","未上报","字段缺失","无效","已插值"] : ["采集数据项","采集值","单位","原始字段","采集时间","数据对象"];
  return <div className="oft-stage oft-measurements">
    <div className="oft-toolbar">{sourceControl}{dayControl}{timeControl}
      {quality && <label>缺失处理 <select value={String(interpolate)} onChange={e=>onInterpolate(e.target.value==="true")}>
        <option value="true">短缺口插值（≤{maxGapMinutes} 分钟）</option><option value="false">保留缺测</option>
      </select></label>}
      <span className="oft-toolbar-meta" title={fileScope ? "按测点汇总文件内各采集日首末读数之间的分钟" : undefined}>
        {fileScope ? "全文件 · "+dates.length+" 个采集日" : day} · {rows.length.toLocaleString()} 个实测分钟{quality && " / 应有 "+expected.toLocaleString()}</span>
    </div>
    <div className="oft-measure-grid">
      <div className="oft-field-list">
        <div className="oft-categories" aria-label="采集数据项分类">{grouped.map(c=><button key={c.name}
          aria-pressed={category === c.name} onClick={()=>chooseCategory(c.name)}>
          {c.name}<small>{c.items.length}</small></button>)}</div>
        <PaginatedTable key={category} className={quality?"oft-quality-list":"oft-raw-list"} title={heading}
          side={<><span className="oft-category-count">{category} · {items.length} 项</span>
            <label className="oft-category-select">数据项分类 <select aria-label="数据项分类" value={category} onChange={e=>chooseCategory(e.target.value)}>
              {grouped.map(c=><option key={c.name} value={c.name}>{c.name} · {c.items.length}</option>)}
            </select></label></>} columns={cols} rows={rows.length ? items : []}
          empty="当前测点没有可校验的采集记录" renderRow={f=>{
            const counts = allQuality.get(f.key);
            return <tr key={f.key} className={field.key===f.key?"is-chosen":""} onClick={()=>setSelected(f.key)}>
              <td><button type="button" className="oft-row-pick" aria-pressed={field.key===f.key} title={f.label+" · 查看波形"}>{f.label}</button>
                <small className="oft-mobile-field-note">{quality && counts
                  ? "有效 "+counts.observed+" · 未报 "+counts["missing-minute"]+" · 缺失 "+counts["missing-field"]+" · 无效 "+counts.invalid+" · 插值 "+counts.filled : f.key}</small></td>
              {quality && counts ? <><td className="oft-number">{counts.observed}</td><td>{counts["missing-minute"]}</td>
                <td>{counts["missing-field"]}</td><td>{counts.invalid}</td><td>{counts.filled}</td></> :
                <><td className="oft-number">{numeric(current?.reading ? fieldValue(current.reading,f.key) : null,f.unit)}</td>
                  <td>{f.unit}</td><td className="oft-code">{f.key}</td><td>{shownDay} {current ? cxTime(current.at) : "—"}</td><td>{displayDevice(source)}</td></>}
            </tr>;
          }}/>
      </div>
      <section className="oft-panel oft-preview">
        <div className="oft-heading"><h2><WaveformIcon/>{plotTitle}</h2>
          <div>{rangeControl}<button className="oft-icon" aria-label="展开波形" title="展开波形" onClick={()=>setExpanded(true)}><ArrowsOutSimpleIcon/></button></div>
        </div>
        <div className="oft-readout"><span>{field.label}</span><strong>{numeric(quality ? current?.value : current?.raw,field.unit)} <small>{field.unit}</small></strong>
          <small>{displayDevice(source)} · {fileScope && shownDay+" "}{current ? cxTime(current.at) : "—"}</small></div>
        {plot()}
        <div className="oft-wave-foot"><span>{view.length ? cxTime(view[0].at)+" — "+cxTime(view[view.length-1].at) : "暂无观测"}</span>
          {values.length > 0 && <span>原始范围　{numeric(Math.min(...values),field.unit)} ~ {numeric(Math.max(...values),field.unit)} {field.unit}</span>}</div>
      </section>
    </div>
    {expanded && <OfflineDialog title={field.label+" · "+plotTitle} onClose={()=>setExpanded(false)}>
      <div className="oft-toolbar"><span>{fileScope ? displayDevice(source) : day+" · "+displayDevice(source)} · {field.key} ({field.unit})</span>{dayControl}{timeControl}{rangeControl}
        {quality && <label><input type="checkbox" checked={anomalies} onChange={e=>setAnomalies(e.target.checked)}/>仅看异常</label>}
      </div>{plot()}
      {quality && <PaginatedTable key={String(anomalies)} className="oft-minute-detail" title="分钟校验明细"
        columns={["采集时间","原始值","质量类型","处理方式","校验后值","插值依据"]} rows={qualityEntries} empty="该采集数据项未发现异常"
        renderRow={m=><tr key={m.at} className={m.at===current?.at?"is-chosen":""} onClick={()=>setStamp(m.at)}>
          <td><button className="oft-row-pick" onClick={()=>setStamp(m.at)}>{cxTime(m.at)}</button>
            <small className="oft-mobile-field-note">{statusText[m.status]} · {m.fill?"插值 "+cxTime(m.fill.left)+"、"+cxTime(m.fill.right):m.status==="observed"?"保留":m.status==="invalid"?"剔除":"保留缺测"}</small></td>
          <td>{numeric(m.raw,field.unit)}</td><td>{statusText[m.status]}</td><td>{m.fill?"线性插值":m.status==="observed"?"保留":m.status==="invalid"?"剔除":"保留缺测"}</td>
          <td className="oft-number">{numeric(m.value,field.unit)}</td><td>{m.fill?cxTime(m.fill.left)+"、"+cxTime(m.fill.right):"—"}</td>
        </tr>}/>}
    </OfflineDialog>}
  </div>;
}
