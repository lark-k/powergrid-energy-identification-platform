alter table training_import add column pv_direction smallint;
alter table training_import add column direction_source varchar(16);
create index ix_training_import_meter on training_import(station_id, source_id, meter_role);
