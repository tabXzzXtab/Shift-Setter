# Shift System — Ground-Up Inventory

Everything known about this system, stated without reference to any existing code, table, or migration. This is the seed document for a clean rebuild.

---

## 0. What this business actually does

A Swedish construction and service company. Work happens at **projects** — physical sites with addresses, running for open-ended durations with no fixed end date. **Workers** are sent to those sites for **shifts**. The company is legally required to hold a record of hours worked. That record is the **Arbetsdagbok**, and producing it correctly is the reason the entire system exists.

Everything downstream of that: the scheduling, the clocking, the confirmations, the priority lists — all of it exists to make one document accurate and defensible.

**Black and white until it works.** No colour, no styling, no visual polish anywhere in the application until every function is proven. Design comes last. The one exception is the calendar — drag-to-paint needs a real layout to be usable at all, so it gets built properly from the start, still in black and white.

**Build it so a child could use it.** Large targets, obvious affordances, one action per screen where possible. Someone who can barely read should be able to open this and understand what to press. That is a functional requirement, not an aesthetic one.

**Mobile first, always.** This system is used on phones — by workers on site, by leaders between jobs. Every screen is designed for a phone and then adapted upward to desktop, never the reverse. A layout that works on a wide screen and is squeezed down will fail the people who actually use it.

**Design direction: build backwards from the Arbetsdagbok.** Section 1 defines what the document needs. Everything after it exists to fill those cells.

---

## 1. The Arbetsdagbok — the output contract

DocMaker was a standalone Windows application that produced this document by hand-typing. Its template moves into the app; the app renders the same layout from database data and the admin exports the PDF. There is no file-format contract to satisfy — only the layout.

### Page 1 — the cover. Always this layout, nothing else on it.

| Element | Source |
|---|---|
| Logo, title "Arbetsdagbok" | Fixed |
| Skapad: timestamp | Generated at export |
| **Beställare** — Adress, Bolag, Org nummer | Project, captured at creation. All three always printed. No toggles. |
| **Projekt:** | Project name |
| **Ordinarie tid: Xh** | Sum of all confirmed hours in the document's date range, **exact** — added in hundredths and printed with up to two decimals, never rounded. A `leader_confirmed` day counts; the admin's stage 2 approval is not waited for. |
| GODKÄND AV | Fixed heading |
| Ort & datum: ______ | **Always blank.** Signed by hand. |
| Signatur: ______ | **Always blank.** Signed by hand. |
| Footer | Fixed. See below. |

Only four values are filled on the cover: Adress, Bolag, Org nummer, Project. Ordinarie tid is computed. Everything else is fixed or deliberately blank.

The beställare block always prints in full — the document exists so the customer can see how many hours were worked on their job, so it cannot identify them incompletely.

### Page 2 onward — the day tables, nothing else

No cover elements repeat. Each page carries only the logo, the title, the day blocks, and the footer.

Day blocks are ordered by date. Within a day, one row per person per shift.

**A day block is kept whole where it fits, and split where it cannot.**
`page-break-inside: avoid` is the intent, not an absolute: a day with enough
people on it, or with a long enough "Vad Vi Gjorde", is taller than any page,
and a block that fits nowhere has to break somewhere. It breaks at the bottom
margin, clear of the footer, and resumes under the header on the next page with
the date repeated as `<datum> (forts.)` and the column band drawn again above
the continued rows. The marker matters: a bare repeat of the date reads as a
second entry for the same day rather than the rest of one.

The cut falls between wrapped lines, never through one, and a row split across
the boundary carries its zebra fill onto both halves. A day is never begun so
far down a page that only its heading lands there — the heading, the column
band and one line of a row are the least that may start one.

This is not cosmetic. Before it existed an oversized day was drawn as a single
block, so its last rows printed over the footer and then past the bottom edge,
into coordinates no reader displays: the document was filed missing workers,
silently, on exactly the days that had the most of them. `npm run
check:pdf-split` is the guard, and it asserts presence before geometry —
a document that has dropped half its rows is geometrically clean.

| Column | Contents |
|---|---|
| ARBETARE | Worker name |
| PASS TIMMAR | That person's confirmed hours |
| PASS TIDER | Start–end times of the shift |
| VAD VI GJORDE | What was done that day |

Two columns are renamed from DocMaker: **Pass Typ → Pass Tider**, and the per-row **Project → Vad Vi Gjorde**. Everything else about the template stays.

### Footer — identical on every page, and the company's own

```
Postadress:                   Telefon: <telefon>          Bankgiro: <bankgiro>
<adress>                      Kontakt: <kontaktperson>    Godkänd för F-skatt
                                                          Org.nr: <org.nr>
                                                          Momsreg.nr: <momsreg>
```

**These are the sending company's, not a constant.** They were hardcoded —
Bella Service AB's address, telephone, bankgiro and organisation number, in
`src/lib/doc/arbetsdagbok.ts` — which was correct while there was one company
and wrong the moment there were two. Since `create-tenant` shipped, the second
company to generate an Arbetsdagbok would have printed the first one's identity
on it. They now come from `tenant_branding`, one row per tenancy.

The right column prints each line **only when it is set**, except Org.nr, which
is always there because it comes from `tenant` and every tenancy has one.

*Godkänd för F-skatt* prints only while the company's **Godkänd för F-skatt**
switch on Företaget is on. A switch, like the same question on Profil, not a
checkbox: it is a setting that is on or off.

**Three of them are required and one is not.** Invariant 6 reaches the footer:
without adress, kontaktperson and telefon the day refuses to generate, in
`tg_arbetsdagbok_guard`. Bankgiro and momsreg may be blank and simply do not
print.

**The logotype may be blank, and then the company's name prints where it would
have been**, at 14pt bold in the header. There is deliberately no default: a
fallback logotype would be Bella Service AB's, appearing on every other
company's document, which is the bug this replaced. If a company has a logotype
that cannot be read, the Arbetsdagbok page says so — *"Logotypen kunde inte
läsas. Företagets namn står i dess ställe i dokumentet."* — rather than dropping
it silently, which is how a path-linked image used to fail.

### Företaget — where the footer comes from

The admin edits these on **Företaget**, behind the profile icon. It is the
permanent home of what onboarding collects on the first day: logotyp, adress,
kontaktperson, telefonnummer, and the two optional numbers.

An arbetsledare may look and not touch, and is told who changes them. That is a
courtesy: the boundary is `tenant_branding`'s policies, which admit a SELECT to
staff of the tenancy and an INSERT or UPDATE only to its admin. The logotype
lives in the private `branding` bucket under the tenancy's own folder, named
`logo.png` or `logo.jpg` and nothing else, and the generator downloads the bytes
and embeds them rather than linking to them.

**Ställ in ditt företag** is the same form, met first. While the company has no
adress, kontaktperson or telefon, its admin is sent there from the start page
— **after the guide** (owner, 2026-10-06; Brilliant's onboarding row: Guiden
som sandlåda → Slutför ditt konto → Ställ in ditt företag). The guide runs on
the sandbox's company, so it no longer waits for the real one; the start page
holds the redirect while the guide is still to run or running on this device,
and the guide goes home when it ends. The question is asked of the database, not of the device
(`src/lib/company-setup.ts`), so it is true on every phone at once and never
for a company that already has the three; it fails open, so a read that does not
come back never locks an admin out. Title and one line — *"Det här trycks på er
arbetsdagbok."* — no back button, and no way past it: invariant 7 captures the
company's fields at onboarding. An empty **Spara och fortsätt** names what is
missing beside the button. Not asked of the operator, acting inside a client or
not, nor of anyone but the admin.

### Generation is a date range, not a whole project

A project runs open-ended and the admin logs it in slices, not once at the end.

**The Arbetsdagbok lives inside the project.** It is not a landing-page item and it has no standalone page. The admin opens the project and generates from there. A document is always about exactly one project, so every other route asks him to pick the project twice.

**Admin opens a project → Generera Arbetsdagbok → picks a start date and an end date.** The document covers only that range. Without this, every export would reprint every shift the project has ever had.

Ordinarie tid on the cover sums only the shifts inside the chosen range.

**The PDF is a direct browser download. There is no print dialog.** The file is named:

```
[firstDate]-[lastDate]-[year]-[projektnamn].pdf
```

Dates are `DDMon` — day number and three-letter month, **the month abbreviation capitalised**. The project name is the only part lowercased, as a slug. A 20 July – 28 August 2026 range on Demoprojektet produces:

```
20Jul-28Aug-2026-demoprojektet.pdf
```

The name carries one year, so a range crossing a year boundary is not covered by this pattern. If one arises, stop and ask.

**The screen ends at the file.** Until the PDF exists the second button is the way back to the picker. Once it has been downloaded it becomes **Hem**: the admin is finished with this period, and going back to re-generate a range already documented is the thing the overlap warning exists to discourage. Beside the *"Nedladdad: …"* notice sits **Dela**, at icon size — the handset's own share sheet, handed the same file the download saved, so the document reaches the beställare from the phone that produced it. It is drawn only where the browser can put a file into a share sheet; where it cannot, the download is the whole route. The app has no channel of its own and sends nothing anywhere itself.

**Generating consumes the days.** Every day in the range moves to **Historik** when the document is produced, whatever stage it had reached. A day that was only `leader_confirmed` goes to Historik with the rest — it does not wait for the admin's approval to get there.

**Historik shows current values, not printed ones.** If the admin edits a day at stage 2 after the document was generated, Historik reflects the new figures. The PDF does not change — it is a snapshot of the moment it was produced. The two can disagree, and that is intended: regenerating the range is how a corrected document is obtained.

**Generated ranges are remembered.** If the chosen range overlaps one already documented, the admin is warned before proceeding:

> Du har redan gjort en arbetsdagbok som dokumenterar [datum]. Vill du gå vidare?

A warning, not a block — re-issuing a document is legitimate. But it must never happen unknowingly.

### Bristsurvey — the admin's gap-filling path

The admin cannot make a stage 1 confirmation. Only the assigned arbetsledare can. That is the pressure the whole system runs on, and removing it would let the owner rubber-stamp days he was not present for.

But the leader can quit, go silent, or simply never get to it, and the document is a legal obligation that cannot wait.

So: **when the admin picks a date range and something in it is unconfirmed, he is stopped before generation and made to close the gaps himself.** Three screens, in order.

**Step 1 — the warning.** The background darkens and a popup appears:

> Att generera en obekräftad arbetsdagbok riskerar att du bokför obekräftade arbetstimmar, felaktiga tider och ej verifierade uppgifter i arbetsdagboken, vill du gå vidare?

- **Nej** — back to Alla Projekt.
- **Ja** — on to Step 2.

**The popup guards this path only.** A range where every day is already `leader_confirmed` generates straight to the PDF with nothing in the way. A warning that fires when nothing is wrong is a warning nobody reads by the third time.

**Step 2 — whose job this was.** If the leader has not confirmed:

> Passen du begär om har inte blivit bekräftade av **[Arbetsledare namn]**, be dem att bekräfta passen.

- **Tillbaka** — black, filled. Back to the previous screen.
- **Bekräfta Uppgifter** — white, outlined. On to the survey.

The heavier button is the one that leaves. Chasing the leader is the right outcome and it looks like the default; taking the day off him is the recessive option, deliberately. If a project has several arbetsledare, the screen names the ones who owe the confirmation.

**Step 3 — the survey. One screen per unconfirmed day.**

> Vad har ni uppfyllt på **[Projektnamn]** den **[Måndag 19:e Aug]**?

A single text field, its placeholder an example drawn at 25% opacity that disappears on tap. One day, one question, one answer. For the admin this means ringing round and asking the workers what they did — deliberately laborious, because it should have been the leader's job.

Beneath the field, the day's registered figures are shown read-only, each marked *stämplat* or *planerat*. They cannot be edited — typing them would be a stage 1 claim by another name. They are shown because Step 1's warning names *obekräftade arbetstimmar, felaktiga tider*, and the admin should see the figures he is about to book in his own name before he books them.

**Submitting confirms that day permanently**, as `admin_confirmed`. The survey re-reads what is left after every step rather than counting down a list taken once: a leader may confirm one of these days while the admin is on the phone, and the survey must not then ask about a day that is no longer his to close.

**Only the description is typed.** The survey asks for the day's account and nothing else. The figures come from what was registered:

| Column | Source on a surveyed day |
|---|---|
| PASS TIDER | Clock-in and clock-out where they exist, otherwise the pass's planned times |
| PASS TIMMAR | The clock span where the worker clocked both in and out, **less every stamped lunch break**, otherwise the pass's planned hours |

**This is the one place hours derive from a span**, and it is an explicit exception to invariant 1 rather than an oversight. It can overstate a day by the length of an unpaid lunch. That is exactly what the Step 1 popup names — *obekräftade arbetstimmar, felaktiga tider* — and it is the price of a leader who never confirmed. The way to avoid paying it is to get the leader to confirm.

**A missing project or beställare field** stops generation the same way and is filled in the same pass. Section 1's rule admits no empty cell, whatever kind of cell it is.

Completing the survey unblocks generation. It is not a bypass of the no-empty-cells rule; it is the manual way of satisfying it.

**The admin is stopped before generation, not after.** The screen asks the database what is in the way and opens the survey on the answer — the same source of truth the generation guard uses, asked a different question. Working it out in the browser would be a second opinion that could disagree with the only one that matters, and a failed insert would already have been an attempt to book the thing the warning is about.

**A surveyed day is a confirmed day.** It leaves the arbetsledare's queue and never comes back. The admin has taken the shot — if the reconstructed figures are wrong, that is on him, and asking the leader to re-confirm a day already printed into a legal document would be worse than pointless.

**Provenance is recorded.** A day completed through the survey is marked as such, with who completed it. A leader confirming from site and an owner reconstructing from phone calls are different claims about the same hours, and the record must be able to tell them apart.

**Where a surveyed day lands.** The survey has no stage 1 behind it — there is no leader claim to review — so a surveyed day is written straight to `admin_confirmed` and never enters the admin's review queue. `confirmed_via` still records the route, which is the axis that tells a reconstruction from a confirmation apart.

**A flagged day narrows the survey to itself.** If the range contains a day awaiting the admin's flagged confirmation (Section 4, Step 5c) and he generates anyway, the survey opens for that day alone. Everything else in the range is already satisfied, so the survey is a targeted stop rather than a full sweep.

### The hard generation rule

**A document cannot be produced with any cell empty.** This is stricter than "all shifts confirmed". Generation is blocked unless *all* of the following exist:

- Every shift in range is confirmed — `leader_confirmed` is enough
- Every day in range has a "Vad Vi Gjorde" description
- The project has a name
- The beställare has an address, a bolag, and an org nummer

**Stage 2 is not a gate.** The document generates from `leader_confirmed` days. Making it wait for the admin's own approval would have the admin blocking himself, and the claim the document rests on is the leader's, not his. The one exception is a flagged day (Section 4, Step 5c): a day no leader was on has no stage 1 claim behind it at all, so it cannot print until the admin confirms it — through the bristsurvey, if he generates first.

**Consequence: project creation is a gate, not a form.** Every field the document needs must be captured and validated at creation time. Discovering a blank org nummer months later — when every shift is confirmed and final — is not recoverable.

---

## 2. Roles

Three roles. The split is by *authority*, not by seniority.

### Admin — the owner

The only role that can:

- **Edit or delete a project** — creating one is not his alone any more
- Create Snabb Pass
- Generate the Arbetsdagbok
- Create accounts and workers
- Change an account's role
- Delete accounts
- **Delete shifts**
- **Review and approve confirmed days** — stage 2 (Step 8)

Can also do everything an arbetsledare can, **except make a stage 1 confirmation**. That claim belongs to the leader who was on site, and reviewing a claim is not the same act as making one.

Creating a project and naming its arbetsledare are no longer his alone — a leader does both (below). What stayed his is **Redigera Projekt** and **Ta bort projekt**: an arbetsledare has INSERT on `project` and nothing else, so a project is corrected or removed by the owner. `project.created_by` records who made it, forced to the caller by a trigger and immutable afterwards, because the right to name a project's leaders is keyed on it.

Four routes put a day into `admin_confirmed`:

- **Stage 2 approval** — a leader confirmed it and the admin signed off, with or without edits. The only one of the four with a leader's claim behind it.
- **Bristsurvey** — the leader never confirmed, so the admin supplied the day's account himself and the registered figures stood in for confirmed ones (Section 1).
- **A flagged day** — the day ran with a worker as ansvarig, or with nobody, so there was no leader to make the claim. Admin and only admin confirms it (Step 5c).
- **A Snabb Pass filed *direkt*** — the admin arranged the day themselves and states the hours they agreed (Step 7). Offered only where no leader's claim is being pre-empted: one pass on the day, a date already past, an account of what was done, and an accepted figure against every arbetsledare the day places. **No screen offers this route any more** (owner's decision, 2026-10-06): the Snabb Pass screen dropped its *Generera arbetsdagbok direkt* choice. The database route and its four refusals are unchanged and still tested; nothing sends `p_direkt = true`.

None of the four is the admin confirming a day a leader still could have. That distinction is the pressure the whole system runs on, and it survives the second stage intact. The last one is the closest to the line, which is exactly why its four conditions are enforced in the database and not on the screen: a Snabb Pass on a day somebody else is working would confirm *their* hours as a side effect, because `project_day`'s key is (project, date).

### Arbetsledare — the supervisor

- Creates shifts (same as admin)
- **Creates projects, and names the arbetsledare responsible** — a colleague, or themselves
- Views the shift calendar
- **Confirms days — stage 1** — the mechanism the whole system depends on

An arbetsledare confirms only for **projects they are assigned to**. Assignment happens when the project is created, by whoever created it. A project may have several.

**Naming somebody else does not hand the project away.** Two `project_leader` rows go in: the arbetsledare named, and the person who made it. `project_staff_select` is who leads a project, so writing only the named one would take the project off the creator's own screen the instant they submitted the form — out of Alla Projekt, out of the Skapa Pass picker, with no way to check the thing they had just made. A second leader on the project does not make two people answerable for the same day: invariant 4b reads the arbetsledare row on the DAY, and falls back to membership only where no such row exists.

**The list of who can be named is its own view.** `account_directory` ends in `is_admin() or id = auth.uid()`, so a leader reading it sees one row — their own — and the choice would not exist. `arbetsledare_roster` carries the id and the name of every active arbetsledare to staff, and no email: the rule is column-level and every logged-in user is the same database role, which is the same reason `worker_roster` is a view.

**Who may be made responsible is enforced in the database**, not by the picker. Only an `arbetsledare` may hold a `project_leader` row. An arbetare there would be able to confirm a day — `app.confirms_project()` is pure membership — and would be auto-placed as the day's `ledare` row; an admin there would hold the one claim the owner may never make. The trigger was written when this table gained a second writer, and it closes both.

Cannot: edit or delete a project, create Snabb Pass, delete shifts, touch accounts, or generate the document.

**An arbetsledare is also a worker, and is placed automatically.** Confirming is not a full-time job. Any day a worker holds a slot on one of their projects, the leader is assigned to that day — no offer, no Acceptera Pass card, no admin action. Their people are on site, so they are on site. See Step 4b.

**An arbetsledare on no project** keeps access to every subpage but sees nothing in them. No days to confirm, no shifts to view. They cannot create shifts either — the project dropdown in Skapa Pass is mandatory and lists only the projects they are assigned to, so for them it is empty. Functionally they are a worker until somebody puts them on something — the admin, another leader, or themselves by creating a project. No special handling is needed; the scoping produces this on its own.

### Arbetare — the worker

Two things only:

- Paint days on their calendar they can work
- Accept or deny offered shifts, for days they are not already working

Plus clocking in and out, and seeing their own confirmed hours.

---

## 2b. The shift calendar

A single calendar showing every project's shifts.

- Each project has a colour, and it is the **same** colour everywhere the month's sites are told apart: the calendar's stripes, its legend and the day's project tabs. On the day's timeline every pass has the brand orange bar and says the site's name instead (owner, 2026-12-28). The palette is eight, **every one a shade already in the design's own tokens** (orange, dark ink, amber, umber, grey, dark orange, deep amber, red-orange; `CHIP_PALETTE`), assigned by a project's position among the projects holding shifts **that month** — so the projects that appear on screen together are the ones competing for it, rather than every project that has ever existed. Shifts on a deleted project are not drawn at all (invariant 8), here, on the day page or in the pass list. Past eight the palette wraps, and the names in the legend and on the day's tabs are what tell them apart.
- **A day cell is a fixed height, whatever the day holds.** Every project working that day is one colour stripe, stacked; past four, the remainder becomes a `+N` counter rather than a taller cell. The stripes carry no names — there is no room for one at a seventh of a phone — so the **legend under the grid names every project in the month**, including any whose stripes were all counted rather than drawn.
- **Superseded:** a shift repeating across consecutive days used to render as one continuous bar spanning those days. That required every project to hold a reserved line in every cell all month, so a month with twenty sites on it grew cells taller than the screen and the grid stopped reading as a calendar. The bar is gone. Stripes are packed per day, which is what makes the cell a fixed size and what costs a run its continuity.
- **Tapping a day opens the day screen at `/dag?datum=`** — full screen, titled with the date ("Tisdag 6 oktober"), with a week strip under the title to step between days. **A sideways swipe does the same** (owner, 2026-12-28): left is the next day, right the one before, into the next week too, and the strip follows. The first 10 px decide, as on the calendars; an up-or-down start only scrolls. The new day slides in from the side it lies on (220 ms, `transform` only, none with reduced motion), and the page stays at the height it was scrolled to. The two neighbouring days are read as soon as this one is shown, and a day already read is drawn at once and read again (`src/lib/cache.ts`: memory only, emptied when the person or the company changes). The body is a **timeline**: hours down the left, every pass and every timed ärende a block at its own time, all-day ärenden in a "Hela dagen" row above the grid, a line at the current time on today. No cards inside cards and nothing to act on — the day answers "who is where, and when", and the controls are one tap further in. Overlapping blocks sit side by side. A block carries an orange bar, the project's name, its times and, where there is room, how many places are filled.
- **Tapping a pass's block opens that project's day** at `/dag/projekt?datum=&projekt=` — the shifts and the names on them, with the trash icons, Avboka Pass, Byta Plats, Ändra detta pass and Ta bort detta pass. One project per screen, so two sites' delete and Avboka controls never share a scroll, which is how the wrong day gets edited. The block and the calendar stripe are the same colour, so the site that was pressed is recognisably the site that opened.
- **The + top right creates, on its own full screen.** The admin's + opens a choice of **Pass** and **Ärende**; an arbetsledare's goes straight to the pass form, because an ärende is the admin's. On a day already past, Pass is drawn disabled with *Kan inte skapa pass på ett passerat datum.* — the database refuses a pass on a past date, so the screen says so before anybody fills in a form. Snabb Pass is not here; it stays on the landing page.
- The same day screen opens from **Mina Pass → Kalender**: for an arbetsledare read-only with the + for passes; for an arbetare fully read-only, no +, showing only their own shifts (`my_shift`) with times and never an hours figure, so invariant 10 has nothing to leak.
- **Only admin can delete a shift**, and this is where it happens.

- **An ongoing shift cannot be deleted.** Once it has started, it is a fact that has to be confirmed, not erased.
- **Assigned workers are notified** when a shift they hold is deleted. The change is live — the shift disappears from their view immediately.
- **A deleted shift is never re-offered to the people removed from it.** It does not reappear in their Acceptera Pass queue; they were taken off for a reason. If the admin changes their mind, a Snabb Pass puts them back.

Visible to admin and arbetsledare. Not to arbetare — they see their own shifts, not the company's schedule.

### Tapping a person on a project's day

**A worker** shows **Avboka Pass** — the trash icon beside the name is the same act. It asks first — **Avboka bokning?**, naming the person and the pass, with **Bekräfta** and **Avbryt** — and only Bekräfta takes them off that day (Step 5b).

**An arbetsledare** shows two buttons instead:

- **Byta Plats Med Arbetsledare** — swap this day with another arbetsledare.
- **Avboka Pass** — take them off the day. This opens the replacement popup in Step 5c.

A leader gets buttons where a worker gets a trash icon because a leader is never simply absent. Somebody has to be answerable for the day, and the choice of who cannot be skipped.

### Creating from a day

The + on the day screen is the only way to create from a day.

- **Pass** → `/pass/ny?datum=&fran=dag`. **The date travels with the link**, and the form opens straight on *Beskriv passen* with that one day chosen — the day was already picked by tapping it, so the day picker is skipped rather than shown again. Back returns to the day. Pressing the 3rd and then typing "3rd" again is the step that gets skipped once and puts a shift on the wrong day.
- **Ärende** (admin only) → `/dag/arende?datum=`, the ärende form alone on a screen, titled *Lägg in ett ärende*. Saving or cancelling returns to the day, where the ärende is now a block.

An arbetsledare opening a day gets the day and a + for passes, not the ärende; an ärende they were **named on** still shows, because being told about a day is not the same as arranging one.

### Ärenden — what else is in the way

An **ärende** is a note on a day: a site visit, a meeting with a bestallare, a week off. It answers "what else is in the way", where the rest of the calendar answers "who is where".

**IT IS NOT SHIFT DATA AND MUST NEVER BECOME IT.** Nothing in the tier walk, the overlap test, the confirmation queues or the Arbetsdagbok reads it. An ärende on a day makes nobody unavailable and prints nowhere. It lives in `personal_event`, which holds no key pointing at `pass`, `tilldelning` or `project_day` — a column on `pass` would eventually be read by something that reads `pass`, and the document would gain a row nobody worked.

Captured when one is written:

| Field | |
|---|---|
| Titel | Required. Trimmed before it is checked, as the constraint trims before it compares. |
| Beskrivning | Optional. |
| Datum | Prefilled with the day that was tapped, editable. |
| Hela dagen | **Default on.** Off reveals Starttid and Sluttid. |
| Färg | One of eight — the project-chip palette, the same eight the check constraint permits. The eight before the brand shades (blue, green, purple …) were converted on 2026-12-28, and a trigger (`brand_shade`) converts one that an app installed before then still sends. A picker, never a field to type into, so an unacceptable colour is unreachable rather than merely refused. |
| Vem kan se detta? | Any number of accounts, **arbetsledare sorted to the top** and each shown with its role. |

**All day carries no times; a timed ärende carries both, and ends after it starts.** One check constraint keeps the two shapes out of one row, because "all day" is a different claim from "a long day". The form cannot reach a state that violates it: the time fields are not merely hidden when Hela dagen is on, they are submitted as NULL.

**Who sees one is a list, not a role.** "Everyone with role arbetsledare" is wrong the day a second admin exists or a leader leaves, and a boolean "private" makes sharing all-or-nothing. So visibility is rows in `personal_event_viewer`, and the picker merely **sorts** arbetsledare to the top because they are who these are usually about. The owner always sees their own and cannot be taken off the list.

**A CLIENT'S admin who did not write it does not see it.** `is_admin()` is deliberately absent from the read policy: an admin's reach over shift data is not a reach over a colleague's diary, and "personlig" would mean nothing if it were.

**Korperation's super admins are the exception, and it is a deliberate one.** Every policy is wrapped in `app.in_tenant()`, which is true for a row in the caller's own tenancy and true for everything if the caller is a super admin — so the two accounts that operate the product can read any tenant's `personal_event`. That is the price of being able to support a customer at all, and it is not hidden behind a role test that looks like something else. It is bounded by the tenant switcher rather than by the policy: a super admin enters one tenancy on purpose, and the screen says which. Within a client company nothing has moved — their own admin still cannot read their arbetsledare's ärenden.

**On the shift calendar an ärende is a round dot beside the day number**, in the colour it was given — never a stripe. A stripe is a full-bleed bar below the numeral and says a site is working; both draw from the same eight colours, so shape and position are what tell them apart. Three dots fit; past that the cell stops drawing them, exactly as stripes cap at four. The cell stays the fixed 64px either way.

On the day screen an ärende is a block on the timeline in its colour — timed ones at their hours, all-day ones in the Hela dagen row. Tapping it opens it on its own screen (`/dag/arende?id=`), saying who it is shared with. Only the owner is offered Ta bort — and that is a courtesy, not the boundary: `personal_event_write` is `owner_id = auth.uid()` in both the USING and the WITH CHECK.

### Mina Pass — the leader's day list

**One page, not two.** It opens on what is coming: future shifts, grouped by day. Scrolling back brings up the current day and then the past ones, in the same list and the same shape. A leader running several projects gets a project filter to narrow it to one at a time.

Splitting the future off from the past would mean choosing between two pages before you know what you are looking for, and what a leader wants is nearly always the shift on one side or the other of right now.

**Three tabs, on the Segmented control Bekräftelser and Kalender already use.** **Kommande** is the list above and the default on open. **Kalender** is the same rows as a month grid — every day holding a shift gets the same pale fill and the same accent dot, and tapping a day opens the day screen, which answers which project it was rather than a legend. **Tillgänglighet** is the availability calendar that writes `forval`, which was the separate Arbetsdagar page until it moved in here.

The third tab is a different subject from the first two and that is the point: Kommande and Kalender are days already held, Tillgänglighet is days offerable. They sat one line apart in the same hamburger menu, under two names whose only job was to say they were not each other, and a leader weighing whether to say yes to a week reads both halves at once. Nothing about what any tab does changed in the move — same component, same rows, same writes.

Three thumbs take a 360px phone's share of the track from ~150px to ~104px, which "Tillgänglighet" does not fit at 15px. `Segmented` therefore drops to 13px from three options upward, chosen from the option count rather than a prop: the caller cannot see the width it is being drawn at.

Reached from the leader's hamburger menu (Section 7).

## 3. Entities

**Project**
Captured at creation, all required:
- Project name
- **Project address** — where the worker physically goes
- **Beställare address** — the customer's address, printed on the document
- Beställare bolag
- Beställare org nummer
- Start date
- **One or more assigned arbetsledare** — these and only these can confirm days for this project

**Services (Tjänster) is not asked for at creation** (2026-10-01). A project's history is what its leaders write in "Vad vi gjorde idag", not a line typed once when it was made, and nothing that builds the Arbetsdagbok reads it. The column is optional — NULL when nobody wrote one, never blank — and Redigera Projekt still shows and edits it.

No end date — that is the leader's call, made by declaring the work finished, not by a field set in advance. Soft-deletable. Auto-deactivates after a period with no shifts.

**Worker**
Soft-deletable. Sensitive: a worker must never see a colleague's personal data.

Required at creation: **name** and **email**. The email need not be verified or even real — it is the login identifier.

Optional, fillable by the worker later in their own profile: phone, personnummer (checked against its control digit, read by the person and an admin only), bank number, clearing number, profile picture.

There is no fastanställd flag. It was considered and removed — the owner sets the shifts and makes sure people get work, so an automatic always-include rule added complexity across the tiers, the exclusion filter and the availability logic without earning it.

**Creating a worker creates their account.** There is no separate account-creation flow and no waiting for the worker to sign themselves up. The sequence is fixed:

1. Admin fills the form. Name and email required.
2. Admin presses **Kopiera Inloggning**. This generates a six-digit password and copies a credential block to the clipboard:

```
Länk: <the app's current homepage URL>
Namn: <name field>
Email: <email field>
Lösenord: <generated>
```

3. Only now does the create button become pressable. It is named for the role chosen on the form — **Skapa arbetare**, **Skapa arbetsledare** or **Skapa administratör** — and glows once the credentials have been copied.

**Password rules:** minimum 6 characters, maximum 20, and every character must be typeable on both a phone keyboard and a desktop one without hunting through symbol panels.

**Recovery is the admin's job.** If the credentials are lost before they reach the worker, the admin regenerates them and copies again. There is no self-service reset — the email on an account is an identifier, not a guaranteed inbox.
4. Pressing it creates the worker and the account together.

The copy step gates the create step deliberately: an account whose credentials nobody holds is an account nobody can use, and the worker has no way to request them.

The admin then hands the block over however they like — message, paper, in person. The worker logs in and completes their own profile.

**From inside Snabb Pass.** If the person isn't on the roster yet, the worker dropdown offers **Ny Arbetare**. The same form appears, the same copy-then-create sequence runs, and the admin returns to the shift detail screen and finishes as though nothing happened.

**Account**
A login. Carries the role.

The relationship is one-directional:

- **Every worker has an account.** There is no path that creates one without the other — worker creation *is* account creation, including from inside Snabb Pass. `worker.account_id` is not nullable.
- **Not every account has a worker.** Office staff — admin, and arbetsledare who never work shifts themselves — hold accounts with no worker record. `account.worker_id` is nullable.

So an account-less worker cannot exist, and no policy needs to handle one.

**Pausing an account** clears the person's future and leaves their past alone.

- **Every assignment on a shift that has not started is released**, with reason `account_paused`. Not not-yet-*ended*: a shift someone is standing on right now is a fact that still has to be confirmed, and taking it off them would erase hours they actually worked. **The shift already in progress is untouched — it is their last until they are unpaused.**
- **Pending Acceptera Pass offers are withdrawn.** An open offer to someone who cannot sign in is a question they cannot answer.
- **Each freed slot follows the standard cascade** (Step 5b), because each release goes through the same path as any other vacancy: more than five days out the slot reopens and runs down the tiers automatically; inside five days it reopens and nothing auto-fills — manual placement or a Snabb Pass. Releasing quietly would leave a shift five weeks out short one person with nothing anywhere saying so.
- **The tier walk stops considering them at all.** Their förval is still on the calendar, and without this a pass created tomorrow would offer itself to a paused person.
- **Unpausing makes them assignable again and claws nothing back.** A slot somebody else has taken belongs to whoever took it. A pause is not a reservation.
- **An arbetsledare gets back their own confirmer days, and nothing else** (owner, 2026-11-30). Unpausing restores only that account's own `source='ledare'` rows released as `account_paused`, and only on days that are still in the future, not yet confirmed at either stage, and held by no other confirmer. A day given to another arbetsledare during the pause stays theirs. Nothing is placed by project membership: until migration 20261130120000 unpausing ran `app.sync_leader_day()`, which put every member of the project on the day, so unpausing one leader made a colleague who was never there a second confirmer. That function is dropped. Worker rows released by the pause stay released, as above.

The one account this cannot touch is the last active admin, which invariant 11 refuses to pause at all.

**Deleting an account removes access, never the work** (owner, 2026-12-28; App Store 5.1.1(v)). It takes effect at once, whoever does it. `app.shut_account()` does all of it in one transaction, and the FOREIGN KEYS choose between two endings:

- **Nothing in the records points at the account** — created by mistake, never worked: every row goes ('raderat').
- **It has history** ('avstangt'): the rows stay, under the person's name.

| | |
|---|---|
| Kept, under the name, marked "(borttaget konto)" | shifts, assignments, stamps, confirmed hours, confirmations, Arbetsdagbok rows. They count in project totals (invariant 8) |
| Removed | the login (deleted, not banned), e-mail, phone, address, next of kin, profile picture, push tokens, notices, own ärenden, förval, offers, project memberships |
| Kept until an admin says the pay has gone out, 12 months at the most | personnummer, clearing and account number, bankgiro, and the firm's name and numbers for somebody who invoices. Only for a person with confirmed hours, or with a shift on a day that is not closed yet, one cancelled after they clocked in included; otherwise removed with the rest |
| Released | shifts not started, refilled exactly as a pause does it. A shift already running stays |

The app does not record what has been paid, so nothing works it out: the admin presses **Lön utbetald, ta bort bankuppgifter** under Borttagna konton on Hitta ett konto (`clear_pay_details()`). `removed_account` is what that list reads, admin only.

| Who | How |
|---|---|
| Arbetare, arbetsledare, an admin with a colleague admin | Radera mitt konto, one confirmation (`delete_my_account`). The other admins are told in the feed and by push; nobody approves it |
| A paused account, or one in a company whose time has run out | the same, from the only screen they can see |
| An admin, for somebody else in their own company | Hitta ett konto, Ta bort (`delete_account`) |
| The company's last admin | picks an active colleague, who is made admin and the caller deleted in one act (`hand_over_and_delete_me`) |
| The last admin, with no other active person in the company | the same button, told that the company is shut (`delete_my_account`). See *The last one out* |

**Pictures go first.** SQL may not delete a storage object, so the app asks `may_delete_account()` first (the same function the deletion itself runs, so a refusal costs nobody their picture), deletes the picture, and then calls the database, which refuses while one is left. A failure leaves the account as it was. A session that outlives its login cannot upload a new one: the storage policies ask whether the account still exists.

**The name.** `worker_name` is who a record NAMES and includes the deleted, marked; `worker_roster` is who can be PICKED and does not. An account that never had a worker row gets one, already deleted, because its name was on the login alone.

**Changing a login** (2026-12-28). `update_account(p_account, p_name, p_email)` is the only door. The caller must be an admin of the company the account is in; an id in another company gets the same answer as an id that does not exist. An operator's login is changed by an operator only. The address moves in every place it is kept, a reset link sent to the old one stops working, and the person is told in the feed and by push which address to use (`login_changed`, which also records which admin did it). A trigger on `auth.users` refuses a changed address or name from anything but the database's own functions, so the service-role key cannot do it, and neither can Supabase's dashboard. It exists because the `update-account` function never asked whose company the account was in.

`account.id` is not a foreign key to `auth.users`, so a record can outlive its login. Two triggers keep what the key was for: an account is born with a login, and deleting a login takes a live account with it. Deletions in one company run one at a time, so two admins leaving at the same moment cannot each count the other as the one who stays.

Asking the constraint rather than enumerating the columns that reference `account(id)` is deliberate: an enumeration would be correct today and wrong the first time another is added.

`account.deleted_at` is filtered in `account_directory`, **not in a policy**: a SELECT policy carrying `deleted_at is null` makes the row fail its own policy the instant the column is set (gotcha 1, the wall `public.delete_pass()` was built against).

Two triggers let a deletion past by one test, `app.being_erased()`, against a row that only `shut_account()` writes and that never outlives its transaction: the one that keeps a worker's e-mail the admin's to change, and the pause cascade, which has already been carried out.

**Pass (the shift)**
Project, date, start time, end time, planned hours, headcount. A pass is a *demand for people*, not a person's work. One pass with headcount 3 is one row, not three.

**Tilldelning (the assignment)**
One worker's place on one pass. Carries: how they got there (handplockad / förval / öppen / manuell / snabb / **ledare**), clock-in, clock-out, the untouched originals of both, who edited them and when, a lateness mark, and that person's own confirmed hours.

`ledare` is the auto-assignment of Step 4b. It is not a slot the pass was demanding — the leader's row exists because workers are there, so it never consumes headcount and never competes with anyone on the priority list.

This split is the load-bearing decision. Without it, "this shift needs three people and one slot is open" cannot be expressed at all.

**Dagsbeskrivning (the day record — "Vad Vi Gjorde" plus confirmation state)**
One record per project per date. The text is written by the leader at confirmation, is mandatory before that day can be confirmed, and prints on every row of that day's table.

The same record carries the day's confirmation stage. **Two statuses, not one:**

| Status | Meaning |
|---|---|
| `leader_confirmed` | The arbetsledare has confirmed the day. Enough to generate the Arbetsdagbok. |
| `admin_confirmed` | The admin has reviewed and approved it. Terminal. |

The stage is a separate axis from `confirmed_via`, which records the *route by which the day was closed* — leader, bristsurvey, or one of the two flagged routes taken directly. How the day RAN is `flagged_as`, a third axis again: a day that ran with a worker as ansvarig and was later closed through the bristsurvey carries both, and neither can be read off the other two.

**Förval (availability)**
Worker plus date, marked can-work or can't-work. Not tied to a project or a shift. Writes nothing anywhere until a leader creates a shift on that day.

**Papperskorgen (trash)**
Soft delete with a retention window, then a purge. A project in the bin makes its shifts and assignments count nowhere — not in totals, not in the calendar, not in the Arbetsdagbok. A person's work still counts after their account is deleted (invariant 8). Restoring brings the hours back.

---

## 4. The lifecycle, start to finish

**Step 1 — Arbetare marks förval**
Drag across a calendar, mark days can-work or can't-work, with the same touch rules as Skiftfabrik's calendar (Step 7): a tap toggles, a sideways start marks or clears, depending on the day it started on, and an up-or-down start scrolls. This is an entry into that day's queue and nothing more.

**Step 2 — Arbetsledare creates demand**
Homepage → Skapa Pass → full-screen calendar → finger-drag to select days (the day the drag starts on decides: from an empty day it selects every day it passes, from a selected day it clears them) → confirm with a control fixed in the corner → detail screen.

The detail screen holds one or more template rows:

```
(+) 3 (-)   07:00 – 16:00   9h
(+) 1 (-)   07:00 – 15:00   8h
```

Every row applies to every selected day. Two rows across twelve days generates twenty-four passes.

**Planned hours follow the times: end − start − break** (owner, 2026-12-28), thirty minutes being the ordinary unpaid break. The pass stores its break (`pass.break_minutes`), and a trigger (`pass_derive_hours`) does the sum in the database whenever a time or the break moves, whoever moved it: the form, a leader's correction, or *Stäng pågående pass*. Before that, closing a pass early moved its end and left its hours, and a pass read 07:00–15:10 with 13,25 h. **A figure somebody types is a manual value**: `pass.hours_manual` marks it, every screen that shows or edits it says so ("Manuellt värde", "(manuellt)"), the times stop touching it, and *Följ tiderna* hands it back. A pass that is no longer than its break has none taken off. This is about PLANNED hours only; the hours a person is paid (`tilldelning.confirmed_hours`) are still typed or accepted by a human (invariant 1). Skiftfabrik keeps its own opening figure, and a typed one there is marked the same way.

The leader may **hand-pick** workers during creation — on screen the list is **Prioriterade Arbetare**. This does not assign them. It marks them as top-ranked *for this batch*.

**Only an arbetare can be hand-picked.** The list fills the slots a pass *demanded*, and an arbetsledare never occupies one — Step 4b places them on the day, and that row was never a slot the pass asked for. It is not merely a tidier list: Step 4b skips a leader who already holds an ordinary assignment that date, so hand-picking one onto a worker slot is exactly how a day loses the person answerable for it, and a leader hand-picking themselves does it to their own day. The rule is about who is named, not who is asking — it is the same for the admin, and enforced by a trigger on `pass_batch_handpick` rather than by the list. Förval and Tier 3 are untouched: a leader who marks a day can still be ranked onto a slot, and that gap is Step 5c's to record.

**Step 3 — Exclusion filter, before anything else**
A worker who already holds an assignment on that date is invisible for that date. Not rankable, not offered, not a fallback — even if hand-picked. Nobody is ever on two projects the same day; the address and the directives have to be unambiguous.

**Step 4 — The priority list, walked top to bottom**

*Tier 1 — Handplockade med förval.* Hand-picked by the leader **and** they pre-picked that day. Being hand-picked is a ranking modifier, not a grant — the förval is the entry ticket.

A hand-picked worker who did not pre-pick a day is not a mistake to warn about. Not marking a day means they cannot work it. They still reach Acceptera Pass later if they are free, but nothing is wrong and the leader needs no notice.

*Tier 2 — Övriga förvalda.* Everyone else who pre-picked that day. Ordered by: fewest shifts held that week ranks highest. A shift counts whether or not it has been confirmed. Each lateness mark pushes a worker one position down at the NEXT automatic placement, which spends it (owner, 2026-12-30; `app.late_spent`). Several unspent marks add up; `worker.late_marks` stays the count of what happened. Ties break randomly.

**No shortfall warning at creation.** The creation screen used to warn when the slots outnumbered the workers who had marked those days; that was removed on 30 Sep 2026 at the owner's request. The batch arithmetic ("N rad(er) × N dag(ar) = N pass, N platser") shows only when two or more days are selected -- on one day it restates the rows on screen. Slots nobody marked still go out as Acceptera Pass, and the result screen still reports how many were filled. **Worker availability never blocks creation**: Skapa is held back only by what a pass cannot exist without -- a project, a day, hours on every row -- and while it is grey it names which one is missing. A company with no projects is told so and pointed at Skapa projekt. The headcount stepper runs to the database's own ceiling of 99.

*Tier 3 — Acceptera Pass.* Reached only when the förval list is exhausted or empty. Offered as an accept/decline card to every remaining worker with no assignment that day — **except anyone who marked that day can't-work.** Marking a day means you cannot work it, so offering it asks a question that has already been answered. Card shows date, project, address, times, hours. First accepted wins; the slot closes instantly and the pass vanishes from everyone else's queue once headcount is met. Two workers racing for the last slot resolve to exactly one winner, decided randomly, enforced in the database.

**A Neka is reversible; never having been asked is not.** Öppna Pass lists every opening, including the ones this worker turned down, and every card there books through the same `accept_offer`. It takes an offer row in `offered` **or in `declined`** — `declined` is written by the Neka button and by nothing else, so what is being reversed is this person's own answer, given again. Everything else still refuses: a `withdrawn` row is the system's word rather than theirs (the pass filled, the shift was called off, Avboka released and blocked them), and a pass the tier walk never offered has no row at all. **Booking cannot step around the ranking** — förval, lateness and can't-work decide who is asked, and a worker who could book anything open would make that list advisory. Invariant 2 is unchanged underneath all of it: the slot is still one assignment per person per day, enforced by the index, and losing a race still reads *"Någon annan hann först."*

**Step 4b — The arbetsledare is placed automatically**

The priority list is for workers. A leader does not queue for their own project.

**Any day a worker holds a slot on a project, that project's arbetsledare is assigned to that day.** Automatically, the moment the assignment exists. No offer, no accept, no deny — this replaces Acceptera Pass for leaders entirely. **If a project has two arbetsledare, both are assigned.**

**Their times are the workers' envelope.** Earliest shift start to latest shift end, across every worker on that project that day. A leader who arrives before the first person and leaves after the last is the ordinary case, and that span is what the row shows.

**Their hours are prefilled from that span and stay editable.** The prefill is the envelope less the same 30-minute break as anyone's prefill — lunch comes off it like anyone else's — and the leader overwrites it before confirming where the real break was different. (It was once the whole envelope, on the reading that the break was theirs to subtract; a 45-minute envelope then prefilled 0,75 h where 0,25 was right.) This does not weaken invariant 1: a number a human must accept or correct is not a derived number. Nothing writes a leader's hours that no human looked at.

**The row exists because workers are there, and only while they are.** Take the last worker off a project's day and the leader's row goes with it — released, not deleted, because a leader who had already clocked in leaves evidence and invariant 3 does not lose evidence when a schedule changes. Put a worker back on that day and the leader is placed again. Only a person taking the leader off (Step 5c) keeps them off; a row released because the shift was deleted or the day emptied is the basis disappearing, not a decision anyone made.

**A leader already working that day as a worker is not placed.** Invariant 2's exception is a leader on two *projects*, not a leader who holds an ordinary shift somewhere and is therefore not available to supervise. They cannot be in both places. The project they lead then has a day with no leader on it, which is a real gap and is recorded as one — Step 5c, not a silent double-booking.

**They clock themselves in and out**, same as any worker, same server timestamps.

**They print as a row in the Arbetsdagbok**, same as any worker. The document does not mark a leader's row as different. The customer is buying hours on their site, and a leader's hours are hours on their site.

**Two projects on one day is allowed — for an arbetsledare only.** Invariant 2 forbids a *worker* holding two assignments on a date. A leader running two projects that both have people on Tuesday is assigned to both, and prints a row in each project's Arbetsdagbok, with times computed per project from that project's workers. This is the single exception to invariant 2, nothing but auto-assignment creates it, and it does not extend to arbetare.

**Step 5 — Dropouts**
More than five days out: the slot reopens and refills down the list normally. Inside five days: no auto-fill. Manual assignment or a Snabb Pass. Nobody is ready for a last-minute change and the system should not pretend otherwise.

**Step 5b — Removing a worker from a pass**

The leader taps the day in the calendar, taps the project's block, sees everyone working it, and takes someone off with **Avboka Pass** — the trash icon beside the name, confirmed in the **Avboka bokning?** dialog. That worker is off that day.

There is no "move" feature and nothing splits automatically. If that person is needed on another day, the leader creates a separate shift for that day — one day, one slot, one person, who takes it directly — or uses a Snabb Pass.

**The vacated slot reopens. Headcount does not drop.** The pass still needs the same number of people, so the empty slot cascades back down the list, and the cascade starts the moment the worker comes off:

1. **If anyone who marked förval for that day is free**, a popup opens — headed **Välj Utbyte**, listing every available pre-picker not already working that day. Picking one fills the slot on the spot.
2. **If nobody is free, there is no popup.** The slot goes straight out as Acceptera Pass cards and appears in the open shift list. A popup listing nothing asks a question with no answers in it.
3. If still nobody takes it, the day runs short-staffed. An unfilled slot is never an error — it is a day that ran with fewer people, and it confirms exactly like any other.

**Inside five days, 1 fires and 2 does not.** The Välj Utbyte popup is manual placement, which Step 5 has always allowed however close in the shift is — a leader standing there choosing a name is the opposite of an automatic refill. Acceptera Pass cards are the automatic part, and they do not go out inside five days. If nobody is picked from the popup, the slot opens, sits in the open shift list, and waits for a manual placement or a Snabb Pass.

**Step 5c — Avboka Pass on an arbetsledare**

A leader is never simply removed. Somebody has to be answerable for the day, so taking one off forces the question of who takes their place. Pressing **Avboka Pass** on a leader on the project's day opens a popup:

> **Vem ska byta ut [Arbetsledare Name]?**

- **A list of every arbetsledare not already working that day.** Selecting one replaces the cancelled leader, and the day proceeds normally from there — stage 1 belongs to the replacement.
- **If no arbetsledare is available**, the popup offers **Gör Arbetare Ansvarig**. The admin picks a worker from that shift to act as ansvarig for the day.
- **At the bottom, a small underlined text button: Ingen Arbetsledare.** The day runs with nobody answerable for it. It is deliberately the least prominent control on the popup, because it is the worst of the three outcomes and must never be the easy press.

**A day with no arbetsledare skips stage 1 entirely.** There is no leader claim to be made, so nothing enters any leader's Bekräfta Pass queue. The day goes directly to the admin's confirmation queue, **flagged**:

- Highlighted in the queue, not mixed in with ordinary stage 2 review.
- A notification goes to the admin.
- **Admin and only admin confirms it.** Not the project's other leaders, not the ansvarig worker. The worker was covering, not supervising, and a leader who was not there has no more standing than the owner does.

**The record tells the two apart, on the axis that describes how the day RAN.** `flagged_as` distinguishes a day a worker covered as ansvarig from a day nobody was responsible for. Both are flagged and both are admin-only, but they are different admissions about how the day ran, and collapsing them into one value loses the part that matters.

**`flagged_as` and `confirmed_via` answer different questions, and a flagged day needs both.** `flagged_as` is how the day ran — set when the leader came off it, before anybody confirmed anything, and frozen by the guard the moment the day closes so that confirming a day can never be a way to forget how it went. `confirmed_via` is how the day was *closed*: `worker_ansvarig` or `ingen_ledare` when the admin confirmed it directly, and `bristsurvey` when he reached it by generating the document and reconstructing the day from phone calls. Both routes are open to a flagged day and they are different acts, so the column that records the act records which one it was. Reading how a day ran off the column that says how it was closed is the mistake this pair of columns exists to prevent.

**Generating before the admin confirms a flagged day raises the bristsurvey for that day alone** (Section 1). The rest of the range is already satisfied, so the survey narrows to the one day that is not.

**Step 5d — Byta Plats Med Arbetsledare**

Two leaders trading the same day. Not Step 5c: nobody is being taken off anything, so there is no Ingen Arbetsledare here, no warning, and **neither day is flagged** — every project involved still has somebody answerable for it when it is done. That is the whole difference between a planned swap and somebody dropping out.

**Admin only**, and offered only on a day that actually holds a second arbetsledare on another project. A swap moves somebody else's day as well as your own, so it is not a leader's to make, and with nobody to trade with the button would open a list of nothing.

Pressing **Byta Plats Med Arbetsledare** on a leader on the project's day opens:

> **Vem ska [Arbetsledare Name] byta plats med?**

- **Every other arbetsledare working that day on a different project**, each shown with the project and the hours they are handing over. Not "available" in Step 5c's sense — a swap needs somebody who already has a day to trade.
- Selecting one trades them. Both are notified; neither asked for it.

**The envelope follows the project, not the person.** A leader's `own_start`/`own_end` is computed from the workers on *that* project that day, so after the swap each holds the other project's span — which is the point: they are covering a different site, with different people on it.

**A leader's own span is read-only at stage 1, and the admin corrects it at stage 2.** On Bekräfta Pass the arbetsledare sees BÖRJAR and SLUTAR on their own row as plain text; only TIMMAR is theirs to type, because lunch comes off the envelope and nobody else knows how long it was (invariant 1). A person stating when they personally were on site, on the row that pays them, is the one claim the two stages exist to check — so times are the claim somebody else verifies and hours stay the claim they make. Worker rows are untouched: their times are the pass's, the leader was the one who was there, and correcting them is the whole job of that screen.

**Granska Pass is the only screen that edits a leader's span**, and it edits `own_start`/`own_end` rather than the pass — so correcting one leader moves nobody else on the shift. `approve_day()` decides that from the row's own `source`, not from anything the caller sends: a payload naming a pass for a leader's row is routed to the row anyway, and one that omits it is routed there too. The interface is decorative (Section 6); this is the boundary. A worker's row cannot carry an own span at all — `tilldelning_own_span_is_the_leaders` refuses it — so the mistake in the other direction stops the approval dead rather than filing a worker's times where no calendar reads them.

**Each side is released the way a removal is released, and a replacement row inserted behind it.** Rewriting `worker_id` in place would leave no record of who stood there before. When this was written, `app.sync_leader_day()` read a `removed_by_leader` release as the one decision not to re-place a project's own leaders; that function and the auto-placement it served are gone (2026-11-05 and 2026-11-30). What keeps a swapped-out leader from returning on top of the swap now is that a day with a confirmer gets no second one: booking them onto the day as a worker makes them work it, not confirm it.

**The day moves with them, and so does the right to account for it.** A swap does not touch `project_leader`, so scoping confirmation on membership would have left the leader who swapped out able to make a stage 1 claim about a day somebody else stood on, and the leader who swapped in unable to make one about the day they did. Invariant 4b is therefore scoped to the day: `app.confirms_project()` takes a date, and where the day has an arbetsledare row it asks who is on it rather than who is listed against the project. The same day-scope was added to the reads and writes that reaching a day requires — the shifts of that date, its assignments and its hours — and to nothing else. The swapped-in leader gets that one day, not the site.

**Deleting a pass entirely — admin only**

From the shift calendar, and nowhere else. **Ta bort detta pass** appears on a pass on the project's day for the admin alone; an arbetsledare runs the day but does not un-book it.

**It asks first.** The press opens **Ta bort passet?**, naming the pass's times, saying that everyone booked on it is told and that it cannot be undone, with **Ta bort** and **Avbryt**. Only Ta bort deletes; Avbryt leaves the pass as it was. Releasing a whole crew is not something a mis-tap should do.

**A shift that has started cannot be deleted.** It is a fact to be confirmed, not a plan to be withdrawn — and neither can one somebody has already clocked in on, which is the same rule reached from invariant 3.

**Everyone on it is released, told, and never re-offered it.** The assignments are released as `shift_deleted`, a notification goes to each person, open offers are withdrawn, and a `pass_block` row makes sure the tier walk never hands the shift back to somebody it was taken from. Snabb Pass is the deliberate way back. An auto-assigned arbetsledare is released but NOT blocked: they were never offered the pass, and blocking them would be a lie the next time the day has people on it.

**A cancelled day says so.** The shift is soft-deleted, so an emptied day would otherwise read exactly like a day nobody ever booked — and those are different facts. When a project's shifts on a date are all deleted, the day screen shows **Inställd dag**, naming the project and counting what went. A day with one shift called off and another still running is not a cancelled day: somebody is still working it. The fact reaches the interface through `public.cancelled_day` rather than by loosening the pass policy — invariant 8's rule is that deleted rows count nowhere, and widening the policy would put cancelled shifts back into the month grid, the confirmation queue and the tier walk.

**Step 6 — The day happens**
Workers clock themselves in and out. The timestamp is the server's, never the phone's — a phone running ten minutes fast writes ten minutes of error into evidence of hours worked and nobody would notice.

**Lunch is stamped too: Stämpla In → Lunch Paus → Fortsätt Passet → Stämpla Ut.** Every press is a row in `stamp_event` — append-only evidence like the clock stamps (invariant 3), written only by `public.stamp()`, which keeps the order: a break only while clocked in, one at a time, and as many as the day has. **Stämpla Ut during a break ends the break at the same instant**, so nobody who leaves from lunch is stuck. Only arriving and leaving are geofenced; a break is often taken off site. While the check is switched off (`GEOFENCE_ENABLED` in `src/lib/geo.ts`), no screen and no tour step mentions the 4 km (owner, 2026-12-30). `clock_in` / `clock_out` stay the working values every screen reads, written in the same transaction as the event.

**A break is never hours.** Bekräfta and Granska show it beside the stamps — *Lunch 11:30–12:05 · 35 min* — and the hours are still typed (invariant 1). The one place a break changes a figure is the bristsurvey, which subtracts stamped breaks from the clock span. There is no correcting a break's times at launch.

A pass that is scheduled but not started, and one that is in progress, are told apart by whether a clock-in exists, not by a separate state.

**Step 7 — Snabb Pass, the escape hatch**
**Admin only.** Bypasses the entire priority list. Requires only a name. For last-second dropouts, verbal arrangements, covering a no-show. **On paper it is an ordinary shift** — it prints in the Arbetsdagbok exactly like any other row.

**A clash is refused, not resolved** (owner's decision, 2026-10-06; migration `20261006100000`). If the person already holds a shift whose hours overlap the Snabb Pass — compared exactly as invariant 2 compares them: real timestamps, the day before to the day after, an end at or before the start rolling to the next morning — nothing is written and nothing is released. The screen checks the same rule live: once a worker, date and both times are set it names the shift in the way ("Ada jobbar redan Akutjobbet 07:00–16:00. Ändra tiderna eller välj en annan person.") and keeps **Skapa Snabb Pass** disabled; `create_snabb_pass` refuses it again in Swedish where it cannot be skipped, with invariant 2's own guard still underneath. A shift that does *not* overlap — an evening after a morning — is allowed and both stand. An arbetsledare's own day is never a clash (ledare rows are exempt from invariant 2). Until this change a Snabb Pass released whatever it overlapped (`released_reason = 'replaced_by_snabb'`) and stood in its place; rows released that way before it keep that reason as history.

**The screen is called Skiftfabrik** (task T-002, 2026-11-14; route `/snabb` and RPC `create_snabb_pass` unchanged). The admin picks a project, any number of dates (past ones included) on the same calendar as Skapa Pass, where **the first direction of each touch decides** (owner, 2026-12-28: it sits in the middle of a page that scrolls, and a scroll must never mark days, but a drag must still pick them): a tap toggles one day; a finger that has moved about 10 px mostly sideways (|dx| > |dy|) chooses, until it lifts, every day it passes over, in any direction and across rows, and the page stays still; one that has moved 10 px mostly up or down (|dy| >= |dx|) only scrolls, until it lifts, even if it then turns sideways. **The day a drag starts on decides what it does** (owner, 2026-12-28): from an unselected day it selects every day it passes, from a selected one it clears them, and it never does both. The same on Skapa Pass and Tillgänglighet. The grid is `touch-action: pan-y`, so a vertical start is the browser's own scroll with its bounce; a mouse drags as on Skapa Pass. Then comes **Hur många arbetare?** -- five counts, 1–5 unless the company has set its own; that makes one card per worker per date. **The five counts, the one pre-selected on opening, and the three rast presets are Inställningar's, one row per company in `public.bolag_settings`** (2026-11-28): everyone in the company reads it, only its admin writes it, and every device sees the same values. They were `localStorage` before, so "Värdena gäller för hela bolaget" was true on one browser only; old `localStorage` values are ignored. Counts are whole numbers 1–30, distinct and ascending, and the pre-selected one must be one of them (both CHECKs in the table). Under each day's cards, **+ Lägg till** adds one more 07:00–16:00 card, nobody, no rast, to that day only. Each card is filled in on its own: Person, Från / Till, then **Arbetstid** as one large editable field ("9 h", "8,5 h"), then Rast (the company's three presets). The order is deliberate (owner, 2026-11-16): pick the times, see what they come to, then take off a break if there was one. The field shows the span less the chosen rast; typing over it makes the figure the admin's own, and from then on changing the times does not recompute it (invariant 1). Choosing a rast hands it back to the calculation. Anything that is not hours between 0 and 24 is flagged on the card and holds Skapa back rather than being replaced. Whatever the field shows is a prefill a human accepts by pressing Skapa, and exactly that figure is sent as `p_hours`. The days are swiped like album covers in a music player (owner, 2026-11-16, replacing a flip animation he rejected): each day is a column three quarters of the screen wide, the days either side show at the edges turned away round their inner edge as if the days stood on a wheel, smaller and dimmer, and the cards follow the finger. Scrolled down among the cards with the date strip gone off the top, the day you are on floats in at the top of the screen on a white fade (owner, 2026-11-16), follows a swipe, and fades out again as the strip comes back; it is decoration and never takes a tap. Letting go past about a fifth of a column, or with a quick flick, carries it exactly one day on with a slow settle; never two, however hard the flick. A vertical swipe still scrolls the page. Tapping the peeking day or a date brings that day in. A date strip over the cards keeps the chosen date centred in orange with the others neutral, faded out at both ends of the row, and follows the swipe; swiping the strip itself chooses the day it stops on. Every chip has the same width, and only the row's own scroll position moves it (owner, 2026-12-28: chips that changed width while they moved overlapped on a phone); the chosen date carries the ✕ that removes it, and there is no separate row of dates under the calendar. Every card has its own ✕ too (owner, 2026-11-16): it takes that one shift off that one day and leaves the rest of the day, and what was typed on the other cards, as it was. The last shift taken off a day takes the date with it; picking the date again brings back all its cards, and changing **Hur många arbetare?** starts every day over. Under Skapa, while any card has no person, one red line per such day says so ("12:e november saknar arbetare"), stacked in date order (owner, 2026-11-16): an empty person is what holds Skapa back. Skapa sends one `create_snabb_pass` per card and marks any card the database refused with its reason; a retry sends only the refused ones. **The live clash check described above is no longer on this screen**: the refusal now arrives from `create_snabb_pass` on the card, after Skapa, rather than before it.

**Every Snabb Pass is confirmed like any other day.** The screen used to offer a choice, *Generera arbetsdagbok direkt*; it was removed on 2026-10-06 and the screen always takes the first route below. The second is kept here because the database still carries it:

- **Efter bekräftelse** — what Snabb Pass always did. The day goes to the arbetsledare, who confirms it at stage 1, and the admin approves at stage 2. Right whenever the leader was running the day anyway. A `snabb_review` notification tells them, because a Snabb Pass is somebody added to their day without them and they should not have to notice it. This is the database default: `p_direkt` omits to false.
- **Före bekräftelse** *(database only — no screen offers it since 2026-10-06)* — the day is filed as the admin states it, straight to `admin_confirmed` with `confirmed_via = 'snabb'`, and the Arbetsdagbok can be generated the same minute. This is the case the escape hatch exists for: somebody dropped out at seven, the admin rang a replacement, that person worked alone, and there is no leader who could honestly confirm a day they were not on.

**Före refuses four things, each in the database and each said in Swedish on the screen first.** It must be the only pass on that project that date — `project_day`'s key is (project, date), so filing a shared day would lock hours belonging to the leader who was about to state them, and refusing keeps a second dropout the same day bookable. The date must be today or earlier: this is the one place Step 8's "not over yet" rule gives way, and only backwards, because the Arbetsdagbok states work that was *done* and tomorrow is a plan. The day needs its "Vad Vi Gjorde" (invariant 6). And every arbetsledare the day places needs an accepted hours figure — those rows are paid, Före closes the day, and there is no later stage in which to correct them, which is why the admin types them on this screen rather than having them computed behind their back (invariant 1).

`flagged_as` stays null on these days. That column records that a day ran with *nobody answerable for it*; a Snabb Pass day has whoever leads the project standing on it, and it was simply not their claim to make.

**Step 8 — Confirmation, in two stages**

This is the mechanism everything else exists to feed. Without it there is no Arbetsdagbok — the admin cannot generate a document covering any window the arbetsledare has not confirmed.

Confirmation happens twice. The leader states what happened; the admin reviews the statement. Two statuses on the day record, `leader_confirmed` and `admin_confirmed`, and the document needs only the first.

---

**Stage 1 — the arbetsledare**

**Trigger.** A day becomes confirmable the minute its last shift has ended **as planned**. The gate reads `pass.start_time_original` / `end_time_original`, which follow the pass's times while the shift has not started — moving next Tuesday from 07–16 to 07–12 is a reschedule, and the day becomes confirmable at 12 — and freeze when it starts. Nobody writes them directly. So a leader who corrects a worker's end from 11:30 to 12:30 on Bekräfta is correcting the record, not moving the gate: measured against the correction, the day stopped being over the moment it was stated, and the leader was locked out of it until 12:30. The confirmation queue reads the same planned end, so the day cannot vanish from it either. Not at midnight, not the next morning — when the final shift on that day is over by the clock. **One exception, backwards only:** a Snabb Pass filed *direkt* (Step 7) files a date that is today or earlier without waiting for the shift's end time, because that route records an arrangement the admin already knows the whole of — they made it. A future date it still refuses.

**Who.** The arbetsledare assigned to that project. Assignment is set by the admin at project creation, and a project may have several. An arbetsledare sees only the days belonging to projects they are on.

**What they do here:**

- Clock themselves in and out, on their own auto-assigned row (Step 4b) as much as anyone else's.
- Correct times and hours on every row.
- Mark a row late.
- Write the day's "Vad Vi Gjorde" text.
- Remove someone who was not actually there.

**The list.** Days, oldest first, each headed by its date and weekday:

```
AUG 16 MÅNDAG
[Arbetare]   [start]   [slut]   [timmar]
```

Every field on the row is editable. Start time, end time, hours worked — the leader corrects whatever is wrong.

**One row, one late mark.** If any of the three fields is edited, the row is logged late — once. Editing all three is still one mark. Three corrections to one person's shift is one deviation, not three, and the priority-list demotion moves them one position, not three.

**Before a day can be confirmed**, the leader writes a few words about what that day's workers did. This is the "Vad Vi Gjorde" text, mandatory, one per project per day, and it prints on every row of that day's table in the document.

**Removing someone who wasn't there.** If a person on the list did not actually work that shift, the leader removes them from the day here. That is different from deleting a shift — it corrects the record of who was present.

**Bekräfta dagen is one transaction.** The corrected times, each row's hours and late mark, and the day itself go through `public.confirm_day()` in one call, as the leader (security invoker — the same policies and triggers). If anything refuses, nothing lands: the time corrections used to be written first, separately, and survived a refused confirmation.

**A day somebody else closed first leaves the screen.** If the same leader confirms the day in another browser, or the admin approves it, before this press lands, `confirm_day()` refuses it (stage 1 is final, or admin_confirmed and final). The screen then drops the day at once and shows what the winning browser shows, *Inget att bekräfta*, or the next waiting day. It used to keep the day as a live form under the refusal, editable and with Bekräfta dagen still pressable (stress test 4, 2026-10-12).

**Confirming writes `leader_confirmed`.** The day leaves the leader's queue, and the leader cannot edit it again. **Stage 1 is final for them.** The only thing that puts the day back in their hands is the admin rejecting it.

**The Arbetsdagbok can be generated from here.** The admin does not have to have looked at the day first.

---

**Stage 2 — the admin**

Every `leader_confirmed` day arrives in the admin's review queue. Three outcomes, no fourth:

- **Approve.** The day becomes `admin_confirmed`. Terminal.
- **Edit and approve.** The admin corrects the figures first, then approves. `admin_confirmed`, carrying his values.
- **Reject and send back.** The day returns to the arbetsledare, who works it and confirms again. This is the only route that reopens a confirmed day.

**Stage 2 is review, not confirmation.** The admin cannot make a stage 1 claim about a day; he can only accept, correct, or refuse the claim a leader already made. The distinction is the point — an owner who could confirm from nothing would rubber-stamp days he was not present for. The routes that do reach `admin_confirmed` without a leader (bristsurvey, a flagged day) exist because there was no leader claim available to review, not because the admin outranks one.

**An edit after generation.** If the document was already produced from the `leader_confirmed` figures and the admin then edits at stage 2, Historik shows the new figures. The PDF does not change — it is a snapshot. Regenerating the range is how a corrected document is obtained.

**The screen is Granska Pass**, reached from the admin's own "Att bekräfta" queue rather than from the menu: the menu entry is Bekräftelser, and a day is opened from the row that names it. It reviews one day at a time, the same shape as the leader's Bekräfta Pass — an owner working through a fortnight should not have to decide where to look. A bare visit still opens the head of the queue, flagged days first then oldest; `?projekt=&datum=` names one, as a preference and never a permission.

**Rejection carries a note, and the note is mandatory.** A day sent back with no reason is a day the leader re-confirms exactly as it was. The rejected day loses its confirmation and returns to the leader's queue **flagged**, carrying the admin's words, with its text and its figures left as they were — the leader is correcting something, not retyping it.

**The approval is recorded on its own axis.** `confirmed_at` / `confirmed_by` / `confirmed_via` are the leader's claim and are frozen the moment they are written; the admin's sign-off is `reviewed_at` / `reviewed_by`. Stage 2 can move the stage and it can move the figures, but it can never move whose claim it was. Reviewing a claim is not making one, and one pair of columns cannot say both things.

**The last rejection stays on the day.** It is not cleared when the leader re-confirms — the leader's queue flags a day whose confirmation is gone and whose rejection is not, and the historik reads the same columns to say that a day came back once.

**Historik is a log, and every stage 2 act is appended to it.** The columns above hold the current state of one day and cannot hold a history: a day rejected twice keeps only the second note, and the first rejection — the one that says this leader has now been sent back twice — would disappear. So each approval and each rejection is written as its own row, with who and when, and nothing rewrites one afterwards.

**A day is in the historik once it is finished with.** Two routes in, and a day can arrive by both: the admin approved it at stage 2, or an Arbetsdagbok was generated over it, which consumes a day whatever stage it had reached. **Admin and arbetsledare both read it**, scoped to the projects they are on, and both read the same definition — a leader and the owner looking at two different versions of the same log would be worse than no log.

**The screen is Bekräftelser, and it holds a day before and after.** One switch, two views: **Att bekräfta** is what is still owed and **Historik** is what is settled. They were two menu entries pointing at two screens, which meant the leader had to already know which of them a day had reached in order to look for it. "Att bekräfta" is `pendingDays()` and nothing else, so this list, the Startsida's count and Bekräfta Pass cannot disagree about what is waiting; each row opens the day it names, and Bekräfta Pass takes that as a preference rather than a permission — a day not in the queue falls back to the oldest one that is.

**Both roles get the switch, and they are not the same queue.** "Att bekräfta" is whatever is outstanding for whoever is reading it: for the arbetsledare that is stage 1, the days they stood on and have not accounted for; for the admin it is stage 2, the days a leader has already accounted for plus the flagged ones nobody could. **The admin is never offered a stage 1 day** — he cannot make that claim (invariant 4b), so a day still waiting on its leader, including one he has just sent back, is out of his queue entirely. Both views open on "Att bekräfta": what is outstanding comes before what is settled.

**Once `admin_confirmed`, nothing edits it.** Not the text, not the hours, not the times, and it cannot be sent back either. PASS TIDER lives on the pass rather than on the assignment, so that wall is two guards and not one; without the second it would protect half a row.

---

**Everything on these screens exists for the document.** The time edits, the hours edits, the removals, the "Vad Vi Gjorde" text — none of it is bookkeeping for its own sake. Each one lands in a cell of the Arbetsdagbok. That is why each stage is final once passed, and why nothing generates until stage 1 is done.

A day can be confirmed understaffed. The day passed; that is a fact worth recording.

If unconfirmed days exist, a full-screen popup appears on app open, oldest first. Its dismiss control fades in after one second.

**Step 9 — Arbetsdagboken**
The admin opens the project, sets the date range — projects have no fixed end date, so a range has to be chosen per export — and downloads the PDF. Generation is blocked per Section 1's rule.

That block is the entire enforcement mechanism. The admin needs the document; only the leader can unblock it, by confirming at stage 1. The chasing happens in real life, outside the app.

---

## 5. Invariants — non-negotiable

1. **Hours are typed by a human.** Nothing derives them. Not from clock stamps, not from the span. Unpaid lunch makes span ≠ hours the normal case. Two *prefills* exist and neither is a derivation, because a number a human must accept or correct is not a derived number: an auto-assigned leader's hours are prefilled from the workers' envelope, and **a pass's planned hours follow its times** — end − start − break, kept in step by the database until somebody types a figure of their own, which is then marked as manual (owner, 2026-12-28; Step 2). Planned hours are what confirmation starts from, never what anybody is paid by themselves: a prefill of CONFIRMED hours stops following its source the moment someone types over it, and nothing ever recomputes it afterwards. An auto-assigned leader's hours stay editable **at every stage that exists**: one route closes the day at creation — a Snabb Pass filed *direkt* (Step 7) — and there the admin accepts or corrects the figure on that screen before it is filed. What the invariant forbids is the number nobody looked at, not the number nobody looked at twice. **One exception, the bristsurvey:** on a day no leader ever confirmed, hours come from the clock span where one exists — less the breaks the worker stamped (owner, 2026-10-06) — and the planned figure where it does not, with nobody typing them. That exception is the reason the survey opens behind a warning, and it exists nowhere else.
2. **No worker holds two assignments whose hours overlap.** A morning shift and an afternoon Snabb Pass are two things that happened and print as two rows; what this forbids is being booked into two places at once, and a date was only ever a coarse stand-in for it. Back to back is not an overlap — a shift starting exactly where another ends is allowed — and spans are compared as real timestamps, so a 22:00–06:00 shift is measured against the next morning too. **One exception, arbetsledare only:** a leader auto-assigned to two projects (Step 4b) holds a day on each, and those envelopes overlap by construction, so ledare rows are exempt from the overlap test entirely. Nothing but auto-assignment creates that, and it does not extend to arbetare. **Automatic placement is still one shift per person per day**: the tier walk and Avboka's replacement list keep their own "not already working that date" filter, and only a manual, admin-made Snabb Pass may add a second non-overlapping shift.
3. **Clock stamps are append-only evidence.** The leader may overwrite the working value; the original survives, visible and attributed.
4. **An arbetare never writes hours or confirmation state.** A leader writes them at stage 1; the admin writes them at stage 2 and on the two routes that reach `admin_confirmed` with no leader behind them. Enforced in the database, not the interface. The worker side of this has not moved, and it is the side that matters.
4b. **An arbetsledare confirms the days they stood on, not the projects they are listed against.** If the day has an arbetsledare row, the person on that row confirms it — standing membership of the project neither grants that nor is required for it, which is what lets two leaders trade a day (Step 5d) and still have the right one answer for it. If the day has no arbetsledare row at all, there is nobody to point at and membership is enough; that is the branch the bristsurvey and a day whose leaders were all committed elsewhere fall into. This is a per-row scope, not a role check — the database must enforce it row by row. **A flagged day (Step 5c) is outside every leader's scope**: admin and only admin confirms it.
5. **Confirmation is final at each stage.** A leader cannot edit a day after confirming it — stage 1 is final for them. The day is not finished until the admin approves it: stage 2 may edit and approve, or reject it back to the leader, which is the only thing that reopens a day. Once `admin_confirmed`, nothing edits it. One wall became two, and the leader still cannot climb back over the first.
6. **The Arbetsdagbok cannot generate with any cell empty** — not shifts, not the "Vad Vi Gjorde" text, not the beställare fields.
7. **Every field the document needs is captured and validated at project creation.**
8. **Deleted projects, and workers removed without history, count nowhere.** An account deleted by its owner or an admin keeps its recorded work, which still counts.
9. **Dates are Stockholm-anchored.** Month windows half-open. A shift must never file under the wrong month because UTC midnight hasn't arrived yet.
10. **A worker sees their hours only once an Arbetsdagbok covering that date has been generated,** and the number shown is exactly what was filed. Confirmation alone is not enough: a confirmed day can still be edited at stage two, and a number that shrinks when someone corrects it is worse than no number. Until the document exists the worker is told which of the two states applies — not confirmed yet, or confirmed and waiting to be filed — rather than being shown a blank.
11. **The last active admin cannot be removed, demoted, or paused.** Admin is the only role that can change a role, so admin is the one whose disappearance is unrecoverable: otherwise nobody can promote anyone back and the system needs direct database access to recover. Leaders are not scarce in this sense — the guard counts active admins, and it does not protect the last arbetsledare. The last admin may delete their login only when no other active user exists. The company is then shut, only the operator can reopen it, and it is erased within 90 days if nobody does.

---

## 6. Architectural constraints that shape everything

**No server.** The application is a static export. The browser holds the auth token and talks to the database directly. Every restriction that lives in the interface is decorative — the database is the only real boundary. This is why:
- Role separation must be enforced in database policies and triggers, not in the client.
- Column-level grants cannot separate roles: every logged-in user is the same database role, so a grant restricting workers restricts leaders identically. Triggers comparing old and new values are the mechanism that works.
- Reminders, scheduled alerts, deadline emails and digests are **impossible as-is**. They need a clock — a scheduled function or a small server — and there is still none. Push is the exception and it is not one: it is event-driven, raised by a database write rather than by the time of day. See Section 6b.

**Notifications were in-app only, and are not any more.** ~~A message on next load. No push, no email, no scheduled digests — those need a server or a scheduled function, and neither exists.~~ **Reversed — see Section 6b.** In-app remains the baseline and is what a browser gets: a message on next load, the arbetare's badge, the leader's Startsida counts rather than dots. Push is added on top of it for the phone shell, and it does not replace the row: every push has a `notification` row behind it, because the device may be off, unregistered, or a browser.

**Account creation needs elevated credentials**, so it runs through a separate function with its own deployment path. Creating an auth user requires the service-role key, which cannot ship in a static bundle.

**Role is read from the database, not the token.** A role change takes effect on next load rather than persisting stale for the token's lifetime. **An empty first answer is asked again.** Right after login the first read of `account_directory` can leave before the session's token does and come back 401 or empty; the account is read up to four times (0, 0,4, 0,8, 1,6 s, re-reading the session in between) before an empty answer is taken to mean the account is not active, so *Kontot är inte aktivt* no longer flashes up for an active one.

**A screen that is not a role's sends that role home.** One table in `src/components/route-guard.tsx`, applied in the root layout, names who may open each route: Arbetsdagbok, Granska, Snabb Pass, Alla Konton, Ny arbetare, Redigera Projekt and Ställ in ditt företag are the admin's; the calendar, passes, projects, Bekräfta, Bekräftelser, Företaget and creating from a day are admin and arbetsledare. Everything else is every signed-in role's. A refused visit is sent to `/` and the screen is never drawn on the way, not even for a frame. It is a courtesy and not a boundary — RLS is — and it reads the database role, so an operator "acting as" an arbetare is still an admin and can always reach `/super` to leave. `npm run walkthrough:rollvakt` drives it.

**Aggregation currently happens in the browser.** Every hours total transfers matching rows to the client. Fine at this scale; worth knowing it is O(all shifts) per page view.

**Counts and dates are written as a person would write them.** A count agrees with its noun — *1 dag vald*, *3 dagar valda*, *1 av 1 plats*, never *dag(ar)* or *plats(er)* — and a date in a sentence is `svDate()`: *8 oktober*, with the year only outside the current one, never `2026-10-08`. A bracket plural or an ISO date on a screen reads as the database leaking through.

**Every refusal is in Swedish, and it says who can fix it.** Because the database is the only real boundary, almost every refusal in this app is a Postgres exception written for whoever is reading the migration — in English, naming a column or a stage. That is the right text in a log and the wrong text on a phone on a building site. `src/lib/fel.ts` is the one place that translates, and every message it holds answers two questions: **what happened**, in the app's words rather than the schema's, and **who can fix it** — the admin, the arbetsledare, or the reader themselves. A refusal that answers only the first leaves the reader stuck.

**One table, not one per screen.** Three screens had grown their own partial translator, so the same refusal read differently depending on where you met it, and a rule added to the database got translated on whichever screen somebody happened to be working on. The database raises one sentence; the app says one thing back.

**A refusal nobody anticipated is not guessed at.** It falls back to the caller's own context line — *"Passet kunde inte skapas. Kontakta administratören."* — which names the act that failed and who to ask without inventing a reason. A friendly guess about which rule fired would be worse than the honest shrug: it would send the reader to fix the wrong thing. Nothing is left in English either way.

---

## 6b. Push notifications

**This reverses the in-app-only decision in Section 6.** That decision was never about whether push was wanted — a worker whose Tuesday shift is deleted on Monday evening should not find out when they next open the app. It was about there being nothing to send from. Three things closed that gap, and none of them is a server:

- The app now ships inside a **Capacitor shell** as well as at `urkoll.se`, so there is a handset with an OS-level notification tray to wake.
- The FCM credential lives in a **Supabase Edge Function**, which is where server-side secrets were always allowed to live.
- **pg_net** lets Postgres make an outbound HTTP request, so a database event can call that function. There is still no cron and no polling: the database notices the event because it is the thing the event happens to. This is the half still to land — see below.

**Still no server, and push is still not a delivery guarantee.** It is a tap on the shoulder. Every push has a `notification` row behind it and the row is the record; the push is best effort on top. A device can be off, uninstalled, denied permission, or a browser — and a browser is the common case, because the same build serves the web far more often than it runs in the shell.

### What is live

**`public.push_token`** — one row per **device**, keyed on the token itself, not on the person.

| Column | |
|---|---|
| `token` | primary key. The opaque string APNs or FCM hands back. |
| `account_id` | → `account(id)`, `on delete cascade`. |
| `platform` | `ios` or `android`, checked. No `web` — the plugin has no web implementation, so nothing could ever write it. |
| `updated_at` | |

**The token is the key, and that is the whole design decision.** Site phones get shared — one handset in a van, whoever is driving it signs in. Keyed on `(account_id, token)` both accounts would keep a row for the same handset, and the phone in one worker's hand would go on buzzing with another's shifts, hours and days. So signing in **moves** the row: the last person to log in owns the handset, which is the only claim about it that is true when it is made. Somebody with two phones has two rows, which is right — they want both to ring. Signing out **gives the device back**, scoped to the caller's own row, so signing out elsewhere never silences a handset somebody else has since claimed.

**Nobody reads the table from a browser.** RLS on, no policy, no grants. Two `SECURITY DEFINER` functions are the only way in — `register_push_token(p_token, p_platform)` and `forget_push_token(p_token)` — and in both the account is `auth.uid()` rather than a parameter, because a caller who could name the account could point somebody else's notifications at their own handset. The only reader is the Edge Function, on the service role. A device token is a routing address; handing it to a logged-in user buys nothing and leaks a way to address somebody's phone.

**`src/lib/push.ts`** is the device half. Every function is a no-op in a browser and the plugin is imported lazily, because the majority of loads can never use it. It registers only if permission **already** stands and never prompts — asking is the calling screen's decision, since it is the one that knows whether now is a reasonable moment, and on iOS the system dialog is shown exactly once per install. `forgetToken()` runs from the sign-out button *before* the session goes, because the delete is scoped to `auth.uid()` and there is no caller to scope it to afterwards.

**`send-push`**, deployed at `https://ahujmzahjuvnlzbyyycc.supabase.co/functions/v1/send-push`.

- **The caller is a machine, not a person.** It takes `{ account_id, title, body, data? }` — a push is addressed to an account the caller *names*, so a function that accepted a logged-in user would let any worker put arbitrary text on any other worker's lock screen. There is no role that would make that safe, which is why the door is a shared secret: `PUSH_CALLER_SECRET`, compared in constant time. Deliberately **not** the service-role key — the platform injects the newer `sb_secret_` form while the CLI hands out a legacy JWT, so that check demanded a credential no caller could present. The service role is still read; it is what gets past RLS on `push_token`, but it no longer opens the door.
- **FCM v1**, not the legacy endpoint, which Google removed in June 2024. A service-account JSON (`FCM_SERVICE_ACCOUNT`) mints an OAuth2 bearer, cached for the life of a warm instance.
- **One request per token** — v1 has no batch endpoint. An account is a handful of devices, not a fan-out.
- **No devices is not a failure.** It answers `{sent: 0, pruned: 0, failed: 0}`, because most accounts have none and a caller firing per notification row would otherwise read the normal case as an error.
- **Pruning is narrow on purpose.** `UNREGISTERED` and `INVALID_ARGUMENT` are dead forever and the row goes. Everything else is kept: a half-configured APNs key returns `THIRD_PARTY_AUTH_ERROR` and a quota problem `UNAVAILABLE`, and deleting live registrations over those would be a silent, unrecoverable loss of exactly the rows the table exists to hold. The delete is scoped to the account it was read for, never the token alone, because the row may have moved to a new owner in between.

That is the whole of what works today: a device can file its token, and something holding `PUSH_CALLER_SECRET` can make a phone ring. Nothing in the app does that yet.

### What is specified and not yet built

- **`pg_net` is not installed.** The migration is written and not applied, so the database cannot currently make an outbound request at all. When it lands, `net.*` must be revoked from `anon` and `authenticated` — usage, tables, functions, sequences — for two reasons: the request queue holds the `Authorization` header, so a readable queue hands `PUSH_CALLER_SECRET` to anyone; and `net.http_post` reachable from a public role is a request-forgery primitive, the database making calls on a stranger's behalf from inside Supabase's network. A pg_net version upgrade re-runs the extension script and can restore those grants, so re-apply the revokes after one and check they took.
- **No trigger dispatches a push.** Nothing calls `send-push`. The dispatch function and the notification triggers are separate migrations from the extension, because Postgres cannot use a new enum value in the transaction that adds it.
- **`day_admin_confirmed` is not in `notification_kind`.** The enum currently carries `shift_deleted`, `shift_offered`, `day_unconfirmed`, `day_flagged`, `leader_replaced`, `pass_closed`, `snabb_review`.
- **Nothing renders the wording below.** The table is the settled copy, not a description of running code.

### The four events that raise a push

`shift_offered` · `shift_deleted` · `day_unconfirmed` · `day_admin_confirmed`

These are the ones worth a buzz: a shift you could take and somebody else will if you do not, a shift you were counting on that is gone, a day sent back for you to fix, and a day signed off. The remaining kinds stay in-app — their wording is settled all the same, below, so that one table is the only place any of it is written.

### Swedish titles and bodies, per kind

`[datum]` and `[projektnamn]` are substituted at send time. Titles are short enough to survive a lock screen; bodies say what happened and to which day, because a notification that only says "something changed" makes the reader open the app to find out what — which is the thing it was supposed to save them.

| Kind | Titel | Text | Pushes |
|---|---|---|---|
| `shift_offered` | Nytt pass | Du har fått ett pass [datum] på [projektnamn] | yes |
| `shift_deleted` | Pass inställt | Ditt pass [datum] på [projektnamn] är borttaget | yes |
| `day_unconfirmed` | Pass skickat tillbaka | Dagen [datum] på [projektnamn] behöver din bekräftelse igen | yes |
| `day_admin_confirmed` | Dag bekräftad | Dagen [datum] på [projektnamn] är bekräftad av admin | yes |
| `snabb_review` | Snabb Pass att granska | [datum] på [projektnamn] behöver din genomgång | no |
| `leader_replaced` | Du har bytts ut | Du är inte längre arbetsledare för [datum] på [projektnamn] | no |
| `pass_closed` | Pass stängt | Passet [datum] på [projektnamn] har stängts | no |
| `day_flagged` | Dag flaggad | Dagen [datum] på [projektnamn] kräver din uppmärksamhet | no |
| `day_approved` | Dag godkänd | Din dag [datum] på [projektnamn] är godkänd | yes |
| `day_awaiting_review` | Dag att granska | Dagen [datum] på [projektnamn] är bekräftad och väntar på dig | yes |
| `login_changed` | Ny e-post för inloggning | Administratören har ändrat din e-post. Logga in med [e-post] nästa gång | yes |

**`day_approved`** goes to the WORKERS on a day — everyone with an unreleased, non-arbetsledare row — when it reaches `admin_confirmed`, by **every** route: stage 2, the bristsurvey, a flagged day, a Snabb Pass filed direkt (owner, 2026-10-06). It carries no hours (invariant 10). The leader keeps `day_admin_confirmed`. **`day_awaiting_review`** goes to the company's active admins each time a day becomes `leader_confirmed`, including after a rejection — never to an operator. Both open where the day is: Mina pass, and Granska for that day.

**A confirmed day takes no new passes** (owner, 2026-10-06). `pass_on_closed_day` refuses a pass inserted on, or moved onto, a day whose `confirmed_at` is set — at either stage; rejection reopens it. Skapa pass draws such a day like a past one and will not select it; with several projects, choosing one on the second screen drops any of its confirmed days and says so.

---

### Notiser — where the rows are read

**Every role has a bell, and the list is one tap away** (owner, 2026-10-06). The startsida of all three roles carries a bell in its top bar with the unread count on it — `99+` past ninety-nine — and it opens **/notiser**: every notification the reader has, newest first, each a white tile with a dot while unread, the date it arrived, the title in bold and the one sentence under it, worded from the table above with the project by name and the date as a person writes it. Tapping one marks that one read and opens what it is about — Mina pass, Bekräfta for that day, Granska for a flagged day, Historik for a signed-off one. **Markera alla som lästa** sits at the top while anything is unread.

**The startsida draws no notifications any more.** It used to draw every unread one as a card with an *Okej* — for some workers 249 cards, most reading only *Du har en ny notis.* — and a leader's or an admin's notifications were drawn nowhere at all.

**"Nytt pass" goes quiet by itself** (owner, 2026-10-06). It is written when a worker is placed on a shift, and nobody answers it, so left alone it piled up. It stops counting as unread when it stops being news: **when the shift is cancelled** — the worker's place on it released, for any reason — a trigger marks it read; **when its day has passed**, `my_notification` reads it as read from the end of that day. The second needs a clock and there is none, so it is computed on every read rather than written, which also clears the old pile without touching a row.

**Reading is the only write.** The list reads `my_notification`, a view carrying its own tenant and account predicate (it runs as its owner, so a worker sees the project's name without being able to read `project`). Marking goes through `mark_notifications_read(p_ids)` — all of the caller's unread when no ids are given — and `tg_notification_only_read` refuses any other change to a notification, and refuses un-reading one. Before it, the own-row UPDATE policy let an account rewrite the text of its own notifications.

## 6c. Tenancy — one company, one world

The product is sold to construction companies and operated by Korperation. Both
live in the same database, so "whose row is this" is a question every read and
every write has to answer.

**A tenancy is a company.** `public.tenant` holds one row per company, with an
`account_type` of `owner` (Korperation, who operate the product), `sold` (a
paying customer) or `demo` (a trial). Every one of the 19 tables under RLS
carries `tenant_id`, and **a child derives its tenancy from its parent, never
from whoever wrote it** — a shift on a client's project belongs to that client
even when an operator created it. Getting that backwards is what made every
admin write fail on a composite key the first time it was tried.

**`org_nr` is unique.** One company cannot hold two tenancies. The onboarding
function checks first so the ordinary mistake — onboarding a customer somebody
already onboarded — reads as a Swedish sentence rather than a second company;
the constraint is what makes that answer true when two requests arrive in the
same second. Two tenancies for one company would be two disjoint worlds wearing
one name: staff who cannot see their colleagues' shifts, and an Arbetsdagbok
that is complete and wrong because the days it is missing are in the other half.
Neither half would look unhealthy from inside.

**Isolation is enforced in the database, not the interface.** Every policy is
wrapped in `app.in_tenant()`, which narrows to `app.current_tenant_id()`. The
SECURITY DEFINER functions, which no policy can reach inside, check the tenancy
of the row they are handed. The views that run as their owner carry the
predicate themselves.

**Korperation's super admins see across tenancies, and enter one on purpose.**
A super admin who has not entered a tenancy sees them all; entering narrows the
database, not merely the screen, and a banner says which company they are
standing in until they leave. This is bounded by the switcher rather than
hidden behind a role test that looks like something else.

### The trial runs out

A `demo` tenancy carries a date. **On that date the tenancy closes**, and it
closes in `app.current_tenant_id()` — the one place all 34 policies narrow
through — so the whole database shuts at once rather than table by table. The
function returns NULL, `app.in_tenant()` coalesces that to false, and there is
nothing left to read. A tenancy with no date never expires, which is what every
paying customer and Korperation's own carry.

**It shuts; it does not error.** Nothing is raised, so the customer's screens do
not fill with refusals — they simply empty. That is why `public.tenant_status()`
exists: it answers *whose am I and has it run out* from outside RLS, so the app
can say **"Din provperiod har gått ut. Kontakta oss för att fortsätta använda
ByggKoll."** instead of drawing a blank app. An app that has silently emptied is
indistinguishable from one that has broken, and sends the customer to support
instead of to us. Reading your own account row also still works, so the screen
can use the company's name.

**An operator is never locked out by a customer's date.** The expiry sits only
on the branch that reads the caller's own tenancy, never on the one a super
admin has entered. The sentence tells the customer to contact us; an operator
who could not then get in to renew them, or to see what they have, would make
that instruction impossible to follow.

**Invariant 11 counts inside the company.** The last active admin of a *tenancy*
cannot be removed, demoted, paused, or moved to another tenancy — and an
account that has been shut down does not count as one a company still has.
Korperation's admins are not cover for a client's: being recoverable by the
operator is not being recoverable, and the invariant is about getting back in
without asking us.

### The last one out

The last admin may delete their login only when no other active user exists.
The company is then shut, only the operator can reopen it, and it is erased
within 90 days if nobody does (owner, 2026-12-28 and 2026-12-30). Somebody paused cannot sign in, so they are not an active
user; anybody active is somebody to hand over to instead.

`tenant.closed_at` is the mark, and `app.current_tenant_id()` treats it as it
treats a passed date: nothing is left to read and no row is touched. It is its
own column because `expires_at` is a date the operator sells. The last-admin
guard lets one thing past: an account being deleted by `shut_account()`, in a
company with nobody else active, that has been shut in the same transaction.
Korperation (`owner`) is never shut this way.

**Closing is said, not worked out.** Who else is in the company can change while
the dialog is open, so the app sends `p_close` only when the dialog said the
company is shut; without it the database refuses and the dialog is drawn again.
Nobody becomes active in a shut company: an account created or unpaused at the
same moment waits for the closing and is then refused.

### What is deleted, and when

**The database deletes what the privacy policy promises, by itself** (owner,
2026-12-30, migration `20261230120000`). `app.retention_run()` runs every night
at 02:17 UTC; it is the only scheduled job (`cron.job`, asserted by the suite).

| What | When it goes |
|---|---|
| Statistics (`analytics_event`) | 12 months after it was received |
| A deleted account's personnummer, bank and company details | when the admin presses Lön utbetald, 12 months after the deletion at the latest |
| A company, its people, logins and files | the night it reaches 89 days after its end date or its closing, whichever came first, so 90 is never passed |
| Shifts, days, hours, Arbetsdagbok rows | after `bolag_settings.work_years` whole years from the end of the year they were done: 7 to 10, chosen under Inställningar, 7 unless somebody chooses. A deleted person's name goes with the last of their work |
| IP addresses of wrong PIN attempts | after a day |

- **Korperation (`owner`) is never erased**, and neither is a company with no end
  date that has not been closed. The operator gives a company its last day on
  `/super` (`set_company_end`), never one that has passed, and `/super` prints
  the date everything goes.
- **The guards open for the job alone**, by `app.being_erased(tenant)`: a row it
  writes and removes inside its own transaction. No client can call any of it.
- **Files.** SQL may not delete a storage object, so its name goes on
  `app.storage_purge` and the Storage API is asked to delete it. The request
  carries the public anon key; a policy lets a visitor delete a file only while
  it is on that list. A file still there the next night is asked for again.
- **A failure is seen.** Each part fails alone and writes to `app.retention_log`
  (counts, never people). `/super` says when a night failed or did not run.
- **Seven years** is bokföringslagen 7 kap. 2 §, counted from the end of the
  calendar year in which the financial year ended. A company whose financial
  year is not the calendar year needs eight, and the screen says so.

A paused person left behind reads **Företaget är stängt** (`tenant_status()`
answers `closed`) and can still delete their own account. The organisation
number stays taken, so the company cannot be registered again.

`/super` prints **Stängt** with the date and offers **Öppna igen**: a name, an
e-mail and a password for the new admin. `reopen_tenant()` makes that login and
opens the company in one act, so it is never open with nobody in charge. A
company whose end date has also passed is refused, because it would stay shut
behind that date, and no screen moves the date. It is
in the database because `create-account` puts a new person in the caller's own
company, and the caller here is the operator.

## 6d. Onboarding — how a company gets in

`/onboarding` is **linked from nowhere**. It is reached by typing the path, by
whoever is sitting with the customer, and it opens on a code rather than a login
because the person using it may hold no account in this app at all. What is
being decided is which kind of account the CUSTOMER gets.

Three stages.

**Stage 1 — the code.** Five digit boxes, auto-advancing, submitting on the
fifth. A wrong code shakes the row, empties it, and says *Fel kod.* — the shake
is the fast copy of the message, never the message itself, because it says
nothing to a screen reader and is dropped entirely under reduced motion. The
code is compared in the `verify-pin` Edge Function, never in the page: a static
export ships its own source, so a comparison written in the browser is a
comparison printed in the bundle.

**Stage 2 — which route.** Two cards, *Tilldela Demo* and *Sålt ByggKoll*, and
*Ge Bort ByggKoll* as a small underlined text button beneath them. The weight is
the ranking: handing the product over for nothing should not be as easy to hit
as selling it. They map to `tenant.account_type` as `demo`, `sold` and `gift`.
`owner` is **not offerable** — that is Korperation's own type, the one whose
accounts can be super admins, and a public endpoint able to mint one would hand
over the product.

**Stage 3 — the company and its first admin.** Två kort: *Företaget* (namn,
organisationsnummer, and *Fakturamejl* only where somebody will actually be
invoiced) and *Administratören* (namn, e-post). The organisationsnummer
writes its own dash: digits only, at most ten, and `556677-8899` from
`5566778899` typed or pasted. Then the credential handover
the Ny arbetare screen uses, with a stronger password: the admin's is 12
characters in three groups of four (`Kx7m-Q2fa-9PtR`), always mixing upper
case, lower case and digits, from an alphabet with no look-alikes. Generated
in the browser, shown once, and **Skapa företaget does not exist until it has been
copied** — a company created before anybody copied it is a company nobody can
sign into.

### What actually protects this

**The gate is not a boundary.** Stages two and three are drawn off client state,
and anyone willing to open devtools is past them. That is the architecture, not
an oversight — see Section 6, every restriction that lives in the interface is
decorative.

**So the code is checked again where it matters.** `create-tenant` verifies
`ONBOARDING_PIN` server-side before writing anything, and calls
`public.note_pin_attempt()` on the same ceilings as the gate — 5 attempts per
caller per minute, 40 across everybody. Without that second call the endpoint
would be an unmetered oracle for the very code the gate rate-limits, and the
limiter would be guarding the cheap door while the expensive one stood open.
Reaching stage three proves nothing about who got there; the request proves it.

**`create-tenant` is the one write that lands outside the caller's tenancy.**
`create-account` declines the job by design — it places a new account in the
tenant of the admin who asked, so a client's admin can never put somebody inside
another client's company. A brand-new tenancy has no admin to authorise its
first account, so this function makes all four rows itself: tenant, auth
identity, account (`role = admin`, `super_admin` false, `created_by` null,
because there was no admin behind it), and worker. There is no transaction
across GoTrue and PostgREST, so the chain unwinds by hand on any failure — a
half-made company would sit in the operator's list looking real with nobody able
to sign into it.

**A demo carries three weeks**, written as `expires_at` and enforced since M3
inside `app.current_tenant_id()`. `sold` and `gift` carry no end date.

**What does not exist yet:** there is no route, in the app or in a script, that
removes a tenancy. One can be created and never deleted, and invariant 11 makes
the obvious manual attempt fail — a company's last admin cannot be deleted, so
the tenancy cannot be emptied first. Clearing a demo means lifting that guard
deliberately, and nothing does it for you.

## 6d-2. Timmar — a month of hours, per person

`/timmar` (owner, 2026-12-28), built only on what is already recorded. All
three home menus link to it, and so does the profile: the admin's link on
somebody's account opens that person, and so does a card under Borttagna konton.

| Reader | What they get |
|---|---|
| Anybody | their own month: every shift worked, project, start–end, break, hours, and the sum. A day not filed says **Ej fastställt** and carries no number (invariant 10) |
| An admin | everybody in their company with the month's sums, then one person day by day with the stage (**Bekräftad av arbetsledare**, **Godkänd**). Deleted accounts are in it, marked. No number on a day nobody has confirmed |

`public.hour_log` decides all of that; the screen masks nothing. The times are
the ones the Arbetsdagbok prints.

**The filed number is written down when it is filed.** `app.filed_hours` takes
every row's hours the moment an Arbetsdagbok covering its day is generated, and
Timmar and Mina Pass show a worker that figure. Before it, both showed
`confirmed_hours` as it stood, so a stage 2 edit after the document was made
changed the worker's figure and not the document's. The admin reads the figure
as it stands; generating the document again files the new one. For documents
made before 2026-12-28 the figure shown at that moment was kept.

**Spara PDF** and **Spara CSV**, one person and one month at a time: the share
sheet in the app, a download on the web. The CSV has semicolons, a decimal comma
and a byte order mark, which is what a Swedish Excel opens as columns.

## 6e. Analytics — for the operator, about screens, not people

**What is recorded.** Entering and leaving a screen, and taps on it, into `public.analytics_event` (migration `20260929100000`). A row carries the **company and the role — never the account**; there is no column for one. A screen is its **path only** (the query string is where ids live). A tap is **the kind of element** (`a`, `button`, `input`…) plus a `data-analytics` key where a screen gives one — **never its text**, because labels here are people's and projects' names; a CHECK refuses anything that is not an identifier. Coordinates are stored with the viewport size and scroll offset so they can be placed on the page.

**A visit** starts on arriving or on the app coming back into view, and ends on leaving or on the app being **hidden** — a phone locked on site is not hours on one screen. The phone measures the visit and sends the duration **with the exit**, so a lost exit drops the visit from the averages instead of making it endless.

**Silent.** No screen changes. Events are buffered and sent every 10 s, at 25, or when the page is hidden; the send as the page closes uses fetch keepalive. Every failure is swallowed.

**Who is not recorded.** The iPhone app (6f). The operator (super admin), acting or not — refused by the insert policy, not only by the client — and automated browsers, which the database cannot tell from people; the analytics walkthrough opts in with `byggkoll.analytics-test`.

**Write-only.** One INSERT policy: your own tenancy, the role you actually hold, never the operator. No SELECT, UPDATE or DELETE for anybody, a company's own admin included. The operator reads **aggregates only**, through `analytics_screen_times` (visits, average, median and p90 per screen and role, plus tap counts) and `analytics_taps` (a 20-column grid across the viewport, rows in twentieths of a screen height down the page), both refusing anyone but a super admin. They **cross tenancies on purpose** — the operator's sanctioned exception — and `p_tenant` narrows to one company. **/super/analytics** draws both: time per screen per role, and a heatmap with its busiest cells also listed in words.

**Kept for 12 months**, then deleted by the night's job (*What is deleted, and when*). Roughly 100–300 rows per person per active day.

**Somebody who objects is left out.** `account.no_analytics`, refused by the insert policy. They tell the operator, who enters the company and turns off **Räknas i statistiken** on the person's page (owner, 2026-12-30); nobody else sees the switch. Rows already there name nobody and cannot be found again.

**A company with one admin makes "admin" one person.** Worth remembering when reading a single company's numbers.

## 6f. The native shell

**The iOS and Android apps ship the build; they do not load the website.** `capacitor.config.ts` has no `server.url`: the WebView serves the same static export GitHub Pages serves, copied in by `npx cap sync`. App Store guideline 4.2 rejects a shell whose only content is a remote site. The price is that a web deploy no longer updates installed copies — a release is a store build.

- **Deep paths.** The WebView answers every path without a file extension with the ROOT `index.html`. So the root page, rendered anywhere but `/`, hands the address to the client router (`NativeRouteRestore`) and draws the clock meanwhile. A path that does not exist goes home on its second attempt instead of looping. On the website the root page only ever renders at `/`, and this is inert.
- **Links that leave the phone** — the password-reset address, a login link handed to a new worker — are built from `https://urkoll.se`, never from `window.location`, which on a phone is `capacitor://localhost`.
- Supabase is unchanged: PostgREST and every Edge Function answer any origin.
- **Login.** E-mail and password are both trimmed, because a pasted password brings whitespace with it; Återställ lösenord trims what it stores, for the same reason. Only wrong credentials read "Fel e-post eller lösenord." -- every other failure says what it is, and all of them name the error code and the Supabase project the build talks to (`src/lib/login-fel.ts`). The Codemagic build refuses a Supabase URL or anon key that is not the live project's.
- **What a new person is sent.** The login text from onboarding, Ny arbetare and Ny arbetare (flera), and its CSV, gives the urkoll.se link as the only way in until the app is released; the CSV has an App column, blank until then, beside Webb. `APP_LINE` in `src/lib/native.ts` is the one switch: once set, every text says to download UrKoll from the App Store and keeps urkoll.se as the web alternative.
- **Reminders on an ärende.** `personal_event.reminder_minutes` holds one of five choices — none (NULL), at the time (0), 15 min, 1 hour, 1 day — and a check constraint refuses anything else. An all-day ärende counts back from 08:00. The database sends nothing: the OWNER's phone schedules a local notification when the ärende is saved, cancels it when it is deleted, and on every start reconciles its pending reminders with the owner's future ärenden, so one saved on the website still buzzes. The notification permission is asked the first time somebody picks a reminder, never at app start. Viewers are never reminded. On the web the choice is stored and nothing else happens.
- **No browser feel.** Pinch-zoom and double-tap zoom are off everywhere (viewport meta and `touch-action`), every input is at least 16px, and text is not rescaled on rotation. In the shell, a link to another site opens in the system browser sheet (`@capacitor/browser`), never inside the app's WebView.
- **Radera mitt konto** (App Store 5.1.1(v)). At the foot of your own Profil, on "Kontot är inte aktivt" and on "Provperioden är slut", so that no account is without it. The dialog says that access ends now, what is removed, and what stays with the company and why. The rules are under "Deleting an account".
- **Operator screens do not exist in the app.** `/onboarding` (free periods, "ska betala", invoice e-mail) and `/super` (tenancies and their expiry) send the native shell home (`RouteGuard`, `hiddenInNative`). On the website both are unchanged.
- **The Arbetsdagbok PDF in the app.** The WebView cannot follow a download link, so in the shell "Ladda ner PDF" writes the file to the app's cache (`@capacitor/filesystem`) and opens the system share sheet on it (`@capacitor/share`) — Spara i Filer, Mail, AirDrop. Dela beside the file name reopens the sheet on the same file. The web keeps its download unchanged. The CSV of new logins on Ny arbetare (flera) works the same way.
- **iPhone only** (owner, 2026-12-30). `TARGETED_DEVICE_FAMILY` is 1, so the App Store lists no iPad version. An iPad can still install the iPhone app and runs it in compatibility mode.
- **No statistics in the iPhone app** (owner, 2026-12-30). `isIosApp()` stops the tracker before it asks the database anything. Apple wants consent for usage data even when it names nobody, and the app does not ask. The website is unchanged. Switching it on needs a consent question, the manifest and the App Privacy answers first.
- **Support** (App Store Connect's support link). `/support`, open without signing in: info@korpera.se and the four things people ask. Nothing links to it, and the native shell sends it home (`hiddenInNative`).
- **Privacy manifest** (`ios/App/App/PrivacyInfo.xcprivacy`). No tracking. One required-reason API: file timestamps (C617.1), from `@capacitor/filesystem`. Declares name, e-mail, phone, address, profile picture, bank details (Payment Info), shifts and hours, account id, the phone's push code, and personnummer, emergency contact and company details (linked, app functionality). Screen analytics is not declared, because the iPhone app records none. Location is NOT declared and Info.plist asks for no permission: the distance check is switched off. Switching it on needs the permission text back and the policy changed first. It must be kept in step with the App Store Connect privacy labels.
- **Integritetspolicy** (App Store 5.1.1(i)). `/integritetspolicy`, open without signing in, linked from the welcome screen, Logga in, your own Profil, Inställningar and the screen of a company that is shut. The text is `src/lib/integritetspolicy.ts`; what it promises is what the night's job does.
- **Haptics.** A light tap on the screen's filled primary button (Skapa skift, Spara, Stäng passet) and on Stäng Pass. Native only.
- **Edge to edge** (owner, 2026-12-28). There is no status bar strip: `viewport-fit=cover`, the status bar overlays the WebView and there is no `contentInset`, so the clock floats on the page. Every screen pads itself by `--sat` and `--sab` (`globals.css`), the phone's safe areas, never by `env()` directly. What scrolls up fades out under the clock (`.status-fade`; no height where there is no safe area), and a sticky bar's fade starts at the top edge. `html`, `body` and the WebView share one colour, `#f7f6f3`. The page bounces at both ends like a native one (`MainViewController` in `SceneDelegate.swift` turns it back on, and the colour it uncovers follows the page, orange on the greeting); not under a dialog or sheet, and not during the tour (`overscroll-behavior` in `globals.css`). Once a page has scrolled, the strip behind the clock is solid ground colour. The clock is dark, on the orange greeting too, and light only on the operator's banner (`src/lib/screen-edge.ts`). Overlays are `fixed; inset: 0`: the backdrop covers the whole phone, the sheet pads its foot. A tour step fits one screen, drawing and sentence scaled to it, and opens at its top. In the shell nothing can be selected and no long press opens a callout, except fields and `[data-selectable]` (a login to hand over, an error code, the Arbetsdagbok). `npm run check:safe-area` measures all of it in WebKit except what only a phone has.
- **Splash**: it is the clock on its tile colour (`#fffcfa`) and is hidden as soon as the first screen mounts, which is the turning clock (6g) at the same size and place. Two differences remain, because the image was not redrawn: its ground is `#fffcfa` where the clock's is white, and its hands meet below the centre, as in the icon.

## 6g. Speed

- **A screen opens on what it showed last time** (`useKept`, `src/lib/cache.ts`) and always reads again; what the database answers replaces it. Memory only, never written to the phone, and emptied when the person or the company changes. A read that failed is never kept.
- **Nobody reads "Laddar…"** (owner, 2026-12-29). A wait looks like one of two things, and the word is there only for a screen reader:
  - **The clock** (`src/components/clock-loader.tsx`) while there is nothing real to draw: the session, the account or the role is not known, or Ändra projektet has not got its project. The app icon's dial, orange on a white screen that covers everything, with its soft warm shadow close under it, both hands turning clockwise at constant speed from 10:06: 2 s a turn and 24 s, twelve to one. The minute hand is the slimmer (50 to the hour hand's 68 in the icon's pixels) and they turn on a small pin in the dial's orange, so they are still two when they line up; at 10:06 they are the icon's check mark. It is CSS on `transform`, so it turns in the exported HTML before any script and while the phone is busy. One opening is one clock: where one wait follows another the hands go on from where they were. The page is drawn the moment there is something to draw; the clock then fades over it for 180 ms, opacity only, and a tap goes through it to the page. No fade with reduced motion. When the app opens it is there at once; on a move between pages only after 150 ms. After ten seconds it says "Det tar längre tid än vanligt." and offers **Försök igen**, which reloads, also when the app's own script never came. With reduced motion it stands at 10:06.
  - **Grey shapes** (`src/components/skeleton.tsx`) where the title and frame can be drawn and a list, card or form is waiting. A shape is the page's own card with the words taken out: same corners, padding and line heights, so nothing moves when the words arrive. The cards stay still and white; the shapes in them breathe slowly and all at the same time.
  - Neither covers what is kept from the last visit, and neither replaces a button's own "Sparar…". The day page never shows the clock while it is swiped.
  - `npm run check:clock` measures it with the network slowed down.
- **A tap answers at once.** Boka, accept and decline, availability, the settings, a person's role and paused state, and Notiser change on the screen before the database has answered. If it refuses, the screen goes back to what it was and says why. A shift is called yours only after the database has said yes.
- **Inställningar's two Spara are white and resting until something is changed** (owner, 2026-12-29). Spara Rast Förslag and Spara antal each turn orange when a value in their own section differs from the saved one, and white again when it is typed back or saved; a refused save leaves the button orange. Both can be orange at once if both sections have changes.
- **The pages one tap from the start page are fetched ahead**, one at a time, once the start page has been still for 2.5 seconds. The PDF code loads with the Arbetsdagbok's preview, not with the page.
- **Only `transform` and `opacity` are animated.**
- **120 Hz.** `CADisableMinimumFrameDurationOnPhone` is set in `Info.plist`. Whether WKWebView then draws above 60 frames a second is up to iOS and has to be seen on a ProMotion phone; nothing here depends on it.
- `npm run perf` measures cold start, moving between pages and late frames on a slowed processor, one build or two side by side.

## 7. Landing pages and navigation

Each role lands on what it does most, and nothing important is more than one press away.

### Before login — Välkommen

`/login` opens on a greeting, not a form: the whole screen in the brand orange, **BYGGKOLL**, "Rätt folk. Rätt dag. **Rätt timmar.**", one white **Logga in** button, and under it "Inget konto? Din arbetsgivare skapar det åt dig." There is no sign-up and no social login — accounts are made by an admin — so that line answers the question a "Skapa konto" button would raise. **Logga in** shows the form, headed "Logga in", with the line about which credentials to use. The password field has an eye at its right edge (owner, 2026-10-21): a tap shows what was typed, a second tap hides it, so a password copied off a card can be checked character by character. It starts hidden every time the screen opens, and the tap leaves the caret in the field so a phone keyboard stays up.

It is shown on every logged-out arrival and nothing is stored: a session lasts until somebody logs out, so it is met on a first visit, after **Logga ut** and after a password reset. An automated browser (`navigator.webdriver`) goes straight to the form unless it opts in with `byggkoll.welcome-test`, so the walkthroughs that sign in are unaffected.

### Admin

**Landing page** — three buttons, then the list:

- **+ Nytt Projekt**
- **+ Skapa Pass**
- **+ Snabb Pass**
- Below them, **Alla Projekt**: every project as a row — name, address, hours.

The list is the work. Those three buttons sit above it because creating is the only thing an owner does that a list cannot show him.

**The card is the control.** A project in Alla Projekt shows nothing but its
name, address and start date until it is tapped; tapping it opens the three
things done to a project — **Generera Arbetsdagbok**, **Redigera Projekt**,
**Kolla Pass** — and closes whichever card was open before. A project is not a
page you read, it is a thing you do one of three errands to, and leaving one
of them on the card permanently made that one look like what a project is for.
One open at a time, because three buttons under every row is a wall of
identical controls on a screen with three projects.

**Redigera Projekt** opens an edit page on all seven of the project's business fields — name, site address, start date, services (optional; empty saves as nothing), and the three bestallare fields. Admin only; anyone else is sent to their own landing page. **Spara ändringar goes back to the page the edit was opened from**, Alla Projekt or the landing page, with the confirmation shown there; opened from a direct link it goes to the project's own page, its passes (owner, 2026-12-28). The route is `/projekt/redigera?id=<uuid>` and **not** `/projekt/<id>/redigera`, because there is no server (Section 6): a static export writes one file per route at build time, and a project id does not exist until long after the build. Next refuses a dynamic route without `generateStaticParams` under `output: "export"`, and no build could enumerate a uuid minted later.

**Ta bort projekt** sits at the bottom of that page and opens a popup that first asks `public.project_delete_impact()` what the press would do (owner, 2026-10-06 — it used to refuse outright while anybody was booked ahead). With nobody booked it is the plain *Det går inte att ångra.* With people booked on days that have not started, it says how many passes are cancelled and how many people are told, and offers **Ta bort ändå**: `delete_project(id, true)` then cancels every not-yet-started pass through `public.delete_pass()` — released as `shift_deleted`, notified, never re-offered, exactly as Ta bort pass — before the project goes. A shift **running right now** still refuses, with or without the warning, and the popup says so instead of offering the button: a started shift is a fact to be confirmed, and a removed project's hours count nowhere (invariant 8). Shifts that already ended are past work and never block. `p_cancel_future` defaults to false, so an old bundle that never shows the warning gets the old refusal.

The deletion is **soft**, and that is not a detail. `deleted_at` is set and the row stays, because a hard delete cascades the arbetsdagbok rows, the confirmed days, the passes and the leader memberships away with it, and invariant 5 does not lose a filed document because a project was tidied up. What makes it a deletion instead is invariant 8: every derived view already joins `project ... and deleted_at is null`, and `project_admin_write` now carries the same test — so the one role that can delete a project is no longer the one role that would still see it afterwards, in Alla Projekt and in the project pickers on Arbetsdagbok, Nytt Pass, Snabb Pass and Alla Pass.

Adding that filter is also what makes `public.delete_project()` necessary rather than merely tidy. RLS is re-applied to the row an UPDATE produces, so a policy carrying `deleted_at is null` refuses the write the instant the column is set — the same wall `public.delete_pass()` was built against. Setting `deleted_at` from a client is therefore closed to everybody, admin included, and the function is the only route in. It is where the refusal above lives, which is why the confirmation step in front of it is a courtesy and not the rule.

**Hamburger menu**, top left — the WORK:

- Kalender
- Alla Projekt
- **Bekräftelser** — stage 2 and its log, one entry (Section 6)

Alla Pass is not in it. A company-wide list of every shift the firm runs
answered a question nobody asks: the calendar is where shape is read, and a
shift belongs to the project it runs on. The screen still exists and is still
one screen — it takes `?projekt=` and Alla Projekt opens it per project as
**Kolla Pass**. That is a filter and not a boundary: RLS has already decided
which shifts exist for the caller, and narrowing a list the database narrowed
cannot widen it.

**Top right:** the profile icon, and behind it **Min profil**, **Alla Konton**
and Logga ut. Alla Konton was in the hamburger and is not any more: the menu is
what an owner *does* — the calendar, the projects, the days waiting — and Alla
Konton is this installation and the people in it, which is what someone opens
their own icon looking for. **+ Skapa konto** lives there rather than on the
landing page.

**Two entries, not three.** Konto and Profil were separate screens asking about
one person: the first held the name, the email and the role, the second the
phone number, the bank account and the next of kin. They are one page now,
`/konto`, and the pair of buttons that used to sit on every row of the accounts
list went with the merge. `/profil` rendered the same page for a while so no
menu entry, back link or bookmark broke, and was removed once nothing linked it.

#### Alla Konton

Was **Inställningar**, and was a wall: every account a card carrying a role tag,
an Aktiv pill, a role selector, two half-width buttons and a pause button. Five
controls and two status chips, repeated down a page that ran to thirty thousand
pixels at fifty people. Everything on it was findable and nothing was scannable.

- **The role is the section heading**, not a tag on every row. Fifty chips
  spelling out three words is fifty things to read past, and grouping answers
  the same question better — a role change moves somebody between sections.
- **Aktiv is gone.** It said "normal" on almost every row. **Pausad is not**: it
  is the exception and the reason somebody is getting no shifts, so it sits on
  the email line in the stop ink, as a word rather than as a pill. Colour is
  never the only carrier.
- **The role selector and the pause moved** to the account's own screen. They
  are things you do to one person after deciding to, not things reachable by
  mis-tapping while scrolling past them.
- **A row is a link plus the handoff's 48×48 red square.** Two controls, the
  second of which asks before it acts.
- **Search**, sticky, because grouping alone still leaves a long scroll and
  "where is Jonas" should not be answered by scrolling.
- **Your own card sits above Skapa konto**, and opens the same screen every
  other row opens. The one account an admin can always edit should not be the
  hardest one to reach.

**Profilbilder.** Every account can carry a face; each person uploads their own,
and the admin can set one for anybody whose profile they can already edit. The
column is `profile.avatar_path` — on `profile` rather than on `worker`, because
an account created by `bootstrap-admin` has no worker row and the owner is
exactly who the list puts at the top, and `avatar_path` rather than `avatar_url`
because it holds a storage object path and the bucket is private. The browser
downscales to a 512px square and encodes WebP before uploading: a phone photo is
four megabytes and there is no server to resize it afterwards. A row with no
picture draws initials in the same box, so the list never changes height.

The Arbetsdagbok is not in either place. It lives inside the project (Section 1).

**The admin's menu slides down from the top.** The background darkens behind it. Tapping outside closes it. It arrives from the top because that is where the button is, and a panel that appears somewhere other than the thing you pressed makes people hunt for it.

**The redesigned roles open a bottom sheet instead**, which is what a menu is in the handoff: it rises from the bottom edge over a scrim, a 38x4 grab handle above the rows and a 56px Stäng under them, closed by the scrim, by Escape or by that button. It comes from the bottom because that is where a thumb already is, and the scrim leaves the page underneath legible as the place you will come back to rather than blacking it out. The admin's menu moves when the admin's screens do; two menu shapes for one release is the cost of migrating a role at a time, and one app with a blue sheet on one landing page and a black panel on another, forever, is what it buys.

### Arbetsledare

**Landing page:**

- **+ Skapa Pass** and **+ Nytt Projekt**, side by side — two 60px panel buttons in one row, not stacked. Both stay second-rank: the hero below them is the count of days owed, and a create button grown to match it would say the leader's job was making things. Side by side rather than one under the other because a second full-width button reads as a second hero and pushes Nästa Pass off a phone; it is the shape the admin's own landing page already uses for two creates of equal weight.
- **Bekräfta Pass** — a hero card, and the first thing on the screen: the kicker "Väntar på dig", the COUNT of days owed at 34/800, one line saying why they matter, and the 66px action under it. A leader should see the size of the debt without pressing anything, and a number is what says that; the days themselves are named one tap away, in Bekräfta Pass and in Bekräftelser' "Att bekräfta". It was a preview list with a red dot, and both went with the redesign — three places naming the same days is two too many, and `#d62728` is not in this design's palette, so the count carries the alarm the dot was carrying. "1 dag", not "1 dagar": a screen whose whole subject is a number should not get its own number's grammar wrong.
- **Nästa Pass** — a card for their next shift: map, project name, address, date, times. Same body as an Acceptera Pass card **minus its hours figure** — an offer prints planned hours because that is the figure being offered, while this is a day already held and invariant 10 masks its hours until an Arbetsdagbok covers the date, which a coming day never has. On a leader's auto-assigned row the number would be the pass's and not theirs in any case; the times shown are the envelope that row carries. **Read only. No accept, no deny.** A leader's days are auto-assigned (Step 4b), so there is nothing to accept, and a button that only ever agrees with what is already true teaches people to press without reading. The same card, from the same component, is on the arbetare's landing page.

**Hamburger menu**, top left:

- **Mina Pass** — three tabs: Kommande, Kalender, Tillgänglighet. **Arbetsdagar is not a separate entry.** The availability calendar (`forval`) is the third tab, and the menu row it used to have is gone. It was its own line for as long as its name had to explain that it was not the other calendar — it was called "Min Pass Kalender" before that, and two entries whose names both said "pass" read as the same screen twice. The route `/min-kalender` still exists and still renders the same component, because the arbetare's landing page opens it as a grouped row.
- **Bekräftelser** — see Section 6.
- **Alla projekt** — last, because it is the least daily of the three. It is in the menu at all because a leader who creates a project needs somewhere to see it that is not the form they just left. The screen is the admin's own and not a second version of it: RLS has already decided which projects exist for the caller, so for a leader it holds the sites they lead and the ones they made.

**Top right:** the profile icon.

Alla Arbetare is not in the leader's menu. **A project row opens only Kolla Pass for a leader** — Generera Arbetsdagbok and Redigera Projekt are the admin's, and both send an arbetsledare back to their landing page, so drawing them would put two dead controls on every row of a list that is now mostly the leader's own projects. Not a permission check: the database refuses both regardless, and this is about whether a control can do anything for the person looking at it.

### Arbetare

**Not finalised.** Untouched, as it stands: Hem (own shifts, own confirmed hours this month, clock control) · Min kalender (förval) · Acceptera Pass · Min profil.

**Hamburger menu**, top left: **Öppna Pass** — the one route that is not already a grouped row on the startsida itself. Mina Pass and Arbetsdagar are on the page, so putting them in the menu too would name them twice. **An orange dot marks what is new** (owner, 2026-10-22): while Öppna Pass lists a pass this worker has not seen there, a dot sits on the hamburger button and another on the Öppna Pass row inside the menu. Opening Öppna Pass counts as seeing everything on it, and both dots stay away until a pass appears that was not on the list then. What was seen is the list as last opened, kept in the phone's own storage per account (`lib/oppna-pass-seen.ts`) -- so a second device shows the dot once more, the same trade the tour makes. The ids come from `open_pass`, the view the screen lists, so the dot and the list cannot disagree.

**The order, top to bottom** (owner, 2026-12-28): the bar, with **Hem** between the menu button and the bell; **Nästa pass**, the first and largest thing on the page, with a taller map than the arbetsledare's; the clock (Stämpla In and the rest), only on a day with a shift to stamp; Mina Pass and Arbetsdagar; then the offer. With no shift coming, Nästa pass says "Inga kommande pass" at the card's own height, so nothing under it moves.

**One card per question.** The startsida asks two: where you are next, and what you are being asked to take. **Nästa pass** shows the single shift whose end is still ahead of now, and **Acceptera pass** shows the single offer by the same test — no count beside the label and no slabs behind the card, because both of those said "there are more of these" about a section that now holds one. The test matters on the offer: `my_offer` applies none to the date, so an unanswered offer stays on the list after its day has gone, and leading with the oldest row would put a shift from last week where "nästa" should be. Answering the card refetches and the next offer takes its place — nothing becomes unreachable, it arrives one at a time. **Acceptera Pass, the screen, is unchanged**: the whole queue, its count, and the stack behind the front card. The section reaches it through **Visa alla** beside its label, shown only while there is an offer to answer: a word rather than the count, for the reason above.

**Top right:** the profile icon, and behind it **Konto**, **Profil** and Logga ut.

Both are the bottom sheet described above.

### Första gången — the tour

**Once per account per device, on the first visit there.** `onboarding_complete_{account_id}` is set in `localStorage` the moment the tour STARTS, not at **Kom igång**: somebody who closed the app halfway would otherwise have it back on every later visit. The step to resume at lives in `sessionStorage`, so a reload in the same session carries on and a new visit does not bring it back. **Guide**, in the profile sheet for all three roles, replays it from step 1. Per device is the trade: a new phone plays it again. For a company's admin it comes FIRST, before **Ställ in ditt företag** (see *Företaget* above), on the sandbox below. **Existing accounts see it too**, once each, on their next login — that is deliberate, not a side effect. The role comes from the account row like everywhere else. It never starts for an operator acting inside another tenancy, nor on `/login`, `/onboarding`, `/super` or the password screens, and an automated browser (`navigator.webdriver`) only sees it when it opts in with `byggkoll.tour-test`, so the other walkthroughs are unaffected.

**Every step is a white full screen first** (Duolingo's pattern): nothing of the app shows behind it and nothing floats. At the top, ✕ ends the guide and the steps are numbered dots (a progressbar to assistive tech); in the middle, one orange disc with the step's drawing inside it — a brand image from `public/tour/`, chosen per step in `src/lib/tour/steps.ts` and never the same as the step before — and one sentence, its key word in the brand colour; at the foot, the one button and **Hoppa över** for this step alone.

**Three kinds of step.** A **card** is that screen with **Nästa**. A **nav** step is that screen saying what to do, with **Visa mig**: the press goes to the step's screen if the person is elsewhere and shows the app with only a pulsing ring on the element — no tooltip, no bar — and the person does the thing themselves. **No tap lands before the ring** (owner, 2026-10-06): until the ring is drawn and has stood still for 250 ms — after a navigation, a data load, a scroll — and while an autofill form fills itself, a transparent layer takes every tap, so the page never shows unringed and tappable. It lets go after 10 s at most, so a target that never comes cannot hold anybody. After that the page underneath is fully usable. An **autofill** step is the same screen, then the form filling itself in its own state, typed at 40 ms a character (instant under reduced motion), then a ring on the button. **The tour writes nothing, in any role — with one exception.** A step whose control would write rings the real control and CATCHES the press — every event of it is stopped in the capture phase, so no handler of the page runs — and the tour moves on. Autofill fills the form and never submits it. Navigation taps (Skapa pass, Visa alla, Fortsätt) go through, because they write nothing. **The exception is the worker marking a day on Arbetsdagar** (owner, 2026-10-06): that tap goes through and saves the real availability row, because it creates no pass and notifies nobody, and a tour that swallowed it left the worker thinking they had booked a day they had not. The step ends when the save has succeeded, not on the tap.

**A step that cannot happen becomes a card.** A first login usually has no offer, no waiting day, no shift today. Such a step is checked against the database when it starts and, unmet, shows an explanation card instead (or is skipped when the card before it already said it); a nav step whose element has not appeared after 8 s does the same. Every nav and autofill step's full screen carries **Hoppa över**, and **Visa mig** takes the person there from any other screen. Nothing traps anybody: a caught control that is disabled (Bekräfta dagen before its text is in) still moves the step on.

- **Admin, in a sandbox** (owner, 2026-10-06; `src/lib/tour/sandbox.ts`): project card → **Nytt projekt** → **Fyll i**: the form fills with the sandbox's project (Fasad Malmö; an arbetsledare is supplied if the company has none) → *"Tryck Skapa projekt när allt stämmer."* → **Skapa projekt** is caught, nothing is created → four cards on who does what → the sandbox project, first on the start page → its **Generera Arbetsdagbok** → on that page, the sandbox project with the sandbox company's details and nothing documented before → **Generera Arbetsdagbok** is caught and the sandbox's Arbetsdagbok is shown **on screen only** — two worked days, Ordinarie tid 46h, never downloaded, never filed. Nothing of the sandbox is read from or written to the database, and no step turns into its fallback card for want of real data: the requirements are met by the sandbox, not asked.

**The screens are Brilliant's** (canvas *1 Admin*, *Guide 03–14 · vit helskärm*): ✕ and a 4px progress bar; the drawing at its own size; one 27px regular sentence, left-aligned, its key word bold in the brand ink; a 58px button with a hard 5px shadow; *Hoppa över* under it, on the last screen too.
- **Arbetsledare:** two cards → **Skapa pass** → one day two weeks out, 07:00–16:00, **8** typed as the hours, **Skapa N pass** caught → two cards → **Bekräfta pass** → Timmar and Vad vi gjorde ringed, **Bekräfta dagen** caught, and that press moves on. **No autofill on Bekräfta**: those figures are the leader's claim about a real day and confirming is final (invariants 1 and 5). No day waiting: a card explains the screen instead.
- **Arbetare:** card → **Arbetsdagar** → tap a day (**saved** — the one write the tour lets through) → two cards → **Visa alla** → **Acceptera** on the queue (caught) → card → **Stämpla In** (caught; no stamp). No offer, no shift today: cards instead.

Last: *"Välkommen till ByggKoll. Du vet nu vad du behöver göra."* and **Kom igång**.

## 8. Decisions — all settled

Nothing here is open. Anything discovered later that is not covered is a stop-and-ask, never a guess.

**Roles and scope**
- Three roles: admin, arbetsledare, arbetare. Admin holds real exclusive powers, not extra buttons.
- Confirmation is scoped per project. Only assigned arbetsledare can confirm a project's days.
- An arbetsledare is also a worker and holds shifts.
- Snabb Pass is **admin only**. Section 2 and Step 7 once disagreed; Section 2
  was right. Creating one is inseparable from adding people off-roster, and
  that is an account-creation power the arbetsledare does not have.
- The project dropdown is mandatory in Skapa Pass and lists only assigned projects. This makes an unassigned leader harmless without special handling.

**Assignment**
- Fastanställd: removed entirely.
- Hand-picked is a ranking modifier on förval, never a grant. No warning when a pick has not marked a day — not marking it means they cannot work it.
- Only an arbetare may be hand-picked. An arbetsledare is placed by Step 4b, and picking one onto a worker slot is what takes them off the day they were meant to lead.
- Tier 1 is ordered the same way as Tier 2: fewest shifts that week first, each unspent lateness mark pushing one position down, ties random.
- Acceptera Pass skips anyone who marked the day can't-work. An explicit no is not asked again.
- No shortfall notice at creation (removed 30 Sep 2026); the batch arithmetic shows only across two or more days. The result screen reports the fill.
- Removing a worker reopens the slot; headcount never drops.
- A deleted shift is never re-offered to the people removed from it. Snabb Pass is the way back.
- The arbetsledare is auto-assigned to any day their project has a worker on it, both leaders if a project has two. Times are the workers' envelope, hours are prefilled from it and editable, and the row prints like any other. This replaces Acceptera Pass for leaders entirely.
- A leader may hold two projects on one date. Invariant 2's only exception.
- Avboka Pass on a leader forces a replacement choice: another arbetsledare, a worker as ansvarig, or nobody.
- Avboka Pass on a worker offers Välj Utbyte at any distance from the shift, since picking a name is manual placement. It falls through to Acceptera Pass and the open shift list only outside five days.

**Identity**
- Every worker has an account; not every account has a worker.
- Snabb Pass creates a real worker and a real account through the same form.
- Passwords: 6 to 20 characters, keyboard-accessible on phone and desktop.
- Recovery is the admin regenerating and re-copying. No self-service reset.

**Two-stage confirmation**
- Stage 1 is the leader's: clock in and out, confirm the day, write Vad Vi Gjorde, edit times, mark late. Status `leader_confirmed`.
- Stage 2 is the admin's: approve, edit and approve, or reject back to the arbetsledare. Status on approval `admin_confirmed`. The queue is Bekräftelser' "Att bekräfta"; the day itself is reviewed on Granska Pass, reached from the row that names it.
- A rejection needs a note. The day returns to the leader flagged, keeping its text and its figures, and the rejection stays on the record after it is re-confirmed.
- The approval is `reviewed_at` / `reviewed_by`, separate from the leader's claim, which stage 2 can never rewrite.
- Bekräftelser' Historik holds every day that is finished with — approved at stage 2 or consumed by a document — and appends every stage 2 act as its own row. Admin and arbetsledare both read it, scoped to their projects.
- The screen is **Bekräftelser**: one switch between Att bekräfta and Historik. The leader gets both, the admin only the log.
- The Arbetsdagbok generates from `leader_confirmed`. Stage 2 is not a gate.
- Generating moves the days to Historik whatever their stage.
- A stage 2 edit after generation shows in Historik. The PDF is a snapshot and does not change.
- A day that ran with no arbetsledare is flagged, skips stage 1, and only the admin can confirm it. Flagged harder than a day a worker covered as ansvarig: the two are distinct cases in the record, not one.
- Generating a range with anything unconfirmed goes through three screens — the warning popup, whose job this was, then one survey question per day. A clean range skips all three and downloads.
- The bristsurvey asks only for the day's description. Times and hours come from what was registered, and that is the single place in the system where hours derive from a span.

**Confirmation and the document**
- The admin cannot confirm days. Missing days are filled through the bristsurvey, prefilled from registered data, with provenance recorded.
- A surveyed day is confirmed and leaves the leader's queue permanently.
- The beställare fields have no toggles. Always printed, no exceptions.
- The document header repeats on every page: logo and title only.
- One row, one late mark, however many fields were edited.
- Ongoing shifts cannot be deleted. Workers are notified when a future one is.
- Beställare fields always print. No per-document toggles.
- Footer is identical on every page and carries the SENDING COMPANY's own
  details, from tenant_branding. It was hardcoded Bella Service until a
  second company existed, at which point that became the first one's
  identity printed on everybody's document.
- Generation is a date range per export, and generated ranges are remembered and warned about on overlap.

**Platform and design**
- A pass's planned hours follow its times, less the break, and stay editable. A figure typed over them is marked as manual and stops following until it is handed back.
- Mobile first. Every screen designed for a phone, then adapted upward.
- One button shape and one field size everywhere (owner, 2026-12-28): pills of 56, 48 or 40px, fields of 52px. Dates and times are picked with the app's own DateField and TimeField on every form.
- Black and white until everything works. No styling before function.
- The calendar is the one exception — drag-to-paint needs a real layout from the start.
- Built so a child could use it: large targets, obvious affordances, minimal per screen.
- Notifications are in-app for the browser and push for the phone shell — the in-app-only decision is reversed (Section 6b). Every push still has a `notification` row behind it; the row is the record, the push is best effort.
- Payload fields renamed on port: `hours`, `passTider`, `vadViGjorde`.
- The day screen opens from the calendars only (Skiftkalender, Mina Pass → Kalender). No landing-page button.
- The Arbetsdagbok lives inside the project. Direct download, no print dialog, named `20Jul-28Aug-2026-demoprojektet.pdf` — capitalised month, lowercased project slug.
- Mina Pass is one page: future shifts by default, scroll back for the current day and the past. It carries the leader's availability calendar as a third tab; Arbetsdagar is no longer a menu entry of its own.
- Landing pages and hamburger menus are settled for admin and arbetsledare (Section 7). The arbetare landing is not finalised.

## 8b. The DocMaker template port

Source lives at `docs/docmaker-template/`. It is a single string-template module, ~8KB, no framework.

**Take verbatim:**

- **The print CSS.** `@page { size: A4; margin: 0 }` with the body doing the insetting via `padding: 20mm 18mm 30mm 18mm`. The 30mm bottom reserves the footer band. Page-margin CSS applies only to the first and last sheet, which is why the body carries it instead. This was solved the hard way once already.
- **`parseHours`.** Pure. Swedish decimal comma in. **`sumOrdinarieTid` is no longer verbatim**: DocMaker rounded the total to one decimal, which on a legal document printed a figure that is not the sum of the rows under it. It now adds in hundredths and prints the exact total (2026-10-06). The labels changed too: **Projekt:**, not *Project:*, and **Postadress:**, not *Postadress Adress:*.
- **The day table as CSS Grid**, `1.1fr 1fr 1.3fr 1.6fr`. Not a `<table>`.
- **`page-break-inside: avoid`** on day blocks, `page-break-after: always` on the cover.
- **Footer as `position: fixed; bottom: 14mm`**, which repeats per page in Chromium's print engine.
- **The logo base64-inlined**, not linked. A path-linked image fails silently in a print render.

**Change on port:**

- **Drop the `adressChecked` / `bolagChecked` / `orgnrChecked` conditionals.** All three beställare fields always print.
- **Rename the payload fields.** `passTyp1` → `hours`, `passTyp2` → `passTider`, `project` → `vadViGjorde`. The old names exist only to keep DocMaker's saved drafts importable, and there are none to keep.
- **`formatTimestamp` must be Stockholm-anchored**, not machine-local. Invariant 9.
- **`loadCompany()` reads from disk.** In a static export there is no disk. The
  footer values shipped as a constant for one company, and now come from
  tenant_branding for each -- read by `src/lib/doc/sender.ts`, which also
  downloads the logotype's bytes so the generator can embed rather than link
  them.

**The header repeats on every page**, like the footer. Logo and the word "Arbetsdagbok", nothing else. The current template renders it once after the cover, so pages 3 onward lose it — that is a bug to fix in the port, not behaviour to keep.

**The export is a direct download, not a print dialog** (Section 1). Whatever produces the file still has to reproduce this paging behaviour exactly: the repeating header and footer, the reserved 30mm band, and day blocks that split only when they fit on no page at all — see "Page 2 onward" above for what a split page looks like. The print CSS above is the specification of the page, not merely instructions to a browser's print command.

**Brand palette**, from the app chrome: navy `#1f2b40`, gold `#e0a83a`. Document colours: text `#1a1a1a`, headings `#111`, header row `#FBEFD8`, zebra `#FDF9F1`, header text `#303c54`, footer `#767676`, footer rule `#cfcfcf`. Display font Georgia; document font Segoe UI / Arial, 10.5pt base.

---

## 9. What the rebuild must not lose

Carry these forward. They were each learned the hard way:

- The two-hours model: a planned figure on the pass, a confirmed figure per person. A shared column makes both the zero-hour no-show confirm and the per-worker Arbetsdagbok row impossible.
- Server-side timestamps for clocking.
- The distinction between null hours (not confirmed) and zero hours (confirmed no-show). Conflating them puts a false claim in a legal document.
- The audit trail on clock edits, with the editor's identity.
- The last-leader lockout guard.
- Stockholm-anchored date handling.
- The soft clocking window — today and yesterday visible, nothing forbidden at the database level. A hard same-day rule breaks night shifts and breaks catch-up after poor signal.
- The two confirmation stages as separate statuses, `confirmed_via` as an axis separate from both, and `flagged_as` as a third. Stage, closing route and how the day ran answer three different questions; one column cannot carry them.
- The flagged day: admin-only confirmation for a day no leader was on, distinguished in the record from a day a worker covered as ansvarig. Losing that distinction turns an admission into a normal day.
