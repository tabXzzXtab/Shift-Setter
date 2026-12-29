# Shift Setter

Shift scheduling for a Swedish construction company. The system exists to produce
one document correctly: the **Arbetsdagbok**. Everything else fills its cells.

Full specification: [docs/spec.md](docs/spec.md).

---

## Invariants

```
1.  Hours are typed by a human. Nothing derives them — not from clock stamps,
    not from the start/end span. Unpaid lunch makes span != hours the normal case.
    That is about hours somebody is PAID (tilldelning.confirmed_hours). A
    pass's PLANNED hours follow its times instead (owner, 2026-12-28): end -
    start - break, recomputed by the trigger pass_derive_hours whenever a time
    or pass.break_minutes moves, whoever moved it. A figure somebody typed is
    pass.hours_manual, shown as a manual value, and stays put until it is
    handed back. A number a human must accept or correct is not a derived
    number.
    An auto-assigned arbetsledare's hours are prefilled from the workers' span
    and stay editable AT EVERY STAGE THAT EXISTS. One route closes the day at
    creation — a Snabb Pass filed direkt — and there the admin accepts or
    corrects the figure on that screen before it is filed. A number a human
    must accept or correct is not a derived number; what the invariant forbids
    is the number nobody looked at, not the number nobody looked at twice.
    Lunch comes off the envelope like anyone else's.
    Their TIMES are the exception, and only theirs: a leader's own span is
    read-only on Bekräfta Pass and the admin corrects it at stage 2. A person
    stating when they personally were on site, on the row that pays them, is the
    one claim the two stages exist to check — so times are the claim somebody
    else verifies and hours stay the claim they make. The span moves on
    own_start/own_end and never on the pass, so correcting one leader moves
    nobody else; approve_day decides that from the row's own source rather than
    from anything a caller sends. A worker's row cannot carry an own span at
    all. One true exception to the whole invariant, the bristsurvey — on a day
    no leader confirmed, hours come from the clock span where the worker clocked
    both ends, LESS THE LUNCH BREAKS THEY STAMPED (owner, 2026-10-06), and the
    planned figure where they did not. Nobody types those. That path, no
    other. Everywhere else a stamped break is shown, never summed into hours.
2.  No worker holds two assignments whose HOURS OVERLAP. A morning shift and
    an afternoon Snabb Pass are two things that happened and print as two rows;
    being booked into two places at once is the thing this forbids, and a date
    was only ever a coarse stand-in for it. Back to back is not an overlap --
    a shift starting exactly where another ends is allowed. Spans are compared
    as real timestamps, so a 22:00-06:00 shift is measured against the next
    morning too. One exception, arbetsledare only: a leader auto-assigned to
    two projects holds a day on each, hours computed per project, a row in each
    Arbetsdagbok -- and those envelopes overlap by construction, so ledare rows
    are exempt from the overlap test entirely. Nothing but auto-assignment
    creates that, and it never extends to arbetare.
    AUTOMATIC PLACEMENT IS STILL ONE SHIFT PER PERSON PER DAY. The tier walk
    and Avboka's replacement list keep their own "not already working that
    date" filter. Only a manual, admin-made Snabb Pass may put a second
    non-overlapping shift on a day.
3.  Clock stamps are append-only evidence. A leader may overwrite the working
    value; the original survives, visible and attributed to whoever changed it.
4.  An arbetare never writes hours or confirmation state. A leader writes them
    at stage 1; the admin writes them at stage 2 and on the three routes that
    reach admin_confirmed with no leader behind them. Enforced in the database,
    not the interface. The worker side has not moved.
4b. An arbetsledare confirms the DAYS THEY STOOD ON, not the projects they
    are listed against. If the day has an arbetsledare row, the person on that
    row confirms it -- standing membership of the project neither grants that
    nor is required for it, which is what lets two leaders trade a day and
    still have the right one answer for it. If the day has no arbetsledare row
    at all, there is nobody to point at and membership is enough; that branch
    is the one the bristsurvey and a day whose leaders were all busy elsewhere
    fall into. This is a per-row scope, not a role check - the database must
    enforce it row by row. A flagged day is outside every leader's scope:
    admin and only admin.
5.  Confirmation is final at each stage. A leader cannot edit a day after
    confirming it. Stage 2 may approve, edit and approve, or reject it back to
    the leader — rejection is the only thing that reopens a day. Once
    admin_confirmed, nothing edits it.
6.  The Arbetsdagbok cannot generate with any cell empty — not shifts, not the
    "Vad Vi Gjorde" text, not the bestallare fields.
7.  Every field the document needs is captured and validated BEFORE it can be
    needed. Two places, because the document draws on two things: the project's
    own fields at project creation, and the COMPANY's at onboarding and on
    Företaget afterwards. Adress, kontaktperson and telefon are the second
    kind -- they belong to the company rather than to any project, so no amount
    of care at project creation could ever have supplied them. Until
    tenant_branding they were a constant naming one company, which is why every
    other company's Arbetsdagbok carried Bella Service AB's address and
    telephone. Invariant 6 reaches them: the day refuses to generate without
    all three. The logotype does not, and prints the company's name instead.
8.  Deleted projects, and workers removed without history, count nowhere. An
    account deleted by its owner or an admin keeps its recorded work, which
    still counts.
    (owner, 2026-12-28.) It counts under the person's name, marked "(borttaget
    konto)", on the day, in Historik, in the Arbetsdagbok and in project_hours.
    A record reads the name from worker_name; worker_roster is who can be
    PICKED, and a deleted person is not in it.
9.  Dates are Stockholm-anchored. Month windows half-open.
10. A worker sees their hours only once an Arbetsdagbok covering that date has
    been generated, and the number is exactly what was filed. Confirmation
    alone is not enough — a confirmed day can still be edited at stage two.
    The number is written to app.filed_hours by the act of generating.
11. The last active admin OF A TENANCY cannot be removed, demoted, paused, or
    moved to another tenancy. Only an admin can change a role, so an admin is
    the one whose disappearance cannot be recovered from inside that company.
    The guard counts active, undeleted admins IN THE TENANCY THE ACCOUNT IS
    LEAVING. An account that has been shut down is not cover -- delete_account()
    writes active = false and deleted_at together, but nothing enforces the
    pairing, so the count tests both. Neither is an admin of another company,
    including Korperation's: being recoverable BY THE OPERATOR is not being
    recoverable, and this invariant is about getting back in without asking us.
    It does not protect the last arbetsledare.
    The last admin may delete their own account by appointing somebody first:
    hand_over_and_delete_me() promotes and deletes in one act.
    The last admin may delete their login only when no other active user
    exists. The company is then shut, never erased, and only the operator can
    reopen it.
    (owner, 2026-12-28.) Shut is tenant.closed_at and works as an expired trial
    does; reopen_tenant() opens it with a new admin in the same act. A paused
    person is not an active user. Korperation is never shut this way.
12. A row belongs to exactly ONE tenancy, and tenant_id is NOT NULL on every
    table under RLS. A CHILD DERIVES ITS TENANCY FROM ITS PARENT, never from
    whoever wrote it -- an operator writing onto a client's project creates a
    row belonging to the CLIENT, and a column default naming the caller gets
    that exactly backwards. One company holds one tenancy; org_nr is unique.
    No read and no write crosses a tenancy.
    Four things enforce that, and all four are load-bearing:
      - app.in_tenant(), inside every policy;
      - app.guard_tenant(), inside the SECURITY DEFINER functions, which no
        policy can reach into;
      - a predicate written into each VIEW, because a view runs as its owner
        and RLS on the tables underneath does not apply to it;
      - the composite foreign keys, on a PERSON as well as on a project.
    Removing any one leaves a hole the other three do not cover. Each was
    added because the layer above it had already been shown to be insufficient
    on its own.

Weakening any of these is a stop-and-ask, never a judgment call.

The operator's crossing is the one exception, and it is deliberate rather than
a gap. Only `account.super_admin` crosses tenancies; it cannot be set from
inside the app, on insert or on update, so the flag is not self-service.
Entering a tenancy narrows the DATABASE and not merely the screen, and the
banner names the company until they leave -- `exit_tenant()` carries no guard
of its own, because a way out that can itself be refused is a trap. An expired
tenancy is shut, never erased, and an operator acting inside one is not locked
out of it.

Working rules:
- Nothing counts until it has run against a real database and matched a
  hand-computed expected value. "Typecheck clean" is not a status report.
- Every test suite ships with negative controls: disable the protection,
  confirm the suite fails at the expected assertion. A suite that would pass
  with the guard removed proves nothing.
- Product decisions are mine, not yours. If a requirement is ambiguous,
  underspecified, or contradicts something already here — stop and ask.
  Do not decide and report afterwards.
- Regenerate Supabase types after every migration.
```

---

## The admin is not above the leader on one thing

**The admin cannot make a stage 1 confirmation.** Only the assigned
arbetsledare can. That is the pressure the whole system runs on; letting the
owner make that claim would rubber-stamp days he was not present for.

Confirmation happens twice. The leader states what happened and the day becomes
`leader_confirmed`. The admin then reviews it: approve, edit and approve, or
reject it back to the leader. Approval is `admin_confirmed`. **Reviewing a
claim is not making one**, and the Arbetsdagbok generates from
`leader_confirmed` — stage 2 is not a gate.

Four routes reach `admin_confirmed`. Only the first has a leader behind it:

- **Stage 2 approval.** A leader confirmed; the admin signed off, edits or not.
- **Bristsurvey.** The leader never confirmed. The admin supplies the day's
  account and the registered figures stand in for confirmed ones. It writes
  straight to `admin_confirmed` and never enters the stage 2 queue.
- **A flagged day.** The day ran with a worker as ansvarig, or with nobody at
  all, so there was no leader to make the claim. Admin and only admin confirms
  it, and `flagged_as` keeps those two cases apart — a covered day and an
  unattended one are different admissions.
- **A Snabb Pass filed direkt.** The admin arranged the day themselves — rang
  somebody that morning, put them on site — and states the hours they agreed.
  Offered only on a day that pass is ALONE on, a date already past, with an
  account of what was done and an accepted figure against every arbetsledare
  the day places. Those four are what keep it from confirming hours nobody
  stated: `project_day`'s key is (project, date), so filing a day with a crew
  on it would lock figures belonging to the leader who was about to state
  them. The other mode, **Efter**, is the old behaviour unchanged — the day
  goes to the arbetsledare and through stage 2 — and it is the database
  default.

A surveyed day is a confirmed day: it leaves the leader's queue permanently and
never returns. `project_day.confirmed_via` records which route CLOSED the day,
and `project_day.flagged_as` records how the day RAN — a flagged day closed
through the bristsurvey carries `bristsurvey` on the first and its flag on the
second, because those are two different facts,
because a leader confirming from site and an owner reconstructing from phone
calls are different claims about the same hours. The stage is a separate axis
from the route, and one column cannot carry both.

In the database this is `app.confirms_project()` -- which deliberately does NOT
fall back to `is_admin()` -- as distinct from `app.leads_project()`, which does.
Do not merge them. Stage 2, the bristsurvey, flagged days and a Snabb Pass
filed direkt are separate writes that reach `admin_confirmed` without passing
through it. They are not a reason to relax it.

**A day filed direkt is a confirmed day**, like a surveyed one: it is in
neither queue, and invariant 5 closes it to everybody including the project's
own arbetsledare. That is the cost of the route, and the reason it is offered
only where nobody else's hours are on the day.

---

## Design

- **Visual system: the handoff (`handoff/README.md`) for layout, type and
  shadows, with the Komponentspråk palette on top (owner-approved 2026-10-05).**
  No same-hue tint pairs -- never a dark ink on a pale tint of itself (pills,
  badges, tinted buttons, alert boxes, a tinted ground). Grounds are
  near-neutral stone (`C.ground` #f7f6f3, `C.panel` #f1f0ed) on white cards;
  status colour lives only in ink, a dot, an icon or a 1px edge. **Every
  status colour is a relative of the brand orange** and keeps its intent:
  done is burnt umber (`liveInk` #7c4014), a warning is amber (`warnInk`
  #995b00 as text, `warnMark` #f5a420 as a dot or mark), what changes or
  blocks work is red-orange (`stopInk` #c11c04 as text, neon `stopMark`
  #fc3e15 as an icon, dot or edge -- never text). **No cool colours**: text
  is a warm near-black (`C.ink` #24180f), shadows are warm brown.
  **The brand colour is orange `C.accent` #e87a46 as a FILL** -- white on it
  is only 2.9:1, so what sits on it is `C.onAccent` (the dark ink, 6.1:1), and
  the accent as text or an icon on white is `C.accentInk` #b64e10 (5.1:1).
  One filled accent button per screen; second-rank buttons are white with a
  1px `C.border`. The values live in `C` in `src/components/soft.tsx`; the
  handoff's light-blue table is superseded. The eight project and ärende
  colours are eight of those same tokens (`CHIP_PALETTE`; a DB constraint lists
  them), so there is no colour in the app that is not in `C` (owner,
  2026-12-28).
- **One button shape, one field size** (owner, 2026-12-28). A button with words
  on it is a pill: 56px where it is the screen's act, 48px inside a card, 40px
  for a choice in a row. Every field is 52px with radius 14. Two in one row
  share height and radius. `npm run check:look` measures it on every page.
  Dates and times use DateField and TimeField, never the phone's own control.
- **Project colours on the shift calendar are a fixed palette, not a hashed
  hue** -- hashing produces neighbouring greens eventually, and two sites that
  look alike is the failure the colour exists to prevent. A project's colour is
  what makes "Tuesday is two different sites" visible without reading.
- **Mobile first, always.** Every screen designed for a phone, then adapted upward.
- Built so a child could use it: large targets, obvious affordances, minimal per screen.

---

## Architecture, and what it forbids

Static export to GitHub Pages. **There is no server.** The browser holds the auth
token and talks to PostgREST directly.

- Every restriction that lives in the interface is decorative. The database is
  the only real boundary — RLS policies and triggers, never client checks.
- Column-level grants cannot separate roles: every logged-in user is the same
  database role, so a grant restricting workers restricts leaders identically.
  **Triggers comparing OLD and NEW are the mechanism that works.**
- No cron, no scheduled jobs, no server-side secrets, no push notifications
  without a Supabase Edge Function. pg_cron was on for some hours on 2026-12-28
  and was taken off again; `db:check` lists the extensions, so it would show.
- Account creation needs elevated credentials, so it runs through a separate
  function with its own deployment path.
- Role is read from the database, not the token, so a role change takes effect
  on next load instead of persisting stale for the token's lifetime.
- **Do not add a Node server.**

---

## Next.js 16

This is not the Next.js most training data describes -- APIs, conventions and
file structure differ. Read the relevant guide in `node_modules/next/dist/docs/`
before writing framework code.

(`next dev` wants to append this itself on every run; `agentRules: false` in
`next.config.ts` stops it, because nothing automated edits this file.)

---

## Commands

| Command | Purpose |
|---|---|
| `npm run dev` | Dev server — **http://localhost:3000/** |
| `npm run build` | Static export to `out/` |
| `npm run lint` | ESLint |
| `npm run typecheck` | `next typegen` then `tsc --noEmit` |
| `npm run verify` | lint + typecheck + build |
| `npm run types:gen` | **Regenerate `src/lib/supabase/database.types.ts`. Run after every migration.** |
| `npm run db:sql -- --query "select 1;"` | Arbitrary SQL against the real database |
| `npm run db:sql -- --file path/to.sql` | Same, from a file — test suites, fixtures, negative controls |
| `npm run db:check` | Live schema vs `supabase/schema.snapshot.txt`. **Run before applying anything.** |
| `npm run db:snapshot` | Rewrite the snapshot — same commit as the migration it describes |
| `node scripts/validate-migration.mjs <path.sql>` | Run a migration in a transaction and **roll back**. Proves it parses and executes — including plpgsql bodies — before applying it |
| `npm run test:db` | Assertion suite + 264 negative controls, all rolled back |
| `npm run walkthrough` | Drive the whole slice in a browser; artifacts to `artifacts/` |
| `npm run walkthrough:tiers` | Förval, the tiers and Acceptera Pass in a browser |
| `npm run walkthrough:batch` | A month generated by **touch**, one instance edited, the cascade |
| `npm run walkthrough:snabb` | Snabb Pass: the Före/Efter choice, an off-roster worker, a day filed direkt |
| `npm run walkthrough:kalender` | Shift calendar: colour stripes, fixed cell height, the day page, delete rules |
| `npm run walkthrough:brist` | Bristsurvey: the warning, whose job it was, one question per day |
| `npm run walkthrough:admin` | Admin landing page: the three actions, the menu, the list, Alla Konton |
| `npm run walkthrough:konton` | Alla Konton: the grouped rows, search, the face, and a removal end to end |
| `npm run walkthrough:ledare` | Arbetsledare landing page: the widget, the red dot, the map card |
| `npm run walkthrough:ledarprojekt` | An arbetsledare creates a project and names a colleague responsible |
| `npm run walkthrough:arbetare` | Arbetare landing page: the stamp, the badge, the cards, Öppna Pass |
| `npm run walkthrough:avboka` | Avboka Pass on a worker: Välj Utbyte, the cards, the five-day split |
| `npm run walkthrough:boka` | Boka Pass on Öppna Pass: one booked, one refused in Swedish, invariant 2 after |
| `npm run walkthrough:bytledare` | Avboka Pass on an arbetsledare: the three routes, the flagged day |
| `npm run walkthrough:bytaplats` | Byta Plats Med Arbetsledare: admin only, the trade, the envelope |
| `npm run walkthrough:pausa` | Pausa kontot: the future released, the running shift kept, the leader put back |
| `npm run walkthrough:radera` | Radera mitt konto: an arbetare, a paused account, an admin removing somebody and clearing the pay details, the last admin's choice of successor. Its own people in Stresstest AB, removed afterwards. `SIZE=island\|notch\|web` |
| `npm run walkthrough:login` | Changing somebody's login against the real auth server: the deployed `update-account` is refused, the app's way works, the person is told. One account of its own in Stresstest AB, erased afterwards |
| `npm run walkthrough:borttagning` | Deleting a pass: admin only, the started refusal, the cancelled day |
| `npm run walkthrough:geofence` | Stämpla In/Ut inside 4 km: refused position, 50 km away, on site |
| `npm run walkthrough:profil` | Profil: every field, the company toggle, and an admin saving someone else's row |
| `npm run walkthrough:minapass` | Mina Pass: the Lista/Kalender toggle, invariant 10, fills not colours |
| `npm run walkthrough:bekraftelser` | Bekräftelser: the switch, a row that opens the day it names, the admin's version |
| `npm run walkthrough:arende` | Öppna Dag's three actions and Tilldela Ärende; no date or time input escapes its card |
| `npm run walkthrough:nastapass` | Nästa Pass leaves when the SHIFT ends, not when the day does — on a faked clock |
| `npm run walkthrough:stangpass` | Stäng Pågående Pass: closing tells apart who clocked in from who never turned up |
| `npm run walkthrough:timmar` | Timmar: the admin's month against sums made from the tables, both files saved and read back, a worker's unfiled day without a number. Writes nothing. `SIZE=island\|notch\|web` |
| `npm run walkthrough:foretag` | Företaget: the four fields save and persist, invariant 6 refuses without three of them, no logotype prints the name. Restores the company's own details afterwards |
| `npm run walkthrough:analytics` | Analytics: rows filed silently and without text, the keepalive exit, no opt-in means nothing sent, a client admin refused. Deletes its own rows. `OPERATOR_EMAIL`/`OPERATOR_PASSWORD` add the operator's view |
| `npm run demo:reset` | Clear **Bella Service AB's** demo data and recreate the stable demo logins. Optional, not a pre-sweep reflex — see Running the walkthroughs |
| `npm run test:race` | Two concurrent accepts on a one-slot pass, N rounds |
| `node scripts/long-doc-check.mjs` | Print a long Arbetsdagbok; assert no header/footer overlap |
| `node scripts/pdf-download-check.mjs <from> <to> [projekt]` | Download the PDF; assert filename, pages, bands |
| `npm run check:safe-area` | Edge to edge in WebKit at notch, Dynamic Island and web sizes: nothing under the clock or home indicator, overlays full screen, tour steps fit. Needs the build served on `BASE_URL`; `ONLY=island` runs one size in a minute |
| `npm run check:look` | Every page of every role at an iPhone size, photographed whole to `artifacts/look` and measured: field and button heights, radii, rows, one-line titles. Same build on `BASE_URL`; `ONLY=admin,ledare,arbetare,ut`, `W=375 H=667` for a small phone |
| `npm run check:clock` | The loading clock and the grey shapes with the network slowed: covers every edge, one clock per opening, hands 12:1 from 10:06, reduced motion, "Försök igen" after ten seconds, none while the day is swiped, a fade that lets taps through, grey shapes the size of the cards they stand for. Same build on `BASE_URL`; reads only. `ONLY=open,ratio,still,late,leave,moves,skeletons,shapes`; `NEGATIVE=ratio`, `twice`, `block` and `shapes` must fail |
| `npm run check:app-feel` | What a phone's hand notices: Logga ut with an emulated native bridge, all three calendars by a finger's first direction (tap, sideways select or clear across rows, vertical scroll), the day page by a sideways swipe, the date chips frame by frame, back after saving a project, Företaget's sides and logotype, bounce off under a sheet, taps that answer before the database and go back when it refuses (`atonce`), no shift from a deleted project (`deleted`). Same build on `BASE_URL`; `ONLY=logout,strip` runs parts |
| `npm run perf` | Cold start per role, moving between pages, late frames: medians on a processor slowed four times, against the real database. Reads only. `BEFORE_URL` adds a second build side by side; `ONLY=start,pages,frames`, `RUNS`, `CPU` |
| `npm run check:pdf-split` | A day taller than a page: splits at the footer, resumes under the header, loses nobody |

Account creation runs through the `create-account` Edge Function, because it
needs the service-role key — `auth.users` is not an exposed schema and never
will be. Changing somebody's name or e-mail does not: `public.update_account()`
does it in the database, and **nothing else can change a login** — a trigger on
`auth.users` refuses every role but the owner of our own functions, the
service-role key and Supabase's dashboard included. A removal needs no key either:
`public.delete_account()` and `public.delete_my_account()` do all of it in the
database, the login included, and the app calls them itself.

Seven are deployed, and the reason is the same for the first five: something
the browser must not hold.

| Function | Why it cannot be a client call |
|---|---|
| `create-account` | service-role key; `auth.users` is not exposed |
| `update-account` | no longer called by the app. The deployed version had no tenancy check; the database now refuses what it tries to write. The one in the repo calls `update_account()` as the caller and holds no key: deploy it when a token allows |
| `delete-account` | no longer called by the app. Kept for apps already installed; after a removal it warns that the login could not be shut, because the database has already deleted it |
| `reset-password` | same |
| `create-tenant` | same, and it is the onboarding front door: it makes the tenancy, its first admin and the identity together |
| `verify-pin` | the PIN is checked here so a wrong one costs a round trip rather than a look at the bundle; the attempt ceiling is counted in the database |
| `send-push` | holds the push credentials. It is called by `net.http_post` from a database trigger, not by the browser |

Deploy one with:

```bash
node -e "require('child_process').execFileSync(process.execPath,['node_modules/supabase/dist/supabase.js','functions','deploy','create-account','--project-ref',process.env.SUPABASE_PROJECT_REF,'--no-verify-jwt','--use-api'],{stdio:'inherit',env:process.env})"
```

The founding admin cannot come from that function (it requires an admin
caller), so it is created once by `node scripts/bootstrap-admin.mjs <email>
<password>` -- the same single-writer route as schema.

---

## Environment facts

These were established in Phase 0 by testing, not assumption. Changing them
without re-testing reintroduces failures that already cost days.

- **The direct database host is unusable.** `db.<ref>.supabase.co` resolves to
  IPv6 only; this network has no IPv6 egress (`ENOTFOUND`). All SQL goes through
  the **session pooler**, `aws-0-eu-west-2.pooler.supabase.com:5432`, user
  `postgres.<ref>`. Session mode, **never** transaction mode (6543) — transaction
  mode drops prepared statements and session state, which breaks negative
  controls that toggle settings inside a session.
- **There is no `basePath` and no `assetPrefix`.** The app serves from the root
  of its own domain, `app.bellaserviceab.se`. It carried `/Shift-Setter` while
  GitHub Pages served the repo from a subpath of github.io; a prefix that no
  longer matches the origin is worse than none, because every script, stylesheet
  and icon 404s and the app hangs on its first paint showing only "Laddar…".
  That is how it was found. `public/CNAME` carries the domain so a redeploy
  cannot drop it.
- **The database server's TimeZone is UTC.** Invariant 9 requires explicit
  `AT TIME ZONE 'Europe/Stockholm'`; nothing may rely on a server default.
- **The Supabase CLI shim cannot be exec'd directly** — this project's absolute
  path contains a space (`Bella service`). `scripts/env.mjs` invokes its Node
  entrypoint through `process.execPath`. Use `supabaseCli()` from there.
- **The same token may not deploy Edge Functions** (403, found 2026-12-28).
- **`npm run types:gen` IS BROKEN until the access token is replaced** (found
  2026-10-06). `SUPABASE_ACCESS_TOKEN` in `.env.local` lacks the
  `database_read` permission, and the CLI answers "Missing required
  permission(s): database_read". Until a token with that scope is in
  `.env.local`, `src/lib/supabase/database.types.ts` is edited BY HAND after
  each migration, in the generator's own shape (alphabetical keys; NOT NULL
  columns without a default are required on Insert). Migrations
  20261006120000, 20261006130000 and 20261006140000 were typed that way.
  The first run with a working token must regenerate and diff the file.
- `.env.local` holds the database password and the access token. Gitignored.
  Never commit it, never echo it into a log, never inline it in a workflow file.

---

## Database gotchas, each found by a failing test

Four things that cost time here already. Changing any of them without re-running
`npm run test:db` reintroduces a failure that was real, not theoretical.

1. **RLS is re-applied to the row a BEFORE UPDATE trigger produces.** A SELECT
   policy carrying `deleted_at is null` therefore makes soft-delete impossible:
   the new row fails its own policy the instant the column is set. That is why
   `public.delete_pass()` exists as a SECURITY DEFINER RPC. Do not "simplify" it
   back into a plain UPDATE from the client.
2. **RLS policy expressions run with the CALLING role's privileges**, not the
   table owner's. `authenticated` needs `usage` on schema `app` and `execute` on
   its functions, or every policy raises "permission denied for function" and a
   logged-in user can read nothing. The functions still are not RPC-callable:
   PostgREST only serves its exposed schemas, and `app` is not one.
3. **A null role must be a denial.** `app.current_role()` returns NULL for a
   missing or paused account. `NULL = 'admin'` is NULL, and `if not NULL then
   raise` never fires -- so every helper coalesces to false. Never write a guard
   that relies on a three-valued result.
4. **`now()` is transaction-start time and is constant for the whole
   transaction.** Two writes in one transaction get identical timestamps, so a
   test that "changes" a value to `now()` changes nothing.

Related: an UPDATE blocked by RLS **filters to zero rows, it does not raise**.
Assert on state, not on an exception, when testing that someone cannot write.

## Two things that make a browser test lie

1. **`getByText` matches substrings.** Asserting "24 pass" also matches the
   button "Skapa 24 pass", so a failed generation read as a success. Assert on
   something only the destination has.
2. **Touch and mouse are different code paths.** Touch fires no enter/leave on
   the elements a finger slides across, so a hover-driven grid marks one cell
   and nothing else while a mouse test passes. The calendar gestures are driven
   through CDP `Input.dispatchTouchEvent`, not `page.mouse`.

---

## The database has one writer

Claude applies every schema change. Nobody edits the live database by hand.

```bash
npm run db:check      # live schema vs supabase/schema.snapshot.txt
npm run db:snapshot   # rewrite the snapshot -- same commit as the migration
```

**Run `db:check` before applying anything.** If it reports drift, **stop and
ask**. Do not reset, re-push, or reconcile the schema to match: something
outside this repo changed it, and the reason matters more than the difference.
This exists because the schema once changed underneath a patch in progress, and
deciding whether a reset was safe meant reasoning from row counts to be sure
nothing real would be destroyed.

**Never run `supabase db push` or `supabase db reset` against this project.**
Migrations are applied one at a time with `db:sql -- --file`, after
`validate-migration.mjs` has proved they run. That is the whole route; the CLI's
migration commands are not part of it.

`supabase_migrations.schema_migrations` now lists all of them, so `db push`
would be a no-op rather than a replay — but it was stale for weeks, and the
warning outlives the fix. A `db push` against a stale ledger does not fail
safely: every `create or replace function` succeeds silently and reverts the
live definition to whatever the file said, undoing later fixes without a word,
while the statements that do fail leave the earlier ones already applied. There
is no dry run that would have told you first.

---

## There is no sanctioned way to delete a tenancy

**Nothing deletes a company** (repeated by the owner, 2026-12-28, after
`delete_my_company()` had existed for some hours). No `delete_tenant`, no Edge Function, no screen,
no script. A tenancy can be created (`create-tenant`) and it can be allowed to
expire or be left by its last person (invariant 11), which shuts it without
erasing anything. Removing one is a hand-written
transaction, and the first person who needs to clear a finished demo should know
that before they go looking for the button.

**So demo tenancies accumulate, and nothing here can stop them.** A trial runs
21 days; on day 22 it is shut and every row still exists — the tenancy, its
accounts, its projects, its passes, its hours. Nothing reaps them, and nothing
is going to: a sweep needs a cron or a scheduled job, and the architecture
section above forbids both because a static export has no server to run one.
One dead tenancy per trial sold, permanently, until somebody removes it by hand.

Today that number is zero — `create-tenant` only just landed, and the database
holds one `owner` and one `sold`, neither carrying a date. This is written now
because the cost of finding it out later is a pile of them and no procedure.
`/super` is the only place they are visible, and it prints `Går ut <date>`
whether the date is ahead or behind, so an expired demo does not look different
from a live one on that list. Counting them means a query.

**The database refuses it rather than cascading.** Twenty of the twenty-one
foreign keys into `public.tenant` are `NO ACTION`, so `delete from public.tenant`
fails while a single child row remains. That is the right default and should
stay: nothing erases a customer as a side effect. The one exception is
`app.acting_tenant`, which cascades because it is session state, not data.

So a real removal means deleting every child in dependency order and then the
row — and the guards that exist to protect real work will refuse parts of it
along the way. Purging Korperation's shadow dataset needed
`assignment_write_guard`, `pass_edit_guard`, `pass_delete_guard` and
`confirmation_guard` disabled for one transaction and re-enabled inside it.
`auth.users` is separate again: those rows go through `delete-account`, because
`auth.users` is not an exposed schema.

**Treat it as a stop-and-ask, every time.** Compute the row counts first, show
them, get the go-ahead, then run it — the same way the Korperation purge was
done. `demo:reset` is not this: it clears non-admin accounts and demo data
INSIDE BELLA'S TENANCY ONLY, and leaves every tenancy standing. It was not
always scoped — until 30 Sep it deleted from every table with no tenant clause,
which emptied a third company's tenancy during a routine sweep.

If a supported route is ever wanted, that is a product decision to make
deliberately — not a convenience to add on the way past something else.

---

## Testing

```bash
npm run test:db
```

Runs `supabase/tests/suite.sql` against the real database, then runs it again
once per negative control with a single guard disabled. A control passes only
when the suite fails at the SPECIFIC assertion that guard holds up -- failing
somewhere else means the assertion rested on something other than the guard.
Every run is wrapped in a transaction and rolled back.

`npm run db:sql` **commits**. Use `-- --rollback` for anything exploratory; a
probe run without it once left fixture rows in the database.

### Running the walkthroughs

**THE OLD BELLA SERVICE AB TENANCY IS GONE (owner, 2026-10-06).** It was the
demo home every walkthrough and `demo:reset` below was written against. The
owner had it removed (by hand, with counts shown first, per the tenancy section
above) to re-register the company fresh: 189 accounts including
`admin@bellaservice.se`, 76 projects, 232 passes. Until the new tenancy exists
and `.env.local`'s `WALKTHROUGH_ADMIN_EMAIL` / `DEMO_ADMIN_EMAIL` name an admin
in it, every walkthrough fails at login and `demo:reset` refuses (it looks the
tenancy up by name). `test:db` is unaffected: `suite.sql` now creates its own
home tenancy under the old id, inside its rolled-back transaction. Where the
text below says "Bella's tenancy", read "the new company's", once it exists.

**`npm run demo:reset` is OPTIONAL, and run deliberately when the suite needs a
clean slate — not as a reflex before every sweep.**

It used to say the opposite, in bold, and that was a mistake with a cost. The
reset was mandatory when the database held one company's demo data; by the time
a third tenancy existed, `reset-demo-data.sql` was still deleting from every
table with no tenant clause at all. Running it on 30 Sep emptied another
company's tenancy — its workers, its projects, its profile and two of its three
accounts — as the documented first step of a routine sweep. The file is scoped
to Bella Service AB now and fails loudly if it cannot find exactly that
tenancy, but the procedure is what made a destructive step routine, so the
procedure changed too.

WHY IT IS STILL SOMETIMES NEEDED. The walkthroughs write real rows and clean up
almost nothing, so the suite poisons itself. Two sweeps of the same commit on
the same day gave different results: `2026-09-27` reached **24 projects and 28
passes**, and `snabb` — which has to find its own project on that day — failed
on a day it had passed on two hours earlier. `pausa` failed with `2 projekt den
här dagen`, one from each sweep. Nothing had regressed; the second run was
reading the first run's data. `batch` is the sharpest case: it creates five
accounts a run and asks for one more slot per day than the roster holds, so
the roster it reads grows every run (the stepper stops at the database's 99).

So a red can mean a regression, a calendar month boundary, or simply that the
suite has been run before. Those are indistinguishable from the output, and
that is the argument for a reset — but it is an argument for judgement, not for
a habit.

`scripts/wt-dates.mjs` spreads each run's dates across a lane derived from its
run stamp, which stops consecutive sweeps landing on top of each other. That is
a mitigation with a horizon, not a fix: it delays collisions and removes no
rows. The pool of days is finite and every sweep fills more of it.

Before running it, know what it costs. It deletes every non-admin account in
Bella's tenancy, so a login handed to somebody stops working the moment it
runs, and it resets `admin@bellaservice.se`'s password. Always use
`npm run demo:reset` rather than the SQL file alone — the script recreates the
stable demo accounts from `.env.local` afterwards, and running the file by hand
leaves the demo with an admin and nobody else. That happened, and
`ledare@bellaservice.se` was missing until the next proper reset.

**`DEMO_ADMIN_EMAIL` must be `admin@bellaservice.se`, not `demo-admin@`.** Demo
data belongs in the CLIENT tenant. demo-admin@ is one of Korperation's super
admins, and `demo-accounts.mjs` takes the tenant from whichever account that
variable names — so pointing it at demo-admin@ reseeds the operator tenancy,
which is exactly the mess that cost a day to purge on 19 Sep (28 projects, 44
passes, 82 tilldelningar, 48 accounts). `.env.local` is gitignored and machine‑
local, so this does not travel with a clone: check it before running
`demo:reset` on a machine you have not run it on before.

The consequence of that setting, stated so nobody rediscovers it: `demo:reset`
RESETS THE PASSWORD of the account it names. That account is Bella Service AB's
real administrator, the one that created their projects. The password becomes
`DEMO_ADMIN_PASSWORD` on every run. That is accepted deliberately — a demo
login nobody can sign into is not a demo login — but it means the client's admin
credential is whatever `.env.local` says, not something they chose.

---

## Deployment

- Repo: `tabXzzXtab/Shift-Setter` (public)
- Supabase project: `ahujmzahjuvnlzbyyycc`, eu-west-2
- Live: **https://app.bellaserviceab.se/**

## The Arbetsdagbok has two renderers

The **PDF is the deliverable**, drawn by `src/lib/doc/pdf.ts` with pdf-lib. A
static export has no server, and `window.print()` cannot be told to save a
file -- it always opens a dialog -- so the document is drawn rather than
printed. Helvetica, so no font is embedded and the file stays small; WinAnsi
covers åäö, and anything outside it is folded before drawing rather than
throwing mid-document.

`src/components/arbetsdagbok-document.tsx` is the **on-screen preview** only.
Both read the same `DocPayload`, so they cannot disagree about content -- but
they can drift on layout. `check:pdf-download` guards the file that actually
leaves the building.

---

`docs/spec.md` is updated in the **same commit** as the code it describes. A spec
that drifts from the code makes both unauthoritative.
