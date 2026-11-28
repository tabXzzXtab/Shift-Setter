"use client";

import { useEffect, useRef, useState } from "react";
import { C, SHADOW, SoftField, SoftInput } from "@/components/soft";

type Suggestion = { display_name: string; place_id: string };

/** What Photon returns per feature (GeoJSON properties), the parts used here. */
type PhotonProps = {
  osm_type?: string; osm_id?: number; type?: string; name?: string;
  street?: string; housenumber?: string; postcode?: string; city?: string;
  town?: string; village?: string; locality?: string; countrycode?: string;
};

/** Sweden, as Photon's bbox wants it: minLon,minLat,maxLon,maxLat. */
const SWEDEN_BBOX = "10.5,55.0,24.2,69.1";

/**
 * The house number in what was typed ("Storgatan 12 Hörby" -> "12",
 * "Storgatan 12B" -> "12B"). Not a postcode: a five-digit run, or "242 30",
 * is skipped.
 */
export function typedHouseNumber(q: string): string | null {
  const cleaned = q.replace(/\b\d{3}\s?\d{2}\b/g, " ");
  const m = /(?:^|\s)(\d{1,4}\s?[A-Za-z]?)(?=[\s,]|$)/.exec(cleaned);
  return m ? m[1]!.replace(/\s+/g, "") : null;
}

/**
 * One suggestion's text: "street housenumber, postcode city", with the place's
 * own name first when it is not a street or an address (a school, a stop).
 * A street with no number in the map gets the number the user typed, so
 * picking it never loses the "12" (waterboard QA, 2026-11-28).
 */
export function suggestionLabel(p: PhotonProps, typedNumber: string | null): string {
  const isStreet = p.type === "street";
  const street = p.street ?? (isStreet ? p.name : undefined);
  const number = p.housenumber ?? (isStreet ? typedNumber ?? undefined : undefined);
  const town = p.city ?? p.town ?? p.village ?? p.locality;
  const place = !isStreet && p.name && p.name !== street ? p.name : undefined;
  const line1 = [street, number].filter(Boolean).join(" ");
  const line2 = [p.postcode, town].filter(Boolean).join(" ");
  return [place, line1, line2].filter(Boolean).join(", ");
}

/**
 * Address input with Photon autocomplete (photon.komoot.io), restricted to
 * Sweden by a bounding box and the result's country code.
 *
 * Photon, not Nominatim: Nominatim's usage policy forbids autocomplete, and
 * its street-level results dropped the house number when picked (QA
 * 2026-11-28). Photon has no Swedish language option -- it accepts default,
 * de, en and fr, and answers 400 to "sv" -- so lang is left out, and the
 * default gives the local (Swedish) names.
 *
 * Renders inside a SoftField. Falls back to free text when Photon is
 * unreachable or returns nothing: what was typed is always what is kept unless
 * a suggestion is tapped. The hidden <input name=...> carries the value for
 * form submission (same as SoftInput in the forms it replaces).
 */
export function AddressField({
  name, label, help, required, value, onChange,
}: {
  name: string;
  label: string;
  help?: string;
  required?: boolean;
  value: string;
  onChange: (v: string) => void;
}) {
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);
  const box = useRef<HTMLDivElement>(null);

  function fetchSuggestions(q: string) {
    if (debounce.current) clearTimeout(debounce.current);
    if (q.length < 3) { setSuggestions([]); setOpen(false); return; }

    debounce.current = setTimeout(async () => {
      setLoading(true);
      try {
        const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=5&bbox=${SWEDEN_BBOX}`;
        const res = await fetch(url);
        if (!res.ok) { setSuggestions([]); return; }
        const body = (await res.json()) as { features?: { properties?: PhotonProps }[] };
        const typed = typedHouseNumber(q);
        const seen = new Set<string>();
        const data: Suggestion[] = [];
        for (const f of body.features ?? []) {
          const p = f.properties ?? {};
          if (p.countrycode && p.countrycode !== "SE") continue;
          const label = suggestionLabel(p, typed);
          if (!label || seen.has(label)) continue;
          seen.add(label);
          data.push({ display_name: label, place_id: `${p.osm_type ?? ""}${p.osm_id ?? label}` });
        }
        setSuggestions(data);
        setOpen(data.length > 0);
      } catch {
        setSuggestions([]);
      } finally {
        setLoading(false);
      }
    }, 300);
  }

  useEffect(() => {
    if (!open) return;
    function away(e: PointerEvent) {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    }
    function esc(e: KeyboardEvent) { if (e.key === "Escape") setOpen(false); }
    document.addEventListener("pointerdown", away);
    window.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", away);
      window.removeEventListener("keydown", esc);
    };
  }, [open]);

  useEffect(() => {
    return () => { if (debounce.current) clearTimeout(debounce.current); };
  }, []);

  return (
    <div ref={box} className="relative">
      <SoftField label={label} help={help}>
        <span className="relative block">
          <SoftInput
            name={name}
            required={required}
            autoComplete="off"
            value={value}
            onChange={(e) => {
              const v = (e.target as HTMLInputElement).value;
              onChange(v);
              fetchSuggestions(v);
            }}
            onFocus={() => { if (suggestions.length > 0) setOpen(true); }}
          />
          {loading && (
            <span
              className="pointer-events-none absolute right-[14px] top-1/2 -translate-y-1/2 text-[13px]"
              style={{ color: C.text2 }}
            >
              …
            </span>
          )}
        </span>
      </SoftField>

      {open && suggestions.length > 0 && (
        <div
          className="absolute left-0 right-0 top-full z-30 mt-1 max-h-[240px] overflow-y-auto rounded-[14px] p-[6px]"
          style={{ background: C.surface, boxShadow: SHADOW.hero }}
        >
          {suggestions.map((s) => (
            <button
              key={s.place_id}
              type="button"
              onClick={() => {
                onChange(s.display_name);
                setOpen(false);
                setSuggestions([]);
              }}
              className="block w-full rounded-[10px] px-[12px] py-[10px] text-left text-[15px] font-medium hover:bg-[#f4f3f0]"
              style={{ color: C.ink }}
            >
              {s.display_name}
            </button>
          ))}
        </div>
      )}

      {open && suggestions.length === 0 && !loading && value.length >= 3 && (
        <div
          className="absolute left-0 right-0 top-full z-30 mt-1 rounded-[14px] px-[14px] py-[10px]"
          style={{ background: C.surface, boxShadow: SHADOW.hero, color: C.text2 }}
        >
          <span className="text-[14px]">Inga adresser hittades</span>
        </div>
      )}
    </div>
  );
}
