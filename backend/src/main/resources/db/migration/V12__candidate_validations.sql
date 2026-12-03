create table training_candidate_evaluation (
    evaluation_id varchar(36) primary key,
    station_id varchar(64) not null,
    model_version varchar(160) not null,
    target_station varchar(64) not null references station(station_id),
    data_day date not null,
    label_source varchar(160) not null,
    evaluation_kind varchar(48) not null,
    sample_count integer not null,
    mae_kw double precision not null,
    rmse_kw double precision not null,
    r2 double precision,
    points_json text not null,
    completed_at timestamp with time zone not null,
    completed_by varchar(160) not null,
    foreign key (station_id, model_version) references training_candidate_model(station_id, model_version)
);
create index ix_training_candidate_evaluations on training_candidate_evaluation(station_id, model_version, completed_at);
