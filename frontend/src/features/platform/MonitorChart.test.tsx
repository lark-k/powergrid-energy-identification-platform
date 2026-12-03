import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MonitorChart } from "./MonitorChart";
import { pvComparisonScale, type Signal } from "./monitorData";

const capture=vi.hoisted(()=>vi.fn());
vi.mock("../../components/charts/EChart",()=>({EChart:(props:unknown)=>{capture(props);return null;}}));
afterEach(()=>{cleanup();capture.mockClear();});

describe("minute charts",()=>{
  it("fits the total independently and gives both PV charts the same bounds, tick spacing, unit and time axis", () => {
    const end = 16 * 60_000;
    const total: Signal = { name: "台区总功率", unit: "kW", color: "#0ff", data: [{ at: end - 60_000, value: 7.123 }, { at: end, value: 7.125 }] };
    const { rerender } = render(<MonitorChart signals={[total]} end={end} trendMinutes={15}/>);
    const first = capture.mock.lastCall![0].option;
    expect(first.yAxis.min).toBeGreaterThan(7);
    expect(first.yAxis.max).toBeGreaterThanOrEqual(7.125);
    const meter = { ...total, name: "用户侧光伏功率", data: [{ at: end - 60_000, value: 0.00013 }, { at: end, value: 0.00027 }] };
    const model = { ...total, name: "分离光伏", data: [{ at: end - 60_000, value: 0.00086 }, { at: end, value: 0.00043 }] };
    const scale = pvComparisonScale([total, model, meter]);
    rerender(<MonitorChart signals={[model]} end={end} trendMinutes={15} comparisonScale={scale}/>);
    const modelAxis = capture.mock.lastCall![0].option.yAxis;
    rerender(<MonitorChart signals={[meter]} end={end} trendMinutes={15} comparisonScale={scale}/>);
    const chart = capture.mock.lastCall![0].option;
    expect([chart.xAxis.min, chart.xAxis.max]).toEqual([first.xAxis.min, first.xAxis.max]);
    expect(chart.series[0].data.map((row: {value:number[]}) => row.value[1])).toEqual([0.00013, 0.00027]);
    expect([chart.yAxis.min, chart.yAxis.max, chart.yAxis.interval]).toEqual([modelAxis.min, modelAxis.max, modelAxis.interval]);
    expect(chart.yAxis.max).toBeGreaterThanOrEqual(0.00086);
    expect(chart.yAxis.max).toBeLessThan(0.002);
    expect(modelAxis.axisLabel.formatter(0.0002)).toBe("0.200");
    expect(chart.yAxis.axisLabel.formatter(0.0002)).toBe("0.200");
    expect(chart.tooltip.formatter([{ seriesName: meter.name, value: [end, 0.00027] }])).toContain("0.000 kW（0.270 W）");
    expect(capture.mock.lastCall![0].freezeUpdatesOnHover).toBe(false);
    const meterPeak = { ...meter, data: [{ at: end, value: 0.086 }] };
    const widened = pvComparisonScale([total, model, meterPeak]);
    expect(widened.max).toBeGreaterThanOrEqual(0.086);
    rerender(<MonitorChart signals={[model]} end={end} trendMinutes={15} comparisonScale={widened} detail/>);
    expect(capture.mock.lastCall![0].option.yAxis.axisLabel.formatter(0.020)).toBe("0.020");
    expect(capture.mock.lastCall![0].freezeUpdatesOnHover).toBe(true);
  });
  it("renders internal gaps as marked estimates and locks the plotted values without inventing telemetry",()=>{
    const minute=60_000;
    const feedback:Signal={name:"反馈",color:"#ff0",unit:"kW",data:[
      {at:minute,value:2,received:minute*4},{at:minute*3,value:6,received:minute*5},
    ]};
    const meter:Signal={name:"关口",color:"#0ff",unit:"kW",data:[{at:minute*3,value:9}]};
    const select=vi.fn();
    const {rerender}=render(<MonitorChart signals={[feedback,meter]} end={minute*6} onSelect={select}/>);
    const props=capture.mock.lastCall![0];
    const display=props.option.series[0].data;
    const gap=display[1];
    expect(display.map((p:{value:number[]})=>p.value)).toEqual([[minute,2],[minute*2,4],[minute*3,6]]);
    expect(props.option.series[1].data).toHaveLength(1);
    expect(gap).toMatchObject({symbol:"emptyDiamond",interpolated:true});
    expect(display[0]).toMatchObject({symbol:"circle",interpolated:false});
    expect(screen.getByText(/线性插值/)).toBeInTheDocument();
    const tooltip=(p:typeof gap)=>props.option.tooltip.formatter([{seriesName:"反馈",data:p,value:p.value}]);
    expect(tooltip(gap)).toContain("4.000 kW（线性插值）");
    expect(tooltip(display[0])).not.toContain("线性插值");

    rerender(<MonitorChart signals={[{...feedback,data:[...feedback.data,{at:minute*2,value:7} ]},meter]} end={minute*6} onSelect={select}/>);
    capture.mock.lastCall![0].onClick({data:gap});
    const {samples}=select.mock.lastCall![0];
    expect(samples[0].reading).toEqual({at:minute*2,value:4,interpolated:true});
    expect(samples[1].reading).toBeUndefined();
    expect(display[0].selection.samples[0].reading.received).toBe(minute*4);
    expect(feedback.data).toHaveLength(2);
    expect(screen.queryByText(/线性插值/)).not.toBeInTheDocument();
  });
});
