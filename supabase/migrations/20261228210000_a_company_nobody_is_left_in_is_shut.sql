-- ============================================================================
-- INVARIANT 11, as the owner changed it (2026-12-28):
--
--   The last admin may delete their login only when no other active user
--   exists. The company is then shut, never erased, and only the operator can
--   reopen it.
--
-- Shut means what an expired trial means: app.current_tenant_id() stops
-- answering, every policy closes, and every row stays. It is its own column
-- because expires_at is a date the operator sells, and this is not one.
-- ============================================================================
alter table public.tenant add column closed_at timestamptz;
comment on column public.tenant.closed_at is
  'The last person in the company deleted their account. Shut, never erased; '
  'cleared by reopen_tenant(), which only the operator can call.';

-- Paused people do not count: they cannot sign in either.
create function app.others_in_company(p_account uuid)
returns boolean language sql stable security definer set search_path to '' as $$
  select exists (
    select 1 from public.account me
    join public.account o on o.tenant_id = me.tenant_id and o.id <> me.id
    where me.id = p_account and o.active and o.deleted_at is null)
$$;

create or replace function app.current_tenant_id()
returns uuid language sql stable security definer set search_path to '' as $$
  select coalesce(
    case when app.is_super_admin()
         then (select t.tenant_id from app.acting_tenant t where t.account_id = (select auth.uid()))
    end,
    (select a.tenant_id
       from public.account a
       join public.tenant tn on tn.id = a.tenant_id
      where a.id = (select auth.uid())
        and a.active
        and tn.closed_at is null
        and (tn.expires_at is null or tn.expires_at > now())))
$$;

create or replace function app.tg_last_admin_guard()
returns trigger language plpgsql security definer set search_path to '' as $$
declare
  v_remaining integer;
  v_was_admin boolean;
begin
  v_was_admin := (old.role = 'admin' and old.active);

  if not v_was_admin then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;

  -- Still an active admin OF THE SAME COMPANY, so nothing is lost.
  if tg_op = 'UPDATE' and new.role = 'admin' and new.active
     and new.tenant_id = old.tenant_id then
    return new;
  end if;

  select count(*) into v_remaining
  from public.account a
  where a.role = 'admin'
    and a.active
    and a.deleted_at is null
    and a.id <> old.id
    and a.tenant_id = old.tenant_id;

  -- The one way past. Three things at once, and each is looked at here: the
  -- account is being deleted by shut_account(), nobody else active is left,
  -- and the company has been shut in the same act.
  if v_remaining = 0
     and not (app.being_erased(old.id)
              and not app.others_in_company(old.id)
              and exists (select 1 from public.tenant tn
                          where tn.id = old.tenant_id and tn.closed_at is not null)) then
    raise exception 'this is the last active admin in this company; it cannot be removed, demoted or paused'
      using errcode = 'insufficient_privilege';
  end if;

  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;

-- ----------------------------------------------------------------------------
-- p_close is the person saying they know. Who else is in the company can change
-- while a dialog is open, and "radera mitt konto" pressed on a screen that said
-- nothing about closing must not shut a company.
-- ----------------------------------------------------------------------------
do $patch$
declare
  v_def  text := replace(pg_get_functiondef('public.may_delete_account(uuid,uuid)'::regprocedure), E'\r\n', E'\n');
  v_find text := E'  elsif app.is_last_admin() then\n';
  v_head text := 'p_new_admin uuid DEFAULT NULL::uuid)';
begin
  if (length(v_def) - length(replace(v_def, v_find, ''))) <> length(v_find) or position(v_head in v_def) = 0 then
    raise exception 'may_delete_account() is not the function this migration was written against';
  end if;
  drop function public.may_delete_account(uuid, uuid);
  execute replace(replace(v_def, v_head, 'p_new_admin uuid DEFAULT NULL::uuid, p_close boolean DEFAULT false)'), v_find,
    E'  elsif app.is_last_admin() and p_new_admin is null and not app.others_in_company(p_account) then\n'
    '    -- Nobody to hand over to: the company is shut (delete_my_account).\n'
    '    if exists (select 1 from public.tenant tn\n'
    '               where tn.id = v_target.tenant_id and tn.account_type = ''owner'') then\n'
    '      raise exception ''the operator company always has an admin'' using errcode = ''insufficient_privilege'';\n'
    '    end if;\n'
    '    if p_close is not true then\n'
    '      raise exception ''nobody else is left, so the company would be shut'' using errcode = ''check_violation'';\n'
    '    end if;\n' || v_find);
end $patch$;

drop function public.delete_my_account();
create function public.delete_my_account(p_close boolean default false)
returns text language plpgsql security definer set search_path to '' as $$
declare
  v_me     uuid := (select auth.uid());
  v_tenant uuid;
begin
  select a.tenant_id into v_tenant from public.account a where a.id = v_me;
  -- FOR UPDATE, so that somebody becoming active in this company waits, and is
  -- then refused (app.tg_nobody_joins_a_shut_company).
  perform 1 from public.tenant tn where tn.id = v_tenant for update;
  perform public.may_delete_account(v_me, null, p_close);
  if app.is_last_admin() then
    update public.tenant set closed_at = now() where id = v_tenant;
  end if;
  perform app.tell_admins_deleted(v_me);
  return app.shut_account(v_me);
end $$;

-- The other half of that lock: an account created or unpaused at the same
-- moment waits here for the company to be shut, and then sees that it is.
create function app.tg_nobody_joins_a_shut_company()
returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if new.active and new.deleted_at is null then
    perform 1 from public.tenant tn where tn.id = new.tenant_id for key share;
    if exists (select 1 from public.tenant tn where tn.id = new.tenant_id and tn.closed_at is not null) then
      raise exception 'the company is shut; the operator reopens it first' using errcode = 'check_violation';
    end if;
  end if;
  return null;
end $$;
create trigger nobody_joins_a_shut_company after insert or update of active, tenant_id on public.account
  for each row execute function app.tg_nobody_joins_a_shut_company();

-- What the screen says. `alone` is the case where the company is shut.
drop function public.my_account_deletion();
create function public.my_account_deletion()
returns table (last_admin boolean, company text, alone boolean)
language sql stable security definer set search_path to '' as $$
  select app.is_last_admin(), tn.name,
         app.is_last_admin() and not app.others_in_company(a.id) and tn.account_type <> 'owner'
  from public.account a
  join public.tenant tn on tn.id = a.tenant_id
  where a.id = (select auth.uid()) and a.deleted_at is null
$$;

-- A paused person left behind is told the company is shut, not that they are
-- paused. `expired` is true as well, so an app already installed closes too.
drop function public.tenant_status();
create function public.tenant_status()
returns table (tenant_id uuid, name text, account_type public.tenant_account_type,
               expires_at timestamptz, expired boolean, closed boolean)
language sql stable security definer set search_path to '' as $$
  select tn.id, tn.name, tn.account_type, tn.expires_at,
         (tn.closed_at is not null or (tn.expires_at is not null and tn.expires_at <= now())),
         tn.closed_at is not null
    from public.account a
    join public.tenant tn on tn.id = a.tenant_id
   where a.id = (select auth.uid())
$$;

-- ----------------------------------------------------------------------------
-- Opening it again, with somebody in it. create-account puts a new account in
-- the CALLER's own company, so an operator cannot use it for this; the login is
-- made here, in the same act that opens the company, so it is never open with
-- nobody in charge.
-- ----------------------------------------------------------------------------
create function public.reopen_tenant(p_tenant uuid, p_name text, p_email text, p_password text)
returns uuid language plpgsql security definer set search_path to '' as $$
declare
  v_id    uuid := gen_random_uuid();
  v_name  text := btrim(coalesce(p_name, ''));
  v_email text := lower(btrim(coalesce(p_email, '')));
begin
  if not app.is_super_admin() then
    raise exception 'only the operator reopens a company' using errcode = 'insufficient_privilege';
  end if;
  if v_name = '' or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(coalesce(p_password, '')) < 8 then
    raise exception 'a new admin needs a name, an e-mail and a password of eight characters'
      using errcode = 'check_violation';
  end if;

  -- A date that has passed keeps it shut whatever is done here, and the date is
  -- the operator's to sell, not this function's to move.
  if exists (select 1 from public.tenant tn where tn.id = p_tenant and tn.expires_at <= now()) then
    raise exception 'the end date of that company has passed' using errcode = 'check_violation';
  end if;
  update public.tenant set closed_at = null where id = p_tenant and closed_at is not null;
  if not found then
    raise exception 'that company is not shut' using errcode = 'check_violation';
  end if;
  if exists (select 1 from auth.users u where lower(u.email) = v_email) then
    raise exception 'User already registered' using errcode = 'unique_violation';
  end if;

  -- The empty strings are GoTrue's: it cannot read NULL in these four.
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                          created_at, updated_at, raw_app_meta_data, raw_user_meta_data,
                          confirmation_token, recovery_token, email_change, email_change_token_new)
  values ('00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', v_email,
          extensions.crypt(p_password, extensions.gen_salt('bf')), now(), now(), now(),
          '{"provider":"email","providers":["email"]}'::jsonb, jsonb_build_object('name', v_name),
          '', '', '', '');
  insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), v_id, v_id::text, 'email',
          jsonb_build_object('sub', v_id::text, 'email', v_email), now(), now(), now());
  insert into public.account (id, role, active, tenant_id, created_by)
  values (v_id, 'admin', true, p_tenant, (select auth.uid()));
  insert into public.worker (account_id, name, email) values (v_id, v_name, v_email);
  return v_id;
end $$;

revoke all on function app.others_in_company(uuid)              from public, anon, authenticated;
revoke all on function public.may_delete_account(uuid, uuid, boolean) from public, anon;
revoke all on function public.delete_my_account(boolean)        from public, anon;
grant execute on function public.may_delete_account(uuid, uuid, boolean) to authenticated;
grant execute on function public.delete_my_account(boolean)     to authenticated;
revoke all on function public.my_account_deletion()             from public, anon;
revoke all on function public.reopen_tenant(uuid, text, text, text) from public, anon;
grant execute on function public.my_account_deletion()          to authenticated;
grant execute on function public.tenant_status()                to authenticated;
grant execute on function public.reopen_tenant(uuid, text, text, text) to authenticated;
