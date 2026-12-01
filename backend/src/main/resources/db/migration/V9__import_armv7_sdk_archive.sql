-- The supplier lists the release date but did not deliver training logs or evaluation metrics.
alter table training_run alter column dataset_window_days drop not null;
alter table training_run alter column sample_count drop not null;

insert into training_run (run_id, station_id, status, model_version, model_task,
    window_size_minutes, metric_name, validation_series_name, source_record, created_at)
select run_id, null, 'completed', model_version, model_task, 15, 'validation_score', '未提供验证指标',
    '{"archive_kind":"imported_armv7_sdk","artifact_sha256":"e06fa19f5672ebd60a9470f0fc0147ea6bcdb7a072ae37a0fa1ab3ba28725fef6","model_name":"LightGBM ARMv7 SDK 1.2.0","input_channels":56,"completion_time_source":"supplier_delivery_date","completion_date":"2026-12-01","training_completion_time":null,"trained_meter":"202601230004"}',
    cast('2026-12-01T00:00:00+08:00' as timestamp with time zone)
from (values
  ('armv7-1.2.0-identification', 'sgcc-identification-e06fa19f5672', 'resource_identification'),
  ('armv7-1.2.0-pv-separation', 'sgcc-pv-separation-e06fa19f5672', 'pv_separation')
) as release(run_id, model_version, model_task);
