package com.sgcc.powergrid.model;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.OffsetDateTime;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class EvaluationReadControllerTest {
    @Autowired JdbcClient jdbc;
    @Autowired MockMvc mvc;

    private final OffsetDateTime t = OffsetDateTime.parse("2024-01-03T00:02:00+08:00");

    private void seedFieldData() {
        jdbc.sql("""
                insert into pv_separation_result (separation_id, station_id, event_time, separation_time,
                  input_window_start, input_window_end, interpolated_minutes, quality_status, total_power_kw,
                  initial_pv_kw, model_version, model_summary, deployment_role, request_id, created_at, updated_at)
                values ('eval-target', 'A01', :t, :t, :t, :t, 0, 'good', 10, 2, 'eval-v1', '{}', 'active', 't', :t, :t),
                  ('eval-other', 'A01', :t, :t, :t, :t, 0, 'good', 10, 8, 'eval-v2', '{}', 'active', 't', :t, :t)
                """).param("t", t).update();
        jdbc.sql("""
                insert into pv_feedback_batch (batch_id, station_id, arrival_time, coverage_start, coverage_end,
                  interval_minutes, point_count, participant_nodes, missing_nodes, node_coverage_ratio,
                  capacity_coverage_ratio, completeness_ratio, quality_flag, request_id, created_at)
                values ('eval-batch', 'A01', :arrival, :t, :arrival, 1, 3, '[]', '[]', 1, 1, 1, 'good', 't', :arrival)
                """).param("t", t).param("arrival", t.plusHours(1)).update();
        jdbc.sql("""
                insert into pv_feedback_point (feedback_point_id, batch_id, station_id, node_id, event_time,
                  period_end, arrival_time, pv_value, value_type, capacity_kw, quality_flag, created_at)
                values ('eval-energy', 'eval-batch', 'A01', 'one', :t, :end, :arrival, 0.1, 'energy', 10, 'good', :arrival),
                  ('eval-power', 'eval-batch', 'A01', 'two', :t, :end, :arrival, 2, 'average_power', 10, 'good', :arrival),
                  ('eval-interval', 'eval-batch', 'A01', 'three', :t, :longEnd, :arrival, 9, 'average_power', 10, 'good', :arrival)
                """).param("t", t).param("end", t.plusMinutes(1)).param("longEnd", t.plusMinutes(15))
                .param("arrival", t.plusHours(1)).update();
    }

    @Test
    @Transactional
    void preservesExactMinuteScopeAndVersionAndConvertsEnergyToPower() throws Exception {
        seedFieldData();
        mvc.perform(get("/api/v1/stations/A01/model-validation/pairs")
                        .param("day", "2024-01-03").param("version", "eval-v1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].estimated").value(2))
                .andExpect(jsonPath("$[0].measured").value(8));
    }

    @Test
    @Transactional
    void validatesArchivedWeightsAgainstIndependentMeasurementsAndRetainsOneReceipt() throws Exception {
        seedFieldData();
        String artifact = """
                {"from":"2024-01-01T00:00:00Z","to":"2024-01-01T01:00:00Z","source_id":"main",
                 "label_source":"two","window_minutes":2,"weights":[2,0,0,0],"bias":1,"means":[1,0,0,0],"scales":[2,1,1,1]}
                """;
        jdbc.sql("insert into training_candidate_model(station_id,model_version,artifact,created_by) values('A01','eval-test',:artifact,'test')")
                .param("artifact",artifact).update();
        for (int i = 0; i <= 1; i++) {
            jdbc.sql("""
                    insert into main_switch_minute(station_id,event_time,arrival_time,active_power_kw,phase_a_power_kw,
                        phase_b_power_kw,phase_c_power_kw,coverage_ratio,quality_flag,source_id,request_id,created_at)
                    values ('A01',:t,:t,:kw,1,1,1,1,'good','main','test',:t)
                    """).param("t",t.minusMinutes(i)).param("kw",i == 0 ? 7 : 3).update();
        }
        String endpoint = "/api/v1/stations/A01/model-evaluations";
        for (int i = 0; i < 2; i++) {
            mvc.perform(post(endpoint).param("version","eval-test").param("target","A01").param("day","2024-01-03"))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(1))
                    .andExpect(jsonPath("$[0].estimated").value(7)).andExpect(jsonPath("$[0].measured").value(2));
        }
        mvc.perform(get(endpoint)).andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].mae_kw").value(5)).andExpect(jsonPath("$[0].sample_count").value(1));
        var id = jdbc.sql("select evaluation_id from training_candidate_evaluation where model_version='eval-test'").query(String.class).single();
        mvc.perform(get(endpoint + "/" + id + "/points")).andExpect(status().isOk())
                .andExpect(jsonPath("$[0].estimated").value(7));
        mvc.perform(post(endpoint).param("version","eval-test").param("target","A01").param("day","2024-01-01"))
                .andExpect(status().isUnprocessableEntity());
        mvc.perform(post(endpoint).header("X-Dev-User","dev-operator").header("X-Dev-Roles","VIEWER")
                        .param("version","eval-test").param("target","A01").param("day","2024-01-03"))
                .andExpect(status().isForbidden());
        jdbc.sql("""
                insert into station(station_id, station_name, timezone, status, created_at, updated_at)
                values ('EVAL-RESTRICTED','测试库专用','Asia/Shanghai','active',current_timestamp,current_timestamp)
                """).update();
        jdbc.sql("""
                insert into training_candidate_evaluation(evaluation_id, station_id, model_version, target_station,
                    data_day, label_source,evaluation_kind,sample_count,mae_kw,rmse_kw,r2,points_json,completed_at,completed_by)
                values ('hidden-eval','A01','eval-test','EVAL-RESTRICTED',current_date,'two','independent_candidate',
                    1,5,5,null,'[]',current_timestamp,'test')
                """).update();
        mvc.perform(get(endpoint).header("X-Dev-User","dev-operator").header("X-Dev-Roles","OPERATOR"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].target_station").value("A01"));
        mvc.perform(get(endpoint + "/hidden-eval/points").header("X-Dev-User","dev-operator").header("X-Dev-Roles","OPERATOR"))
                .andExpect(status().isNotFound());
        mvc.perform(post(endpoint).header("X-Dev-User","dev-operator").header("X-Dev-Roles","OPERATOR")
                        .param("version","eval-test").param("target","EVAL-RESTRICTED").param("day","2024-01-03"))
                .andExpect(status().isForbidden());
        mvc.perform(get("/api/v1/stations/EVAL-RESTRICTED/model-evaluations")
                        .header("X-Dev-User","dev-operator").header("X-Dev-Roles","OPERATOR"))
                .andExpect(status().isForbidden());
    }
}
