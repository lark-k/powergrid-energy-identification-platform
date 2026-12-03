create table training_import (
    import_id varchar(64) primary key,
    station_id varchar(64) not null references station(station_id),
    source_id varchar(160) not null,
    meter_role varchar(16) not null,
    file_name varchar(200) not null,
    imported_at timestamp with time zone not null default current_timestamp
);
create index ix_training_import_station on training_import(station_id, imported_at);

create table training_import_minute (
    import_id varchar(64) not null references training_import(import_id),
    data_day date not null,
    event_time timestamp with time zone not null,
    measurement_time timestamp with time zone not null,
    frame_time timestamp with time zone,
    electrical_fields_json text not null,
    field_validity_json text not null,
    quality_flag varchar(32) not null,
    pv_kw double precision,
    primary key(import_id, event_time)
);
create index ix_training_import_day on training_import_minute(import_id, data_day);

alter table training_candidate_model add column deleted_at timestamp with time zone;
