"use client";

import { useEffect, useState } from "react";
import {
  C, Card, DangerButton, SecondaryButton, SectionLabel, SoftDialog, SoftNotice,
} from "@/components/soft";
import { getSupabase } from "@/lib/supabase/client";
import { useAuth } from "@/lib/supabase/auth";
import { BILD_KVAR, deletePictures } from "@/lib/erase";
import { fel } from "@/lib/fel";
import { flash } from "@/lib/flash";
import { ROLE_LABEL, type Role } from "@/lib/account";

/**
 * Radera mitt konto (App Store 5.1.1(v)). It takes effect at once: the login
 * and the contact details go, and the work stays with the company under the
 * person's name.
 *
 *   Anybody whose company has another admin: one confirmation, and it is done.
 *   The other admins are told; nobody has to approve it.
 *
 *   The company's last admin picks who takes over, and that person is made
 *   admin and the account deleted in one act (invariant 11).
 *
 *   The last admin with nobody active left may go too, and the company is
 *   shut: nothing is erased, and only the operator opens it again.
 *
 * WHAT IT READS answers for the caller alone (public.my_account_deletion()),
 * and answers a paused account and one in an expired company too. Those two
 * screens draw this component for the same reason: they are the only thing
 * such a person can see.
 */

type Status = { last_admin: boolean; company: string; alone: boolean };
type Person = { id: string; name: string | null; role: Role };

/** Your own account. */
export function RaderaMittKonto() {
  const { session } = useAuth();
  const uid = session?.user.id;
  const [status, setStatus] = useState<Status | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [open, setOpen] = useState(false);
  const [heir, setHeir] = useState<Person | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unread, setUnread] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!uid) return;
    let live = true;
    void (async () => {
      const sb = getSupabase();
      const { data, error: err } = await sb.rpc("my_account_deletion");
      const row = (data?.[0] ?? null) as Status | null;
      const list = row?.last_admin ? await sb.rpc("handover_candidates") : null;
      if (!live) return;
      // What is on screen stays: a lost connection must not take the button,
      // or the message that explains it, away.
      const failed = err ?? list?.error ?? null;
      setUnread(failed ? fel(failed, "Kunde inte läsa kontot. Försök igen.") : null);
      if (failed) return;
      setStatus(row);
      setPeople((list?.data ?? []) as Person[]);
    })();
    return () => { live = false; };
  }, [uid, tick]);

  const close = () => { if (!busy) { setOpen(false); setError(null); setHeir(null); } };

  async function remove() {
    if (!uid || !status || (status.last_admin && !status.alone && !heir)) return;
    setBusy(true); setError(null);
    const sb = getSupabase();
    let { error: err } = await sb.rpc("may_delete_account", {
      p_account: uid, p_new_admin: heir?.id, p_close: status.alone,
    });
    if (!err) {
      if (!(await deletePictures(uid))) { setBusy(false); setError(BILD_KVAR); return; }
      ({ error: err } = heir
        ? await sb.rpc("hand_over_and_delete_me", { p_new_admin: heir.id })
        : await sb.rpc("delete_my_account", { p_close: status.alone }));
    }
    // The first try got through and only its answer was lost: it is done.
    if (err && !/no such account|already removed/.test(err.message)) {
      setBusy(false);
      setError(fel(err, "Kontot kunde inte raderas. Försök igen."));
      // Who is admin may have changed while the dialog was open.
      setHeir(null); setTick((t) => t + 1);
      return;
    }
    // The account is gone, and this device forgets the session with it.
    // AuthGate sends a signed-out visitor to /login.
    await sb.auth.signOut({ scope: "local" }).catch(() => {});
    flash("Ditt konto är raderat.");
  }

  if (!status && unread) {
    return (
      <div className="px-4 pt-[26px] text-left" data-radera-konto>
        <SectionLabel>Radera konto</SectionLabel>
        <SoftNotice tone="stop">{unread}</SoftNotice>
        <div className="pt-3">
          <SecondaryButton onClick={() => setTick((t) => t + 1)}>Försök igen</SecondaryButton>
        </div>
      </div>
    );
  }
  if (!status) return null;
  const { company, alone } = status;
  /** Has to pick who takes over. */
  const last = status.last_admin && !alone;
  const nobody = last && people.length === 0;

  return (
    <div className="px-4 pt-[26px] text-left" data-radera-konto>
      <SectionLabel>Radera konto</SectionLabel>
      <Card radius={16} pad="p-[18px]">
        <p className="text-[15px] font-medium" style={{ color: C.text2, textWrap: "pretty" }}>
          {alone
            ? "Du är den enda aktiva i företaget. När ditt konto raderas stängs företaget, och allt i det raderas inom 90 dagar."
            : last
            ? "Du är företagets enda administratör. Innan ditt konto raderas väljer du vem som tar över."
            : "Din inloggning och dina kontaktuppgifter tas bort direkt. Timmar och pass du har arbetat finns kvar hos företaget."}
        </p>
        <div className="mt-[14px]">
          <DangerButton onClick={() => setOpen(true)}>Radera mitt konto</DangerButton>
        </div>
      </Card>

      {open && (
        <SoftDialog label="Radera mitt konto" onDismiss={busy ? undefined : close}>
          <div className="text-[20px] font-bold" style={{ letterSpacing: "-.4px" }}>
            {last ? "Vem tar över?" : alone ? "Radera ditt konto och stäng företaget?" : "Radera ditt konto?"}
          </div>
          <div className="mt-2 text-[15px] font-medium" style={{ color: C.text2, textWrap: "pretty" }}>
            {nobody ? (
              <p>
                Det finns ingen annan aktiv person i {company} att lämna över till. Skapa ett konto
                åt någon först.
              </p>
            ) : (
              <>
                {alone && (
                  <p>
                    Ingen annan aktiv person finns i {company}, så företaget stängs när ditt konto
                    raderas. Ingen kan logga in, och allt i företaget raderas inom 90 dagar. Bara
                    UrKoll kan öppna det innan dess.
                  </p>
                )}
                {last && <p>Personen blir administratör för {company} när ditt konto raderas.</p>}
                {last && (
                  <div className="mt-3 flex flex-col gap-2" role="radiogroup" aria-label="Ny administratör">
                    {people.map((p) => {
                      const on = heir?.id === p.id;
                      return (
                        <button
                          key={p.id} type="button" role="radio" aria-checked={on} disabled={busy}
                          onClick={() => setHeir(p)}
                          className="press-scale flex min-h-[52px] w-full items-center justify-between gap-3 rounded-[14px] px-4 py-2 text-left"
                          style={{ color: C.ink, border: `${on ? 2 : 1}px solid ${on ? C.accent : C.border}`, background: C.surface }}
                        >
                          <span className="min-w-0 truncate text-[16px] font-bold">{p.name ?? "Utan namn"}</span>
                          <span className="shrink-0 text-[14px] font-medium" style={{ color: C.text2 }}>
                            {ROLE_LABEL[p.role]}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
                <p className={last || alone ? "mt-3" : ""}>
                  Du loggas ut direkt och kan aldrig logga in på kontot igen.
                </p>
                <p className="mt-3">
                  <strong style={{ color: C.ink }}>Det här tas bort:</strong> inloggning, e-post,
                  telefon, adress, profilbild, närmast anhörig, egna ärenden och notiser. Pass som
                  inte har börjat lämnas tillbaka.
                </p>
                <p className="mt-3">
                  <strong style={{ color: C.ink }}>Det här finns kvar hos företaget:</strong> timmar
                  och pass du har arbetat, med ditt namn, som underlag för lön och bokföring. Har du
                  arbetat finns också personnummer, bankuppgifter och uppgifter om eget företag kvar
                  {alone
                    ? " i det stängda företaget. Allt raderas inom 90 dagar."
                    : " tills administratören har markerat lönen som utbetald, dock högst i 12 månader."}
                </p>
              </>
            )}
          </div>

          {error && <div className="pt-3"><SoftNotice tone="stop">{error}</SoftNotice></div>}

          <div className="mt-5 flex flex-col gap-[10px]">
            {!nobody && (
              <DangerButton solid disabled={busy || (last && !heir)} onClick={() => void remove()}>
                {busy ? "Raderar…" : last ? "Lämna över och radera mig" : alone ? "Radera mig och stäng företaget" : "Ja, radera mitt konto"}
              </DangerButton>
            )}
            <SecondaryButton onClick={close} disabled={busy}>{nobody ? "Stäng" : "Avbryt"}</SecondaryButton>
          </div>
        </SoftDialog>
      )}
    </div>
  );
}
