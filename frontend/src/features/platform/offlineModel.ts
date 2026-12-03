import { SYSTEM_CONFIG } from "../../config/system";
import { apiRequest } from "../../services/http";
import type { MainSwitchMinutePoint } from "../../types/domain";
import channels from "./offlineFields.json";

export const fields = channels;
const MINUTE = 60_000;
const fieldNames: Record<string, keyof MainSwitchMinutePoint> = {
  TotW_MA: "active_power_kw", PhW_phsA_MA: "phase_a_power_kw", PhW_phsB_MA: "phase_b_power_kw",
  PhW_phsC_MA: "phase_c_power_kw", TotVar_MA: "reactive_power_kvar", TotPF_AA: "pf",
};
export type MeterMinute = Pick<MainSwitchMinutePoint, "station_id" | "event_time" | "quality_flag"> & Partial<MainSwitchMinutePoint> & {
  electrical_fields?: Record<string, number | null>; field_validity?: Record<string, boolean>;
  meter_role?: "pv" | "main_switch";
};
export interface MeasuredPv { event_time: string; period_end: string; arrival_time: string; node_id: string; pv_value: number; quality_flag: string;
  electrical_fields?: Record<string, number>; measurement_time?: string; frame_time?: string }
export interface Batch { rows: MeterMinute[]; feedback: MeasuredPv[] }
export interface GapFill { at:string; left:string; right:string; value:number }
export interface Sample { at: string; start: string; x: number[]; y: number | null; source: string; fills?:GapFill[] }
export const featureNames = ["总有功", "窗口均值", "前一分钟有功", "窗口标准差"];
export function dayBounds(day: string) {
  const start = new Date(day + "T00:00:00+08:00").getTime();
  return { from: new Date(start).toISOString(), to: new Date(start + 1440 * MINUTE).toISOString() };
}
export function fieldValue(row: MeterMinute, key: string): number | null {
  const v = row.electrical_fields && Object.hasOwn(row.electrical_fields,key) ? row.electrical_fields[key] : row[fieldNames[key]];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}
function legacyValue(row: MeterMinute, key:string) {
  const v = row.electrical_fields?.[key] ?? row[fieldNames[key]];
  return typeof v==="number" && Number.isFinite(v) ? v : null;
}
export function invalidField(row: MeterMinute, key: string, value: number | null) {
  if (value === null) return false;
  if (row.quality_flag === "missing" || row.field_validity?.[key] === false) return true;
  if (row.quality_flag === "warning" && row.field_validity?.[key] !== true) return true;
  if (key.startsWith("PhV_")) return value < 100 || value > 300;
  if (key.startsWith("A_phs")) return value < 0 || value > 480;
  return false;
}
export function cleanField(rows: MeterMinute[], key: string, interpolate: boolean) {
  const valid = rows.map(row => {
    const raw = legacyValue(row, key);
    return invalidField(row, key, raw) ? null : raw;
  });
  return valid.map((v, i) => {
    if (v !== null || !interpolate || !i || i >= rows.length - 1 || legacyValue(rows[i],key) !== null) return v;
    const before = valid[i - 1], after = valid[i + 1];
    const at = Date.parse(rows[i].event_time);
    if (before === null || after === null || rows[i - 1].source_id !== rows[i].source_id || rows[i + 1].source_id !== rows[i].source_id
      || at - Date.parse(rows[i - 1].event_time) !== MINUTE || Date.parse(rows[i + 1].event_time) - at !== MINUTE) return null;
    return (before + after) / 2;
  });
}
export function sourceLabels(feedback: MeasuredPv[]) {
  return [...new Set(feedback.map(f => f.node_id))].sort();
}
function measuredLabels(feedback:MeasuredPv[],source:string) {
  const labels = new Map<number, number | null>();
  for (const p of feedback) {
    if (p.node_id !== source || Date.parse(p.period_end) - Date.parse(p.event_time) !== MINUTE) continue;
    labels.set(Date.parse(p.event_time), p.quality_flag === "good" && Number.isFinite(p.pv_value) ? p.pv_value : null);
  }
  return labels;
}
function legacySamples(rows:MeterMinute[], minutes:number, interpolate:boolean):Sample[] {
  const totals = cleanField(rows, "TotW_MA", interpolate);
  const out: Sample[] = [];
  let runLength = 0;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const t = Date.parse(r.event_time);
    if (!i || r.source_id !== rows[i-1].source_id || t - Date.parse(rows[i-1].event_time) !== MINUTE) runLength = 0;
    runLength = totals[i] === null ? 0 : runLength + 1;
    // Interpolation of a historical input may use the next observed minute only
    // when it is already inside this sample's window. Never anticipate an endpoint.
    if (runLength < minutes || legacyValue(r, "TotW_MA") === null) continue;
    const values = totals.slice(i + 1 - minutes, i + 1) as number[];
    const avg = values.reduce((sum, v) => sum + v, 0) / minutes;
    const std = Math.sqrt(values.reduce((sum, v) => sum + (v - avg) ** 2, 0) / minutes);
    out.push({ at:r.event_time, start:rows[i + 1 - minutes].event_time, x:[values[minutes-1], avg, values[minutes-2], std],
      y: null, source: r.source_id ?? "" });
  }
  return out;
}

export interface QualityMinute {
  at:string; reading:MeterMinute|null; raw:number|null; value:number|null; fill?:GapFill;
  status:"observed"|"missing-minute"|"missing-field"|"invalid";
}
export const maxGapMinutes=3;

export const acquisitionDay = (at:string) => new Date(Date.parse(at)+8*3600_000).toISOString().slice(0,10);
export interface MinuteTimeline { first:number; slots:(MeterMinute | undefined)[] }

function timeline(rows:MeterMinute[]): MinuteTimeline {
  if (!rows.length) return {first:0, slots:[]};
  const timed = rows.map(row=>Date.parse(row.event_time));
  const first = Math.min(...timed), last = Math.max(...timed);
  const slots = new Array<MeterMinute | undefined>(Math.floor((last-first)/MINUTE)+1);
  rows.forEach((row,i)=>{ slots[Math.floor((timed[i]-first)/MINUTE)]=row; });
  return {first,slots};
}

export function dailyTimelines(rows:MeterMinute[]) {
  const days = new Map<string,MeterMinute[]>();
  for (const row of rows) {
    const day = acquisitionDay(row.event_time);
    const group = days.get(day);
    if (group) group.push(row); else days.set(day,[row]);
  }
  return new Map([...days.keys()].sort().map(day=>[day,timeline(days.get(day)!)]));
}

function readingStatus(row:MeterMinute | undefined, key:string, value:number | null): QualityMinute["status"] {
  if (!row) return "missing-minute";
  if (row.meter_role && row.field_validity?.[key]===false) return "invalid";
  return value===null ? "missing-field" : invalidField(row,key,value) ? "invalid" : "observed";
}

export function summarizeField(days:Iterable<MinuteTimeline>, field:string, interpolate:boolean) {
  const counts = {observed:0, "missing-minute":0, "missing-field":0, invalid:0, filled:0};
  for (const {slots} of days) {
    let left=-1;
    for (let i=0; i<slots.length; i++) {
      const row=slots[i];
      const status=readingStatus(row,field,row ? fieldValue(row,field) : null);
      counts[status]++;
      if (status==="invalid") left=-1;
      if (status==="observed") {
        const gap=i-left-1;
        if (interpolate && left>=0 && gap<=maxGapMinutes) counts.filled+=gap;
        left=i;
      }
    }
  }
  return counts;
}

export function gridForDay(day:MinuteTimeline | undefined, field:string, interpolate:boolean):QualityMinute[] {
  const grid:QualityMinute[]=[];
  if (!day) return grid;
  for(let i=0;i<day.slots.length;i++){
    const reading=day.slots[i];
    const raw=reading?fieldValue(reading,field):null;
    const status=readingStatus(reading,field,raw);
    grid.push({at:reading?.event_time??new Date(day.first+i*MINUTE).toISOString(),reading:reading??null,raw,status,value:status==="observed"?raw:null});
  }
  if(!interpolate)return grid;
  let left=-1;
  for(let i=0;i<grid.length;i++){
    if(grid[i].status==="invalid"){left=-1;continue;}
    if(grid[i].status!=="observed")continue;
    const gap=i-left-1;
    if(left>=0 && gap>0 && gap<=maxGapMinutes){
      const from=grid[left],to=grid[i];
      for(let k=1;k<=gap;k++){
        const missing=grid[left+k];
        const value=from.raw!+(to.raw!-from.raw!)*k/(gap+1);
        missing.value=value;
        missing.fill={at:missing.at,left:from.at,right:to.at,value};
      }
    }
    left=i;
  }
  return grid;
}

export function minuteGrid(rows:MeterMinute[],field:string,interpolate:boolean) {
  return gridForDay(timeline(rows),field,interpolate);
}

export function buildTrainingSamples(batch:Batch,source:string,minutes:number,interpolate=false):Sample[] {
  const labels=measuredLabels(batch.feedback,source);
  const groups=new Map<string,MeterMinute[]>();
  for(const row of batch.rows){
    const day=acquisitionDay(row.event_time);
    const key=JSON.stringify([row.station_id,row.source_id,day]);
    const group=groups.get(key);
    if(group)group.push(row);else groups.set(key,[row]);
  }
  const samples:Sample[]=[];
  for (const rows of groups.values()){
    const grid=minuteGrid(rows,"TotW_MA",interpolate);
    let consecutive=0;
    for(let i=0;i<grid.length;i++){
      const end=grid[i];
      consecutive=end.value===null?0:consecutive+1;
      // The endpoint must be observed. Every fill used here has its right
      // anchor at this endpoint or earlier, even for historical replay.
      if(consecutive<minutes || end.status!=="observed")continue;
      const window=grid.slice(i+1-minutes,i+1);
      const mean=window.reduce((sum,m)=>sum+m.value!,0)/minutes;
      const std=Math.sqrt(window.reduce((sum,m)=>sum+(m.value!-mean)**2,0)/minutes);
      samples.push({at:end.at,start:window[0].at,x:[end.raw!,mean,window[minutes-2].value!,std],
        y:labels.get(Date.parse(end.at))??null,source:end.reading!.source_id??"",fills:window.flatMap(m=>m.fill?[m.fill]:[])});
    }
  }
  return samples.sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
}

export interface LocalModel {
  schema: 1 | 2; model_version: string; station_id: string; algorithm: string; created_at: string; from: string; to: string;
  sample_count: number; window_minutes: number; loss: number[]; source_id: string; label_source: string; elapsed_ms: number;
  features: string[]; means: number[]; scales: number[]; weights: number[]; bias: number; interpolate: boolean;
  main_import_id?: string; label_import_id?: string;
}
function validModel(value: unknown): value is LocalModel {
  if (!value || typeof value !== "object") return false;
  const m = value as LocalModel;
  return (m.schema === 1 || m.schema===2) && typeof m.model_version === "string" && Number.isFinite(Date.parse(m.created_at))
    && Number.isFinite(Date.parse(m.from)) && Number.isFinite(Date.parse(m.to)) && typeof m.algorithm === "string"
    && Number.isInteger(m.window_minutes) && m.window_minutes >= 2 && m.window_minutes <= 60
    && [m.weights, m.means, m.scales].every(a => Array.isArray(a) && a.length === featureNames.length && a.every(Number.isFinite))
    && m.scales.every(s => s > 0) && Number.isFinite(m.bias) && Array.isArray(m.loss) && m.loss.length > 0 && m.loss.every(Number.isFinite);
}
function modelPath(stationId:string) {
  return "/api/v1/stations/" + encodeURIComponent(stationId) + "/training-candidates";
}
export async function listTrainingModels(stationId: string, signal?:AbortSignal): Promise<LocalModel[]> {
  const models = await apiRequest<unknown[]>(SYSTEM_CONFIG.apiBaseUrl, modelPath(stationId), {signal});
  if (!models.every((model):model is LocalModel=>validModel(model) && model.station_id===stationId)) {
    throw new Error("台区候选模型档案包含无法识别的版本。");
  }
  return models;
}
export function archiveTrainingModel(model:LocalModel, signal?:AbortSignal) {
  return apiRequest<LocalModel>(SYSTEM_CONFIG.apiBaseUrl, modelPath(model.station_id), {
    method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(model), signal,
  });
}
export function deleteTrainingModel(stationId: string, version: string) {
  return apiRequest<void>(SYSTEM_CONFIG.apiBaseUrl, modelPath(stationId) + "/" + encodeURIComponent(version), {method:"DELETE"});
}
export function exportLocalModel(model: LocalModel) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(model, null, 2)], {type:"application/json"}));
  const link = document.createElement("a");
  link.href = url;
  link.download = model.model_version + ".json";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}
function predict(model: LocalModel, x: number[]) {
  return Math.max(0, model.weights.reduce((sum, w, j) => sum + w * ((x[j] - model.means[j]) / model.scales[j]), model.bias));
}
export function predictLocalSeries(model:LocalModel, rows:MeterMinute[]) {
  const scoped=rows.filter(r=>r.station_id===model.station_id);
  const samples=model.schema===1?legacySamples(scoped,model.window_minutes,model.interpolate):
    buildTrainingSamples({rows:scoped,feedback:[]}, "", model.window_minutes, model.interpolate);
  return samples
    .filter(sample => sample.source === model.source_id)
    .map(sample => ({at:sample.at,estimated:predict(model,sample.x)}));
}
export interface TrainingProgress { epoch:number; loss:number[]; firstWeights:number[]; elapsed:number }
export async function trainLocalModel(samples:Sample[], station:string, labelSource:string, minutes:number, algorithm:string,
  iterations:number, interpolate:boolean, signal:AbortSignal, onProgress:(p:TrainingProgress)=>void):Promise<LocalModel> {
  const examples = samples.filter(s => s.y !== null);
  if (examples.length < 12) throw new Error("至少需要 12 个连续窗口与光伏实测标签配对，请更换日期或缩短窗口。");
  if (new Set(examples.map(s => s.source)).size !== 1) throw new Error("请选择同一个总开测点的数据。");
  const n = examples.length;
  const means = featureNames.map((_, j) => examples.reduce((sum, s) => sum + s.x[j], 0) / n);
  const scales = means.map((mean,j) => Math.sqrt(examples.reduce((sum,s) => sum + (s.x[j]-mean)**2,0)/n) || 1);
  const normalized = examples.map(s => s.x.map((x,j) => (x-means[j])/scales[j]));
  const weights = means.map(()=>0);
  // Centered features leave the intercept equal to the observed target mean.
  const bias = examples.reduce((sum,s) => sum + s.y!,0)/n;
  const penalties = algorithm === "岭回归" ? 0.01 : 0;
  const start = performance.now();
  const loss:number[] = [];
  const firstWeights:number[] = [];
  for (let epoch=1; epoch<=iterations; epoch++) {
    if (signal.aborted) throw new DOMException("训练已取消","AbortError");
    const grad = weights.map(()=>0);
    let mae=0;
    normalized.forEach((x,i) => {
      const estimate = weights.reduce((acc,w,j)=>acc+w*x[j],bias);
      const residual = estimate-examples[i].y!;
      mae += Math.abs(Math.max(0,estimate)-examples[i].y!);
      weights.forEach((_,j)=>{grad[j]+=residual*x[j];});
    });
    loss.push(mae/n);
    firstWeights.push(weights[0]);
    if (epoch < iterations) weights.forEach((w,j)=>{weights[j]-=0.08*(grad[j]/n+penalties*w);});
    if (epoch % 5 === 0 || epoch === iterations) {
      onProgress({epoch,loss:loss.slice(),firstWeights:firstWeights.slice(),elapsed:performance.now()-start});
      await new Promise(resolve => setTimeout(resolve,0));
    }
  }
  if (signal.aborted) throw new DOMException("训练已取消","AbortError");
  const created = new Date();
  const firstInput = Math.min(Date.parse(examples[0].start),...(examples[0].fills??[]).map(fill=>Date.parse(fill.left)));
  const model:LocalModel = {schema:2,model_version:"PV-" + created.getTime().toString(36) + "-" + Math.random().toString(36).slice(2,7),
    station_id:station,algorithm,created_at:created.toISOString(),from:new Date(firstInput).toISOString(),
    to:new Date(Date.parse(examples[n-1].at)+MINUTE).toISOString(),sample_count:n,window_minutes:minutes,
    loss,source_id:examples[0].source,label_source:labelSource,elapsed_ms:performance.now()-start,features:featureNames,means,scales,weights,bias,interpolate};
  if (!validModel(model)) throw new Error("输入数据超出数值范围，无法保存有效模型。");
  return model;
}

