import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { XIcon } from "@phosphor-icons/react";
import type { EChartsOption } from "echarts";
import { EChart } from "../../components/charts/EChart";
import "./offlineTraining.css";

const clock = new Intl.DateTimeFormat("zh-CN",{timeZone:"Asia/Shanghai",hourCycle:"h23",hour:"2-digit",minute:"2-digit"});
export const cxTime = (at:string) => at ? clock.format(new Date(at)) : "—";
export const numeric = (v:number|null|undefined,unit="kW") => v == null || !Number.isFinite(v) ? "缺测" : v.toFixed(unit.startsWith("kW") ? (v !== 0 && Math.abs(v)<.01?4:3) : 2);
export function Block({title,side,children}:{title:string;side?:ReactNode;children:ReactNode}) {
  return <section className="oft-panel"><div className="oft-heading"><h2>{title}</h2>{side && <span>{side}</span>}</div>{children}</section>;
}
export function Pages({page,total,size,onPage}:{page:number;total:number;size:number;onPage:(v:number)=>void}) {
  const last = Math.max(0,Math.ceil(total/size)-1);
  return <div className="oft-pages"><span>共 {total.toLocaleString()} 条</span><button aria-label="上一页" disabled={page<=0} onClick={()=>onPage(page-1)}>‹</button><span>{page+1} / {last+1}</span><button aria-label="下一页" disabled={page>=last} onClick={()=>onPage(page+1)}>›</button></div>;
}

interface TableProps<T> {
  title: string; columns: string[]; rows: readonly T[]; renderRow: (row: T) => ReactNode;
  empty: string; side?: ReactNode; className?: string;
}
export function PaginatedTable<T>({title, columns, rows, renderRow, empty, side, className=""}: TableProps<T>) {
  const body = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(6);
  const [page, setPage] = useState(0);
  useLayoutEffect(() => {
    const element = body.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    let lastWidth = 0, lastMinimum = 0, rowHeight = 0;
    const resize = () => {
      const minimum = parseFloat(getComputedStyle(element).getPropertyValue("--oft-row-height")) || 34;
      if (element.clientWidth !== lastWidth || minimum !== lastMinimum) {
        lastWidth = element.clientWidth;
        lastMinimum = minimum;
        rowHeight = minimum;
      }
      // A wrapped version or source ID can make its row taller than the CSS minimum.
      for (const row of element.querySelectorAll("tbody tr")) rowHeight = Math.max(rowHeight, row.getBoundingClientRect().height);
      const headerHeight = element.querySelector("thead")?.getBoundingClientRect().height ?? minimum;
      setSize(Math.max(1, Math.floor((element.clientHeight - headerHeight - 1) / rowHeight)));
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    const table = element.querySelector("table");
    if (table) observer.observe(table);
    return () => observer.disconnect();
  }, []);
  const current = Math.min(page, Math.max(0, Math.ceil(rows.length / size) - 1));
  return <section className={"oft-panel oft-table-panel " + className}>
    <div className="oft-heading"><h2>{title}</h2>{side}</div>
    <div className="oft-table-body" ref={body}><table>
      <thead><tr>{columns.map(column => <th key={column} scope="col">{column}</th>)}</tr></thead>
      <tbody>{rows.slice(current * size, (current+1) * size).map(renderRow)}</tbody>
    </table>{!rows.length && <p className="oft-empty">{empty}</p>}</div>
    <Pages page={current} size={size} total={rows.length} onPage={setPage}/>
  </section>;
}

export function OfflineDialog({title, onClose, children}: {title:string; onClose:()=>void; children:ReactNode}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return <dialog className="oft-dialog" ref={ref} aria-label={title}
    onCancel={e => { e.preventDefault(); onClose(); }} onClick={e => { if (e.target === ref.current) onClose(); }}>
    <div className="oft-dialog-inner"><div className="oft-heading"><h2>{title}</h2>
      <button className="oft-icon" aria-label="关闭弹窗" onClick={onClose}><XIcon/></button>
    </div>{children}</div>
  </dialog>;
}
export function Plot({labels,lines,unit,selected,onSelect,showEmptyAxes=false}:{labels:string[];lines:{name:string;values:(number|null)[];color:string}[];unit:string;selected?:string;onSelect?:(index:number)=>void;showEmptyAxes?:boolean}) {
  const option=useMemo<EChartsOption>(()=>({
    animation:false, textStyle:{color:"#c4dce8"},grid:{left:55,right:18,top:39,bottom:25},tooltip:{trigger:"axis",confine:true},
    legend:{top:0,right:10,textStyle:{color:"#c4dce8"}},xAxis:{type:"category",data:labels,boundaryGap:false,axisLabel:{color:"#a3c3d2",hideOverlap:true}},
    yAxis:{type:"value",scale:true,name:unit,axisLabel:{color:"#a3c3d2",hideOverlap:true},splitLine:{lineStyle:{color:"#213f4c"}}},
    series:lines.map((line,i)=>({type:"line",name:line.name,data:line.values,showSymbol:labels.length<50,symbolSize:5,connectNulls:false,
      itemStyle:{color:line.color},lineStyle:{width:2,color:line.color,type:i===0 && lines.length>1?"dashed":"solid"},
      markLine:i===0 && selected?{symbol:"none",label:{show:false},data:[{xAxis:selected}],lineStyle:{color:"#ade8ee"}}:undefined})),
    media:[{query:{maxHeight:155},option:{grid:{top:25,bottom:19,left:47,right:12},legend:{textStyle:{fontSize:10}},
      yAxis:{splitNumber:2, nameGap:8,axisLabel:{fontSize:10}},xAxis:{axisLabel:{fontSize:10}}}}],
  }),[labels,lines,unit,selected]);
  if (!showEmptyAxes && !lines.some(l=>l.values.some(v=>v!==null))) return <div className="oft-empty">当前范围没有可绘制的观测值</div>;
  return <EChart className="oft-chart" option={option} ariaLabel={lines.map(x=>x.name).join("、")+"曲线"} onClick={ev=>{
    const index=(ev as {dataIndex?:number}).dataIndex;
    if (index!==undefined) onSelect?.(index);
  }}/>;
}

