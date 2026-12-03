import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ValidationCurve } from "../features/platform/ModelValidation";
import type { Pair } from "../features/platform/modelsData";

const chart = vi.hoisted(() => vi.fn());
vi.mock("../components/charts/EChart", () => ({
  EChart: ({ option }: {option: unknown}) => { chart(option); return null; },
}));

describe("分钟验证曲线", () => {
  it("interpolates both plotted series while retaining the observed pair count and separate tooltip provenance", () => {
    const pairs: Pair[] = [
      {at:"2026-12-02T06:00:00Z",estimated:2,measured:4},
      {at:"2026-12-02T06:03:00Z",estimated:8,measured:7},
    ];
    render(<ValidationCurve pairs={pairs}/>);
    const option = chart.mock.calls.at(-1)![0];
    const at = Date.parse(pairs[0].at);
    expect(option.series[0].data).toEqual([[at,2,0],[at+60000,4,1],[at+120000,6,1],[at+180000,8,0]]);
    expect(option.series[1].data.map((p: number[]) => p[1])).toEqual([4,5,6,7]);
    expect(screen.getByText(/指标使用 2 个实际配对时刻/)).toBeInTheDocument();
    for (const [index, expected] of [[0,"模型输出"],[1,"现场实测"]] as const) {
      const series = option.series[index];
      const tip = (minute:number) => option.tooltip.formatter([{seriesIndex:index,seriesName:series.name,value:series.data[minute]}]);
      expect(tip(0)).toContain(expected);
      expect(tip(1)).toContain("线性插值");
    }
    expect(option.legend.top).toBeLessThan(option.grid.top);
  });
});
