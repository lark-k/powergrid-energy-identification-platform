package com.sgcc.powergrid.model;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sgcc.powergrid.common.ApiException;
import com.sgcc.powergrid.measurement.ElectricalFields;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/stations/{stationId}/model-evaluations")
public class CandidateEvaluationController {
    private final JdbcClient jdbc;
    private final ObjectMapper mapper;

    public CandidateEvaluationController(JdbcClient jdbc, ObjectMapper mapper) {
        this.jdbc = jdbc;
        this.mapper = mapper;
    }

    @GetMapping
    @PreAuthorize("@stationAccess.canAccess(#stationId,authentication)")
    public List<Map<String,Object>> history(@PathVariable String stationId, Authentication auth) {
        boolean admin = auth.getAuthorities().stream().anyMatch(a -> a.getAuthority().equals("ROLE_ADMIN"));
        return jdbc.sql("""
            select evaluation_id, model_version, target_station, data_day, label_source, evaluation_kind,
                   sample_count, mae_kw, rmse_kw, r2, completed_at, completed_by
            from training_candidate_evaluation e where e.station_id = :station and
                (:admin or exists (select 1 from user_station_role u where u.station_id = e.target_station and u.user_id = :user))
            order by completed_at desc, evaluation_id
            """).param("station",stationId).param("user",auth.getName()).param("admin",admin).query().listOfRows();
    }

    @GetMapping("/{evaluationId}/points")
    @PreAuthorize("@stationAccess.canAccess(#stationId,authentication)")
    public JsonNode archivedPoints(@PathVariable String stationId, @PathVariable String evaluationId,
            Authentication auth) throws java.io.IOException {
        boolean admin = auth.getAuthorities().stream().anyMatch(a -> a.getAuthority().equals("ROLE_ADMIN"));
        String payload = jdbc.sql("""
                select points_json from training_candidate_evaluation e where e.station_id=:s and e.evaluation_id=:id
                and (:admin or exists(select 1 from user_station_role u where u.station_id=e.target_station and u.user_id=:user))
                """).param("s",stationId).param("id",evaluationId).param("admin",admin).param("user",auth.getName())
                .query(String.class).optional().orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND,"EVALUATION_NOT_FOUND","未找到可访问的验证记录"));
        return mapper.readTree(payload);
    }

    @PostMapping
    @Transactional
    @PreAuthorize("hasAnyRole('OPERATOR','ADMIN') and @stationAccess.canAccess(#stationId,authentication) and @stationAccess.canAccess(#target,authentication)")
    public List<EvaluationReadController.EvaluationPoint> evaluate(@PathVariable String stationId,
            @RequestParam String version, @RequestParam String target, @RequestParam LocalDate day,
            Authentication auth) throws java.io.IOException {
        var artifact = jdbc.sql("select artifact from training_candidate_model where station_id=:s and model_version=:v and deleted_at is null")
                .param("s",stationId).param("v",version).query(String.class).optional()
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND,"CANDIDATE_NOT_FOUND","该台区未归档此候选模型"));
        var model = mapper.readTree(artifact);
        var from = day.atStartOfDay().atOffset(ZoneOffset.ofHours(8));
        var to = from.plusDays(1);
        boolean sameStation = target.equals(stationId);
        if (sameStation && from.toInstant().isBefore(Instant.parse(model.path("to").asText()))
                && to.toInstant().isAfter(Instant.parse(model.path("from").asText()))) {
            throw new ApiException(HttpStatus.UNPROCESSABLE_ENTITY,"TRAINING_OVERLAP","该日期与训练数据重叠，请选择独立验证日期");
        }
        var labels = loadLabels(target,from,to);
        String label = sameStation ? model.path("label_source").asText() : labels.size() == 1 ? labels.keySet().iterator().next() : null;
        if (label == null) throw new ApiException(HttpStatus.UNPROCESSABLE_ENTITY,"AMBIGUOUS_FEEDBACK","目标台区缺少唯一可对照的光伏实测源");
        var raw = loadReadings(target,from,to,model.path("schema").asInt(1) >= 2);
        var points = infer(model,raw,labels.getOrDefault(label,Map.of()),sameStation);
        if (points.isEmpty()) return points;
        var payload = mapper.writeValueAsString(points);
        // Repeating the same validation over unchanged source data retains one immutable receipt.
        String key = UUID.nameUUIDFromBytes(String.join("|",stationId,version,target,day.toString(),label,payload)
                .getBytes(StandardCharsets.UTF_8)).toString();
        double mean = points.stream().mapToDouble(EvaluationReadController.EvaluationPoint::measured).average().orElseThrow();
        double abs = 0, squared = 0, variance = 0;
        for (var p : points) {
            double error = p.estimated() - p.measured();
            abs += Math.abs(error);
            squared += error * error;
            variance += Math.pow(p.measured() - mean, 2);
        }
        jdbc.sql("""
            insert into training_candidate_evaluation (evaluation_id, station_id, model_version, target_station, data_day,
                label_source, evaluation_kind, sample_count, mae_kw, rmse_kw, r2, points_json, completed_at, completed_by)
            values (:key,:s,:v,:target,:day,:label,'independent_candidate',:n,:mae,:rmse,:r2,:points,current_timestamp,:user)
            on conflict do nothing
            """).param("key",key).param("s",stationId).param("v",version).param("target",target).param("day",day)
                .param("label",label).param("n",points.size()).param("mae",abs/points.size())
                .param("rmse",Math.sqrt(squared/points.size())).param("r2",variance > 1e-10 ? 1 - squared/variance : null)
                .param("points",payload).param("user",auth.getName()).update();
        return points;
    }

    private Map<String,Map<Instant,Double>> loadLabels(String station, OffsetDateTime from, OffsetDateTime to) {
        var labels = new HashMap<String,Map<Instant,Double>>();
        jdbc.sql("""
                select node_id,event_time,pv_value,quality_flag from pv_feedback_point
                where station_id=:s and value_type='average_power' and event_time >= :f and event_time < :t
                  and period_end = event_time + interval '1' minute and arrival_time <= current_timestamp
                order by event_time,node_id,arrival_time,feedback_point_id
                """).param("s",station).param("f",from).param("t",to).query(rs -> {
                    while (rs.next()) {
                        var byTime = labels.computeIfAbsent(rs.getString(1), k -> new HashMap<>());
                        var at = rs.getObject(2,OffsetDateTime.class).toInstant();
                        double value = rs.getDouble(3);
                        if ("good".equals(rs.getString(4)) && Double.isFinite(value)) byTime.put(at,value);
                        else byTime.remove(at);
                    }
                    return labels;
                });
        return labels;
    }

    private List<Reading> loadReadings(String station, OffsetDateTime from, OffsetDateTime to, boolean preserveExplicitNull) {
        return jdbc.sql("""
                select event_time,source_id,active_power_kw,quality_flag,electrical_fields_json,field_validity_json
                from main_switch_minute where station_id=:s and event_time >= :f and event_time < :t order by event_time
                """).param("s",station).param("f",from).param("t",to).query((r,i) -> {
                    var fields = ElectricalFields.values(r.getString(5));
                    Double raw = fields.get("TotW_MA");
                    if (raw == null && (!preserveExplicitNull || !fields.containsKey("TotW_MA"))) raw = r.getObject(3,Double.class);
                    Boolean valid = ElectricalFields.validity(r.getString(6)).get("TotW_MA");
                    String quality = r.getString(4);
                    boolean good = raw != null && Double.isFinite(raw) && !"missing".equals(quality)
                            && !Boolean.FALSE.equals(valid) && (!"warning".equals(quality) || Boolean.TRUE.equals(valid));
                    return new Reading(r.getObject(1,OffsetDateTime.class),r.getString(2),raw,good);
                }).list();
    }

    record Reading(OffsetDateTime at,String source,Double raw,boolean valid) {
        boolean follows(Reading previous) {
            return java.util.Objects.equals(source,previous.source) && Duration.between(previous.at,at).equals(Duration.ofMinutes(1));
        }
    }

    private static final int MAX_MISSING_MINUTES = 3;

    private static List<Reading> includeMissingMinutes(List<Reading> readings) {
        List<Reading> result = new ArrayList<>();
        Reading previous = null;
        for (var reading : readings) {
            if (previous != null && java.util.Objects.equals(previous.source,reading.source)) {
                var interval = Duration.between(previous.at,reading.at);
                long minutes = interval.toMinutes();
                if (minutes > 1 && minutes <= MAX_MISSING_MINUTES + 1 && interval.equals(Duration.ofMinutes(minutes))) {
                    for (int n = 1; n < minutes; n++)
                        result.add(new Reading(previous.at.plusMinutes(n),previous.source,null,false));
                }
            }
            result.add(reading);
            previous = reading;
        }
        return result;
    }

    private static Double[] cleanValues(List<Reading> rows, int maximumGap) {
        var result = new Double[rows.size()];
        int lastObserved = -1;
        for (int i = 0; i < rows.size(); i++) {
            var r = rows.get(i);
            if (i > 0 && !r.follows(rows.get(i-1))) lastObserved = -1;
            if (!r.valid) {
                if (r.raw != null) lastObserved = -1;
                continue;
            }
            result[i] = r.raw;
            if (lastObserved >= 0 && i - lastObserved - 1 <= maximumGap) {
                double start = result[lastObserved];
                for (int j=lastObserved+1; j<i; j++)
                    result[j] = start + (r.raw-start) * (j-lastObserved) / (i-lastObserved);
            }
            lastObserved = i;
        }
        return result;
    }

    static List<EvaluationReadController.EvaluationPoint> infer(JsonNode model, List<Reading> recordedRows,
            Map<Instant,Double> labels, boolean sameStation) {
        if (model.path("schema").asInt(1) < 2) return inferSeries(model,recordedRows,labels,sameStation);
        // The SQL range is one station and one Shanghai business day. Build an independent timeline per meter.
        Map<String,List<Reading>> byMeter = new HashMap<>();
        for (var row : recordedRows)
            byMeter.computeIfAbsent(row.source, ignored -> new ArrayList<>()).add(row);
        return byMeter.values().stream().flatMap(rows -> inferSeries(model,rows,labels,sameStation).stream())
                .sorted(java.util.Comparator.comparing(EvaluationReadController.EvaluationPoint::at)).toList();
    }

    private static List<EvaluationReadController.EvaluationPoint> inferSeries(JsonNode model, List<Reading> recordedRows,
            Map<Instant,Double> labels, boolean sameStation) {
        int window = model.path("window_minutes").asInt();
        if (window < 2 || window > 60) throw new ApiException(HttpStatus.UNPROCESSABLE_ENTITY,"INVALID_MODEL","模型窗口超出支持范围");
        var results = new ArrayList<EvaluationReadController.EvaluationPoint>();
        boolean interpolate = model.path("interpolate").asBoolean();
        boolean includeUnreported = model.path("schema").asInt(1) >= 2 && interpolate;
        // Schema 1 could repair an existing row with a missing value only. Schema 2 additionally grids short reporting gaps.
        var rows = includeUnreported ? includeMissingMinutes(recordedRows) : recordedRows;
        var clean = cleanValues(rows,interpolate ? includeUnreported ? MAX_MISSING_MINUTES : 1 : 0);
        int continuous = 0;
        for (int i = 0; i < rows.size(); i++) {
            var r = rows.get(i);
            if (i == 0 || !r.follows(rows.get(i-1))) continuous = 0;
            if (clean[i] == null) { continuous = 0; continue; }
            continuous++;
            Double measured = labels.get(r.at.toInstant());
            if (!r.valid || continuous < window || measured == null || sameStation && !model.path("source_id").asText().equals(r.source)) continue;
            double mean = 0, variance = 0;
            for (int j=i-window+1; j<=i; j++) mean += clean[j];
            mean /= window;
            for (int j=i-window+1; j<=i; j++) variance += Math.pow(clean[j]-mean,2);
            double[] features = {clean[i],mean,clean[i-1],Math.sqrt(variance/window)};
            double estimate = model.path("bias").asDouble();
            for (int j=0; j<features.length; j++) {
                estimate += model.path("weights").get(j).asDouble() *
                        (features[j]-model.path("means").get(j).asDouble()) / model.path("scales").get(j).asDouble();
            }
            if (Double.isFinite(estimate)) results.add(new EvaluationReadController.EvaluationPoint(r.at,Math.max(0,estimate),measured));
        }
        return results;
    }
}
