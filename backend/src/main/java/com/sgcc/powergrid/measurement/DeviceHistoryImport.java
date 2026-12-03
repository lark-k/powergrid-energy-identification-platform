package com.sgcc.powergrid.measurement;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.dataformat.csv.CsvMapper;
import com.fasterxml.jackson.dataformat.csv.CsvParser;
import com.fasterxml.jackson.dataformat.csv.CsvSchema;
import com.sgcc.powergrid.common.ApiException;
import com.sgcc.powergrid.feedback.FeedbackModels.BatchRequest;
import com.sgcc.powergrid.integration.mqtt.MqttTelemetryProperties;
import com.sgcc.powergrid.integration.mqtt.MqttTelemetryProperties.DeviceBinding;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeParseException;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;

@Service
public class DeviceHistoryImport {
    private static final ZoneOffset STATION_OFFSET = ZoneOffset.ofHours(8);
    private static final CsvMapper CSV = new CsvMapper().enable(CsvParser.Feature.TRIM_SPACES)
            .enable(CsvParser.Feature.SKIP_EMPTY_LINES);
    private final Map<String, DeviceBinding> bindings;
    private final JdbcClient jdbc;
    private final JdbcTemplate writer;

    public DeviceHistoryImport(MqttTelemetryProperties meters, JdbcClient jdbc, JdbcTemplate writer) {
        this.bindings = meters.deviceBindings();
        this.jdbc = jdbc;
        this.writer = writer;
    }

    public static boolean hasDeviceHeader(String text) {
        String header = text.lines().findFirst().orElse("").replace("\"", "");
        return java.util.Arrays.stream(header.split(",")).anyMatch(key -> key.trim().equals("device_id"));
    }

    private record Minute(OffsetDateTime at, OffsetDateTime measured, OffsetDateTime reported,
                          Map<String, Double> fields, Map<String, Boolean> validity, String quality, Double pv) {}
    private record ImportMeter(String role, int direction, String basis) {}

    @Transactional
    public Map<String, Object> store(MultipartFile file, String text, String station, String requestedRole, String expectedRole) {
        var minutes = new TreeMap<OffsetDateTime, Minute>();
        String device = null;
        int rows = 0;
        var reader = CSV.readerFor(new TypeReference<Map<String, String>>() {}).with(CsvSchema.emptySchema().withHeader());
        try (var records = reader.<Map<String, String>>readValues(text)) {
            while (records.hasNextValue()) {
                var row = records.nextValue();
                rows++;
                if (device == null) {
                    device = row.getOrDefault("device_id", "");
                    if (device.isBlank() || device.length() > 150 || !row.containsKey("data_time")
                            || ElectricalFields.NAMES.stream().noneMatch(row::containsKey)) {
                        throw invalid("装置 CSV 需要 device_id、data_time 和采集数据项");
                    }
                }
                if (!device.equals(row.get("device_id"))) throw invalid("请按装置分别导入 CSV 文件");
                var measured = parseTime(row.get("data_time"), rows + 1, "data_time");
                var report = row.get("report_time");
                var reported = report == null || report.isBlank() ? null : parseTime(report, rows + 1, "report_time");
                var at = measured.withOffsetSameInstant(STATION_OFFSET).truncatedTo(ChronoUnit.MINUTES);
                var fields = new LinkedHashMap<String, Double>();
                var validity = new LinkedHashMap<String, Boolean>();
                for (var field : ElectricalFields.NAMES) {
                    var cell = row.get(field);
                    if (cell == null || cell.isBlank()) continue;
                    try {
                        var value = Double.parseDouble(cell);
                        if (Double.isFinite(value)) fields.put(field, value);
                        else validity.put(field, false);
                    } catch (NumberFormatException ignored) {
                        validity.put(field, false);
                    }
                }
                String quality = "good";
                for (String flag : row.getOrDefault("quality_flags", "").split("\\|")) {
                    if (flag.isBlank() || flag.equals("0") || flag.equalsIgnoreCase("good")) continue;
                    String[] parts = flag.split(":", 2);
                    if (parts.length == 2 && ElectricalFields.NAMES.contains(parts[0])) {
                        if (!parts[1].equals("0")) validity.put(parts[0], false);
                    } else quality = "warning";
                }
                var minute = new Minute(at, measured, reported, fields, validity, quality, null);
                // Several frames may land in one natural minute. Keep its latest measurement, then report.
                minutes.merge(at, minute, (a, b) -> BY_MEASUREMENT.compare(a, b) > 0 ? a : b);
            }
        } catch (IOException e) {
            throw invalid("CSV 第 " + (rows + 2) + " 行无法解析，请检查列数和引号");
        }
        if (minutes.isEmpty()) throw invalid("CSV 没有采集记录");
        byte[] contents = text.getBytes(StandardCharsets.UTF_8);
        var meter = resolveMeter(device, station, requestedRole, expectedRole, minutes.values(), contents);
        requireRole(meter.role(), expectedRole);
        boolean pv = meter.role().equals("pv");
        String source = pv ? device : "mqtt:" + device;
        // Preserve the original signed import IDs (the direction was serialized as a double).
        String id = contentId(station + "|" + meter.role() + "|" + (double)meter.direction(), contents);
        if (pv && meter.direction()!=0) {
            String pendingId=contentId(station+"|pv|0.0", contents);
            if (jdbc.sql("select count(*) from training_import where station_id=:s and import_id=:id and pv_direction=:d")
                    .param("s",station).param("id",pendingId).param("d",meter.direction()).query(Long.class).single()>0) id=pendingId;
        }
        persist(file, station, id, null, source, meter, minutes);
        var result=new LinkedHashMap<>(receipt(id, rows, minutes.size(), minutes.firstKey(), source, meter.role()));
        if (pv) { result.put("pv_direction",meter.direction()); result.put("direction_source",meter.basis()); }
        return result;
    }

    @Transactional
    public Map<String,Object> storeMain(MultipartFile file, String station, List<MainSwitchMinutePoint> points) throws IOException {
        var sources = new LinkedHashMap<String,TreeMap<OffsetDateTime,Minute>>();
        for (var point : points) {
            var fields = new LinkedHashMap<>(point.electricalFields());
            fields.putIfAbsent("TotW_MA", point.activePowerKw());
            fields.putIfAbsent("PhW_phsA_MA", point.phaseAPowerKw());
            fields.putIfAbsent("PhW_phsB_MA", point.phaseBPowerKw());
            fields.putIfAbsent("PhW_phsC_MA", point.phaseCPowerKw());
            if (point.reactivePowerKvar() != null) fields.putIfAbsent("TotVar_MA", point.reactivePowerKvar());
            if (point.pf() != null) fields.putIfAbsent("TotPF_AA", point.pf());
            add(sources, point.sourceId(), point.eventTime(), point.measurementTime(), point.frameTime(),
                    fields, point.fieldValidity(), point.qualityFlag(), null);
        }
        return storeGroup(file, station, "main_switch", points.size(), sources);
    }

    @Transactional
    public Map<String,Object> storeFeedback(MultipartFile file, String station, BatchRequest batch) throws IOException {
        var sources = new LinkedHashMap<String,TreeMap<OffsetDateTime,Minute>>();
        if (batch.points() == null || batch.points().isEmpty()) throw invalid("文件没有光伏记录");
        for (var point : batch.points()) {
            boolean minutePower = "average_power".equals(point.valueType()) && point.eventTime() != null
                    && point.periodEnd() != null && point.eventTime().plusMinutes(1).isEqual(point.periodEnd());
            add(sources, point.nodeId(), point.eventTime(), point.measurementTime(),
                    point.frameTime() == null ? batch.arrivalTime() : point.frameTime(), point.electricalFields(), Map.of(),
                    point.qualityFlag(), minutePower ? point.pvValue() : null);
        }
        return storeGroup(file, station, "pv", batch.points().size(), sources);
    }

    private void add(Map<String,TreeMap<OffsetDateTime,Minute>> sources, String source, OffsetDateTime at,
            OffsetDateTime measured, OffsetDateTime reported, Map<String,Double> fields, Map<String,Boolean> validity,
            String quality, Double pv) {
        if (source == null || source.isBlank() || source.length()>160 || at == null || at.getSecond()!=0 || at.getNano()!=0
                || quality == null || quality.isBlank()) throw invalid("采集记录缺少有效的测点、整分钟时间或质量标记");
        var time = at.withOffsetSameInstant(STATION_OFFSET);
        var minute = new Minute(time, measured == null ? time : measured, reported, fields, validity, quality, pv);
        sources.computeIfAbsent(source, ignored -> new TreeMap<>()).merge(time, minute,
                (a,b) -> BY_MEASUREMENT.compare(a,b)>0 ? a : b);
    }

    private Map<String,Object> storeGroup(MultipartFile file, String station, String role, int rows,
            Map<String,TreeMap<OffsetDateTime,Minute>> sources) throws IOException {
        if (sources.isEmpty()) throw invalid("文件没有采集记录");
        var group = contentId(station + "|normalized|" + role, new String(file.getBytes(), StandardCharsets.UTF_8));
        var first = sources.entrySet().stream().min(Comparator.comparing(e -> e.getValue().firstKey())).orElseThrow();
        int total = 0;
        for (var entry : sources.entrySet()) {
            persist(file, station, contentId(group,entry.getKey()), group, entry.getKey(), new ImportMeter(role,0,null), entry.getValue());
            total += entry.getValue().size();
        }
        return receipt(group, rows, total, first.getValue().firstKey(), first.getKey(), role);
    }

    private void persist(MultipartFile file, String station, String id, String group, String source, ImportMeter meter,
            TreeMap<OffsetDateTime,Minute> minutes) {
        int added = jdbc.sql("""
                insert into training_import(import_id,station_id,source_id,meter_role,file_name,file_group_id,pv_direction,direction_source)
                values (:id,:station,:source,:role,:name,:grp,:direction,:basis) on conflict do nothing
                """).param("id", id).param("station", station).param("source", source).param("role",meter.role()).param("grp",group)
                .param("direction",meter.basis()==null ? null : meter.direction()).param("basis",meter.basis())
                .param("name", file.getOriginalFilename()).update();
        if (added == 1) {
            writer.batchUpdate("""
                    insert into training_import_minute(import_id,data_day,event_time,measurement_time,frame_time,
                        electrical_fields_json,field_validity_json,quality_flag,pv_kw) values (?,?,?,?,?,?,?,?,?)
                    """, minutes.values(), 250, (ps, m) -> {
                ps.setString(1, id);
                ps.setObject(2, m.at.toLocalDate());
                ps.setObject(3, m.at);
                ps.setObject(4, m.measured);
                ps.setObject(5, m.reported);
                ps.setString(6, ElectricalFields.json(m.fields));
                ps.setString(7, ElectricalFields.json(m.validity));
                ps.setString(8, m.quality);
                ps.setObject(9, meter.basis()==null ? m.pv : generation(m.fields,m.validity,meter.direction()));
            });
        } else if (meter.basis()!=null && meter.direction()!=0) {
            // Older signed archives predate the metadata columns. Their minute values already use this convention.
            jdbc.sql("""
                    update training_import set pv_direction=:d,direction_source=:basis where import_id=:id
                    and (direction_source is null or (direction_source='profile' and :basis in ('manual','configured')))
                    """).param("id",id).param("d",meter.direction()).param("basis",meter.basis()).update();
        }
    }

    private static Double generation(Map<String,Double> fields, Map<String,Boolean> valid, int direction) {
        Double signed=fields.get("TotW_MA");
        if (direction==0 || signed==null || Boolean.FALSE.equals(valid.get("TotW_MA"))) return null;
        return Math.max(0,direction*signed);
    }

    private static Map<String,Object> receipt(String id, int rows, int count, OffsetDateTime first, String source, String role) {
        return Map.of("import_id", id, "status", "accepted", "accepted_rows", rows, "minute_count", count,
                "data_day", first.toLocalDate(), "source_id", source, "meter_role", role,
                "device_history", true);
    }

    public static void requireRole(String actual, String expected) {
        if (expected != null && !expected.equals(actual)) throw invalid("所选文件的测点类型不符，请选择"
                + ("pv".equals(expected) ? "光伏实测" : "总开测点") + "文件");
    }

    private static final Comparator<Minute> BY_MEASUREMENT = Comparator.comparing((Minute m) -> m.measured.toInstant())
            .thenComparing(m -> m.reported == null ? null : m.reported.toInstant(), Comparator.nullsFirst(Comparator.naturalOrder()));

    private ImportMeter resolveMeter(String device, String station, String requestedRole, String pairRole,
            Collection<Minute> minutes, byte[] contents) {
        var binding = bindings.get(device);
        if (binding != null && !station.equals(binding.stationId())) throw invalid("装置 " + device + " 属于其他台区");
        if (binding != null && !binding.role().equals("disabled"))
            return new ImportMeter(binding.role(),(int)binding.powerDirection(),binding.role().equals("pv") ? "configured" : null);
        String role="auto".equals(requestedRole) && pairRole!=null ? pairRole : requestedRole;
        if ("auto".equals(role)) {
            var roles=jdbc.sql("""
                    select distinct meter_role from training_import where station_id=:s and file_group_id is null
                      and (source_id=:pv or source_id=:main)
                    """).param("s",station).param("pv",device).param("main","mqtt:"+device).query(String.class).list();
            if (roles.size()==1) role=roles.get(0);
        }
        if ("main_switch".equals(role)) return new ImportMeter("main_switch",1,null);
        if ("pv_positive".equals(role)) return new ImportMeter("pv",1,"manual");
        if ("pv_negative".equals(role)) return new ImportMeter("pv",-1,"manual");
        if (!"pv".equals(role)) throw new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "DEVICE_ROLE_REQUIRED",
                "请选择装置 " + device + " 的测点类型");
        int saved=rememberedDirection(station,device,contents);
        if (saved!=0) return new ImportMeter("pv",saved,"history");
        int sign=profileDirection(minutes);
        return new ImportMeter("pv",sign,sign==0?"pending":"profile");
    }

    private int rememberedDirection(String station, String device, byte[] contents) {
        // Older versions allowed this exact file to be archived under either sign. Reuse its latest explicit choice.
        String positive = contentId(station+"|pv|1.0", contents);
        String negative = contentId(station+"|pv|-1.0", contents);
        String pending = contentId(station+"|pv|0.0", contents);
        var exact = jdbc.sql("""
                select coalesce(pv_direction,case when import_id=:pos then 1 else -1 end) from training_import
                where station_id=:s and source_id=:device
                  and (import_id in (:pos,:neg) or (import_id=:pending and pv_direction in (-1,1)))
                  and (direction_source is null or direction_source in ('configured','manual','history'))
                order by imported_at desc,import_id desc limit 1
                """).param("s",station).param("device",device).param("pos",positive).param("neg",negative)
                .param("pending",pending).query(Integer.class).optional();
        if (exact.isPresent()) return exact.get();
        // Before direction metadata, only explicitly signed raw imports produced positive PV labels.
        var signs=jdbc.sql("""
                select f.pv_direction,(select m.electrical_fields_json from training_import_minute m
                    where f.direction_source is null and m.import_id=f.import_id and m.pv_kw>0 and m.quality_flag='good'
                    order by m.event_time limit 1) as example
                from training_import f where f.station_id=:s and f.source_id=:device and f.meter_role='pv'
                    and f.file_group_id is null and (f.direction_source is null or f.direction_source in ('manual','configured','history'))
                """).param("s",station).param("device",device).query((rs,n)->{
                    int d=rs.getInt("pv_direction");
                    if (d!=0) return d;
                    Double raw=ElectricalFields.values(rs.getString("example")).get("TotW_MA");
                    return raw==null ? 0 : (int)Math.signum(raw);
                }).list().stream().filter(d->d!=0).distinct().toList();
        return signs.size()==1 ? signs.get(0) : 0;
    }

    private static int profileDirection(Collection<Minute> minutes) {
        var daytime=new ArrayList<Double>();
        var night=new ArrayList<Double>();
        for (var m:minutes) {
            var p=m.fields.get("TotW_MA");
            if (p==null || !m.quality.equals("good") || Boolean.FALSE.equals(m.validity.get("TotW_MA"))) continue;
            int hour=m.at.getHour();
            if (hour>=9 && hour<16) daytime.add(p);
            if (hour<5 || hour>=21) night.add(Math.abs(p));
        }
        // Only infer a convention when a daytime excursion clearly exceeds both the other sign and the night baseline.
        if (daytime.size()<15 || night.size()<15) return 0;
        daytime.sort(Double::compare); night.sort(Double::compare);
        double positive=Math.max(0,percentile(daytime,.9)), negative=Math.max(0,-percentile(daytime,.1));
        double baseline=percentile(night,.95);
        if (positive>3*Math.max(negative,baseline)) return 1;
        if (negative>3*Math.max(positive,baseline)) return -1;
        return 0;
    }

    private static double percentile(List<Double> sorted,double fraction) {
        return sorted.get((int)Math.round((sorted.size()-1)*fraction));
    }

    @Transactional
    public void confirmDirection(String station,String id,int sign) {
        if (sign!=1 && sign!=-1) throw invalid("发电方向无效");
        var file=jdbc.sql("""
                select pv_direction,direction_source from training_import where station_id=:s and import_id=:id
                   and meter_role='pv' and file_group_id is null for update
                """).param("s",station).param("id",id).query().listOfRows().stream().findFirst()
                .orElseThrow(()->new ApiException(HttpStatus.NOT_FOUND,"IMPORT_NOT_FOUND","找不到此光伏文件"));
        if (!"pending".equals(file.get("direction_source"))) {
            if (file.get("pv_direction") instanceof Number n && n.intValue()==sign) return;
            throw new ApiException(HttpStatus.CONFLICT,"DIRECTION_ALREADY_SET","这份文件已有发电方向");
        }
        var rows=jdbc.sql("""
                select event_time,electrical_fields_json,field_validity_json from training_import_minute where import_id=:id
                """).param("id",id).query().listOfRows();
        writer.batchUpdate("update training_import_minute set pv_kw=? where import_id=? and event_time=?",
                rows,250,(ps,row)->{
                    ps.setObject(1,generation(ElectricalFields.values(row.get("electrical_fields_json")),
                            ElectricalFields.validity(row.get("field_validity_json")),sign));
                    ps.setString(2,id); ps.setObject(3,row.get("event_time"));
                });
        jdbc.sql("update training_import set pv_direction=:d,direction_source='manual' where import_id=:id")
                .param("d",sign).param("id",id).update();
    }

    private static OffsetDateTime parseTime(String value, int line, String field) {
        try {
            if (value != null) return OffsetDateTime.parse(value.replaceFirst("([+-]\\d{2})(\\d{2})$", "$1:$2"));
        } catch (DateTimeParseException ignored) { }
        throw invalid("CSV 第 " + line + " 行的 " + field + " 缺少有效的带时区时间");
    }

    private static String contentId(String scope, String text) {
        return contentId(scope, text.getBytes(StandardCharsets.UTF_8));
    }

    private static String contentId(String scope, byte[] contents) {
        try {
            var digest = MessageDigest.getInstance("SHA-256");
            digest.update((scope + "\n").getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest.digest(contents));
        } catch (NoSuchAlgorithmException e) { throw new IllegalStateException(e); }
    }

    private static ApiException invalid(String message) {
        return new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "INVALID_DEVICE_HISTORY", message);
    }

    public List<Map<String, Object>> list(String station) {
        return jdbc.sql("""
                select coalesce(f.file_group_id,f.import_id) as import_id, f.file_name, f.source_id, f.meter_role,
                       f.pv_direction,f.direction_source,m.data_day,count(*) as minute_count
                from training_import f join training_import_minute m on m.import_id=f.import_id
                where f.station_id=:station
                group by f.import_id,f.file_group_id,f.file_name,f.source_id,f.meter_role,f.pv_direction,f.direction_source,f.imported_at,m.data_day
                order by f.imported_at desc, f.import_id, m.data_day
                """).param("station", station).query().listOfRows();
    }

    public List<Map<String, Object>> minutes(String station, String id, LocalDate day) {
        return jdbc.sql("""
                select f.station_id,f.source_id,f.meter_role,m.event_time,m.measurement_time,m.frame_time,
                       m.electrical_fields_json,m.field_validity_json,m.quality_flag,m.pv_kw
                from training_import f join training_import_minute m on m.import_id=f.import_id
                where f.station_id=:station and (f.import_id=:id or f.file_group_id=:id) and m.data_day=:day
                order by m.event_time,f.source_id
                """).param("station", station).param("id", id).param("day", day).query().listOfRows().stream().map(raw -> {
                    Map<String,Object> row = new LinkedHashMap<>(raw);
                    row.put("electrical_fields", ElectricalFields.values(row.remove("electrical_fields_json")));
                    row.put("field_validity", ElectricalFields.validity(row.remove("field_validity_json")));
                    return row;
                }).toList();
    }
}
