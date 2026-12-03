package com.sgcc.powergrid.model;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

class CandidateWindowTest {
    private final OffsetDateTime origin = OffsetDateTime.parse("2026-12-01T09:00:00+08:00");

    private CandidateEvaluationController.Reading reading(int minute, String source, Double kw, boolean valid) {
        return new CandidateEvaluationController.Reading(origin.plusMinutes(minute),source,kw,valid);
    }

    private List<EvaluationReadController.EvaluationPoint> infer(int schema, boolean interpolate, int window,
            List<CandidateEvaluationController.Reading> rows) {
        var model = new ObjectMapper().createObjectNode().put("schema",schema).put("interpolate",interpolate)
                .put("window_minutes",window).put("source_id","main").put("bias",0);
        model.putArray("weights").add(0).add(0).add(1).add(0);
        model.putArray("means").add(0).add(0).add(0).add(0);
        model.putArray("scales").add(1).add(1).add(1).add(1);
        var labels = Map.of(origin.plusMinutes(3).toInstant(),75d,origin.plusMinutes(5).toInstant(),63d,origin.plusMinutes(6).toInstant(),42d);
        return CandidateEvaluationController.infer(model,rows,labels,true);
    }

    @Test
    void schemaTwoBridgesThreeUnreportedMinutesUsingObservedEndpointsOnly() {
        var rows = List.of(reading(0,"main",1d,true),reading(1,"main",2d,true),reading(5,"main",6d,true));
        assertThat(infer(2,true,5,rows)).containsExactly(new EvaluationReadController.EvaluationPoint(origin.plusMinutes(5),5d,63d));
        assertThat(infer(1,true,5,rows)).isEmpty();
        assertThat(infer(2,false,5,rows)).isEmpty();
    }

    @Test
    void refusesInvalidInteriorMeasurementLongGapOrChangingSource() {
        var anchor = reading(0,"main",1d,true);
        var end = reading(5,"main",6d,true);
        assertThat(infer(2,true,5,List.of(anchor,end))).isEmpty();
        assertThat(infer(2,true,5,List.of(anchor,reading(2,"main",300d,false),end))).isEmpty();
        assertThat(infer(2,true,5,List.of(anchor,reading(2,"other",3d,true),end))).isEmpty();
        assertThat(infer(2,true,5,List.of(anchor,reading(1,"main",2d,true),reading(2,"other",300d,true),end)))
                .containsExactly(new EvaluationReadController.EvaluationPoint(origin.plusMinutes(5),5d,63d));
        var missing = reading(3,"main",null,false);
        assertThat(infer(1,true,3,List.of(reading(2,"main",3d,true),missing,reading(4,"main",5d,true),end)))
                .containsExactly(new EvaluationReadController.EvaluationPoint(origin.plusMinutes(5),5d,63d));
    }
}
