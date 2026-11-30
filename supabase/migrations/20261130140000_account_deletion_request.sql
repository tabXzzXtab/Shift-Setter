-- ============================================================================
-- "Radera mitt konto" -- a person asks their company's admin to delete them.
--
-- App Store guideline 5.1.1(v): an app with accounts must let a person start
-- deleting theirs from inside the app. Here an account belongs to an
-- EMPLOYER: the hours on it are the company's records (the Arbetsdagbok), and
-- removing one is public.delete_account()'s decision, made by an admin, which
-- keeps history and refuses the last admin (invariant 11). So the app does not
-- delete on the spot. It files a REQUEST and tells every admin of the
-- person's company, who removes the account through Alla Konton as today.
--
-- WHY A TABLE AND NOT ONLY A NOTIFICATION. A notification is a message to one
-- admin; it can be read, marked read and forgotten. The request is a fact
-- about the ACCOUNT -- "this person has asked to be deleted, on this date" --
-- that every admin must be able to see on the account itself, that survives
-- whichever admin read the message, and that the person can see they have
-- already sent. One row per account, so asking twice is not two requests and
-- does not wake the admins twice.
--
-- NOBODY WRITES IT DIRECTLY. There is no insert, update or delete policy:
-- the only way in is public.request_account_deletion(), which can only ever
-- name the caller. Read: the person themselves, and the admins of the
-- person's own company.
--
-- THE TENANCY IS THE ACCOUNT'S (invariant 12): a child derives it from its
-- parent. An operator acting inside a client's tenancy who asks to be deleted
-- is asking their OWN company, Korperation, not the client.
-- ============================================================================

alter type public.notification_kind add value if not exists 'account_deletion_requested';

create table public.account_deletion_request (
  account_id   uuid not null primary key,
  tenant_id    uuid not null references public.tenant (id),
  requested_at timestamptz not null default now(),
  -- Composite, as every child of account is: the row cannot claim a tenancy
  -- its account does not belong to. ON DELETE CASCADE because delete_account()
  -- may remove an account outright, and a request must never be the thing
  -- that stops the removal it asked for.
  constraint account_deletion_request_account_fkey
    foreign key (account_id, tenant_id)
    references public.account (id, tenant_id) on delete cascade
);

comment on table public.account_deletion_request is
  'Somebody asked, from inside the app, for their account to be deleted. One '
  'row per account. Written only by request_account_deletion(); read by the '
  'person and their own company''s admins. The deletion itself is still an '
  'admin''s act, through delete_account().';

create index account_deletion_request_tenant on public.account_deletion_request (tenant_id);

alter table public.account_deletion_request enable row level security;

create policy account_deletion_request_select on public.account_deletion_request
  for select
  using (
    app.in_tenant(tenant_id)
    and (account_id = (select auth.uid()) or app.is_admin())
  );

grant select on public.account_deletion_request to authenticated;

-- ----------------------------------------------------------------------------
-- The one way in. Takes no argument: it can only ever be about the caller.
--
-- Returns what happened, so the screen can say it:
--   'sent'          filed now, and at least one admin was told
--   'already_sent'  filed before; nobody is told twice
--   'no_admin'      filed, but the caller is their company's only active
--                   admin, so there is nobody else to tell
-- ----------------------------------------------------------------------------
create or replace function public.request_account_deletion()
returns text
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_me     uuid := (select auth.uid());
  v_tenant uuid;
  v_name   text;
  v_told   integer;
begin
  if v_me is null then
    raise exception 'Du måste vara inloggad för att begära att kontot raderas.'
      using errcode = '42501';
  end if;

  -- The caller's own account, live. The tenancy comes from here and nowhere
  -- else -- not from the session's acting tenant.
  select a.tenant_id into v_tenant
  from public.account a
  where a.id = v_me and a.deleted_at is null and a.active;

  if v_tenant is null then
    raise exception 'Kontot finns inte eller är inte aktivt.' using errcode = '42501';
  end if;

  insert into public.account_deletion_request (account_id, tenant_id)
  values (v_me, v_tenant)
  on conflict (account_id) do nothing;

  if not found then
    return 'already_sent';
  end if;

  select coalesce(nullif(btrim(w.name), ''), u.raw_user_meta_data ->> 'name', u.email::text)
    into v_name
  from auth.users u
  left join public.worker w on w.account_id = u.id and w.deleted_at is null
  where u.id = v_me;

  -- Every active admin of the caller's company, except the caller. Shut-down
  -- accounts are not told (deleted_at), paused ones neither (active): a
  -- message nobody can log in to read is not a message.
  insert into public.notification (account_id, tenant_id, kind, payload)
  select a.id, a.tenant_id, 'account_deletion_requested',
         jsonb_build_object('account_id', v_me, 'name', v_name)
  from public.account a
  where a.tenant_id  = v_tenant
    and a.role       = 'admin'
    and a.active
    and a.deleted_at is null
    and a.id        <> v_me;

  get diagnostics v_told = row_count;
  return case when v_told > 0 then 'sent' else 'no_admin' end;
end $function$;

revoke all on function public.request_account_deletion() from public, anon;
grant execute on function public.request_account_deletion() to authenticated;

-- ----------------------------------------------------------------------------
-- Push: the request reaches the admin's phone too. Unchanged for every other
-- kind; a deletion request is answered before the project lookup, and the
-- data sent to send-push is stripped of nulls.
-- ----------------------------------------------------------------------------
create or replace function app.tg_notification_push()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_secret  text;
  v_project text;
  v_date    text;
  v_title   text;
  v_body    text;
begin
  -- Nobody to wake.
  if not exists (select 1 from public.push_token pt where pt.account_id = new.account_id) then
    return null;
  end if;

  select vault.decrypted_secret into v_secret
  from vault.decrypted_secrets
  where name = 'push_caller_secret';

  if v_secret is null then
    raise warning 'push: vault secret push_caller_secret is missing; notification % not sent', new.id;
    return null;
  end if;

  -- A deletion request names a person, not a project and a day. It is the
  -- one kind with no project behind it, so it is answered before the project
  -- lookup that every other kind needs.
  if new.kind = 'account_deletion_requested' then
    v_title := 'Begäran om radering';
    v_body  := coalesce(nullif(btrim(new.payload ->> 'name'), ''), 'Ett konto')
               || ' har begärt att kontot raderas';
  else
    -- The project name, scoped to the recipient's own tenancy. A notification
    -- naming a project from another tenant would be a leak in one word.
    select p.name into v_project
    from public.project p
    join public.account a on a.id = new.account_id
    where p.id = (new.payload ->> 'project_id')::uuid
      and p.tenant_id = a.tenant_id;

    v_date := app.svensk_datum((new.payload ->> 'work_date')::date);

    if v_project is null or v_date is null then
      raise warning 'push: notification % has no project or date to name', new.id;
      return null;
    end if;

    case new.kind
      when 'shift_offered' then
        v_title := 'Nytt pass';
        v_body  := 'Du har fått ett pass ' || v_date || ' på ' || v_project;
      when 'shift_deleted' then
        v_title := 'Pass inställt';
        v_body  := 'Ditt pass ' || v_date || ' på ' || v_project || ' är borttaget';
      when 'day_unconfirmed' then
        v_title := 'Pass skickat tillbaka';
        v_body  := 'Dagen ' || v_date || ' på ' || v_project || ' behöver din bekräftelse igen';
      when 'day_admin_confirmed' then
        v_title := 'Dag bekräftad';
        v_body  := 'Dagen ' || v_date || ' på ' || v_project || ' är bekräftad av admin';
      when 'snabb_review' then
        v_title := 'Snabb Pass att granska';
        v_body  := v_date || ' på ' || v_project || ' behöver din genomgång';
      when 'leader_replaced' then
        v_title := 'Du har bytts ut';
        v_body  := 'Du är inte längre arbetsledare för ' || v_date || ' på ' || v_project;
      when 'pass_closed' then
        v_title := 'Pass stängt';
        v_body  := 'Passet ' || v_date || ' på ' || v_project || ' har stängts';
      when 'day_flagged' then
        v_title := 'Dag flaggad';
        v_body  := 'Dagen ' || v_date || ' på ' || v_project || ' kräver din uppmärksamhet';
      when 'day_approved' then
        v_title := 'Dag godkänd';
        v_body  := 'Din dag ' || v_date || ' på ' || v_project || ' är godkänd';
      when 'day_awaiting_review' then
        v_title := 'Dag att granska';
        v_body  := 'Dagen ' || v_date || ' på ' || v_project || ' är bekräftad och väntar på dig';
      else
        -- A kind added later without a sentence here stays silent rather than
        -- sending an empty banner. The warning is how it gets noticed.
        raise warning 'push: no Swedish text for notification kind %', new.kind;
        return null;
    end case;
  end if;

  perform net.http_post(
    url     => 'https://ahujmzahjuvnlzbyyycc.supabase.co/functions/v1/send-push',
    body    => jsonb_build_object(
                 'account_id', new.account_id,
                 'title',      v_title,
                 'body',       v_body,
                 -- Stripped of nulls: send-push refuses a null data value, and
                 -- a deletion request carries no project or date.
                 'data',       jsonb_strip_nulls(jsonb_build_object(
                                 'kind',       new.kind::text,
                                 'project_id', new.payload ->> 'project_id',
                                 'work_date',  new.payload ->> 'work_date',
                                 'account_id', new.payload ->> 'account_id'))),
    params  => '{}'::jsonb,
    headers => jsonb_build_object(
                 'Content-Type',  'application/json',
                 'Authorization', 'Bearer ' || v_secret),
    timeout_milliseconds => 5000);

  return null;
exception when others then
  raise warning 'push: dispatch failed for notification % (%): %', new.id, new.kind, sqlerrm;
  return null;
end $function$;
