"use client";

import { useEffect, useState } from "react";
import { C, Card, SecondaryButton, SectionLabel, SoftDialog, SoftNotice } from "@/components/soft";
import { getSupabase } from "@/lib/supabase/client";
import { fel } from "@/lib/fel";
import { tapLight } from "@/lib/haptics";

/**
 * Radera mitt konto -- a REQUEST to the company's admins, from inside the app.
 *
 * App Store guideline 5.1.1(v) asks that a person can start deleting their
 * account in the app. An account here belongs to an employer and carries the
 * company's records, and removing one is an admin's act through
 * delete_account() -- which keeps history and protects the last admin. So
 * this files a request (public.request_account_deletion()) and every admin of
 * the person's company is told, in the feed and by push. The admin removes the
 * account from Alla Konton as for anybody else.
 *
 * On your own account: the button, a confirmation, and afterwards the date
 * you asked. On somebody else's, for an admin: a notice that they asked.
 */

function svDay(iso: string): string {
  return new Date(iso).toLocaleDateString("sv-SE", {
    timeZone: "Europe/Stockholm", day: "numeric", month: "long", year: "numeric",
  });
}

export function RaderaKonto({
  accountId, isSelf, isAdmin, name,
}: {
  accountId: string;
  isSelf: boolean;
  isAdmin: boolean;
  name: string | null;
}) {
  const [requestedAt, setRequestedAt] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  // The caller's own company has no other active admin: there is nobody to
  // send the request to. Read rather than remembered, so it is still said
  // after the screen is opened again.
  const [soleAdmin, setSoleAdmin] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!isSelf && !isAdmin) return;
    let live = true;
    void (async () => {
      // RLS: the person and their company's admins read it; anybody else
      // gets no row, which reads the same as "never asked".
      const { data } = await getSupabase()
        .from("account_deletion_request")
        .select("requested_at")
        .eq("account_id", accountId)
        .maybeSingle();
      if (!live) return;
      setRequestedAt(data?.requested_at ?? null);
      if (isSelf && isAdmin) {
        const { count } = await getSupabase()
          .from("account_directory")
          .select("id", { count: "exact", head: true })
          .eq("role", "admin").eq("active", true).neq("id", accountId);
        if (live) setSoleAdmin((count ?? 0) === 0);
      }
    })();
    return () => { live = false; };
  }, [accountId, isSelf, isAdmin, tick]);

  async function send() {
    tapLight();
    setBusy(true); setError(null);
    const { data, error: err } = await getSupabase().rpc("request_account_deletion");
    setBusy(false);
    if (err) {
      setError(fel(err, "Begäran kunde inte skickas. Försök igen."));
      return;
    }
    if (data === "no_admin") setSoleAdmin(true);
    setAsking(false);
    setTick((t) => t + 1);
  }

  if (!isSelf) {
    if (!isAdmin || !requestedAt) return null;
    return (
      <div className="px-4 pt-[26px]" data-deletion-requested>
        <SoftNotice tone="warn">
          {name ?? "Personen"} begärde den {svDay(requestedAt)} att kontot raderas.
          Ta bort kontot från Alla Konton.
        </SoftNotice>
      </div>
    );
  }

  return (
    <div className="px-4 pt-[26px]" data-radera-konto>
      <SectionLabel>Radera konto</SectionLabel>
      <Card radius={16} pad="p-[18px]">
        {requestedAt ? (
          <p className="text-[15px] font-medium" style={{ color: C.text2, textWrap: "pretty" }}>
            {soleAdmin
              ? "Du är företagets enda administratör, så ingen annan kan ta bort kontot. Lägg till en administratör under Alla Konton, eller kontakta UrKoll."
              : `Du begärde den ${svDay(requestedAt)} att kontot raderas. Företagets administratör har fått besked och tar bort det.`}
          </p>
        ) : (
          <>
            <p className="mb-[14px] text-[15px] font-medium" style={{ color: C.text2, textWrap: "pretty" }}>
              Begäran skickas till företagets administratör, som tar bort kontot.
              Timmar som redan har rapporterats finns kvar i företagets arbetsdagböcker.
            </p>
            <button
              type="button"
              onClick={() => setAsking(true)}
              disabled={busy}
              className="press-scale flex h-12 w-full items-center justify-center rounded-[10px] text-[15px] font-bold transition-transform duration-[110ms] active:scale-[.985] disabled:opacity-40"
              style={{ background: C.stopBg, color: C.stopInk }}
            >
              Radera mitt konto
            </button>
          </>
        )}
        {error && <div className="pt-3"><SoftNotice tone="stop">{error}</SoftNotice></div>}
      </Card>

      {asking && (
        <SoftDialog label="Radera mitt konto" onDismiss={busy ? undefined : () => setAsking(false)}>
          <div className="text-[20px] font-bold" style={{ letterSpacing: "-.4px" }}>
            Radera ditt konto?
          </div>
          <p className="mt-2 text-[15px] font-medium" style={{ color: C.text2, textWrap: "pretty" }}>
            Administratören får en begäran om att ta bort ditt konto. När det är
            borttaget kan du inte logga in längre.
          </p>
          <div className="mt-5 flex flex-col gap-[10px]">
            <button
              type="button"
              onClick={() => void send()}
              disabled={busy}
              data-confirm-deletion
              className="press-scale flex h-14 w-full items-center justify-center rounded-full text-[17px] font-bold transition-transform duration-[110ms] active:scale-[.985] disabled:opacity-40"
              style={{ background: C.stopBg, color: C.stopInk }}
            >
              {busy ? "Skickar…" : "Ja, skicka begäran"}
            </button>
            <SecondaryButton onClick={() => setAsking(false)} disabled={busy}>
              Avbryt
            </SecondaryButton>
          </div>
        </SoftDialog>
      )}
    </div>
  );
}
