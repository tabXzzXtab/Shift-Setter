import type { ReactNode } from "react";
import { Card, C, SoftScreen } from "@/components/soft";
import { CardTitle } from "@/components/card-title";
import { INTEGRITETSPOLICY } from "@/lib/integritetspolicy";

/**
 * Open to everybody, signed in or not: Apple reads it from App Store Connect,
 * and somebody whose company is shut still has a right to it (Utgangen).
 */

/** The text's own **bold**, and nothing else of Markdown. */
const words = (s: string): ReactNode[] =>
  s.split("**").map((part, i) => (i % 2 ? <strong key={i} style={{ color: C.ink }}>{part}</strong> : part));

const [head, ...rest] = INTEGRITETSPOLICY.split("\n## ");
const updated = head!.split("\n").filter(Boolean).at(-1)!;
const sections = rest.map((s) => {
  const [title, ...lines] = s.split("\n").filter(Boolean);
  return { title: title!, points: lines.map((l) => l.replace(/^- /, "")) };
});

export const metadata = { title: "Integritetspolicy – UrKoll" };

export default function Page() {
  return (
    <SoftScreen title="Integritetspolicy" back="/" subtitle={updated}>
      <div className="flex flex-col gap-[14px] px-4 pt-[2px]">
        {sections.map((s) => (
          <Card key={s.title}>
            <CardTitle>{s.title}</CardTitle>
            <ul className="flex flex-col gap-[12px] text-[16px] font-medium leading-[1.45]" style={{ color: C.text2 }}>
              {s.points.map((p) => <li key={p}>{words(p)}</li>)}
            </ul>
          </Card>
        ))}
      </div>
    </SoftScreen>
  );
}
