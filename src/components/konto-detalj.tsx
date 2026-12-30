"use client";

import { useLayoutEffect, useRef, useState } from "react";
import {
  C, Avatar, Card, PrimaryButton, SHADOW, SecondaryButton, SectionLabel, SoftField, SoftInput, SoftNotice, SoftScreen, SoftSelect, SoftToast, Switch,
} from "@/components/soft";
import { Bone, BoneBox, BoneCard, BoneField, Skeleton } from "@/components/skeleton";
import { ClockLoader } from "@/components/clock-loader";
import { CardTitle } from "@/components/card-title";
import { getSupabase } from "@/lib/supabase/client";
import { useAccount, ROLE_LABEL, type Role } from "@/lib/account";
import { removeAvatar, signAvatar, uploadAvatar } from "@/lib/avatar";
import { fel } from "@/lib/fel";
import { RaderaMittKonto } from "@/components/radera-konto";
import { PolicyLink } from "@/components/policy-link";
import { personnummer } from "@/lib/personnummer";

/**
 * ETT konto, hela vägen -- identity, role, personal details and the face.
 *
 * THIS SCREEN IS THE OLD /konto AND /profil MERGED. They were two pages asking
 * about one person: one held the name, the email and the role, the other held
 * the phone number and the bank account, and the Konton list carried a button
 * to each. That pair of buttons on every row is half of why the list was a
 * wall -- and "open the person, then everything about them is here" is both
 * fewer controls and a truer description of what an account is.
 *
 * /konto renders it. /profil did too, for the menus and back links that still
 * pointed there, and was removed once none did.
 *
 * WHAT IS NOT HERE: removal. That lives on the Alla Konton row, as the handoff
 * draws it. Two places to delete the same account is one more than there
 * should be.
 *
 * Nothing on this screen is a permission check. worker.name and worker.email
 * are locked against a non-admin by app.tg_worker_self_edit_guard(), the login
 * address lives in auth.users where the browser cannot reach it, profile is
 * self-or-admin in its own policy, and the role selector writes to
 * public.account where the admin policy and app.tg_last_admin_guard() decide
 * what happens. This only declines to draw what nobody could save.
 */


/**
 * The handoff's three titled cards. `flex` is how wide a field sits when two
 * share a line -- 1 : 1.6, because the second of each pair holds the longer
 * value.
 */
const CARDS = [
  { title: "Kontakt", rows: [
      [["telefon", "Telefonnummer", "tel", 1]],
      [["adress", "Adress", "text", 1]],
      [["postnummer", "Postnr", "text", 1], ["stad", "Stad", "text", 1.6]],
  ] },
  { title: "Utbetalning", rows: [
      [["clearingnummer", "Clearing", "number", 1], ["kontonummer", "Kontonummer", "number", 1.6]],
  ] },
  { title: "Närmast anhörig", rows: [
      [["anhorig_namn", "Namn", "text", 1]],
      [["anhorig_telefon", "Telefonnummer", "tel", 1]],
  ] },
] as const;

const COMPANY = [
  ["foretagsnamn", "Företagsnamn", "text"],
  ["organisationsnummer", "Organisationsnummer", "text"],
  ["fakturaadress", "Fakturaadress", "text"],
  ["foretag_postnummer", "Postnummer", "text"],
  ["foretag_stad", "Stad", "text"],
  ["lan", "Län", "text"],
  ["bankgiro", "Bankgiro/Plusgiro", "text"],
  ["momsreg", "Momsregistreringsnummer", "text"],
] as const;

/** Every text key the profile row holds, flattened out of the cards above. */
const TEXT_KEYS = [
  ...CARDS.flatMap((c) => c.rows.flatMap((r) => r.map(([k]) => k))),
  ...COMPANY.map(([k]) => k),
] as const;

type TextKey = (typeof TEXT_KEYS)[number];
type Form = Partial<Record<TextKey, string>> & { har_foretag: boolean; f_skatt: boolean };

const EMPTY: Form = { har_foretag: false, f_skatt: false };

type Konto = {
  id: string;
  name: string | null;
  email: string | null;
  role: Role;
  active: boolean;
  avatar_path: string | null;
  worker_id: string | null;
};

export function KontoDetalj({ askedId }: { askedId: string | null }) {
  const { account, reload } = useAccount();
  const target = askedId || account?.id || null;

  const [row, setRow] = useState<Konto | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [form, setForm] = useState<Form | null>(null);
  /** On the worker's row, not the profile's: only the person and an admin read it. */
  const [pnr, setPnr] = useState("");
  const [savedPnr, setSavedPnr] = useState("");
  const [pnrError, setPnrError] = useState<string | null>(null);
  /** The statistics switch, drawn for the operator alone; null for everybody else. */
  const [counted, setCounted] = useState<boolean | null>(null);
  const [face, setFace] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  /** Plain confirmations fade (SoftToast); ones with a consequence stay as `note`. */
  const [toast, setToast] = useState<string | null>(null);
  // A refused role change, said UNDER the selector. It used to be the notice
  // at the top of the page, out of sight from the Roll card; pressing Spara
  // then cleared it and said "Sparat." about the profile, which read as if the
  // demotion had gone through. Spara does not touch this one.
  const [roleError, setRoleError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const filePicker = useRef<HTMLInputElement>(null);
  const pnrBox = useRef<HTMLDivElement>(null);

  const isAdmin = account?.role === "admin";
  const isSelf = Boolean(target && account && target === account.id);

  // Asked before the page is painted, not after: nothing is kept for this one,
  // so every visit waits for the answer.
  useLayoutEffect(() => {
    if (!target) return;
    let live = true;
    void (async () => {
      const sb = getSupabase();
      const [{ data: k, error: kErr }, { data: p, error: pErr }, { data: w, error: wErr }, { data: me }] = await Promise.all([
        sb.from("account_directory")
          .select("id, name, email, role, active, avatar_path, worker_id")
          .eq("id", target).maybeSingle(),
        sb.from("profile").select("*").eq("account_id", target).maybeSingle(),
        sb.from("worker").select("personnummer").eq("account_id", target).maybeSingle(),
        sb.from("account").select("id, super_admin, no_analytics").in("id", [target, account?.id ?? target]),
      ]);

      if (!live) return;
      if (kErr || pErr || wErr) {
        setError(fel(kErr ?? pErr ?? wErr, "Kunde inte läsa kontot. Ladda om sidan."));
        setForm(EMPTY);
        return;
      }

      const konto = (k ?? null) as Konto | null;
      setRow(konto);
      setName(konto?.name ?? "");
      setEmail(konto?.email ?? "");
      // A missing profile row is a blank form, not an error: a profile exists
      // the moment somebody first saves one.
      setForm(p ? ({ ...EMPTY, ...p } as Form) : EMPTY);
      setPnr(w?.personnummer ?? "");
      setSavedPnr(w?.personnummer ?? "");
      const theirs = me?.find((a) => a.id === target);
      setCounted(theirs && me?.find((a) => a.id === account?.id)?.super_admin ? !theirs.no_analytics : null);
      setFace(await signAvatar(konto?.avatar_path ?? null));
    })();
    return () => { live = false; };
  }, [target, tick, account?.id]);

  /**
   * ONE Spara for both halves, because from here they are one screen.
   *
   * The identity goes first and only when it changed: it travels through
   * update_account(), which checks whose company the account is in and is the
   * only thing that may change a login, and a round trip to do nothing is a
   * round trip that can still fail. If it does, the profile below is left untouched -- there is no
   * half-applied save to unpick.
   */
  async function save() {
    if (!form || !target || !row) return;
    const nextPnr = pnr.trim() === "" ? null : personnummer(pnr);
    if (pnr.trim() !== "" && !nextPnr) {
      setPnrError("Personnumret stämmer inte. Skriv det som ÅÅÅÅMMDD-XXXX.");
      // Spara is a screen further down than the field.
      pnrBox.current?.scrollIntoView({ block: "center" });
      return;
    }
    setBusy(true); setError(null); setNote(null); setPnrError(null);
    const sb = getSupabase();

    const identityChanged =
      isAdmin && (name.trim() !== (row.name ?? "") || email.trim() !== (row.email ?? ""));

    if (identityChanged) {
      if (!name.trim() || !email.trim()) {
        setError("Namn och e-post måste vara ifyllda.");
        setBusy(false);
        return;
      }
      const { error: idErr } = await sb.rpc("update_account", {
        p_account: target, p_name: name.trim(), p_email: email.trim(),
      });
      if (idErr) {
        setError(fel(idErr, "Kontot kunde inte sparas. Kontakta administratören."));
        setBusy(false);
        return;
      }
    }

    const profileRow: Record<string, string | boolean | null> = { account_id: target };
    for (const k of TEXT_KEYS) {
      const v = (form[k] ?? "").trim();
      profileRow[k] = v === "" ? null : v;
    }
    profileRow.har_foretag = form.har_foretag;
    profileRow.f_skatt = form.har_foretag && form.f_skatt;

    const { error: pErr } = await sb
      .from("profile").upsert(profileRow as never, { onConflict: "account_id" });

    if (pErr) {
      setError(fel(pErr, "Profilen kunde inte sparas. Försök igen, eller kontakta administratören."));
      setBusy(false);
      return;
    }

    if (row.worker_id && nextPnr !== (savedPnr || null)) {
      const { error: wErr } = await sb.from("worker").update({ personnummer: nextPnr }).eq("account_id", target);
      if (wErr) {
        setError(fel(wErr, "Personnumret kunde inte sparas. Försök igen."));
        setBusy(false);
        return;
      }
      setPnr(nextPnr ?? "");
      setSavedPnr(nextPnr ?? "");
    }

    setToast("Sparat.");
    setBusy(false);
    if (identityChanged) {
      setTick((t) => t + 1);
      if (isSelf) reload();
    }
  }

  async function pickedFace(file: File | undefined) {
    if (!file || !target || !row) return;
    setBusy(true); setError(null); setNote(null);
    try {
      const path = await uploadAvatar(target, file, row.avatar_path);
      setRow({ ...row, avatar_path: path });
      setFace(await signAvatar(path));
      setToast("Bilden är sparad.");
    } catch (e) {
      setError(fel(e, "Bilden kunde inte sparas. Försök igen."));
    }
    setBusy(false);
  }

  async function clearFace() {
    if (!target || !row) return;
    setBusy(true); setError(null); setNote(null);
    try {
      await removeAvatar(target, row.avatar_path);
      setRow({ ...row, avatar_path: null });
      setFace(null);
      setToast("Bilden är borttagen.");
    } catch (e) {
      setError(fel(e, "Bilden kunde inte tas bort. Försök igen."));
    }
    setBusy(false);
  }

  async function setRole(role: Role) {
    if (!row) return;
    setBusy(true); setError(null); setNote(null); setRoleError(null);
    setRow({ ...row, role });   // at once; put back if refused
    const { error } = await getSupabase().from("account").update({ role }).eq("id", row.id);
    if (error) {
      setRow(row);
      // invariant 11, said for this act. fel()'s sentence is written to cover
      // pausing and removing as well; here the reader just tried a demotion.
      setRoleError(/last active admin/i.test(error.message ?? "")
        ? "Det går inte att ta bort den sista administratören. Gör någon annan till administratör först."
        : fel(error, "Rollen kunde inte ändras. Kontakta administratören."));
    } else setToast(`Rollen ändrad till ${ROLE_LABEL[role]}.`);
    setBusy(false);
    setTick((t) => t + 1);
    if (isSelf) reload();
  }

  async function setActive(active: boolean) {
    if (!row) return;
    setBusy(true); setError(null); setNote(null);
    setRow({ ...row, active });
    const { error } = await getSupabase().from("account").update({ active }).eq("id", row.id);
    if (error) {
      setRow(row);
      setError(fel(error, "Kontot kunde inte pausas eller aktiveras. Kontakta administratören."));
    } else {
      setNote(active
        ? "Kontot är aktivt igen. Kommande pass måste tilldelas på nytt."
        : "Kontot är pausat. Pass som inte har börjat är frisläppta — pågående pass är deras sista.");
    }
    setBusy(false);
    setTick((t) => t + 1);
  }

  async function count(on: boolean) {
    if (!row) return;
    setBusy(true); setError(null);
    setCounted(on);
    const { error } = await getSupabase().from("account").update({ no_analytics: !on }).eq("id", row.id);
    if (error) { setCounted(!on); setError(fel(error, "Statistiken kunde inte ändras. Försök igen.")); }
    setBusy(false);
  }

  const set = (k: TextKey, v: string) => setForm((f) => (f ? { ...f, [k]: v } : f));
  const back = isSelf ? "/" : "/installningar";

  // The two lines. Your own page is for keeping your details right, and for
  // anyone who is paid through it the account number is what goes wrong; the
  // admin holds no worker row and is not. Somebody else's page is an admin
  // changing an account, where the role is the field that costs the most.
  const own = isSelf || !askedId;
  const who = row?.name ?? row?.email ?? "kontot";
  const title = own
    ? "Uppdatera dina uppgifter"
    : !row ? "Konto" : `Ändra ${who}${/[sxz]$/i.test(who) ? "" : "s"} konto`;
  const line = own
    ? ((row ?? account)?.role === "admin" ? undefined : "Kontrollera att clearing- och kontonumret stämmer.")
    : row || isAdmin ? "Kontrollera rollen innan du sparar." : undefined;

  // Whose page it is, and as what, decides the title and the cards.
  if (!account && (!row || !form)) return <ClockLoader />;
  if (!row || !form) {
    return (
      <SoftScreen title={title} back={own ? "/" : back} subtitle={line}>
        <Skeleton className="px-4 pt-[2px]">
          <BoneCard pad="p-[18px]">
            <span className="flex items-center gap-[14px]">
              <BoneBox h={72} w={72} radius={22} className="shrink-0" />
              <span className="block min-w-0 flex-1"><Bone t={22} w="78%" strong /><Bone w="96%" /><Bone t={13} w={76} className="mt-[2px]" /></span>
            </span>
            <BoneBox h={48} pill className="mt-4" />
            {isAdmin && <span className="mt-[18px] flex flex-col gap-[14px]"><BoneField /><BoneField help /></span>}
          </BoneCard>
          {isAdmin && <div className="pt-[14px]"><BoneCard pad="p-[18px]"><BoneField /></BoneCard></div>}
          {CARDS.map((card) => (
            <div key={card.title} className="pt-[14px]"><BoneCard>
              <Bone t={18} w="34%" strong />
              {card.rows.map((r, i) => (
                <span key={i} className="mt-[14px] flex gap-[10px]">
                  {r.map(([k, , , flex]) => <span key={k} className="block" style={{ flex }}><BoneField /></span>)}
                </span>
              ))}
            </BoneCard></div>
          ))}
        </Skeleton>
      </SoftScreen>
    );
  }

  return (
    <SoftScreen title={title} back={back} subtitle={line}>
      <SoftToast message={toast} onDone={() => setToast(null)} />
      {/* WHOSE ROW THIS IS is said by the title -- "Ändra {namn}s konto" --
          so the amber line that used to repeat it under the title is gone. */}
      {(error || note) && (
        <div className="flex flex-col gap-[10px] px-4 pb-[10px] pt-[2px]">
          {error && <SoftNotice tone="stop">{error}</SoftNotice>}
          {note && !error && <SoftNotice tone="live">{note}</SoftNotice>}
        </div>
      )}

      {/* WHO THIS IS, and the one control that changes the face. The role is a
          line of text rather than a tag: the pills came off every screen this
          redesign touched, and on a page about exactly one person a coloured
          chip repeating the word above it earns nothing. */}
      <div className="px-4 pt-[2px]">
        <Card radius={16} pad="p-[18px]">
          <div className="flex items-center gap-[14px]">
            <Avatar src={face} name={row.name} email={row.email} size={72} />
            <div className="min-w-0">
              <div className="truncate text-[22px] font-extrabold" style={{ letterSpacing: "-.7px" }}>
                {row.name ?? "Namn saknas"}
              </div>
              <div className="truncate text-[15px] font-medium" style={{ color: C.text2 }}>
                {row.email ?? "—"}
              </div>
              <div className="pt-[2px] text-[13px] font-bold uppercase"
                   style={{ letterSpacing: "1px", color: C.text2 }}>
                {ROLE_LABEL[row.role]}
                {!row.active && " · Pausad"}
              </div>
            </div>
          </div>

          <input
            ref={filePicker}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => {
              void pickedFace(e.target.files?.[0]);
              e.target.value = "";   // the same file twice must still fire
            }}
          />

          <div className="mt-4 flex gap-[10px]">
            <button
              type="button"
              onClick={() => filePicker.current?.click()}
              disabled={busy}
              className="press-scale flex h-12 flex-1 items-center justify-center rounded-full text-[15px] font-bold transition-transform duration-[110ms] hover:bg-[#e4e3df] active:scale-[.985] disabled:opacity-40"
              style={{ background: C.surface, border: `1px solid ${C.border}`, color: C.inkHover }}
            >
              {row.avatar_path ? "Byt bild" : "Lägg till bild"}
            </button>
            {row.avatar_path && (
              <button
                type="button"
                onClick={() => void clearFace()}
                disabled={busy}
                className="press-scale flex h-12 items-center justify-center rounded-full px-4 text-[15px] font-bold transition-transform duration-[110ms] hover:bg-[#e4e3df] active:scale-[.985] disabled:opacity-40"
                style={{ background: C.stopBg, color: C.stopInk }}
              >
                Ta bort bild
              </button>
            )}
          </div>

          {/* Editable for the admin only -- see the header. */}
          {isAdmin && (
            <div className="mt-[18px] flex flex-col gap-[14px]">
              <SoftField label="Namn">
                <SoftInput value={name} onChange={(e) => setName(e.target.value)} />
              </SoftField>
              <SoftField label="E-post" help="Det här är inloggningen.">
                <SoftInput
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </SoftField>
            </div>
          )}
        </Card>
      </div>

      {/* Roll. Its own card because changing what somebody may do is a
          different act from correcting their name, and Spara does not save
          it -- the selector writes on change. */}
      {isAdmin && (
        <div className="px-4 pt-[14px]">
          <Card radius={16} pad="p-[18px]">
            <SoftField label="Roll">
              <SoftSelect
                value={row.role}
                disabled={busy}
                onChange={(e) => void setRole(e.target.value as Role)}
              >
                <option value="arbetare">Arbetare</option>
                <option value="arbetsledare">Arbetsledare</option>
                <option value="admin">Admin</option>
              </SoftSelect>
            </SoftField>
            {roleError && (
              <div className="pt-[12px]" data-roll-fel>
                <SoftNotice tone="stop">{roleError}</SoftNotice>
              </div>
            )}
          </Card>
        </div>
      )}

      {CARDS.map((card) => (
        // data-card so a test can ask which card a field is in.
        <div key={card.title} data-card={card.title} className="px-4 pt-[14px]">
          <Card>
            <CardTitle>{card.title}</CardTitle>
            <div className="flex flex-col gap-[14px]">
              {card.title === "Utbetalning" && row.worker_id && (
                <div ref={pnrBox}>
                  <SoftField label="Personnummer (frivilligt)" help="Används av arbetsgivaren för lön, skatt och personalliggare.">
                    <SoftInput
                      inputMode="numeric" autoComplete="off" placeholder="ÅÅÅÅMMDD-XXXX"
                      value={pnr}
                      onChange={(e) => { setPnr(e.target.value.replace(/[^\d\-+ ]/g, "")); setPnrError(null); }}
                    />
                  </SoftField>
                  {pnrError && <div className="pt-[10px]"><SoftNotice tone="stop">{pnrError}</SoftNotice></div>}
                </div>
              )}
              {card.rows.map((r, i) => (
                <div key={i} className="flex gap-[10px]">
                  {r.map(([k, label, type, flex]) => (
                    <div key={k} style={{ flex }}>
                      <SoftField label={label}>
                        {/* "number" is a NUMBER PAD, not a stepper: nobody steps to
                            an account number. Digits, dashes and spaces only, and
                            what is typed is what is stored -- reformatting a bank
                            detail behind somebody's back is how a payout goes astray. */}
                        <SoftInput
                          type={type === "number" ? "text" : type}
                          inputMode={type === "tel" ? "tel" : type === "number" ? "numeric" : undefined}
                          autoComplete="off"
                          placeholder={k === "clearingnummer" ? "8327-9" : k === "kontonummer" ? "123 456 789-0" : undefined}
                          value={form[k] ?? ""}
                          onChange={(e) => set(k, type === "number" ? e.target.value.replace(/[^\d\- ]/g, "") : e.target.value)}
                        />
                      </SoftField>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </Card>
        </div>
      ))}

      {/* A yes/no is a switch (owner's brief, 2026-10-05), on a 60px row. */}
      <div className="px-4 pt-[14px]">
        <div
          className="flex h-[60px] w-full items-center justify-between rounded-[14px] px-[18px]"
          style={{ background: C.surface, boxShadow: SHADOW.group }}
        >
          <span className="text-[17px] font-bold" style={{ letterSpacing: "-.2px" }}>
            Har du företag?
          </span>
          <Switch
            label="Har du företag?"
            checked={form.har_foretag}
            onChange={(v) => setForm((f) => (f ? { ...f, har_foretag: v } : f))}
          />
        </div>
      </div>

      {/* Hidden until the toggle is on. Nine boxes that do not apply to most
          people are nine chances to give up on the form. */}
      {form.har_foretag && (
        <div className="px-4 pt-[14px]">
          <Card>
            <CardTitle>Företag</CardTitle>
            <div className="flex flex-col gap-[14px]">
              {COMPANY.map(([k, label, type]) => (
                <SoftField key={k} label={label}>
                  <SoftInput type={type} value={form[k] ?? ""} onChange={(e) => set(k, e.target.value)} />
                </SoftField>
              ))}
              <div className="flex h-[52px] w-full items-center justify-between">
                <span className="text-[16px] font-semibold">F-skatt</span>
                <Switch
                  label="F-skatt"
                  checked={form.f_skatt}
                  onChange={(v) => setForm((f) => (f ? { ...f, f_skatt: v } : f))}
                />
              </div>
            </div>
          </Card>
        </div>
      )}

      <div className="px-4 pt-6">
        <PrimaryButton onClick={save} disabled={busy}>
          {busy ? "Sparar…" : "Spara"}
        </PrimaryButton>
        {!isAdmin && (
          <p className="px-2 pt-3 text-center text-[15px] font-medium"
             style={{ color: C.text2, textWrap: "pretty" }}>
            Namn och e-post ändras av administratören.
          </p>
        )}
      </div>

      {row.worker_id && (isSelf || isAdmin) && (
        <div className="px-4 pt-[26px]">
          <SecondaryButton href={isAdmin ? `/timmar?person=${row.worker_id}` : "/timmar"}>
            {isSelf ? "Mina timmar" : "Timmar"}
          </SecondaryButton>
        </div>
      )}

      {/* On your own account only (App Store 5.1.1(v)). Somebody else's is
          deleted from Alla Konton. */}
      {isSelf && <RaderaMittKonto />}
      {isSelf && <PolicyLink />}

      {/* The person has objected to the statistics and told the operator. */}
      {counted !== null && !isSelf && (
        <div className="px-4 pt-[26px]">
          <div
            className="flex h-[60px] w-full items-center justify-between rounded-[14px] px-[18px]"
            style={{ background: C.surface, boxShadow: SHADOW.group }}
          >
            <span className="text-[17px] font-bold" style={{ letterSpacing: "-.2px" }}>Räknas i statistiken</span>
            <Switch label="Räknas i statistiken" checked={counted} disabled={busy} onChange={(v) => void count(v)} />
          </div>
        </div>
      )}

      {/* Pausing is the last thing on the screen and nowhere near Spara. It is
          not an edit to this person's details -- it takes every shift they have
          not started yet off them -- so it sits below everything else with its
          own explanation. Never for yourself: app.tg_last_admin_guard() would
          refuse the last admin anyway, and an owner who pauses themselves by
          reflex has locked themselves out of their own company. */}
      {isAdmin && !isSelf && (
        <div className="px-4 pt-[26px]">
          <SectionLabel>Tillgänglighet</SectionLabel>
          <Card radius={16} pad="p-[18px]">
            <p className="mb-[14px] text-[15px] font-medium"
               style={{ color: C.text2, textWrap: "pretty" }}>
              {row.active
                ? "Ett pausat konto kan inte logga in och får inga nya pass. Pass som inte har börjat frisläpps."
                : "Kontot är pausat. Aktiveras det igen måste kommande pass tilldelas på nytt."}
            </p>
            <button
              type="button"
              onClick={() => void setActive(!row.active)}
              disabled={busy}
              className="press-scale flex h-12 w-full items-center justify-center rounded-full text-[15px] font-bold transition-transform duration-[110ms] active:scale-[.985] disabled:opacity-40"
              style={row.active
                ? { background: C.stopBg, color: C.stopInk }
                : { background: C.surface, border: `1px solid ${C.border}`, color: C.inkHover }}
            >
              {row.active ? "Pausa kontot" : "Aktivera kontot"}
            </button>
          </Card>
        </div>
      )}
    </SoftScreen>
  );
}

