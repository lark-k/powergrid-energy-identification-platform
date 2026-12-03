alter table station add column region_name varchar(160);
alter table station add column feeder_name varchar(160);
alter table station add column pv_user_count integer check (pv_user_count >= 0);

-- Older feedback batches contain total PV power only.
alter table pv_feedback_point add column electrical_fields_json text;
