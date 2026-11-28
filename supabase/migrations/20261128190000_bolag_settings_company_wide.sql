-- Inställningar's values, one row per company.
--
-- The screen says "Värdena gäller för hela bolaget", but the break presets and
-- the worker-count options lived in localStorage: a second browser signed in to
-- the same company saw the defaults (waterboard QA, 2026-11-28). They live here
-- now, and Skiftfabrik reads the same row.
--
-- Supersedes the draft 20261112120000_bolag_settings.sql, which was never
-- applied (it has no worker-count columns, reads were staff-only and anon kept
-- its default grants) and is removed in the same commit.
--
-- WHO: everyone in the company reads it (owner, 2026-11-28); only an admin
-- writes it. Both through app.in_tenant(), so no read or write crosses a
-- tenancy (invariant 12). No delete policy: a company falls back to the
-- defaults by having no row, never by losing one.
--
-- SHAPE: five worker-count columns instead of an array, so "distinct, ascending,
-- 1-30" is one CHECK with no helper function. default_workers must be one of
-- the five or null (nobody chose one).

create table public.bolag_settings (
  tenant_id       uuid primary key default app.current_tenant_id() references public.tenant(id),
  preset_1        smallint not null default 15 check (preset_1 between 1 and 240),
  preset_2        smallint not null default 30 check (preset_2 between 1 and 240),
  preset_3        smallint not null default 45 check (preset_3 between 1 and 240),
  workers_1       smallint not null default 1,
  workers_2       smallint not null default 2,
  workers_3       smallint not null default 3,
  workers_4       smallint not null default 4,
  workers_5       smallint not null default 5,
  default_workers smallint,
  updated_at      timestamptz not null default now(),
  updated_by      uuid default auth.uid(),
  constraint bolag_settings_workers_ascending check (
    1 <= workers_1 and workers_1 < workers_2 and workers_2 < workers_3
    and workers_3 < workers_4 and workers_4 < workers_5 and workers_5 <= 30),
  constraint bolag_settings_default_is_an_option check (
    default_workers is null
    or default_workers in (workers_1, workers_2, workers_3, workers_4, workers_5))
);

alter table public.bolag_settings enable row level security;

revoke all on public.bolag_settings from anon, authenticated;
grant select, insert, update on public.bolag_settings to authenticated;

create policy bolag_settings_select on public.bolag_settings
  for select to authenticated
  using (app.in_tenant(tenant_id));

create policy bolag_settings_insert on public.bolag_settings
  for insert to authenticated
  with check (app.in_tenant(tenant_id) and app.is_admin());

create policy bolag_settings_update on public.bolag_settings
  for update to authenticated
  using (app.in_tenant(tenant_id) and app.is_admin())
  with check (app.in_tenant(tenant_id) and app.is_admin());

create or replace function app.tg_bolag_settings_touch() returns trigger
  language plpgsql security definer
  set search_path = ''
as $fn$
begin
  new.updated_at := now();
  new.updated_by := (select auth.uid());
  return new;
end $fn$;

create trigger bolag_settings_touch
  before insert or update on public.bolag_settings
  for each row execute function app.tg_bolag_settings_touch();

revoke all on function app.tg_bolag_settings_touch() from public;
grant execute on function app.tg_bolag_settings_touch() to authenticated;
