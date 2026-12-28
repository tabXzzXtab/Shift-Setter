-- Four places that did not ask whose company a person is in (invariant 12).
-- Found by reading every function and key after update-account. Nothing in the
-- database had crossed the line: no assignment and no day names a person from
-- another company, which is what lets the two keys below be added as they are.

-- 1. A shift takes only its own company's people. The functions check it, but
--    an admin or an arbetsledare may also write the row directly, and there
--    only the shift's company was asked. pass_offer, pass_block, forval and
--    pass_batch_handpick have had this key all along.
alter table public.tilldelning
  add constraint tilldelning_worker_tenant
  foreign key (worker_id, tenant_id) references public.worker (id, tenant_id) deferrable;
alter table public.project_day
  add constraint project_day_ansvarig_tenant
  foreign key (ansvarig_worker_id, tenant_id) references public.worker (id, tenant_id) deferrable;

-- 2-4. Three functions that guard the row they are given and then looked for
--      people in every company: who else may take a leader's day, who may swap
--      with them, and whether any leader is free. Names, projects and hours of
--      other companies' leaders came back.
do $patch$
declare
  r     record;
  v_def text;
begin
  for r in
    select * from (values
      ('public.leader_replacement_options(uuid)',
       E'where a.role = ''arbetsledare''\n',
       E'where a.tenant_id = v_row.tenant_id\n      and a.role = ''arbetsledare''\n'),
      ('public.make_worker_ansvarig(uuid,uuid)',
       E'where a.role = ''arbetsledare''\n',
       E'where a.tenant_id = v_row.tenant_id\n      and a.role = ''arbetsledare''\n'),
      ('public.swap_partners(uuid)',
       E'where t.work_date   = v_row.work_date\n',
       E'where t.tenant_id   = v_row.tenant_id\n      and t.work_date   = v_row.work_date\n')
    ) as t(fn, find, put)
  loop
    v_def := replace(pg_get_functiondef(r.fn::regprocedure), E'\r\n', E'\n');
    if position(r.find in v_def) = 0 then
      raise exception '% is not the function this migration was written against', r.fn;
    end if;
    execute replace(v_def, r.find, r.put);
  end loop;
end $patch$;
