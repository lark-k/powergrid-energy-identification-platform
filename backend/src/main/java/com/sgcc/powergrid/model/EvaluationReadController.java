package com.sgcc.powergrid.model;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/stations/{stationId}")
@PreAuthorize("@stationAccess.canAccess(#stationId, authentication)")
public class EvaluationReadController {
    private final JdbcClient jdbc;

    public EvaluationReadController(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @GetMapping("/model-validation/pairs")
    public List<EvaluationPoint> pairs(@PathVariable String stationId, @RequestParam String version,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate day) {
        var from = day.atStartOfDay().atOffset(ZoneOffset.ofHours(8));
        return jdbc.sql("""
                with ranked_feedback as (
                    select p.event_time, p.node_id, p.quality_flag, b.node_coverage_ratio,
                           case when p.value_type = 'average_power' then p.pv_value
                                when p.value_type = 'energy' then p.pv_value * 60 end as kw,
                           row_number() over (partition by p.node_id, p.event_time
                               order by p.arrival_time desc, p.created_at desc, p.feedback_point_id desc) as priority
                    from pv_feedback_point p join pv_feedback_batch b on b.batch_id = p.batch_id
                    where p.station_id = :stationId and p.event_time >= :from and p.event_time < :to
                      and p.period_end = p.event_time + interval '1' minute and p.arrival_time <= current_timestamp
                ), feedback as (
                    select event_time, sum(kw) as measured from ranked_feedback where priority = 1
                    group by event_time
                    having min(case when quality_flag = 'good' and kw is not null
                                              and node_coverage_ratio >= 0.999 then 1 else 0 end) = 1
                )
                select r.event_time, r.initial_pv_kw, f.measured
                from pv_separation_result r join feedback f on f.event_time = r.event_time
                where r.station_id = :stationId and r.model_version = :version and r.deployment_role = 'active'
                  and r.quality_status in ('good', 'warning')
                  and r.event_time >= :from and r.event_time < :to
                order by r.event_time
                """).param("stationId", stationId).param("from", from).param("to", from.plusDays(1))
                .param("version", version)
                .query((rs, row) -> new EvaluationPoint(rs.getObject(1, OffsetDateTime.class),
                        rs.getDouble(2), rs.getDouble(3))).list();
    }

    @GetMapping("/model-deployments")
    public List<Map<String, Object>> deployments(@PathVariable String stationId, @RequestParam String version) {
        return jdbc.sql("""
                select task, station_id, model_version, previous_model_version, deployment_role, status, deployed_at, retired_at
                from model_deployment where model_version = :version and (station_id = :stationId or station_id is null)
                order by deployed_at desc
                """).param("stationId", stationId).param("version", version).query().listOfRows();
    }

    public record EvaluationPoint(OffsetDateTime at, double estimated, double measured) {}
}
