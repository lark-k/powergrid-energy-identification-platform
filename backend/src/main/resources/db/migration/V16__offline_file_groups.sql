alter table training_import add column file_group_id varchar(64);
create index ix_training_import_file_group on training_import(station_id, file_group_id);
