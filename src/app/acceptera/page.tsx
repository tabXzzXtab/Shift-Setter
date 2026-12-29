"use client";

import { useEffect, useState } from "react";
import { AuthGate } from "@/components/auth-gate";
import { C, SoftNotice, SoftScreen } from "@/components/soft";
import { BoneOffer, OfferStack, type Offer } from "@/components/offer-stack";
import { BoneLabel, Skeleton } from "@/components/skeleton";
import { getSupabase } from "@/lib/supabase/client";
import { fel } from "@/lib/fel";
import { tourSignal } from "@/lib/tour/signal";

const LINE = "Se till att du är ledig den dagen innan du accepterar.";

/**
 * Acceptera Pass -- Tier 3, on its own page.
 *
 * The same stack the landing page shows, from the same component: an offer
 * must not look like two different things depending on how it was reached.
 * This page exists because the landing page is a phone screen and a worker
 * with eight offers should be able to give them a screen of their own.
 *
 * First accepted wins and the slot closes instantly. Losing is normal here, so
 * the refusal is worded as a fact rather than an error: someone else was
 * quicker. The decision itself is the database's -- accept_offer takes the
 * pass row lock, and exactly one of two simultaneous accepts survives it.
 *
 * The my_offer view already applies the exclusion filter, so a shift on a date
 * this worker is already booked for never appears at all.
 */
function Acceptera() {
  const [offers, setOffers] = useState<Offer[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    void (async () => {
      const { data, error } = await getSupabase()
        .from("my_offer")
        .select("*")
        .order("work_date");
      if (!active) return;
      if (error) {
        setError(fel(error, "Kunde inte läsa dina erbjudna pass. Prata med din arbetsledare om det inte löser sig."));
        setOffers([]);
        return;
      }
      setOffers((data ?? []) as Offer[]);
    })();
    return () => { active = false; };
  }, [reload]);

  async function respond(passId: string, take: boolean) {
    setBusy(true);
    setError(null);
    setNote(null);

    const { error } = await getSupabase()
      .rpc(take ? "accept_offer" : "decline_offer", { p_pass: passId });

    if (error) {
      setNote(
        /full|not offered/i.test(error.message)
          ? "Någon annan hann först. Passet är taget."
          // Through fel(), never raw: a closed day once reached a worker as
          // the database's own English.
          : fel(error, take ? "Passet kunde inte tas. Försök igen." : "Svaret kunde inte sparas. Försök igen."),
      );
    } else if (take) {
      setNote("Passet är ditt.");
      tourSignal("offer-accepted");
    } else {
      setNote("Passet ligger kvar under Öppna Pass om du ändrar dig.");
    }

    setBusy(false);
    setReload((r) => r + 1);
  }

  if (offers === null) {
    return (
      <SoftScreen title="Välj ditt pass" back="/" subtitle={LINE}>
        <Skeleton className="px-4 pt-[2px]"><BoneLabel w={110} /><BoneOffer /></Skeleton>
      </SoftScreen>
    );
  }

  return (
    <SoftScreen
      title="Välj ditt pass"
      back="/"
      subtitle={LINE}
    >
      {(error || note) && (
        <div className="px-4 pb-[10px] pt-[2px]">
          {error && <SoftNotice tone="stop">{error}</SoftNotice>}
          {/* Losing is normal here, so it is worded and coloured as a fact
              rather than a fault: somebody else was quicker. */}
          {note && !error && <SoftNotice tone="quiet">{note}</SoftNotice>}
        </div>
      )}

      <div className="px-4 pt-[2px]">
        <div className="flex items-baseline justify-between px-1 pb-[10px]">
          <div className="text-[12px] font-bold uppercase" style={{ letterSpacing: "1px", color: C.text2 }}>
            Erbjudna pass
          </div>
          {offers.length > 1 && (
            <div className="text-[12px] font-bold" style={{ color: C.accentInk }}>
              {offers.length} till
            </div>
          )}
        </div>

        <OfferStack offers={offers} busy={busy} onRespond={respond} />
      </div>
    </SoftScreen>
  );
}

export default function Page() {
  return (
    <AuthGate>
      <Acceptera />
    </AuthGate>
  );
}

