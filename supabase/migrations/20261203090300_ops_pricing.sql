-- Ops blueprint (4/9): pricing.
--
-- The rate engine reuses the marketing site's catalogue: truck_types,
-- rate_cards and lanes (global, publicly readable; priceQuote() in
-- @truckbuck/pricing reads them). The console adds shipper-specific contract
-- rates that override the default card on a lane.
-- Rollback: supabase/rollbacks/20261203090300_ops_pricing.down.sql

create table public.contract_rates (
  id                     uuid primary key default gen_random_uuid(),
  client_account_id      uuid not null,
  shipper_id             uuid not null,
  truck_type_slug        text not null references public.truck_types (slug) on update cascade,
  from_city              text not null,
  to_city                text not null,
  rate_basis             text not null default 'per_trip' check (rate_basis in ('per_trip', 'per_km', 'per_tonne')),
  shipper_rate_paise     bigint not null check (shipper_rate_paise > 0),
  target_cost_paise      bigint check (target_cost_paise is null or target_cost_paise > 0),
  valid_from             date not null default current_date,
  valid_to               date,
  notes                  text,
  created_at             timestamptz not null default now(),
  created_by             uuid,
  updated_at             timestamptz not null default now(),
  updated_by             uuid,
  check (valid_to is null or valid_to >= valid_from),
  foreign key (shipper_id, client_account_id) references public.shippers (id, client_account_id)
);
create index contract_rates_lookup_idx
  on public.contract_rates (client_account_id, shipper_id, truck_type_slug, lower(from_city), lower(to_city));

select app.setup_ops_table('public.contract_rates', 'pricing');

-- Money columns change only with a reason (audited override).
create trigger contract_rates_require_reason before update or delete on public.contract_rates
  for each row execute function audit.require_reason('shipper_rate_paise', 'target_cost_paise');
