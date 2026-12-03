package com.sgcc.powergrid.model;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sgcc.powergrid.common.ApiException;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.time.format.DateTimeParseException;
import java.util.List;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/stations/{stationId}/training-candidates")
@PreAuthorize("@stationAccess.canAccess(#stationId, authentication)")
public class TrainingCandidateController {
    private static final List<String> FEATURES = List.of("总有功", "窗口均值", "前一分钟有功", "窗口标准差");
    private static final Set<String> KEYS = Set.of("schema", "model_version", "station_id", "algorithm", "created_at",
            "from", "to", "sample_count", "window_minutes", "loss", "source_id", "label_source", "elapsed_ms",
            "features", "means", "scales", "weights", "bias", "interpolate");

    private final JdbcClient jdbc;
    private final ObjectMapper mapper;

    public TrainingCandidateController(JdbcClient jdbc, ObjectMapper mapper) {
        this.jdbc = jdbc;
        this.mapper = mapper;
    }

    @GetMapping
    public List<JsonNode> list(@PathVariable String stationId) {
        return jdbc.sql("""
                select artifact from training_candidate_model where station_id = :station and deleted_at is null
                order by archived_at desc, model_version desc
                """).param("station", stationId).query(String.class).list().stream().map(this::parse).toList();
    }

    @DeleteMapping("/{version}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @PreAuthorize("hasAnyRole('ADMIN', 'OPERATOR') and @stationAccess.canAccess(#stationId, authentication)")
    public void delete(@PathVariable String stationId, @PathVariable String version) {
        // Validation receipts retain their version reference after a candidate is removed.
        jdbc.sql("""
                update training_candidate_model set deleted_at=current_timestamp, artifact='{}'
                where station_id=:station and model_version=:version and deleted_at is null
                """).param("station", stationId).param("version", version).update();
    }

    @PostMapping
    @Transactional
    @PreAuthorize("hasAnyRole('ADMIN', 'OPERATOR') and @stationAccess.canAccess(#stationId, authentication)")
    public JsonNode archive(@PathVariable String stationId, @RequestBody JsonNode model, Authentication auth) {
        validate(stationId, model);
        String version = model.get("model_version").textValue();
        var existing = jdbc.sql("""
                select case when deleted_at is null then artifact else '' end from training_candidate_model
                where station_id = :station and model_version = :version
                """).param("station", stationId).param("version", version);
        var previous = existing.query(String.class).optional();
        if (previous.isPresent()) return verifyIdentical(model, previous.get());

        OffsetDateTime from = date(model, "from");
        OffsetDateTime to = date(model, "to");
        long readings = model.has("main_import_id") ? importedCount(stationId, model, from, to, false) : jdbc.sql("""
                select count(*) from main_switch_minute where station_id = :station and source_id = :source
                    and event_time >= :from and event_time < :to
                """).param("station", stationId).param("source", model.get("source_id").textValue())
                .param("from", from).param("to", to).query(Long.class).single();
        long labels = model.has("label_import_id") ? importedCount(stationId, model, from, to, true) : jdbc.sql("""
                select count(distinct event_time) from pv_feedback_point where station_id = :station and node_id = :source
                    and event_time >= :from and event_time < :to and value_type = 'average_power' and quality_flag = 'good'
                    and arrival_time <= current_timestamp
                """).param("station", stationId).param("source", model.get("label_source").textValue())
                .param("from", from).param("to", to).query(Long.class).single();
        int count = model.get("sample_count").intValue();
        if (Math.min(readings, labels) < count) throw invalid("采集窗口内的实测记录或有效光伏标签与样本数量不符");
        if (model.has("main_import_id") && model.has("label_import_id")) {
            long aligned = jdbc.sql("""
                    select count(*) from training_import a join training_import_minute x on x.import_id=a.import_id
                    join training_import_minute y on y.event_time=x.event_time join training_import b on b.import_id=y.import_id
                    where (a.import_id=:main or a.file_group_id=:main) and (b.import_id=:pv or b.file_group_id=:pv)
                      and a.station_id=:station and b.station_id=:station and a.meter_role='main_switch' and b.meter_role='pv'
                      and a.source_id=:meter and b.source_id=:label and y.quality_flag='good' and y.pv_kw is not null
                      and x.event_time>=:from and x.event_time<:to
                    """).param("station",stationId).param("main",model.path("main_import_id").asText())
                    .param("pv",model.path("label_import_id").asText()).param("meter",model.path("source_id").asText())
                    .param("label",model.path("label_source").asText()).param("from",from).param("to",to).query(Long.class).single();
            if (aligned < count) throw invalid("所选文件的同分钟实测记录不足");
        }
        int inserted = jdbc.sql("""
                insert into training_candidate_model(station_id, model_version, artifact, created_by)
                values (:station, :version, :artifact, :user) on conflict do nothing
                """).param("station", stationId).param("version", version).param("artifact", model.toString())
                .param("user", auth.getName()).update();
        return inserted == 1 ? model : verifyIdentical(model, existing.query(String.class).single());
    }

    private long importedCount(String station, JsonNode model, OffsetDateTime from, OffsetDateTime to, boolean pv) {
        return jdbc.sql("""
                select count(*) from training_import f join training_import_minute m on f.import_id=m.import_id
                where (f.import_id=:id or f.file_group_id=:id) and f.station_id=:station and f.source_id=:source and f.meter_role=:role
                  and m.event_time>=:from and m.event_time<:to and (:role='main_switch' or (m.quality_flag='good' and m.pv_kw is not null))
                """).param("id", model.path(pv ? "label_import_id" : "main_import_id").asText())
                .param("station", station).param("role", pv ? "pv" : "main_switch")
                .param("source", model.path(pv ? "label_source" : "source_id").asText())
                .param("from", from).param("to", to).query(Long.class).single();
    }

    private JsonNode verifyIdentical(JsonNode candidate, String archive) {
        if (archive.isEmpty()) throw new ApiException(HttpStatus.CONFLICT, "CANDIDATE_DELETED", "该候选模型版本已删除");
        JsonNode existing = parse(archive);
        if (!existing.equals(candidate)) {
            throw new ApiException(HttpStatus.CONFLICT, "CANDIDATE_VERSION_EXISTS", "该模型版本已归档且参数不同");
        }
        return existing;
    }

    private JsonNode parse(String archive) {
        try {
            return mapper.readTree(archive);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("候选模型归档内容无法读取", e);
        }
    }

    private static void validate(String station, JsonNode model) {
        int optionalKeys = 0;
        for (String key : List.of("main_import_id", "label_import_id")) {
            if (!model.has(key)) continue;
            if (!model.path(key).asText("").matches("[a-f0-9]{64}")) throw invalid("历史数据来源无效");
            optionalKeys++;
        }
        if (!model.isObject() || model.size() != KEYS.size()+optionalKeys || !KEYS.stream().allMatch(model::hasNonNull)
                || !intBetween(model.get("schema"), 1, 2) || !station.equals(model.get("station_id").textValue())
                || !model.get("model_version").asText("").matches("PV-[a-zA-Z0-9-]{6,70}")
                || !List.of("线性回归", "岭回归").contains(model.get("algorithm").asText(""))
                || !List.of(5, 15, 30).contains(model.get("window_minutes").asInt())
                || !intBetween(model.get("window_minutes"), 5, 30) || !intBetween(model.get("sample_count"), 12, Integer.MAX_VALUE)
                || !model.get("interpolate").isBoolean() || !finite(model.get("bias")) || !finite(model.get("elapsed_ms"))
                || model.get("elapsed_ms").doubleValue() < 0) throw invalid("候选模型格式或训练配置无效");

        for (String key : List.of("label_source", "source_id")) {
            JsonNode value = model.get(key);
            if (!value.isTextual() || value.textValue().isBlank() || value.textValue().length() > 160) throw invalid("训练数据源标识无效");
        }
        JsonNode features = model.get("features");
        if (!features.isArray() || features.size() != FEATURES.size()) throw invalid("特征数量不匹配");
        for (int i = 0; i < FEATURES.size(); i++) {
            if (!FEATURES.get(i).equals(features.get(i).textValue())) throw invalid("训练特征定义不匹配");
        }
        for (String key : List.of("means", "scales", "weights", "loss")) {
            JsonNode values = model.get(key);
            boolean loss = "loss".equals(key);
            if (!values.isArray() || (loss ? values.size() < 1 || values.size() > 400 : values.size() != FEATURES.size()))
                throw invalid("模型系数或损失序列的长度无效");
            for (JsonNode value : values) {
                if (!finite(value) || ("scales".equals(key) && value.doubleValue() <= 0) || (loss && value.doubleValue() < 0))
                    throw invalid("模型系数或损失值无效");
            }
        }
        OffsetDateTime from = date(model, "from");
        OffsetDateTime to = date(model, "to");
        date(model, "created_at");
        long duration = Duration.between(from, to).toMinutes();
        boolean pairedFiles = model.has("main_import_id") && model.has("label_import_id");
        if (duration < model.get("sample_count").asInt() || (!pairedFiles && duration > 1440)) throw invalid("训练样本时段无效");
    }

    private static boolean intBetween(JsonNode value, int min, int max) {
        return value.isIntegralNumber() && value.canConvertToInt() && value.intValue() >= min && value.intValue() <= max;
    }

    private static boolean finite(JsonNode value) {
        return value.isNumber() && Double.isFinite(value.doubleValue());
    }

    private static OffsetDateTime date(JsonNode obj, String key) {
        try {
            return OffsetDateTime.parse(obj.get(key).asText(""));
        } catch (DateTimeParseException e) {
            throw invalid("训练时间格式无效");
        }
    }

    private static ApiException invalid(String message) {
        return new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "INVALID_TRAINING_CANDIDATE", message);
    }
}

