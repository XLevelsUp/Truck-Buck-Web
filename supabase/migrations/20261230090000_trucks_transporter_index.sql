-- FR8 parity phase 7 load test: matching trucks to a load read the whole trucks
-- table once per truck owner, because nothing indexed trucks by their owner.
create index if not exists trucks_transporter_idx on public.trucks (transporter_id, truck_type_slug, status);
