-- A login is changed by its own company's admin, and only through the database.
--
-- The Edge Function update-account took an account id from the caller, checked
-- that the caller was AN admin, and wrote to that id with the service-role key.
-- It never asked whose company the account was in. An admin of one company who
-- knew an account id in another could put their own e-mail on it and take it
-- over with "Glömt lösenord". Invariant 12's guards could not see it: the
-- service role is under no policy and called no guarded function.
--
-- Two halves, and the second is what closes the hole. The deployed function
-- cannot be replaced from here, so it is made powerless instead:
--
--   1. public.update_account() does the whole change, as the caller, with the
--      tenancy checked on the object being changed.
--   2. Nothing else may change who a login belongs to. The auth server writes
--      auth.users as its own role; every role but the owner of the functions
--      here is refused.

alter type public.notification_kind add value if not exists 'login_changed';

-- ----------------------------------------------------------------------------
-- 1. The one door
-- ----------------------------------------------------------------------------
create function public.update_account(p_account uuid, p_name text, p_email text)
returns void language plpgsql security definer set search_path to '' as $$
declare
  v_name   text := btrim(coalesce(p_name, ''));
  v_email  text := lower(btrim(coalesce(p_email, '')));
  v_target public.account;
  v_old    text;
begin
  if not app.is_admin() then
    raise exception 'only an admin changes a login' using errcode = 'insufficient_privilege';
  end if;

  -- One answer for an id in another company and an id that is nobody's: a
  -- different one would say which ids exist.
  select * into v_target from public.account a
   where a.id = p_account and a.deleted_at is null and app.in_tenant(a.tenant_id)
     for update;
  if not found then
    raise exception 'no such account' using errcode = 'check_violation';
  end if;
  -- An operator's login opens every company, so a colleague who is only an
  -- admin of the operator's own must not be able to take it.
  if v_target.super_admin and not app.is_super_admin() then
    raise exception 'only an operator changes an operator''s login' using errcode = 'insufficient_privilege';
  end if;

  if v_name = '' then
    raise exception 'the login needs a name' using errcode = 'check_violation';
  end if;
  if v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'the login needs a valid e-mail' using errcode = 'check_violation';
  end if;

  select lower(u.email) into v_old from auth.users u where u.id = p_account for update;
  if not found then
    raise exception 'no such account' using errcode = 'check_violation';
  end if;

  if v_email is distinct from v_old then
    if exists (select 1 from auth.users u where lower(u.email) = v_email and u.id <> p_account)
       or exists (select 1 from public.worker w where lower(w.email) = v_email and w.account_id <> p_account) then
      raise exception 'User already registered' using errcode = 'unique_violation';
    end if;
    -- A reset link already sent to the old address stops working with it.
    -- The empty strings are GoTrue's: it cannot read NULL in these.
    update auth.users
       set email = v_email, email_confirmed_at = coalesce(email_confirmed_at, now()),
           recovery_token = '', email_change = '', email_change_token_new = '',
           email_change_token_current = '', email_change_confirm_status = 0, updated_at = now()
     where id = p_account;
    delete from auth.one_time_tokens where user_id = p_account;
    update auth.identities
       set identity_data = coalesce(identity_data, '{}'::jsonb) || jsonb_build_object('email', v_email),
           updated_at = now()
     where user_id = p_account and provider = 'email';
  end if;

  update auth.users
     set raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('name', v_name)
   where id = p_account and raw_user_meta_data ->> 'name' is distinct from v_name;

  -- The founding admin has no worker row, and that is not an error.
  update public.worker set name = v_name, email = v_email where account_id = p_account;

  -- Whoever's login it is hears of it, and which address to use next time.
  -- `by` is the trace: which admin did it, and the row says when.
  if v_email is distinct from v_old and p_account is distinct from (select auth.uid()) then
    insert into public.notification (account_id, tenant_id, kind, payload)
    values (p_account, v_target.tenant_id, 'login_changed'::text::public.notification_kind,
            jsonb_build_object('email', v_email, 'by', (select auth.uid())));
  end if;
end $$;
revoke all on function public.update_account(uuid, text, text) from public, anon;
grant execute on function public.update_account(uuid, text, text) to authenticated;

-- ----------------------------------------------------------------------------
-- 2. And no other. SECURITY INVOKER on purpose: current_user is the question.
--    Inside the functions of this database it is their owner; for the auth
--    server, which is what the service-role key reaches, it is not.
-- ----------------------------------------------------------------------------
create function app.tg_login_belongs_to_its_company()
returns trigger language plpgsql set search_path to '' as $$
begin
  if current_user <> 'postgres' then
    raise exception 'a login is changed through update_account' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;

create trigger login_belongs_to_its_company
  before update on auth.users
  for each row
  when (old.email is distinct from new.email
        or (old.raw_user_meta_data ->> 'name') is distinct from (new.raw_user_meta_data ->> 'name'))
  execute function app.tg_login_belongs_to_its_company();

-- ----------------------------------------------------------------------------
-- 3. The push that goes with the notice
-- ----------------------------------------------------------------------------
do $patch$
declare
  v_def  text := replace(pg_get_functiondef('app.tg_notification_push()'::regprocedure), E'\r\n', E'\n');
  v_find text := E'               || '' har raderat sitt konto'';\n  else\n';
begin
  if position(v_find in v_def) = 0 then
    raise exception 'tg_notification_push is not the function this migration was written against';
  end if;
  execute replace(v_def, v_find,
    E'               || '' har raderat sitt konto'';\n'
    || E'  elsif new.kind::text = ''login_changed'' then\n'
    || E'    v_title := ''Ny e-post för inloggning'';\n'
    || E'    v_body  := ''Administratören har ändrat din e-post. Logga in med ''\n'
    || E'               || (new.payload ->> ''email'') || '' nästa gång'';\n'
    || E'  else\n');
end $patch$;
