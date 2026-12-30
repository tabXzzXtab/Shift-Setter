"use client";

import { useEffect, useState } from "react";
import { stockholmToday, svDate } from "@/lib/dates";
import { DateField } from "@/components/date-field";
import { useRouter } from "next/navigation";
import { AuthGate } from "@/components/auth-gate";
import {
  C, Card, EmptyState, PasswordInput, PrimaryButton, SecondaryButton, SectionLabel, SoftDialog, SoftField,
  SoftInput, SoftNotice, SoftScreen, SoftSelect, Tag,
} from "@/components/soft";
import { Bone, BoneBox, BoneCard, BoneLabel, Pulse, repeat, Skeleton } from "@/components/skeleton";
import { ACTING_ROLE_KEY, HOME_FOR, type ActingRole } from "@/components/agerar-banner";
import { getSupabase } from "@/lib/supabase/client";
import { clearCache } from "@/lib/cache";
import { useAccount } from "@/lib/account";
import { fel } from "@/lib/fel";

type Tenant = {
  id: string;
  name: string;
  org_nr: string;
  account_type: "demo" | "sold" | "gift" | "owner";
  expires_at: string | null;
  closed_at: string | null;
};

/** As app.company_erased_at(): the night the company and everything in it is deleted. */
const DAY = 86_400_000;
function erasedAt(t: Tenant): string | null {
  const ends = [t.expires_at, t.closed_at].filter((d) => d !== null).map((d) => Date.parse(d));
  return t.account_type === "owner" || !ends.length ? null : new Date(Math.min(...ends) + 89 * DAY).toISOString();
}

const TYPE_WORD: Record<Tenant["account_type"], string> = {
  owner: "Operatör",
  sold: "Kund",
  demo: "Demo",
  gift: "Gåva",
};

const ROLES: { value: ActingRole; label: string }[] = [
  { value: "admin", label: "Admin" },
  { value: "arbetsledare", label: "Arbetsledare" },
  { value: "arbetare", label: "Arbetare" },
];

/** The companies while they are fetched. */
const BoneTenants = () => (
  <>
    <BoneLabel w={88} />
    <div className="flex flex-col gap-[10px]">
      {repeat(4, (
        <BoneCard radius={14} pad="px-4 py-[14px]">
          <span className="flex justify-between"><Bone t={17} w={160} strong /><Bone t={13} w={60} /></span>
          <Bone t={14} w={96} className="mt-[2px]" />
          <span className="flex items-center gap-[10px] pt-[12px]"><BoneBox className="flex-1" /><BoneBox h={56} w={82} pill /></span>
        </BoneCard>
      ))}
    </div>
  </>
);

/**
 * The operator's screen -- every tenancy, and the way into one.
 *
 * NOT A ROLE CHECK DRESSED AS A PAGE. What stops somebody else reading this is
 * public.tenant's policy: it returns the caller's own tenancy and nothing more
 * unless app.is_super_admin() says otherwise. A client's admin who types this
 * address gets their own company and a list of one -- so the refusal below is
 * a courtesy that explains, not the boundary. The boundary is in the database,
 * as everything here is.
 *
 * ENTERING IS A DATABASE ACT. enter_tenant() writes a row that
 * app.current_tenant_id() reads, so from the next request onwards every policy
 * narrows the operator to that tenancy -- including out of Korperation's own
 * rows. That is why the banner's Lämna button lives in the root layout rather
 * than only here: once inside, this page is one of the things scoped away.
 *
 * THE ROLE IS NOT A DEMOTION and the banner's comment says so at length. It
 * chooses which home screen to open. A super admin who picks "Arbetare" is
 * still an admin to the database.
 */
function SuperScreen() {
  const { account, loading } = useAccount();
  const router = useRouter();
  const [isSuper, setIsSuper] = useState<boolean | null>(null);
  const [tenants, setTenants] = useState<Tenant[] | null>(null);
  const [role, setRole] = useState<Record<string, ActingRole>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState<Tenant | null>(null);
  const [ending, setEnding] = useState<Tenant | null>(null);
  /** The nightly deletion has stopped, or failed on something. */
  const [night, setNight] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  // super_admin is not on account_directory, so it is read from the row the
  // caller owns -- which M2a's account policy keeps readable whatever tenancy
  // they are standing in.
  useEffect(() => {
    if (!account) return;
    let live = true;
    void (async () => {
      const { data } = await getSupabase()
        .from("account").select("super_admin").eq("id", account.id).maybeSingle();
      if (live) setIsSuper(Boolean(data?.super_admin));
    })();
    return () => { live = false; };
  }, [account]);

  useEffect(() => {
    if (isSuper !== true) return;
    let live = true;
    void (async () => {
      const { data, error } = await getSupabase()
        .from("tenant")
        .select("id, name, org_nr, account_type, expires_at, closed_at")
        .order("account_type")
        .order("name");
      if (!live) return;
      if (error) { setError(fel(error, "Kunde inte läsa företagen. Ladda om sidan.")); setTenants([]); return; }
      setTenants((data ?? []) as Tenant[]);

      const { data: s } = await getSupabase().rpc("retention_status");
      const row = s?.[0];
      if (!live || !row) return;
      if (row.last_error) setNight(`Nattens radering misslyckades: ${row.last_error}`);
      else if (row.last_run && Date.now() - Date.parse(row.last_run) > 2 * DAY)
        setNight(`Den automatiska raderingen har inte körts sedan ${svDate(row.last_run)}.`);
    })();
    return () => { live = false; };
  }, [isSuper, tick]);

  async function enter(t: Tenant) {
    setBusy(t.id); setError(null);
    const chosen = role[t.id] ?? "admin";
    const { error } = await getSupabase().rpc("enter_tenant", { p_tenant: t.id });
    if (error) {
      setError(fel(error, "Kunde inte gå in i företaget."));
      setBusy(null);
      return;
    }
    clearCache();
    try { window.sessionStorage.setItem(ACTING_ROLE_KEY, chosen); } catch { /* private mode */ }
    router.push(HOME_FOR[chosen]);
    router.refresh();
  }

  if (loading || isSuper === null) {
    return (
      <SoftScreen title="Välj ett företag" back="/">
        <Skeleton className="px-4 pt-[14px]">
          <Pulse><BoneBox h={56} pill strong className="mb-[14px]" /></Pulse>
          <BoneTenants />
        </Skeleton>
      </SoftScreen>
    );
  }

  if (!isSuper) {
    return (
      <SoftScreen title="Välj ett företag" back="/">
        <div className="px-4 pt-[2px]">
          <SoftNotice tone="quiet">
            Den här sidan är för dem som driver UrKoll. Ditt konto hör till ett
            företag och ser bara det.
          </SoftNotice>
        </div>
      </SoftScreen>
    );
  }

  return (
    <SoftScreen
      title="Välj ett företag"
      back="/"
    >
      {error && <div className="px-4 pt-[10px]"><SoftNotice tone="stop">{error}</SoftNotice></div>}

      {night && <div className="px-4 pt-[10px]"><SoftNotice tone="stop">{night}</SoftNotice></div>}

      <div className="px-4 pt-[14px]">
        <SecondaryButton href="/super/analytics">Analys</SecondaryButton>
      </div>

      {tenants === null && <Skeleton className="px-4 pt-[14px]"><BoneTenants /></Skeleton>}
      {tenants !== null && tenants.length === 0 && (
        <div className="px-4 pt-[22px]"><EmptyState>Inga företag ännu.</EmptyState></div>
      )}

      {tenants !== null && tenants.length > 0 && (
        <div className="px-4 pt-[14px]">
          <SectionLabel>{tenants.length} företag</SectionLabel>
          <div className="flex flex-col gap-[10px]">
            {tenants.map((t) => (
              <Card key={t.id} radius={14} pad="px-4 py-[14px]">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div
                      data-tenant={t.name}
                      className="truncate text-[17px] font-extrabold"
                      style={{ letterSpacing: "-.3px" }}
                    >
                      {t.name}
                    </div>
                    <div className="pt-[2px] text-[14px] font-medium" style={{ color: C.text2 }}>
                      {t.org_nr}
                    </div>
                  </div>
                  <Tag tone={t.account_type === "owner" ? "live" : "quiet"}>
                    {TYPE_WORD[t.account_type]}
                  </Tag>
                </div>

                {/* A demo that has run out is the one thing about a tenancy
                    worth saying on a list rather than on its own screen. */}
                {t.closed_at && (
                  <div data-stangt={t.name} className="pt-[10px]">
                    <div className="pb-[10px] text-[14px] font-semibold" style={{ color: C.text2 }}>
                      Stängt {svDate(t.closed_at)}. Den sista administratören raderade sitt konto.
                    </div>
                    <SecondaryButton onClick={() => setOpening(t)}>Öppna igen</SecondaryButton>
                  </div>
                )}
                {t.expires_at && (
                  <div className="pt-[6px] text-[13px] font-semibold" style={{ color: C.text2 }}>
                    Går ut {svDate(t.expires_at)}
                  </div>
                )}
                {erasedAt(t) && (
                  <div data-raderas={t.name} className="pt-[2px] text-[13px] font-semibold" style={{ color: C.stopInk }}>
                    Allt i företaget raderas {svDate(erasedAt(t)!)}
                  </div>
                )}
                {t.account_type !== "owner" && (
                  <button
                    type="button"
                    onClick={() => setEnding(t)}
                    className="flex min-h-[44px] items-center text-[15px] font-bold"
                    style={{ color: C.accentInk }}
                  >
                    {t.expires_at ? "Ändra slutdatum" : "Sätt slutdatum"}
                  </button>
                )}

                <div className="flex items-center gap-[10px] pt-[12px]">
                  <div className="min-w-0 flex-1">
                    <SoftSelect
                      aria-label={`Roll i ${t.name}`}
                      value={role[t.id] ?? "admin"}
                      onChange={(e) =>
                        setRole((p) => ({ ...p, [t.id]: e.target.value as ActingRole }))}
                    >
                      {ROLES.map((r) => (
                        <option key={r.value} value={r.value}>{r.label}</option>
                      ))}
                    </SoftSelect>
                  </div>
                  <button
                    type="button"
                    data-enter={t.name}
                    onClick={() => void enter(t)}
                    disabled={busy !== null}
                    className="press-scale h-14 shrink-0 rounded-full px-[18px] text-[17px] font-bold transition-transform duration-[110ms] active:scale-[.985]"
                    style={{
                      background: busy === t.id ? C.panel2 : C.accent,
                      color: busy === t.id ? C.text2 : C.onAccent,
                    }}
                  >
                    {busy === t.id ? "Går in…" : "Gå in"}
                  </button>
                </div>
              </Card>
            ))}
          </div>
        </div>
      )}

      {opening && (
        <OppnaIgen
          tenant={opening}
          onClose={() => setOpening(null)}
          onDone={() => { setOpening(null); setTick((n) => n + 1); }}
        />
      )}
      {ending && (
        <Slutdatum
          tenant={ending}
          onClose={() => setEnding(null)}
          onDone={() => { setEnding(null); setTick((n) => n + 1); }}
        />
      )}
    </SoftScreen>
  );
}

/** The agreement's last day. What follows from it is said before it is pressed. */
function Slutdatum({ tenant, onClose, onDone }: { tenant: Tenant; onClose: () => void; onDone: () => void }) {
  const [day, setDay] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(day) && day >= stockholmToday();

  async function save() {
    setBusy(true); setError(null);
    const { error: err } = await getSupabase().rpc("set_company_end", { p_tenant: tenant.id, p_last_day: day });
    setBusy(false);
    if (err) setError(fel(err, "Slutdatumet kunde inte sparas. Försök igen."));
    else onDone();
  }

  return (
    <SoftDialog label="Slutdatum" onDismiss={busy ? undefined : onClose}>
      <div className="text-[20px] font-bold" style={{ letterSpacing: "-.4px" }}>När slutar {tenant.name}?</div>
      <p className="mt-2 pb-4 text-[15px] font-medium" style={{ color: C.text2 }}>
        Företaget stängs efter den sista dagen. Alla konton, pass och timmar raderas automatiskt
        inom 90 dagar och går inte att få tillbaka.
      </p>
      <DateField label="Sista dag" value={day} onChange={setDay} />
      {error && <div className="pt-3"><SoftNotice tone="stop">{error}</SoftNotice></div>}
      <div className="mt-5 flex flex-col gap-[10px]">
        <PrimaryButton onClick={() => void save()} disabled={busy || !valid}>
          {busy ? "Sparar…" : "Spara slutdatum"}
        </PrimaryButton>
        <SecondaryButton onClick={onClose} disabled={busy}>Avbryt</SecondaryButton>
      </div>
    </SoftDialog>
  );
}

/**
 * Opening a shut company, with its new admin in the same act
 * (public.reopen_tenant()): it is never open with nobody in charge.
 */
function OppnaIgen({ tenant, onClose, onDone }: { tenant: Tenant; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function open(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    const { error: err } = await getSupabase().rpc("reopen_tenant", {
      p_tenant: tenant.id, p_name: name, p_email: email, p_password: password,
    });
    setBusy(false);
    if (err) setError(fel(err, "Företaget kunde inte öppnas. Försök igen."));
    else onDone();
  }

  return (
    <SoftDialog label="Öppna företaget igen" onDismiss={busy ? undefined : onClose}>
      <form onSubmit={(e) => void open(e)}>
        <div className="text-[20px] font-bold" style={{ letterSpacing: "-.4px" }}>Öppna {tenant.name} igen?</div>
        <p className="mt-2 pb-4 text-[15px] font-medium" style={{ color: C.text2 }}>
          Företaget behöver en ny administratör. Allt arbete finns kvar.
        </p>
        <div className="flex flex-col gap-[14px]">
          <SoftField label="Namn" htmlFor="ny-namn">
            <SoftInput id="ny-namn" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
          </SoftField>
          <SoftField label="E-post" htmlFor="ny-epost">
            <SoftInput id="ny-epost" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" />
          </SoftField>
          <SoftField label="Lösenord" help="Minst åtta tecken." htmlFor="ny-losen">
            <PasswordInput id="ny-losen" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
          </SoftField>
        </div>
        {error && <div className="pt-3"><SoftNotice tone="stop">{error}</SoftNotice></div>}
        <div className="mt-5 flex flex-col gap-[10px]">
          <PrimaryButton type="submit" disabled={busy || !name.trim() || !email.trim() || password.length < 8}>
            {busy ? "Öppnar…" : "Öppna företaget"}
          </PrimaryButton>
          <SecondaryButton onClick={onClose} disabled={busy}>Avbryt</SecondaryButton>
        </div>
      </form>
    </SoftDialog>
  );
}

export default function Page() {
  return (
    <AuthGate>
      <SuperScreen />
    </AuthGate>
  );
}

