const TIMEZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Shanghai";
export const timeText = (value: string | Date, withSeconds = false) => new Intl.DateTimeFormat("zh-CN", {
  timeZone: TIMEZONE, hour: "2-digit", minute: "2-digit", second: withSeconds ? "2-digit" : undefined, hour12: false,
}).format(new Date(value));
export const dateText = (value: string | Date) => new Intl.DateTimeFormat("zh-CN", {
  timeZone: TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit",
}).format(new Date(value)).replaceAll("/", "-");
export const dateTimeText = (value: string | Date) => `${dateText(value)} ${timeText(value, true)}`;
export const powerText = (value: number | null | undefined) => {
  if (value == null) return "—";
  const magnitude = Math.abs(value);
  if (magnitude > 0 && magnitude < 0.01) {
    return value.toLocaleString("zh-CN", { minimumFractionDigits: 3, maximumFractionDigits: 4 });
  }
  return value.toLocaleString("zh-CN", { minimumFractionDigits: 3, maximumFractionDigits: 3 });
};
export const percentText = (value: number, digits = 1) => `${(value * 100).toFixed(digits)}%`;

export const validationMetricName = (name: string) => ({
  macro_f1: "Macro F1", activity_f1: "活动 F1", pv_f1: "光伏辨识 F1", mae: "MAE（kW）", validation_score: "验证得分",
}[name] ?? name);

export const validationMetricText = (name: string, value: number | null | undefined) => {
  if (value == null || !Number.isFinite(value)) return "未提供";
  return name === "mae" ? `${value.toFixed(4)} kW` : percentText(value, name === "pv_f1" ? 2 : 1);
};
