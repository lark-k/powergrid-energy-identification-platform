import type { TrainingProcessRun } from "../../types/domain";
import { percentText } from "../../utils/format";

export interface BoostingCurve {
  unit: string;
  train: number[];
  validation: number[];
}

const curveNames: Record<string, string> = {
  "pv_separation.mae_kw": "分离 · 全时段 MAE",
  "pv_separation.generating_mae_kw": "分离 · 发电时段 MAE",
  "direct.weighted_mae_kw": "直接回归 · 加权 MAE",
  "residual.weighted_mse_kw2": "残差回归 · 加权 MSE",
};
const recognitionNames: Record<string, string> = {
  log_loss: "对数损失", accuracy: "准确率", f1: "F1", roc_auc: "ROC-AUC", average_precision: "AP",
};

export function boostingCurveName(key: string) {
  const [task, metric] = key.split(".");
  return curveNames[key] ?? `${task === "pv_recognition" ? "光伏辨识" : "能源站辨识"} · ${recognitionNames[metric]}`;
}

type PairCounts = { pv_minutes: number; energy_station_minutes: number };

export function trainingSampleText(run: TrainingProcessRun, source: Record<string, unknown>) {
  const periods = source.train_periods as PairCounts[] | undefined;
  if (Array.isArray(periods) && run.model_task === "resource_identification") {
    const pv = periods.reduce((total, period) => total + period.pv_minutes, 0);
    const ess = periods.reduce((total, period) => total + period.energy_station_minutes, 0);
    return `光伏 ${pv.toLocaleString()} · 能源站 ${ess.toLocaleString()}`;
  }
  return run.sample_count?.toLocaleString() ?? "未提供";
}

function EvaluationTable({ label, columns, rows }: { label: string; columns: string[]; rows: { name: string; values: string[] }[] }) {
  return <div className="evaluation-metrics"><table aria-label={label}>
    <thead><tr>{columns.map(column => <th key={column} scope="col">{column}</th>)}</tr></thead>
    <tbody>{rows.map(row => <tr key={row.name}><th scope="row">{row.name}</th>{row.values.map((value, index) =>
      <td key={columns[index + 1]}>{value}</td>)}</tr>)}</tbody>
  </table></div>;
}

interface RecognitionMetrics {
  sample_count: number;
  positive_count: number;
  threshold: number;
  accuracy: number;
  f1: number;
  roc_auc: number;
  average_precision: number;
  precision: number;
  recall: number;
  log_loss: number;
  confusion_matrix: { tp: number; fp: number; tn: number; fn: number };
}

interface SeparationMetrics {
  sample_count: number;
  mae_kw: number;
  rmse_kw: number;
  wape_pct: number;
  mean_signed_error_kw: number;
}

export function Armv7Evaluation({ task, data }: { task: TrainingProcessRun["model_task"]; data: unknown }) {
  if (task === "resource_identification") {
    const { pv, energy_station, ev } = data as { pv: RecognitionMetrics; energy_station: RecognitionMetrics; ev: { reason_zh: string } };
    const rows = [{ name: "光伏", metric: pv }, { name: "能源站", metric: energy_station }];
    return <>
      <EvaluationTable label="ARMv7 资源辨识验证指标" columns={["资源", "配对分钟", "准确率", "F1", "ROC-AUC", "AP"]}
        rows={rows.map(({ name, metric }) => ({ name, values: [metric.sample_count.toLocaleString(),
          ...[metric.accuracy, metric.f1, metric.roc_auc, metric.average_precision].map(value => percentText(value, 2))] }))} />
      <EvaluationTable label="ARMv7 资源辨识阈值与误差" columns={["资源", "概率阈值", "精确率", "召回率", "对数损失", "阳性分钟"]}
        rows={rows.map(({ name, metric }) => ({ name, values: [metric.threshold.toFixed(3), percentText(metric.precision, 2),
          percentText(metric.recall, 2), metric.log_loss.toFixed(4), metric.positive_count.toLocaleString()] }))} />
      <EvaluationTable label="ARMv7 资源辨识混淆矩阵" columns={["资源", "真阳", "假阳", "真阴", "假阴"]}
        rows={rows.map(({ name, metric: { confusion_matrix: matrix } }) => ({ name,
          values: [matrix.tp, matrix.fp, matrix.tn, matrix.fn].map(value => value.toLocaleString()) }))} />
      <p className="archive-scope">充电桩未评估。{ev.reason_zh}</p>
    </>;
  }

  const metrics = data as Record<string, SeparationMetrics>;
  const groups = [{ key: "all", name: "全部" }, { key: "generating", name: "发电" },
    { key: "inactive_or_below_threshold", name: "停发或低于阈值" }];
  return <>
    <EvaluationTable label="ARMv7 光伏分离验证指标" columns={["范围", "配对分钟", "MAE / kW", "RMSE / kW", "WAPE", "偏差 / kW"]}
      rows={groups.map(({ key, name }) => {
        const metric = metrics[key];
        return { name, values: [metric.sample_count.toLocaleString(), metric.mae_kw.toFixed(4), metric.rmse_kw.toFixed(4),
          `${metric.wape_pct.toFixed(2)}%`, metric.mean_signed_error_kw.toFixed(4)] };
      })} />
    <p className="archive-scope">WAPE 为总绝对误差除以实测出力之和。低出力组的实测出力总和较小。</p>
  </>;
}
