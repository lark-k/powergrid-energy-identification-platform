import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { PVSubstationPoint, StationSummary } from "../types/domain";
import { StationHierarchyPicker } from "../features/platform/StationHierarchyPicker";
import { StationTopology } from "../features/platform/StationTopology";
import { PvTelemetry } from "../features/platform/StationTelemetry";
import { feedbackReadings } from "../features/platform/monitorData";

afterEach(cleanup);

describe("station overview", () => {
  it("resolves feeder and station within the selected region, including unregistered legacy stations", () => {
    const stations: StationSummary[] = [
      ["A", "南京", "一线"], ["B", "南京", "二线"], ["C", "南京", "二线"], ["D", "苏州", "二线"], ["E", null, null],
    ].map(([id, region, feeder]) => ({
      station_id: id!, station_name: id!, region_name: region, feeder_name: feeder, status: "active", timezone: "Asia/Shanghai",
    }));
    function Picker() {
      const [station, setStation] = useState("A");
      return <StationHierarchyPicker stations={stations} loading={false} stationId={station} onChange={setStation}/>;
    }
    render(<Picker/>);
    const region = screen.getByRole("combobox", { name: "选择区域" });
    const feeder = screen.getByRole("combobox", { name: "选择线路" });
    const station = screen.getByRole("combobox", { name: "选择台区" }) as HTMLSelectElement;
    fireEvent.change(feeder, { target: { value: "二线" } });
    expect([...station.options].map(item => item.value)).toEqual(["B", "C"]);
    fireEvent.change(station, { target: { value: "C" } });
    expect(station.value).toBe("C");
    fireEvent.change(region, { target: { value: "苏州" } });
    expect(station.value).toBe("D");
    fireEvent.change(region, { target: { value: "" } });
    expect(station.value).toBe("E");
    expect(feeder).toHaveValue("");
  });

  it("draws registered households including zero and groups large counts, with meter-only fallback", () => {
    const meters = [{ id: "pv-02", name: "pv-02" }];
    const { rerender } = render(<StationTopology ready households={0} meters={meters}/>);
    expect(screen.getByText("暂无登记光伏用户")).toBeInTheDocument();
    rerender(<StationTopology ready households={18} meters={meters}/>);
    expect(screen.getByText("其余 15 户", { selector: "text" })).toBeInTheDocument();
    expect(screen.getAllByText(/^光伏用户 [123]$/, { selector: "text" })).toHaveLength(3);
    rerender(<StationTopology ready households={null} meters={meters}/>);
    expect(screen.getByText("pv-02", { selector: "text" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "配电台区架构，1 个光伏测点" })).toBeInTheDocument();
    expect(screen.getByRole("figure").querySelector("figcaption")).toBeNull();
  });

  it("displays signed PV phase power alongside voltage and current, preserving zero and missing channels", () => {
    const at = "2026-12-03T11:52:00+08:00";
    const latest: PVSubstationPoint = {
      node_id: "pv-meter", batch_id: "pv-batch", period_start: at, period_end: "2026-12-03T11:53:00+08:00",
      arrival_time: at, pv_value: 0.002, value_type: "average_power", quality_flag: "good", capacity_kw: 0,
      electrical_fields: { PhW_phsA_MA: -0.0024, PhW_phsC_MA: 0 },
    };
    render(<QueryClientProvider client={new QueryClient()}>
      <PvTelemetry stationId="A01" meters={[{ id: latest.node_id, name: latest.node_id, latest }]}/>
    </QueryClientProvider>);
    const table = within(screen.getByRole("table"));
    expect(table.getAllByRole("columnheader").map(cell => cell.textContent)).toEqual(["相别", "电压 (V)", "电流 (A)", "有功 (kW)"]);
    const phasePower = table.getAllByRole("row").slice(1).map(row => within(row).getAllByRole("cell")[3].textContent);
    expect(phasePower).toEqual(["-0.002", "—", "0.000"]);
    expect(screen.getByText("0.002 kW")).toBeInTheDocument();
    expect(screen.queryByText(/未提供有效分相电气量/)).not.toBeInTheDocument();
  });

  it("places late PV reports at measurement time, sums separate meters and excludes future arrivals", () => {
    const minute = 60_000;
    const point = (node: string, arrival: number, kw: number): PVSubstationPoint => ({
      node_id: node, batch_id: String(arrival), period_start: new Date(minute).toISOString(), period_end: new Date(2 * minute).toISOString(),
      arrival_time: new Date(arrival * minute).toISOString(), pv_value: kw, value_type: "average_power", capacity_kw: 0, quality_flag: "good",
    });
    const series = feedbackReadings([point("a", 2, 5), point("a", 3, 0.00024), point("b", 3, 0.001), point("a", 5, 9)], 0, 4 * minute);
    expect(series).toHaveLength(1);
    expect(series[0].at).toBe(minute);
    expect(series[0].value).toBeCloseTo(0.00124, 9);
    expect(series[0].received).toBe(3 * minute);
  });
});
