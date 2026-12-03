package com.sgcc.powergrid.station;

import com.sgcc.powergrid.common.ApiException;
import com.sgcc.powergrid.measurement.ElectricalFields;
import com.sgcc.powergrid.measurement.DeviceHistoryImport;
import java.time.Duration;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/stations/{stationId}")
@PreAuthorize("@stationAccess.canAccess(#stationId, authentication)")
public class StationElectricalController {
    private final JdbcClient jdbc;
    private final DeviceHistoryImport history;

    public StationElectricalController(JdbcClient jdbc, DeviceHistoryImport history) {
        this.jdbc = jdbc;
        this.history = history;
    }

    @GetMapping("/training-imports")
    public Map<String, Object> catalog(@PathVariable String stationId) {
        var dates = jdbc.sql("""
                select cast(event_time at time zone 'Asia/Shanghai' as date) as data_day from main_switch_minute where station_id=:s
                union
                select cast(event_time at time zone 'Asia/Shanghai' as date) as data_day from pv_feedback_point
                    where station_id=:s and value_type='average_power' and arrival_time<=current_timestamp
                order by 1 desc
                """).param("s", stationId).query(LocalDate.class).list();
        return Map.of("collection_dates", dates, "files", history.list(stationId));
    }

    @GetMapping("/training-imports/{importId}/minutes")
    public List<Map<String, Object>> importedMinutes(@PathVariable String stationId, @PathVariable String importId,
            @RequestParam LocalDate day) {
        return history.minutes(stationId, importId, day);
    }

    public record PvDirection(int direction) {}

    @PutMapping("/training-imports/{importId}/pv-direction")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @PreAuthorize("hasAnyRole('ADMIN', 'OPERATOR') and @stationAccess.canAccess(#stationId, authentication)")
    public void confirmDirection(@PathVariable String stationId, @PathVariable String importId, @RequestBody PvDirection value) {
        history.confirmDirection(stationId, importId, value.direction());
    }

    @GetMapping("/electrical-minutes")
    public List<Map<String, Object>> minutes(@PathVariable String stationId,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME) OffsetDateTime from,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME) OffsetDateTime to) {
        checkRange(from, to);
        return jdbc.sql("""
                select station_id, event_time, active_power_kw, phase_a_power_kw, phase_b_power_kw,
                       phase_c_power_kw, reactive_power_kvar, voltage, current_ampere as current, power_factor as pf,
                       quality_flag, coverage_ratio, source_id, measurement_time, frame_time,
                       electrical_fields_json, field_validity_json
                from main_switch_minute where station_id = :station and event_time >= :from and event_time < :to
                order by event_time
                """).param("station", stationId).param("from", from).param("to", to).query().listOfRows()
                .stream().map(raw -> {
                    Map<String, Object> row = new LinkedHashMap<>(raw);
                    row.put("electrical_fields", ElectricalFields.values(row.remove("electrical_fields_json")));
                    row.put("field_validity", ElectricalFields.validity(row.remove("field_validity_json")));
                    return row;
                }).toList();
    }

    @GetMapping("/measured-pv-minutes")
    public List<Map<String, Object>> feedback(@PathVariable String stationId,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME) OffsetDateTime from,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME) OffsetDateTime to) {
        checkRange(from, to);
        return jdbc.sql("""
                select event_time, period_end, arrival_time, node_id, pv_value, quality_flag, measurement_time, frame_time, electrical_fields_json
                from pv_feedback_point where station_id = :station and value_type = 'average_power'
                    and event_time >= :from and event_time < :to and arrival_time <= current_timestamp
                order by event_time, node_id, arrival_time, feedback_point_id
                """).param("station", stationId).param("from", from).param("to", to).query().listOfRows()
                .stream().map(raw -> {
                    Map<String,Object> row = new LinkedHashMap<>(raw);
                    row.put("electrical_fields", ElectricalFields.values(row.remove("electrical_fields_json")));
                    return row;
                }).toList();
    }

    private static void checkRange(OffsetDateTime from, OffsetDateTime to) {
        if (!from.isBefore(to) || Duration.between(from, to).compareTo(Duration.ofMinutes(1441)) > 0) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "INVALID_TIME_RANGE", "请选择不超过一天的采集窗口");
        }
    }
}

