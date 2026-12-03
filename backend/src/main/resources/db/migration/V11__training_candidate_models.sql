create table training_candidate_model (
    station_id varchar(64) not null references station(station_id),
    model_version varchar(80) not null,
    artifact text not null,
    created_by varchar(160) not null,
    archived_at timestamp with time zone not null default current_timestamp,
    primary key (station_id, model_version)
);
create index ix_training_candidate_archived on training_candidate_model(station_id, archived_at desc);

