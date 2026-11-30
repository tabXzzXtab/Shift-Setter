-- ============================================================================
-- A reminder on an ärende: how long before it the owner's phone should buzz.
--
-- Minutes before the ärende starts, from five fixed choices: none (NULL), at
-- the time (0), 15 minutes, 1 hour, 1 day. A fixed list rather than a free
-- number for the reason the colour is one: the form offers exactly these, and
-- a value no form offers is a value nobody can see or change.
--
-- An all-day ärende has no start time; its reminder counts back from 08:00 on
-- the day. That is the app's reading, not the column's -- the column only says
-- how far back.
--
-- THE DATABASE SENDS NOTHING. There is no server and no cron (CLAUDE.md). The
-- reminder is a LOCAL notification, scheduled by the owner's phone from this
-- column. The web stores the choice and does nothing else with it.
--
-- personal_event_write already lets only the owner write a row, so only the
-- owner sets a reminder; viewers read it and are never reminded.
-- ============================================================================

alter table public.personal_event
  add column reminder_minutes smallint;

alter table public.personal_event
  add constraint personal_event_reminder_is_a_choice
  check (reminder_minutes is null or reminder_minutes in (0, 15, 60, 1440));

comment on column public.personal_event.reminder_minutes is
  'Minutes before the ärende the owner''s phone reminds them: NULL (none), 0, '
  '15, 60 or 1440. All-day ärenden count back from 08:00. Scheduled on the '
  'device as a local notification; nothing server-side reads it.';
