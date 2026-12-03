import { describe, expect, it } from "vitest";
import type { MeterMinute } from "../features/platform/offlineModel";
import { defaultVoltagePolicy, validVoltagePolicy, voltageMinutes, voltageStep } from "../features/platform/voltageSimulation";

const start = Date.parse("2026-12-03T12:00:00+08:00");
const policy = {lower:215, upper:230, stepPercent:2, limit:2};
const minute = (offset: number, measured: (number|null)[]) => ({at:start+offset*60_000, measured});

describe("离线三相分档调压", () => {
  it("uses one common tap, at most one change per minute, and holds the limit", () => {
    const first = voltageStep(minute(0,[250,249,248]),undefined,policy);
    expect(first).toMatchObject({tap:-1,change:-1,measuredInBand:false,simulatedInBand:false});
    expect(first.simulated).toEqual([245,249*0.98,248*0.98]);
    const next = voltageStep(minute(1,[250,249,248]),first,policy);
    expect(next.tap).toBe(-2);
    expect(voltageStep(minute(2,[250,249,248]),next,policy)).toMatchObject({tap:-2,change:0});
  });

  it("requires all three phases inside the band and keeps the tap when the worst deviation cannot improve", () => {
    expect(voltageStep(minute(0,[215,220,230]),undefined,policy)).toMatchObject({tap:0,measuredInBand:true,simulatedInBand:true});
    expect(voltageStep(minute(0,[212,220,225]),undefined,policy)).toMatchObject({tap:1,measuredInBand:false,simulatedInBand:true});
    expect(voltageStep(minute(0,[205,220,240]),undefined,policy)).toMatchObject({tap:0,measuredInBand:false,simulatedInBand:false});
  });

  it("starts a new segment at neutral after an invalid or absent minute", () => {
    const a = voltageStep(minute(0,[250,249,248]),undefined,policy);
    const b = voltageStep(minute(1,[250,249,248]),a,policy);
    const invalid = voltageStep(minute(2,[250,null,249]),b,policy);
    expect(invalid).toMatchObject({tap:null,simulated:null,change:0});
    expect(voltageStep(minute(3,[221,222,223]),invalid,policy)).toMatchObject({tap:0,change:0});
    expect(voltageStep(minute(4,[221,222,223]),b,policy)).toMatchObject({tap:0,change:0});
  });

  it("uses the selected meter, checks phase validity and deduplicates minutes in time order", () => {
    const row: MeterMinute = {station_id:"A",source_id:"S",event_time:new Date(start).toISOString(),quality_flag:"good",
      electrical_fields:{PhV_phsA:220,PhV_phsB:225,PhV_phsC:230}};
    const partial = {...row, field_validity:{PhV_phsB:false}};
    const later = {...partial,event_time:new Date(start+60_000).toISOString()};
    const rows = [later,row,partial,{...row,station_id:"B"},{...row,source_id:"T"}];
    expect(voltageMinutes(rows,"A","S")).toEqual([minute(0,[220,225,230]),minute(1,[220,null,230])]);
    expect(voltageMinutes([{...row,quality_flag:"missing"}],"A","S")[0].measured).toEqual([null,null,null]);
    expect(voltageMinutes([{...row,electrical_fields:{PhV_phsA:65535,PhV_phsB:220}}],"A","S")[0].measured).toEqual([null,220,null]);
  });

  it("rejects empty or inverted bands and ratios that cannot represent a positive voltage", () => {
    expect(validVoltagePolicy(defaultVoltagePolicy)).toBe(true);
    expect(validVoltagePolicy({...policy,lower:0})).toBe(false);
    expect(validVoltagePolicy({...policy,upper:210})).toBe(false);
    expect(validVoltagePolicy({...policy,stepPercent:50})).toBe(false);
  });
});
