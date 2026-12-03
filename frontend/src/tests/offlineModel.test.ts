import { describe, expect, it } from "vitest";
import { buildTrainingSamples, dailyTimelines, gridForDay, minuteGrid, predictLocalSeries, summarizeField, trainLocalModel, type Batch, type MeterMinute } from "../features/platform/offlineModel";

const time = (minute: number) => new Date(Date.UTC(2025, 0, 1, 0, minute)).toISOString();
function observations(count: number): Batch {
  const rows: MeterMinute[] = Array.from({length: count}, (_, i) => ({
    station_id:"test-site", source_id:"meter", event_time:time(i), active_power_kw:i,
    voltage:220, current:2, pf:1, reactive_power_kvar:0, quality_flag:"good",
  }));
  return { rows, feedback:rows.map((r,i)=>({
    event_time:r.event_time, period_end:time(i+1), arrival_time:time(i+1), node_id:"solar", quality_flag:"good", pv_value:2*i,
  })) };
}

describe("offline training observations", () => {
  it("totals every acquisition day with the same field rules as the daily waveform",()=>{
    const rows=observations(9).rows.map((row,i)=>({...row,event_time:time([0,1,3,4,5,2000,2002,2003,2005][i])}));
    rows[2].field_validity={TotW_MA:false};
    const days=dailyTimelines(rows);
    expect(days.size).toBe(2);
    for (const interpolate of [true,false]) {
      const grids=[...days.values()].flatMap(day=>gridForDay(day,"TotW_MA",interpolate));
      const counts=summarizeField(days.values(),"TotW_MA",interpolate);
      expect(counts.observed).toBe(8);
      expect(counts.invalid).toBe(1);
      expect(counts["missing-minute"]).toBe(3);
      expect(counts.filled).toBe(interpolate?2:0);
      expect(counts.filled).toBe(grids.filter(m=>m.fill).length);
    }
  });
  it("excludes invalid readings, disconnected windows, and labels without an exact-minute match", () => {
    const batch = observations(14);
    batch.rows[3].field_validity = {TotW_MA:false};
    batch.rows.splice(6,1);
    batch.feedback[11].quality_flag="warning";
    batch.feedback[12].period_end=time(14);
    const samples=buildTrainingSamples(batch,"solar",5,false);
    expect(samples.map(s=>s.at)).toEqual([time(11),time(12),time(13)]);
    expect(samples.map(s=>s.y)).toEqual([null,null,26]);
  });

  it("interpolates isolated missing channel values, never using a later minute for a sample endpoint",() => {
    const batch=observations(12);
    // A selected channel can be genuinely absent on an otherwise valid reading.
    batch.rows.forEach((r,i)=>{r.electrical_fields=i===6?{TotW_MA:null}:{PhV_phsA:220+i};});
    expect(minuteGrid(batch.rows,"PhV_phsA",true)[6]).toMatchObject({status:"missing-field",raw:null,value:226});
    expect(minuteGrid(batch.rows,"PhV_phsA",false)[6].value).toBeNull();
    const samples=buildTrainingSamples(batch,"solar",5,true);
    expect(samples.some(s=>s.at===time(6))).toBe(false);
    expect(samples.find(s=>s.at===time(7))?.x[2]).toBe(6);
  });

  it("accounts for full-minute dropouts, records two observed anchors and rejects long or invalid gaps",()=>{
    const batch=observations(49);
    batch.rows=batch.rows.filter(r=>![7,8,9,16,17,18,19,24].includes((Date.parse(r.event_time)-Date.parse(time(0)))/60_000));
    batch.rows.find(r=>r.event_time===time(23))!.field_validity={TotW_MA:false};
    const grid=minuteGrid(batch.rows,"TotW_MA",true);
    expect(grid).toHaveLength(49);
    expect(grid.filter(g=>g.status==="missing-minute")).toHaveLength(8);
    expect(grid[8]).toMatchObject({status:"missing-minute",raw:null,value:8,fill:{left:time(6),right:time(10)}});
    expect(grid[16].value).toBeNull();
    expect(grid[23].status).toBe("invalid");
    expect(grid[24].value).toBeNull();
    const samples=buildTrainingSamples(batch,"solar",15,true);
    const first=samples.find(s=>s.at===time(14));
    expect(first?.fills?.map(f=>f.at)).toEqual([time(7),time(8),time(9)]);
    expect(samples.some(s=>s.at===time(19))).toBe(false);
    expect(samples.some(s=>s.at===time(28))).toBe(false);
    expect(buildTrainingSamples(batch,"solar",15,false).some(s=>s.at===time(14))).toBe(false);
  });

  it("does not borrow observations from another meter or another Shanghai calendar day",()=>{
    const batch=observations(9);
    batch.rows.forEach((r,i)=>{if(i>=4)r.source_id="different-meter";});
    expect(buildTrainingSamples(batch,"solar",5,true).map(s=>s.at)).toEqual([time(8)]);
    batch.rows.forEach((r,i)=>{r.source_id="meter";r.event_time=time(956+i);});
    expect(buildTrainingSamples(batch,"solar",5,true).map(s=>s.at)).toEqual([time(964)]);
  });

  it("reproduces the archived final MAE from its actual learned parameters",async()=>{
    const batch=observations(45);
    const samples=buildTrainingSamples(batch,"solar",5);
    const model=await trainLocalModel(samples,"test-site","solar",5,"线性回归",100,false,new AbortController().signal,()=>{});
    const predictions=predictLocalSeries(model,batch.rows);
    expect(predictions.length).toBe(samples.length);
    const mae=predictions.reduce((sum,p,i)=>sum+Math.abs(p.estimated-samples[i].y!),0)/predictions.length;
    expect(model.loss.at(-1)).toBeCloseTo(mae);
    expect(mae).toBeLessThan(model.loss[0]/100);
    expect(model.sample_count).toBe(41);
    expect(model.schema).toBe(2);
    const interrupted=batch.rows.filter(r=>r.event_time!==time(10));
    const restored={...model,interpolate:true};
    expect(predictLocalSeries(restored,interrupted).some(p=>p.at===time(11))).toBe(true);
    expect(predictLocalSeries({...restored,schema:1},interrupted).some(p=>p.at===time(11))).toBe(false);
    expect(model.from).toBe(time(0));
    expect(model.to).toBe(time(45));
  });
});

