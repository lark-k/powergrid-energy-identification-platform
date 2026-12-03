import { useQuery } from "@tanstack/react-query";
import { RestStationAdapter } from "../../services/adapter";
import { apiRequest } from "../../services/http";
import { SYSTEM_CONFIG } from "../../config/system";
import { modelAdapter, type ModelTask } from "../../services/modelAdapter";
import type { TrainingProcessRun } from "../../types/domain";
import { dateText } from "../../utils/format";
import { listTrainingModels } from "./offlineModel";

export const modelTaskLabels: Record<ModelTask, string> = {
  pv_separation: "光伏功率分离", resource_identification: "资源辨识",
};

const modelNames = new Map<string, { zh: string; en: string; resources?: string }>([
  ["LightGBM ARMv7 SDK 1.2.0", { zh: "轻量级梯度提升机", en: "LightGBM ARMv7 SDK 1.2.0", resources: "光伏和能源站" }],
  ["tcn_lstm", { zh: "时序卷积与长短期记忆网络", en: "TCN-LSTM", resources: "光伏、能源站和充电桩" }],
  ["causal_tcn_lstm", { zh: "因果时序卷积与长短期记忆网络", en: "Causal TCN-LSTM" }],
  ["tcn", { zh: "时序卷积网络", en: "Temporal Convolutional Network", resources: "光伏、能源站和充电桩" }],
  ["causal_tcn", { zh: "因果时序卷积网络", en: "Causal Temporal Convolutional Network" }],
  ["small_s4d", { zh: "小型因果对角状态空间模型", en: "Small Causal S4D" }],
  ["岭回归", { zh: "岭回归", en: "Ridge Regression" }],
  ["线性回归", { zh: "线性回归", en: "Linear Regression" }],
]);

export function describeModel(task: ModelTask, modelName?: string, historyMinutes?: number) {
  const name = modelName?.trim() || "";
  const names = modelNames.get(name);
  const hasChineseName = /\p{Script=Han}/u.test(name);
  const input = historyMinutes && historyMinutes > 0 ? `总开关最近 ${historyMinutes} 分钟的量测` : "总开关的分钟量测";
  return {
    chineseName: names?.zh ?? (hasChineseName ? name : null),
    englishName: names?.en ?? (!hasChineseName && name ? name : null),
    purpose: task === "pv_separation"
      ? `根据${input}，估算当前分钟的台区光伏发电功率（kW）。`
      : `根据${input}，辨识${names?.resources ?? "分布式资源"}的运行状态，并给出辨识概率。`,
  };
}

export const liveStations = new RestStationAdapter(SYSTEM_CONFIG.apiBaseUrl);
export function readStation<T>(stationId: string, path: string, signal?: AbortSignal) {
  return apiRequest<T>(SYSTEM_CONFIG.apiBaseUrl, "/api/v1/stations/" + encodeURIComponent(stationId) + "/" + path, { signal });
}
interface ResourceScores {
  status?: string; sample_count?: number; f1?: number; precision?: number; recall?: number;
}
interface Source {
  completion_date?: string;
  completion_time_source?: string;
  archive_kind?: string;
  model_name?: string;
  trained_meter?: string;
  evaluation_scope?: string;
  sdk_validation?: {
    all?: { sample_count?: number; mae_kw?: number; rmse_kw?: number; wape_pct?: number };
    pv?: ResourceScores; energy_station?: ResourceScores; ev?: ResourceScores;
  };
  validation_period?: { start_minute?: string; last_minute?: string };
}
export function archiveSource(run?: TrainingProcessRun): Source {
  try { return JSON.parse(run?.source_record || "{}") || {}; } catch { return {}; }
}
export function completionDate(run?: TrainingProcessRun) {
  const source = archiveSource(run);
  if (source.completion_date && ["user_assigned_date", "supplier_delivery_date"].includes(source.completion_time_source ?? "") && /^\d{4}-\d{2}-\d{2}$/.test(source.completion_date)) {
    return source.completion_date;
  }
  return run?.completed_at && Number.isFinite(Date.parse(run.completed_at)) ? dateText(run.completed_at) : null;
}
export function useModelShelf(stationId: string) {
  const catalog = useQuery({ queryKey: ["model-versions"], queryFn: modelAdapter.list, refetchInterval: 15_000, retry: false });
  const archive = useQuery({ queryKey: ["training-runs", stationId, "platform"], queryFn: ({signal}) => readStation<TrainingProcessRun[]>(stationId, "training-runs", signal), staleTime: 60_000 });
  const stations = useQuery({ queryKey: ["platform-model-stations"], queryFn: () => liveStations.listStations(), staleTime: 60_000 });
  const candidates = useQuery({ queryKey:["training-candidates",stationId], queryFn:({signal}) => listTrainingModels(stationId,signal),staleTime:15_000 });
  const runs = [...(archive.data ?? [])].sort((a,b) => (completionDate(b) ?? "").localeCompare(completionDate(a) ?? "") || a.model_version.localeCompare(b.model_version));
  return { catalog, archive, runs, stations, candidates };
}
export type Pair = { at: string; estimated: number; measured: number };

export interface CandidateEvaluation {
  evaluation_id: string;
  model_version: string;
  target_station: string;
  data_day: string;
  sample_count: number;
  label_source: string;
  mae_kw: number;
  rmse_kw: number;
  r2: number | null;
  completed_at: string;
  completed_by: string;
}
export function evaluateCandidate(stationId: string, version: string, target: string, day: string, signal: AbortSignal) {
  return apiRequest<Pair[]>(SYSTEM_CONFIG.apiBaseUrl, "/api/v1/stations/" + encodeURIComponent(stationId) + "/model-evaluations?" +
    new URLSearchParams({version,target,day}),{method:"POST", signal});
}
