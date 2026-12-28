"use client";

import { useEffect, useState } from "react";
import {
  C, DangerButton, SecondaryButton, SHADOW, SoftDialog, SoftNotice,
} from "@/components/soft";
import { getSupabase } from "@/lib/supabase/client";
import { ROLE_LABEL, type Role } from "@/lib/account";
import { fel } from "@/lib/fel";

type Borttaget = {
  id: string;
  worker_id: string | null;
  name: string;
  role: Role;
  deleted_at: string;
  personnummer: string | null;
  clearingnummer: string | null;
  kontonummer: string | null;
  bankgiro: string | null;
  foretagsnamn: string | null;
  organisationsnummer: string | null;
  momsreg: string | null;
  f_skatt: boolean | null;
  pay_details: boolean;
};

const PAY = [
  ["personnummer", "Personnummer"],
  ["clearingnummer", "Clearingnummer"],
  ["kontonummer", "Kontonummer"],
  ["bankgiro", "Bankgiro/Plusgiro"],
  ["foretagsnamn", "Företag"],
  ["organisationsnummer", "Organisationsnummer"],
  ["momsreg", "Momsregistreringsnummer"],
] as const;

/**
 * The accounts that are gone and whose work is not.
 *
 * What pay needs is kept until an admin says the pay has gone out: the app
 * does not know what has been paid, so nothing here works it out.
 */
export function BorttagnaKonton({ query, onCount }: { query: string; onCount: (n: number) => void }) {
  const [rows, setRows] = useState<Borttaget[]>([]);
  const [open, setOpen] = useState<Borttaget | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void (async () => {
      const { data, error: err } = await getSupabase()
        .from("removed_account").select("*").order("name");
      if (!live) return;
      if (err) setError(fel(err, "Kunde inte läsa de borttagna kontona. Ladda om sidan."));
      setRows((data ?? []) as Borttaget[]);
    })();
    return () => { live = false; };
  }, []);

  async function paid(k: Borttaget) {
    setBusy(true); setError(null);
    const { error: err } = await getSupabase().rpc("clear_pay_details", { p_account: k.id });
    setBusy(false);
    if (err) { setError(fel(err, "Uppgifterna kunde inte tas bort. Försök igen.")); return; }
    setRows((all) => all.map((r) => (r.id === k.id ? { ...r, pay_details: false } : r)));
    setOpen(null);
  }

  const q = query.trim().toLowerCase();
  const shown = rows.filter((r) => !q || r.name.toLowerCase().includes(q));
  const count = shown.length;
  useEffect(() => { onCount(count); }, [count, onCount]);
  if (count === 0 && !error) return null;

  return (
    <div className="px-4 pt-[14px]" data-borttagna>
      <div className="px-1 pb-[10px] text-[12px] font-bold uppercase"
           style={{ letterSpacing: "1px", color: C.text2 }}>
        Borttagna konton · {count}
      </div>
      {error && !open && <SoftNotice tone="stop">{error}</SoftNotice>}
      <div className="flex flex-col gap-[10px]">
        {shown.map((r) => (
          <div key={r.id} data-borttaget={r.id} className="rounded-[14px] px-[18px] py-[14px]"
               style={{ background: C.surface, boxShadow: SHADOW.group }}>
            <div className="truncate text-[17px] font-bold" style={{ letterSpacing: "-.2px" }}>{r.name}</div>
            <div className="text-[14px] font-medium" style={{ color: C.text2 }}>
              Borttaget konto · {ROLE_LABEL[r.role]}
            </div>
            <div className="flex flex-col gap-2 pt-3">
              {r.worker_id && <SecondaryButton href={`/timmar?person=${r.worker_id}`}>Timmar</SecondaryButton>}
              {r.pay_details && (
                <SecondaryButton onClick={() => { setError(null); setOpen(r); }}>Visa bankuppgifter</SecondaryButton>
              )}
            </div>
          </div>
        ))}
      </div>

      {open && (
        <SoftDialog label="Bankuppgifter" onDismiss={busy ? undefined : () => setOpen(null)}>
          <div className="text-[20px] font-bold" style={{ letterSpacing: "-.4px" }}>{open.name}</div>
          <dl className="mt-3 flex flex-col gap-2">
            {PAY.filter(([k]) => open[k]).map(([k, label]) => (
              <div key={k} className="flex items-baseline justify-between gap-3">
                <dt className="text-[14px] font-medium" style={{ color: C.text2 }}>{label}</dt>
                <dd className="text-right text-[16px] font-bold">{open[k]}</dd>
              </div>
            ))}
            {open.f_skatt && <div className="text-[15px] font-medium">Har F-skatt</div>}
          </dl>
          <p className="mt-3 text-[15px] font-medium" style={{ color: C.text2, textWrap: "pretty" }}>
            Uppgifterna finns kvar för lönen. Ta bort dem när allt är utbetalt. De går inte att få
            tillbaka. Timmarna finns kvar.
          </p>
          {error && <div className="pt-3"><SoftNotice tone="stop">{error}</SoftNotice></div>}
          <div className="mt-5 flex flex-col gap-[10px]">
            <DangerButton solid disabled={busy} onClick={() => void paid(open)}>
              {busy ? "Tar bort…" : "Lön utbetald, ta bort bankuppgifter"}
            </DangerButton>
            <SecondaryButton onClick={() => setOpen(null)} disabled={busy}>Stäng</SecondaryButton>
          </div>
        </SoftDialog>
      )}
    </div>
  );
}
