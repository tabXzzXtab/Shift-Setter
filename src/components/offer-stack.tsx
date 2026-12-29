"use client";

import { C, EmptyState, SHADOW } from "./soft";
import { Bone, BoneBox, BoneCard } from "./skeleton";
import { hhmm, longDayHeading } from "@/lib/dates";


export type Offer = {
  pass_id: string;
  work_date: string;
  start_time: string;
  end_time: string;
  planned_hours: number;
  project_name: string;
  site_address: string;
};

/** The slabs' own shadow -- softer than a card's, because they are not one. */
const SHADOW_SLAB = "0 6px 16px rgba(36,24,15,.06)";

/** The front card while the offers are on their way. */
export const BoneOffer = () => (
  <BoneCard radius={15} shadow={SHADOW.offer} pad="p-5">
    <Bone t={21} w="66%" strong />
    <Bone w="78%" className="mt-[2px]" />
    <BoneBox h={82} radius={10} className="mt-4" />
    <span className="mt-4 flex gap-[10px]"><BoneBox h={56} pill className="flex-[2]" /><BoneBox h={56} pill className="flex-1" /></span>
  </BoneCard>
);

/**
 * Acceptera Pass, as the handoff draws it.
 *
 * TWO SLABS AND A CARD. The front card is whole and is the only one that can
 * be answered; behind it sit exactly two white slabs, 24px tall, peeping out
 * 7px and 4px below at .55 and .8 opacity. Not a fanned deck -- a fan says
 * "shuffle me", and the only thing the cards behind need to say is "there are
 * more of these". They are aria-hidden: a 24px sliver cannot show a project
 * name, and reading out two cards nobody can act on would make the list longer
 * for the people it is hardest for.
 *
 * THE SLABS ARE DRAWN ONLY WHERE THERE IS IN FACT MORE THAN ONE. Handed a
 * single offer they would be saying "there are more of these" about nothing,
 * and the arbetare's startsida now hands them exactly one: that screen shows
 * the next shift and the next offer, one apiece, and Acceptera Pass is where a
 * queue is a queue. Where several do come through -- that page -- the slabs and
 * the count beside the section label are unchanged.
 *
 * ONE DEFINITION OF THE CARD, used by the arbetare's startsida and by Acceptera
 * Pass itself, so the same offer cannot look like two different things
 * depending on how it was reached. It was drawn on the startsida first, from
 * the handoff; it lives here now for the same reason SoftNastaPass moved.
 *
 * No map: an offer is decided on place, day and time, and the address says
 * where. The map is Nästa Pass's (nasta-pass-card.tsx), the shift you are
 * actually going to.
 */
export function OfferStack({
  offers,
  busy,
  onRespond,
  quiet = false,
}: {
  offers: Offer[];
  busy: boolean;
  onRespond: (passId: string, take: boolean) => void;
  /** Acceptera in the secondary weight. For a screen that already has its one
   *  primary -- the startsida while Stämpla In/Ut is showing -- so two accent
   *  buttons never ask for the same thumb at once. */
  quiet?: boolean;
}) {
  const front = offers[0];
  if (!front) return <EmptyState>Inga pass erbjuds just nu.</EmptyState>;

  return (
    <div className="relative">
      {/* The stack illusion: two slabs behind the card, nothing more -- and
          nothing at all behind a card that is the only one there is. */}
      {offers.length > 1 && (
        <>
          <div
            data-stack-slab="deep"
            className="absolute bottom-[-7px] left-[14px] right-[14px] h-6 rounded-[14px] opacity-55"
            style={{ background: C.surface, boxShadow: SHADOW_SLAB }}
            aria-hidden
          />
          <div
            data-stack-slab="near"
            className="absolute bottom-[-4px] left-[7px] right-[7px] h-6 rounded-[14px] opacity-80"
            style={{ background: C.surface, boxShadow: SHADOW_SLAB }}
            aria-hidden
          />
        </>
      )}

      <div
        data-offer-card="front"
        className="relative overflow-hidden rounded-[15px]"
        style={{ background: C.surface, boxShadow: SHADOW.offer }}
      >
        {/* NO MAP on an offer (owner, 2026-10-05). Deciding whether to take a
            pass needs the place, the day and the time -- the address says
            where; the map belongs to Nästa pass, the shift you are going to. */}
        <div className="px-5 pb-5 pt-5">
          {/* Under the name, not beside it: two columns broke both over three lines. */}
          <div className="mb-4">
            <div className="text-[21px] font-bold" style={{ letterSpacing: "-.5px" }}>
              {front.project_name}
            </div>
            <div className="mt-[2px] text-[15px] font-medium" style={{ color: C.text2, textWrap: "pretty" }}>
              {front.site_address}
            </div>
          </div>

          <div
            className="mb-4 flex items-baseline justify-between gap-3 rounded-[10px] px-4 py-[14px]"
            style={{ background: C.panel2 }}
          >
            <div>
              <div
                className="mb-[3px] text-[12px] font-bold uppercase"
                style={{ letterSpacing: ".9px", color: C.text2 }}
              >
                {longDayHeading(front.work_date)}
              </div>
              <div className="text-[20px] font-extrabold" style={{ letterSpacing: "-.5px" }}>
                {hhmm(front.start_time)}–{hhmm(front.end_time)}
              </div>
            </div>
            {/*
              Typed by a human and never derived from the span -- invariant 1,
              and the handoff says the same thing in its own words.
            */}
            <div className="whitespace-nowrap text-[15px] font-bold" style={{ color: C.accentInk }}>
              {String(front.planned_hours).replace(".", ",")} h
            </div>
          </div>

          {/* Acceptera left and twice the width, Neka right. Both as tall,
              because a smaller Neka would be a thumb pressed the wrong way. */}
          <div className="flex gap-[10px]">
            <button
              type="button"
              onClick={() => onRespond(front.pass_id, true)}
              disabled={busy}
              className={`press-scale h-14 flex-[2] rounded-full text-[17px] font-bold transition-transform duration-[120ms] active:scale-[.985] disabled:opacity-60 ${
                quiet ? "hover:bg-[#e4e3df]" : "hover:bg-[#3a2a20]"
              }`}
              style={{
                letterSpacing: "-.2px",
                background: quiet ? C.panel2 : C.accent,
                color: quiet ? C.inkHover : C.onAccent,
              }}
            >
              Acceptera
            </button>
            <button
              type="button"
              onClick={() => onRespond(front.pass_id, false)}
              disabled={busy}
              className="press-scale h-14 flex-1 rounded-full text-[17px] font-bold transition-transform duration-[120ms] hover:bg-[#e4e3df] active:scale-[.985] disabled:opacity-60"
              style={{ letterSpacing: "-.2px", background: C.surface, border: `1px solid ${C.border}`, color: C.inkHover }}
            >
              Neka
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

