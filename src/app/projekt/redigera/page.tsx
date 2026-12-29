"use client";

import { Suspense, useEffect, useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AuthGate } from "@/components/auth-gate";
import { ClockLoader } from "@/components/clock-loader";
import { useAccount } from "@/lib/account";
import { AddressField } from "@/components/address-field";
import {
  C, Card, DangerButton, PrimaryButton, SecondaryButton, SoftField, SoftInput,
  SoftDialog, SoftNotice, SoftScreen,
} from "@/components/soft";
import { Bone, BoneCard, BoneField, Skeleton } from "@/components/skeleton";
import { DateField } from "@/components/date-field";
import { CardTitle } from "@/components/card-title";
import { getSupabase } from "@/lib/supabase/client";
import { fel } from "@/lib/fel";
import { cameFromInside, flash } from "@/lib/flash";

/**
 * Redigera projekt -- the edit page Alla Projekt sends you to.
 *
 * WHY ?id= AND NOT /projekt/[id]/redigera
 *
 * There is no server. `output: "export"` writes a file per route at build
 * time, GitHub Pages has no rewrite layer, and a project id is a uuid minted
 * long after the build -- so /projekt/<uuid>/redigera/ could only resolve if
 * every id that will ever exist were known to `next build`. Next names this
 * outright: dynamic routes without generateStaticParams are unsupported under
 * a static export. The query string is the shape that works, and /dag?datum=
 * already established it here.
 *
 * WHAT THE DATABASE DOES, NOT THIS PAGE
 *
 * The admin check below picks which screen to draw. It protects nothing --
 * project_admin_write does that, and a leader who forces their way here gets a
 * form whose every write is refused. Same for the delete: the refusal lives in
 * public.delete_project(), and the confirmation step is a courtesy in front of
 * it rather than the thing holding the rule up.
 *
 * A WARNING, NOT A WALL (owner, 2026-10-06). Ta bort projekt used to refuse
 * while anybody was booked from today on. Now the popup asks
 * project_delete_impact() first and says how many passes and people the press
 * cancels; "Ta bort ändå" cancels each of them the way Ta bort pass does --
 * released, told -- and then removes the project. A shift running right now
 * still refuses, and the popup says so instead of offering the button.
 *
 * TWO CARDS, NOT ONE COLUMN. The handoff splits the seven fields into what the
 * project is and who is being billed, because those are read at different
 * times: the site address is checked against a van's satnav, the org nummer
 * against an invoice. The card titles are what make that split visible.
 */

type Project = {
  id: string;
  name: string;
  site_address: string;
  start_date: string;
  /** Optional since 20261001100000: Skapa ett projekt no longer asks for it. */
  services: string | null;
  bestallare_address: string;
  bestallare_bolag: string;
  bestallare_orgnr: string;
};

type FieldSpec = { key: keyof Omit<Project, "id">; label: string; help?: string };

/**
 * The labels are the ones /projekt/ny already uses, not the shorter ones the
 * handoff draws under its card titles. The two project forms write the same
 * seven columns, and a field a person fills in as "Beställarens bolag" on one
 * screen and "Bolag" on the other is two names for one thing.
 */
const PROJEKTET: FieldSpec[] = [
  { key: "name", label: "Projektnamn" },
  { key: "site_address", label: "Projektets adress", help: "Dit arbetaren åker." },
];

const PROJEKTET_PAIR: FieldSpec[] = [
  { key: "start_date", label: "Startdatum" },
  { key: "services", label: "Tjänster" },
];

const BESTALLAREN: FieldSpec[] = [
  { key: "bestallare_bolag", label: "Beställarens bolag" },
  { key: "bestallare_address", label: "Beställarens adress", help: "Kundens adress." },
  { key: "bestallare_orgnr", label: "Beställarens org nummer" },
];

/** The ground, the header and a line -- what stands while the form does not. */
function Plain({ children }: { children: React.ReactNode }) {
  return (
    <SoftScreen title="Ändra projektet" back="/projekt">
      <div className="px-4 pt-[2px]">{children}</div>
    </SoftScreen>
  );
}

function RedigeraProjekt({ id }: { id: string | null }) {
  const router = useRouter();
  const { account, loading: accountLoading } = useAccount();
  const isAdmin = account?.role === "admin";

  const [project, setProject] = useState<Project | null>(null);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState(false);
  /** What the press would cancel, read when the popup opens. */
  const [impact, setImpact] = useState<{ passes: number; people: number; running: boolean } | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Anyone who is not an admin goes to their own landing page. "/" is the
  // role-dispatched one, so a leader lands on the leader's home and a worker
  // on the worker's without this page needing to know which is which.
  useEffect(() => {
    if (!accountLoading && !isAdmin) router.replace("/");
  }, [accountLoading, isAdmin, router]);

  useEffect(() => {
    if (!id || !isAdmin) return;
    let active = true;

    void (async () => {
      // One literal, not a concatenation: supabase-js infers the row type by
      // parsing this string at compile time, and a joined expression it cannot
      // read comes back as GenericStringError instead of a project.
      const { data } = await getSupabase()
        .from("project")
        .select(
          "id, name, site_address, start_date, services, bestallare_address, bestallare_bolag, bestallare_orgnr",
        )
        .eq("id", id)
        .maybeSingle();

      if (!active) return;
      // No row is not necessarily "no such project": a deleted one is filtered
      // by the policy and reads exactly the same way from here. Both are dead
      // ends for this page, and it does not pretend to tell them apart.
      if (!data) setMissing(true);
      else setProject(data as Project);
    })();

    return () => {
      active = false;
    };
  }, [id, isAdmin]);

  async function onSave(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!project) return;
    setSaving(true);
    setError(null);

    const { error: uErr } = await getSupabase()
      .from("project")
      .update({
        name: project.name,
        site_address: project.site_address,
        start_date: project.start_date,
        // Empty is NULL, never blank: project_services_check refuses spaces.
        services: project.services?.trim() || null,
        bestallare_address: project.bestallare_address,
        bestallare_bolag: project.bestallare_bolag,
        bestallare_orgnr: project.bestallare_orgnr,
      })
      .eq("id", project.id);

    if (uErr) {
      setError(fel(uErr, "Ändringarna kunde inte sparas. Kontrollera fälten, eller kontakta administratören."));
      setSaving(false);
      return;
    }
    // SAVED IS DONE: back to where the edit was opened from, and the toast
    // shows there. On a direct link there is no such page, and the project's
    // own -- its passes -- is where to go.
    flash("Ändringarna är sparade.");
    if (cameFromInside()) router.back();
    else router.replace(`/pass?projekt=${project.id}`);
  }

  async function openConfirm() {
    if (!project) return;
    setError(null);
    setImpact(null);
    setConfirming(true);
    const { data, error: iErr } = await getSupabase().rpc("project_delete_impact", {
      p_project: project.id,
    });
    if (iErr || !data?.[0]) {
      setError(fel(iErr, "Det gick inte att se vad som påverkas. Försök igen."));
      setConfirming(false);
      return;
    }
    setImpact(data[0]);
  }

  async function onDelete() {
    if (!project) return;
    setDeleting(true);
    setError(null);

    const { error: dErr } = await getSupabase().rpc("delete_project", {
      p_project: project.id,
      p_cancel_future: true,
    });

    if (dErr) {
      setError(fel(dErr, "Projektet kunde inte tas bort. Kontakta administratören."));
      setConfirming(false);
      setDeleting(false);
      return;
    }
    router.push("/projekt");
  }

  if (accountLoading || !isAdmin) return <ClockLoader wait={!accountLoading} />;

  if (!id || missing) {
    return <Plain><SoftNotice tone="stop">Projektet finns inte.</SoftNotice></Plain>;
  }

  // The frame is there at once; the clock covers it only if the read is slow.
  if (!project) return <><Plain>{null}</Plain><ClockLoader wait /></>;

  /** One field, wired to the row. Every one on this screen is the same object. */
  const field = ({ key, label, help }: FieldSpec) => {
    if (key === "site_address" || key === "bestallare_address") {
      return (
        <AddressField
          name={key}
          label={label}
          help={help}
          required
          value={project[key] ?? ""}
          onChange={(v) => {
            setProject({ ...project, [key]: v });
          }}
        />
      );
    }
    if (key === "start_date") {
      return (
        <DateField
          label={label}
          help={help}
          value={project[key] ?? ""}
          onChange={(v) => setProject({ ...project, [key]: v })}
        />
      );
    }
    return (
      <SoftField key={key} label={label} help={help}>
        <SoftInput
          type="text"
          value={project[key] ?? ""}
          required={key !== "services"}
          autoComplete="off"
          onChange={(e) => {
            setProject({ ...project, [key]: e.target.value });
          }}
        />
      </SoftField>
    );
  };

  return (
    <SoftScreen
      title="Ändra projektet"
      back="/projekt"
      subtitle="Kontrollera beställarens uppgifter innan du sparar."
    >
      {error && (
        <div className="px-4 pb-[10px] pt-[2px]">
          <SoftNotice tone="stop">{error}</SoftNotice>
        </div>
      )}

      <form onSubmit={onSave}>
        <div className="px-4 pt-[2px]">
          <Card radius={16} pad="p-[18px]">
            <CardTitle>Projektet</CardTitle>
            {PROJEKTET.map((f) => (
              <div key={f.key} className="mb-[14px]">{field(f)}</div>
            ))}
            {/* Startdatum and Tjänster share a row: both are short, and a date
                on its own line reads as more of the form than it is. */}
            <div className="flex gap-[10px]">
              {PROJEKTET_PAIR.map((f) => (
                <div key={f.key} className="min-w-0 flex-1">{field(f)}</div>
              ))}
            </div>
          </Card>
        </div>

        <div className="px-4 pt-[14px]">
          <Card radius={16} pad="p-[18px]">
            <CardTitle mb={4}>Beställaren</CardTitle>
            <div className="mb-[14px] text-[14px] font-medium" style={{ color: C.text2 }}>
              Skrivs ut på arbetsdagboken.
            </div>
            {BESTALLAREN.map((f, i) => (
              <div key={f.key} className={i < BESTALLAREN.length - 1 ? "mb-[14px]" : undefined}>
                {field(f)}
              </div>
            ))}
          </Card>
        </div>

        <div className="px-4 pt-[22px]">
          <PrimaryButton type="submit" disabled={saving}>
            {saving ? "Sparar…" : "Spara ändringar"}
          </PrimaryButton>
        </div>
      </form>

      {/*
        Separated by 26px, last on the page, under Spara ändringar. A SOLID
        red fill (owner, 2026-11-25), replacing the handoff's quiet tint: this
        is the only control on the screen that destroys something, and it
        should read as dangerous at a glance rather than as a second save. The
        consequence stays spelled out beneath it.

        The confirmation step is not in the handoff, which draws the resting
        state only. It stays: deletion is irreversible and a single tap is not
        a decision.
      */}
      <div className="px-4 pt-[26px]">
        <DangerButton solid onClick={() => void openConfirm()}>Ta bort projekt</DangerButton>
        <p
          className="pt-[10px] text-center text-[14px] font-medium"
          style={{ color: C.text2 }}
        >
          Går inte att ångra.
        </p>
      </div>

      {confirming && impact && (
        <SoftDialog label="Ta bort projekt" onDismiss={deleting ? undefined : () => setConfirming(false)}>
          {impact.running ? (
            <>
              <h2 className="text-[19px] font-extrabold" style={{ letterSpacing: "-.5px" }}>
                Ett pass pågår just nu
              </h2>
              <p className="mb-[18px] mt-1 text-[15px] font-medium" style={{ color: C.text2 }}>
                Projektet kan tas bort när passet är slut eller stängt.
              </p>
              <SecondaryButton onClick={() => setConfirming(false)}>Stäng</SecondaryButton>
            </>
          ) : (
            <>
              <h2 className="text-[19px] font-extrabold" style={{ letterSpacing: "-.5px" }}>
                Ta bort {project.name}?
              </h2>
              {impact.passes > 0 ? (
                <p className="mb-[18px] mt-1 text-[15px] font-medium" style={{ color: C.text2 }}>
                  {impact.passes === 1 ? "1 pass" : `${impact.passes} pass`} framåt i tiden avbokas
                  {impact.people > 0 && (
                    <>
                      , och{" "}
                      <b style={{ color: C.stopInk }}>
                        {impact.people === 1 ? "1 person" : `${impact.people} personer`}
                      </b>{" "}
                      får ett meddelande om att passet är borttaget
                    </>
                  )}
                  . Det går inte att ångra.
                </p>
              ) : (
                <p className="mb-[18px] mt-1 text-[15px] font-medium" style={{ color: C.text2 }}>
                  Det går inte att ångra.
                </p>
              )}
              <div className="mb-[10px]">
                <DangerButton solid onClick={onDelete} disabled={deleting}>
                  {deleting ? "Tar bort…" : impact.people > 0 ? "Ta bort ändå" : "Ja, ta bort projektet"}
                </DangerButton>
              </div>
              <SecondaryButton onClick={() => setConfirming(false)} disabled={deleting}>
                Avbryt
              </SecondaryButton>
            </>
          )}
        </SoftDialog>
      )}
    </SoftScreen>
  );
}

/**
 * The id arrives as ?id=. useSearchParams needs a Suspense boundary in a
 * statically exported app -- the query string is not known when the page is
 * prerendered, only when a browser opens it.
 *
 * Shape-checked before use: the value goes into a where-clause, and PostgREST
 * answers anything that is not a uuid with a 400 rather than an empty result.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function RedigeraFromUrl() {
  const asked = useSearchParams().get("id");
  return <RedigeraProjekt id={asked && UUID.test(asked) ? asked : null} />;
}

export default function Page() {
  return (
    <AuthGate>
      <Suspense
        fallback={
          <Plain>
            <Skeleton>
              <BoneCard pad="p-[18px]">
                <Bone t={18} w="34%" strong />
                {PROJEKTET.map((f) => <span key={f.key} className="mt-[14px] block"><BoneField help={!!f.help} /></span>)}
                <span className="mt-[14px] grid grid-cols-2 gap-[10px]"><BoneField /><BoneField /></span>
              </BoneCard>
              <div className="pt-[14px]"><BoneCard pad="p-[18px]">
                <Bone t={18} w="40%" strong className="mb-1" />
                <Bone t={14} w="66%" />
                {BESTALLAREN.map((f) => <span key={f.key} className="mt-[14px] block"><BoneField help={!!f.help} /></span>)}
              </BoneCard></div>
            </Skeleton>
          </Plain>
        }
      >
        <RedigeraFromUrl />
      </Suspense>
    </AuthGate>
  );
}

