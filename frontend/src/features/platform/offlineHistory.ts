import { SYSTEM_CONFIG } from "../../config/system";
import { apiRequest } from "../../services/http";
import { dayBounds, type Batch, type MeasuredPv, type MeterMinute } from "./offlineModel";

interface PvDirectionInfo {
  pv_direction?: -1 | 0 | 1 | null;
  direction_source?: "configured" | "history" | "profile" | "pending" | "manual" | null;
}
interface FileDay extends PvDirectionInfo {
  import_id: string; data_day: string; source_id: string; meter_role: "main_switch" | "pv";
  file_name: string; minute_count: number;
}
export type MeterRole = FileDay["meter_role"];
export interface HistoryFile extends PvDirectionInfo {
  import_id: string; file_name: string; source_id: string; meter_role: MeterRole; days: string[];
}
export interface Catalog { collection_dates: string[]; files: HistoryFile[] }
export interface ImportReceipt extends PvDirectionInfo {
  import_id: string; data_day: string; source_id: string; meter_role: "main_switch" | "pv";
  accepted_rows: number; minute_count?: number; device_history?: boolean;
}
export interface WorkspaceBatch extends Batch {
  inspection: MeterMinute[]; main_import_id?: string; label_import_id?: string;
}
export interface ImportedMinute extends MeterMinute { pv_kw?: number | null }

export const displayDevice = (source: string) => source.replace(/^mqtt:/, "") || "未记录";
export const roleName = (role: string) => role === "pv" ? "光伏" : "总开";
const stationPath = (station: string) => "/api/v1/stations/" + encodeURIComponent(station);

export async function loadCatalog(station: string, signal?: AbortSignal): Promise<Catalog> {
  const catalog = await apiRequest<{collection_dates:string[]; files:FileDay[]}>(SYSTEM_CONFIG.apiBaseUrl, stationPath(station) + "/training-imports", {signal});
  const files = new Map<string, HistoryFile>();
  for (const entry of catalog.files) {
    let file = files.get(entry.import_id);
    if (!file) {
      file = {import_id:entry.import_id, file_name:entry.file_name, source_id:entry.source_id, meter_role:entry.meter_role,
        pv_direction:entry.pv_direction, direction_source:entry.direction_source, days:[]};
      files.set(entry.import_id, file);
    }
    if (!file.days.includes(entry.data_day)) file.days.push(entry.data_day);
  }
  for (const file of files.values()) file.days.sort();
  return {collection_dates:catalog.collection_dates, files:[...files.values()]};
}
export function uploadHistory(station: string, file: File, role: string, signal: AbortSignal, pairRole?: MeterRole) {
  const form = new FormData();
  const type = file.name.toLowerCase().endsWith(".json") ? "application/json" : "text/csv";
  form.set("file", new Blob([file], {type}), file.name);
  form.set("station_id", station);
  form.set("data_type", "offline_training");
  form.set("device_role", role);
  if (pairRole) form.set("pair_role", pairRole);
  return apiRequest<ImportReceipt>(SYSTEM_CONFIG.apiBaseUrl, "/api/v1/imports", {method:"POST", body:form, signal});
}
export function confirmPvDirection(station:string, file:string, direction:-1|1) {
  return apiRequest<void>(SYSTEM_CONFIG.apiBaseUrl, stationPath(station)+"/training-imports/"+encodeURIComponent(file)+"/pv-direction",
    {method:"PUT", headers:{"Content-Type":"application/json"}, body:JSON.stringify({direction})});
}
export async function loadFileMinutes(station: string, file: HistoryFile, signal: AbortSignal): Promise<ImportedMinute[]> {
  const path = stationPath(station) + "/training-imports/" + encodeURIComponent(file.import_id) + "/minutes?day=";
  const all: ImportedMinute[] = [];
  for (let i=0; i<file.days.length; i+=3) {
    signal.throwIfAborted();
    const parts = await Promise.all(file.days.slice(i,i+3).map(day=>apiRequest<ImportedMinute[]>(SYSTEM_CONFIG.apiBaseUrl, path+day, {signal})));
    for (const part of parts) for (const row of part) all.push(row);
  }
  return all;
}
export function importedBatch(primary: HistoryFile, primaryRows: ImportedMinute[], partner?: HistoryFile, partnerRows: ImportedMinute[] = []): WorkspaceBatch {
  const isMain = primary.meter_role === "main_switch";
  const rows = isMain ? primaryRows : partnerRows;
  const pvRows = isMain ? partnerRows : primaryRows;
  const feedback: MeasuredPv[] = pvRows.flatMap(r=>r.pv_kw == null ? [] : [{
    event_time:r.event_time, period_end:new Date(Date.parse(r.event_time)+60_000).toISOString(),
    arrival_time:r.frame_time ?? r.measurement_time ?? r.event_time, node_id:r.source_id!, pv_value:r.pv_kw, quality_flag:r.quality_flag,
  }]);
  const inspection = [...rows, ...pvRows.map(r=>({...r, electrical_fields:{...r.electrical_fields, PvMeasuredKw:r.pv_kw ?? null}}))];
  return {rows, feedback, inspection, main_import_id:isMain ? primary.import_id : partner?.import_id,
    label_import_id:isMain ? partner?.import_id : primary.import_id};
}
export async function loadStationBatch(station: string, day: string, signal: AbortSignal): Promise<WorkspaceBatch> {
  const path = stationPath(station);
  const range = "?" + new URLSearchParams(dayBounds(day));
  const [rows, measured] = await Promise.all([
    apiRequest<MeterMinute[]>(SYSTEM_CONFIG.apiBaseUrl, path + "/electrical-minutes" + range, {signal}),
    apiRequest<MeasuredPv[]>(SYSTEM_CONFIG.apiBaseUrl, path + "/measured-pv-minutes" + range, {signal}),
  ]);
  // The feedback API returns revisions in arrival order. Inspect the latest actual one-minute observation.
  const livePv = new Map<string, MeterMinute>();
  for (const point of measured) {
    if (Date.parse(point.period_end) - Date.parse(point.event_time) !== 60_000) continue;
    livePv.set(point.node_id + "/" + point.event_time, {
      station_id:station, source_id:point.node_id, event_time:point.event_time, quality_flag:point.quality_flag as MeterMinute["quality_flag"],
      measurement_time:point.measurement_time, frame_time:point.frame_time, meter_role:"pv",
      electrical_fields:{...point.electrical_fields, PvMeasuredKw:point.pv_value},
    });
  }
  return {rows, feedback:measured, inspection:[...rows,...livePv.values()]};
}
