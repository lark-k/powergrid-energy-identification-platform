import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { OfflineTrainingRun } from "../features/platform/OfflineTrainingRun";
import type { LocalModel, Sample } from "../features/platform/offlineModel";
import { apiRequest } from "../services/http";

const chart = vi.hoisted(() => vi.fn());
vi.mock("../components/charts/EChart", () => ({
  EChart: ({ option }: { option: unknown }) => { chart(option); return null; },
}));
vi.mock("../services/http", () => ({ apiRequest: vi.fn() }));

afterEach(() => { cleanup(); vi.useRealTimers(); });

it("reveals actual losses before archiving, and drops an interrupted repeat", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  const saved: LocalModel[] = [];
  let acknowledge!: () => void;
  const acknowledgement = new Promise<void>(resolve => { acknowledge = resolve; });
  vi.mocked(apiRequest).mockImplementation(async (_base, path, options) => {
    if (options?.method === "POST") {
      saved.push(JSON.parse(String(options.body)));
      await acknowledgement;
      return saved[0];
    }
    return path.endsWith("/training-runs") ? [] : [...saved];
  });
  const time = (i: number) => new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString();
  const samples: Sample[] = Array.from({ length: 20 }, (_, i) => ({
    start: time(i), at: time(i + 4), source: "meter", x: [i+4, i+2, i+3, 1], y: i / 3,
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(<QueryClientProvider client={client}>
    <OfflineTrainingRun stationId="site" day="2026-01-01" samples={samples} minutes={5} source="pv" interpolate={false}/>
  </QueryClientProvider>);
  const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const bar = () => screen.getByRole("progressbar", { name: "模型训练进度" }) as HTMLProgressElement;
  const begin = () => fireEvent.click(screen.getByRole("button", { name: "开始训练" }));
  const lastChart = () => chart.mock.calls.at(-1)![0];

  begin();
  expect(bar().value).toBe(0);
  const loop=screen.getByRole("region",{name:"训练代码动画"});
  expect(loop).toHaveClass("is-iterating");
  expect(loop).toHaveTextContent("grad + λ * w");
  expect(loop).toHaveTextContent("epoch 0 / 200");
  expect(lastChart().series[0].data).toEqual([]);
  await advance(2_000);
  expect(bar().value).toBeGreaterThan(0);
  expect(bar().value).toBeLessThan(100);
  const partialLoss = lastChart().series[0].data as number[];
  expect(loop).toHaveTextContent("epoch "+partialLoss.length+" / 200");
  expect(loop).toHaveTextContent(partialLoss.at(-1)!.toPrecision(4));
  expect(lastChart().xAxis.data).toHaveLength(200);
  expect(bar().value).toBe(Math.floor(100 * partialLoss.length / 200));
  expect(saved).toHaveLength(0);

  await advance(4_200);
  expect(saved).toHaveLength(1);
  expect(saved[0].loss).toHaveLength(200);
  expect(partialLoss).toEqual(saved[0].loss.slice(0, partialLoss.length));
  expect(saved[0].elapsed_ms).toBeLessThan(2_000);
  expect(screen.getByRole("button", { name: "正在归档" })).toBeDisabled();
  expect(loop).not.toHaveClass("is-iterating");
  expect(screen.queryByText(saved[0].model_version)).not.toBeInTheDocument();
  await act(async () => { acknowledge(); });
  await advance(10);
  expect(screen.getByRole("button", { name: "查看结果" })).toBeEnabled();
  expect(bar().value).toBe(100);

  begin();
  expect(bar().value).toBe(0);
  await advance(1_000);
  view.unmount();
  await advance(7_000);
  expect(saved).toHaveLength(1);
  client.clear();
});
