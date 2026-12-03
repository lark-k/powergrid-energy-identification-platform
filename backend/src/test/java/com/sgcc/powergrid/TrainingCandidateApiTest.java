package com.sgcc.powergrid;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.OffsetDateTime;
import java.nio.charset.StandardCharsets;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@Transactional
class TrainingCandidateApiTest {
    @Autowired MockMvc mvc;
    @Autowired JdbcClient jdbc;
    @Autowired ObjectMapper mapper;

    @Test
    void importsSignedDeviceHistoryOnceAndOpensTheCorrectShanghaiDay() throws Exception {
        String csv = """
                device_id,report_time,data_time,quality_flags,TotW_MA,PhV_phsA
                202601230001,2026-09-15T00:00:05+0800,2026-09-14T23:59:55.123+0800,,-3.25,231.5
                202601230001,2026-09-15T00:00:02+0800,2026-09-14T23:59:42+0800,,-2.1,
                202601230001,2026-09-15T00:01:00+0800,2026-09-15T00:00:51+0800,,0.1,invalid
                """;
        var file = new MockMultipartFile("file","台区数据_202601230001.csv","text/csv",csv.getBytes(StandardCharsets.UTF_8));
        var upload = multipart("/api/v1/imports").file(file).param("station_id","A01").param("data_type","offline_training");
        String body = mvc.perform(upload).andExpect(status().isAccepted()).andExpect(jsonPath("$.accepted_rows").value(3))
                .andExpect(jsonPath("$.minute_count").value(2)).andExpect(jsonPath("$.data_day").value("2026-09-14"))
                .andExpect(jsonPath("$.meter_role").value("pv")).andReturn().getResponse().getContentAsString();
        String id = mapper.readTree(body).get("import_id").asText();
        mvc.perform(upload).andExpect(jsonPath("$.import_id").value(id));
        String root = "/api/v1/stations/A01/training-imports";
        mvc.perform(get(root)).andExpect(status().isOk()).andExpect(jsonPath("$.files.length()").value(2));
        mvc.perform(get(root + "/" + id + "/minutes").param("day","2026-09-14"))
                .andExpect(jsonPath("$[0].electrical_fields.TotW_MA").value(-3.25)).andExpect(jsonPath("$[0].pv_kw").value(3.25));
        mvc.perform(get(root + "/" + id + "/minutes").param("day","2026-09-15"))
                .andExpect(jsonPath("$[0].field_validity.PhV_phsA").value(false)).andExpect(jsonPath("$[0].pv_kw").value(0));
    }

    @Test
    void pairedPvImportsInferEitherSignFromValidDayAndNightMeasurements() throws Exception {
        var start=OffsetDateTime.parse("2026-09-20T00:00:00+08:00");
        for (int direction : new int[]{1,-1}) {
            String device="profile-meter"+direction;
            var csv=new StringBuilder("device_id,data_time,TotW_MA\n");
            for (int i=0;i<20;i++) {
                csv.append(device).append(',').append(start.plusMinutes(i)).append(',').append(-direction*0.02).append('\n');
                csv.append(device).append(',').append(start.plusHours(12).plusMinutes(i)).append(',').append(direction*5).append('\n');
            }
            var upload=pairedPv(csv.toString());
            var result=mvc.perform(upload).andExpect(status().isAccepted()).andExpect(jsonPath("$.pv_direction").value(direction))
                    .andExpect(jsonPath("$.direction_source").value("profile")).andReturn();
            String id=mapper.readTree(result.getResponse().getContentAsString()).path("import_id").asText();
            mvc.perform(get("/api/v1/stations/A01/training-imports/"+id+"/minutes").param("day","2026-09-20"))
                    .andExpect(jsonPath("$[0].pv_kw").value(0)).andExpect(jsonPath("$[20].pv_kw").value(5))
                    .andExpect(jsonPath("$[20].electrical_fields.TotW_MA").value(direction*5));
        }
        mvc.perform(pairedPv("device_id,data_time,TotW_MA\n202601230004,2026-09-20T12:00:00+08:00,5"))
                .andExpect(status().isUnprocessableEntity());
    }

    @Test
    void acceptsUncertainPvImmediatelyAndRemembersItsConfirmedDirection() throws Exception {
        String raw="device_id,data_time,TotW_MA,quality_flags\n"
                +"undecided,2026-09-20T12:00:00+08:00,-3,\n"
                +"undecided,2026-09-21T12:00:00+08:00,2,\n"
                +"undecided,2026-09-21T12:01:00+08:00,-4,TotW_MA:1\n";
        String body=mvc.perform(pairedPv(raw)).andExpect(status().isAccepted())
                .andExpect(jsonPath("$.direction_source").value("pending")).andReturn().getResponse().getContentAsString();
        String id=mapper.readTree(body).path("import_id").asText();
        String path="/api/v1/stations/A01/training-imports/"+id;
        mvc.perform(get(path+"/minutes").param("day","2026-09-20")).andExpect(jsonPath("$[0].pv_kw").doesNotExist())
                .andExpect(jsonPath("$[0].electrical_fields.TotW_MA").value(-3));
        var confirm=put(path+"/pv-direction").contentType("application/json").content("{\"direction\":-1}");
        mvc.perform(confirm).andExpect(status().isNoContent());
        mvc.perform(confirm).andExpect(status().isNoContent());
        mvc.perform(put(path+"/pv-direction").contentType("application/json").content("{\"direction\":1}"))
                .andExpect(status().isConflict());
        mvc.perform(get(path+"/minutes").param("day","2026-09-20")).andExpect(jsonPath("$[0].pv_kw").value(3));
        mvc.perform(get(path+"/minutes").param("day","2026-09-21")).andExpect(jsonPath("$[0].pv_kw").value(0))
                .andExpect(jsonPath("$[1].pv_kw").doesNotExist());
        mvc.perform(pairedPv(raw)).andExpect(jsonPath("$.import_id").value(id)).andExpect(jsonPath("$.pv_direction").value(-1));
        mvc.perform(pairedPv(raw.replace("09-20","09-19"))).andExpect(jsonPath("$.direction_source").value("history"))
                .andExpect(jsonPath("$.pv_direction").value(-1));
    }

    @Test
    void reusesTheLatestSignedCopyOfTheSameLegacyFile() throws Exception {
        String raw="device_id,data_time,TotW_MA\nlegacy,2026-09-20T12:00:00+08:00,-5\nlegacy,2026-09-20T12:01:00+08:00,4\n";
        String lastId="";
        for (String sign: java.util.List.of("pv_negative","pv_positive")) {
            var file=new MockMultipartFile("file","legacy.csv","text/csv",raw.getBytes(StandardCharsets.UTF_8));
            var res=mvc.perform(multipart("/api/v1/imports").file(file).param("station_id","A01").param("data_type","offline_training")
                    .param("device_role",sign)).andExpect(status().isAccepted()).andReturn();
            lastId=mapper.readTree(res.getResponse().getContentAsString()).path("import_id").asText();
            var at=OffsetDateTime.parse(sign.equals("pv_positive") ? "2026-12-02T08:00:00Z" : "2026-12-01T08:00:00Z");
            jdbc.sql("update training_import set pv_direction=null,direction_source=null,imported_at=:at where import_id=:id")
                    .param("id",lastId).param("at",at).update();
            if (sign.equals("pv_negative"))
                mvc.perform(pairedPv(raw.replace("09-20","09-19"))).andExpect(jsonPath("$.pv_direction").value(-1));
        }
        mvc.perform(pairedPv(raw)).andExpect(status().isAccepted()).andExpect(jsonPath("$.import_id").value(lastId))
                .andExpect(jsonPath("$.direction_source").value("history")).andExpect(jsonPath("$.pv_direction").value(1));
    }

    private static org.springframework.test.web.servlet.request.MockMultipartHttpServletRequestBuilder pairedPv(String csv) {
        var file=new MockMultipartFile("file","pv.csv","text/csv",csv.getBytes(StandardCharsets.UTF_8));
        var upload=multipart("/api/v1/imports").file(file);
        upload.param("station_id","A01").param("data_type","offline_training").param("pair_role","pv");
        return upload;
    }

    @Test
    void assignsExplicitPairRolesAndKeepsAllSourcesAndDaysOfStandardOfflineFiles() throws Exception {
        var csv = new MockMultipartFile("file","several-days.csv","text/csv",("""
                event_time,active_power_kw,phase_a_power_kw,phase_b_power_kw,phase_c_power_kw,coverage_ratio,quality_flag,source_id
                2025-04-07T12:00:00+08:00,7,2,3,2,1,good,first
                2025-04-07T12:00:00+08:00,9,3,3,3,1,good,second
                2025-04-09T13:00:00+08:00,12,4,4,4,1,good,first
                """).getBytes(StandardCharsets.UTF_8));
        var upload=multipart("/api/v1/imports").file(csv).param("station_id","A01").param("data_type","offline_training");
        mvc.perform(multipart("/api/v1/imports").file(csv).param("station_id","A01").param("data_type","offline_training")
                .param("pair_role","pv")).andExpect(status().isUnprocessableEntity());
        String body=mvc.perform(upload).andExpect(status().isAccepted()).andExpect(jsonPath("$.minute_count").value(3))
                .andReturn().getResponse().getContentAsString();
        String id=mapper.readTree(body).path("import_id").asText();
        String minutes="/api/v1/stations/A01/training-imports/"+id+"/minutes";
        mvc.perform(get(minutes).param("day","2025-04-07")).andExpect(jsonPath("$.length()").value(2))
                .andExpect(jsonPath("$[1].electrical_fields.TotW_MA").value(9));
        mvc.perform(get(minutes).param("day","2025-04-09")).andExpect(jsonPath("$[0].electrical_fields.TotW_MA").value(12));
        mvc.perform(upload).andExpect(jsonPath("$.import_id").value(id));
        mvc.perform(get("/api/v1/stations/A01/electrical-minutes").param("from","2025-04-07T12:00:00+08:00")
                .param("to","2025-04-07T12:01:00+08:00")).andExpect(jsonPath("$.length()").value(0));
    }

    @Test
    void importsCsvAndJsonWithActualChannelsAndRejectsMissingPower() throws Exception {
        String csv = """
                event_time,active_power_kw,phase_a_power_kw,phase_b_power_kw,phase_c_power_kw,coverage_ratio,quality_flag,source_id,PhV_phsA
                2024-04-07T08:00:00+08:00,6,2,2,2,1,good,csv-input,224.5
                """;
        String json = """
                [{"station_id":"A01","event_time":"2024-04-07T08:01:00+08:00","active_power_kw":4,
                  "phase_a_power_kw":2,"phase_b_power_kw":1,"phase_c_power_kw":1,"coverage_ratio":1,
                  "quality_flag":"good","source_id":"json-input","electrical_fields":{"PhV_phsA":222.4}}]
                """;
        var csvFile = new MockMultipartFile("file","history.csv","text/csv",csv.getBytes(StandardCharsets.UTF_8));
        var jsonFile = new MockMultipartFile("file","history.json","application/json",json.getBytes(StandardCharsets.UTF_8));
        for (var file : java.util.List.of(csvFile, jsonFile)) {
            mvc.perform(multipart("/api/v1/imports").file(file).param("station_id","A01").param("data_type","main_switch"))
                    .andExpect(status().isAccepted()).andExpect(jsonPath("$.accepted_rows").value(1));
        }
        mvc.perform(get("/api/v1/stations/A01/electrical-minutes").param("from","2024-04-07T08:00:00+08:00")
                .param("to","2024-04-07T08:02:00+08:00")).andExpect(status().isOk())
                .andExpect(jsonPath("$[0].electrical_fields.PhV_phsA").value(224.5))
                .andExpect(jsonPath("$[1].electrical_fields.PhV_phsA").value(222.4));
        var incomplete = mapper.readTree(json);
        ((ObjectNode) incomplete.get(0)).remove("active_power_kw");
        mvc.perform(multipart("/api/v1/imports").file(new MockMultipartFile("file","missing.json","application/json", mapper.writeValueAsBytes(incomplete)))
                .param("station_id","A01").param("data_type","main_switch")).andExpect(status().isUnprocessableEntity());
    }

    @Test
    void archivesObservedCandidatesIdempotentlyAndEnforcesStationPermissions() throws Exception {
        String route = "/api/v1/stations/A01/training-candidates";
        OffsetDateTime start = OffsetDateTime.parse("2024-03-07T08:00:00+08:00");
        var model = (ObjectNode) mapper.readTree("""
                {"schema":1,"model_version":"PV-api-test","station_id":"A01","algorithm":"线性回归",
                "created_at":"2024-03-07T08:16:00+08:00","from":"2024-03-07T08:00:00+08:00","to":"2024-03-07T08:16:00+08:00",
                "sample_count":12,"window_minutes":5,"loss":[2,1],"source_id":"test-meter","label_source":"test-pv",
                "elapsed_ms":300,"features":["总有功","窗口均值","前一分钟有功","窗口标准差"],
                "means":[1,1,1,1],"scales":[1,1,1,1],"weights":[0.4,0,0,0],"bias":1,"interpolate":true}
                """);
        mvc.perform(get(route).header("X-Dev-User", "unassigned-viewer").header("X-Dev-Roles","VIEWER"))
                .andExpect(status().isForbidden());
        mvc.perform(post(route).contentType("application/json").content(model.toString()))
                .andExpect(status().isUnprocessableEntity());
        jdbc.sql("""
                insert into pv_feedback_batch values ('CANDIDATE-TEST-BATCH','A01',:end,:start,:end,1,16,'test-pv','',1,1,1,'good','test',:end)
                """).param("start", start).param("end", start.plusMinutes(16)).update();
        for (int i = 0; i < 16; i++) {
            var t = start.plusMinutes(i);
            jdbc.sql("""
                insert into main_switch_minute(station_id,event_time,arrival_time,active_power_kw,phase_a_power_kw,phase_b_power_kw,
                    phase_c_power_kw,coverage_ratio,quality_flag,source_id,request_id,created_at)
                values ('A01',:t,:t,6,2,2,2,1,'good','test-meter','test',:t)
                """).param("t",t).update();
            jdbc.sql("""
                insert into pv_feedback_point(feedback_point_id,batch_id,station_id,node_id,event_time,period_end,arrival_time,pv_value,
                    value_type,capacity_kw,quality_flag,created_at)
                values (:id,'CANDIDATE-TEST-BATCH','A01','test-pv',:t,:end,:end,2,'average_power',4,'good',:end)
                """).param("id","CANDIDATE-TEST-"+i).param("t",t).param("end",t.plusMinutes(1)).update();
        }
        mvc.perform(post(route).contentType("application/json").content(model.toString()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.model_version").value("PV-api-test"));
        mvc.perform(post(route).contentType("application/json").content(model.toString())).andExpect(status().isOk());
        mvc.perform(get(route)).andExpect(status().isOk()).andExpect(jsonPath("$[0].loss[1]").value(1));
        mvc.perform(post(route).contentType("application/json").content(model.deepCopy().put("bias",2).toString()))
                .andExpect(status().isConflict());
        mvc.perform(post(route).contentType("application/json").content(model.deepCopy().put("schema",2).put("model_version","PV-schema2-test").toString()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.schema").value(2));
        var historical = model.deepCopy().put("schema",2).put("model_version","PV-history-test")
                .put("source_id","mqtt:202601230004").put("label_source","202601230001")
                .put("main_import_id", importDeviceWindow("202601230004", start, 6))
                .put("label_import_id", importDeviceWindow("202601230001", start, -2));
        mvc.perform(post(route).contentType("application/json").content(historical.toString())).andExpect(status().isOk());
        var multiDay=historical.deepCopy().put("model_version","PV-multi-day")
                .put("main_import_id",importDeviceWindow("202601230004",start,6,1500))
                .put("label_import_id",importDeviceWindow("202601230001",start,-2,1500))
                .put("to",start.plusMinutes(1500).toString()).put("sample_count",1480);
        mvc.perform(post(route).contentType("application/json").content(multiDay.toString())).andExpect(status().isOk());
        historical.put("label_import_id",historical.get("main_import_id").asText()).put("model_version","PV-wrong-file");
        mvc.perform(post(route).contentType("application/json").content(historical.toString())).andExpect(status().isUnprocessableEntity());
        model.withArray("scales").removeAll().add(0).add(1).add(1).add(1);
        mvc.perform(post(route).contentType("application/json").content(model.toString()))
                .andExpect(status().isUnprocessableEntity());
        mvc.perform(delete(route + "/PV-api-test").header("X-Dev-User", "unassigned-viewer").header("X-Dev-Roles","VIEWER"))
                .andExpect(status().isForbidden());
        mvc.perform(delete(route + "/PV-api-test")).andExpect(status().isNoContent());
        mvc.perform(get(route)).andExpect(jsonPath("$[?(@.model_version == 'PV-api-test')]").isEmpty());
    }

    private String importDeviceWindow(String device, OffsetDateTime start, int power) throws Exception {
        return importDeviceWindow(device,start,power,16);
    }

    private String importDeviceWindow(String device, OffsetDateTime start, int power, int minutes) throws Exception {
        var csv = new StringBuilder("device_id,data_time,TotW_MA\n");
        for (int i=0; i<minutes; i++) {
            csv.append(device).append(',').append(start.plusMinutes(i).plusSeconds(43)).append(',').append(power).append('\n');
        }
        var file = new MockMultipartFile("file", device+".csv", "text/csv", csv.toString().getBytes(StandardCharsets.UTF_8));
        String body = mvc.perform(multipart("/api/v1/imports").file(file).param("station_id","A01").param("data_type","offline_training"))
                .andExpect(status().isAccepted()).andReturn().getResponse().getContentAsString();
        return mapper.readTree(body).get("import_id").asText();
    }
}

