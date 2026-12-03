import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it } from "vitest";
import { ModelManagement } from "../features/platform/ModelManagement";

afterEach(cleanup);

it("shows the selected archive or candidate's names, version and task-specific purpose", () => {
  const station = "A01";
  const sdk = "LightGBM ARMv7 SDK 1.2.0";
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: 0 } } });
  const models = [
    { task: "pv_separation", model_version: "pv-sdk" },
    { task: "resource_identification", model_version: "resource-sdk" },
  ].map(model => ({ ...model, status: "ready", manifest: { model_type: sdk, required_history_minutes: 15 } }));
  client.setQueryData(["model-versions"], {
    active: { pv_separation: "pv-sdk", resource_identification: "resource-sdk" }, previous: {}, models,
  });
  client.setQueryData(["training-runs", station, "platform"], [
    ...models.map(m => ({ run_id: m.model_version, model_task: m.task, model_version: m.model_version })),
    { run_id: "historical", model_task: "pv_separation", model_version: "pv-old", source_record: '{"model_name":"small_s4d"}' },
  ]);
  client.setQueryData(["training-candidates", station], [{
    station_id: station, model_version: "PV-local", algorithm: "岭回归", window_minutes: 5,
    from: "2026-12-01T12:00:00Z", to: "2026-12-01T13:00:00Z", created_at: "2026-12-02T00:00:00Z", sample_count: 60,
  }]);
  client.setQueryData(["platform-model-stations"], []);
  client.setQueryData(["candidate-evaluations", station], []);
  for (const version of ["pv-sdk", "resource-sdk", "pv-old"]) client.setQueryData(["model-deployments", station, version], []);
  client.setQueryData(["model-register-readings", station], { minute_points: [], substation_points: [] });
  render(<QueryClientProvider client={client}><ModelManagement stationId={station}/></QueryClientProvider>);
  const profile = screen.getByLabelText("所选模型信息");
  expect(within(profile).getByText("pv-sdk")).toBeInTheDocument();
  expect(profile).toHaveTextContent(sdk);
  expect(profile).toHaveTextContent("光伏发电功率");

  fireEvent.click(screen.getByRole("button", { name: "pv-old" }));
  expect(profile).toHaveTextContent("Small Causal S4D");
  expect(profile).toHaveTextContent("小型因果对角状态空间模型");

  fireEvent.click(screen.getByRole("button", { name: "PV-local" }));
  expect(profile).toHaveTextContent("岭回归");
  expect(profile).toHaveTextContent("Ridge Regression");
  expect(profile).toHaveTextContent("最近 5 分钟");

  fireEvent.click(screen.getByRole("button", { name: "资源辨识" }));
  expect(within(profile).getByText("resource-sdk")).toBeInTheDocument();
  expect(profile).toHaveTextContent(sdk);
  expect(profile).toHaveTextContent("光伏和能源站的运行状态");
});
