alter table station add column transformer_capacity_kva numeric check (transformer_capacity_kva > 0);
alter table station add column service_user_count integer check (service_user_count >= 0);
