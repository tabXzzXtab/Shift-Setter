"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { Card, C, SoftScreen } from "./soft";
import { CardTitle } from "./card-title";

const link = "inline-flex min-h-[44px] items-center text-[16px] font-bold no-underline";

function Topic({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card>
      <CardTitle mb={4}>{title}</CardTitle>
      <div className="text-[16px] font-medium leading-[1.45]" style={{ color: C.text2 }}>{children}</div>
    </Card>
  );
}

/** What /support shows. A client file, because the colours in `C` are only readable in one. */
export function Support() {
  return (
    <SoftScreen title="Support" back="/" subtitle="Hjälp med UrKoll">
      <div className="flex flex-col gap-[14px] px-4 pt-[2px]">
        <Topic title="Kontakta oss">
          <p>Mejla oss om något inte fungerar eller om du har en fråga.</p>
          <a href="mailto:info@korpera.se" className={link} style={{ color: C.accentInk }}>info@korpera.se</a>
        </Topic>
        <Topic title="Glömt lösenordet">
          <p>Välj ett nytt med din e-postadress.</p>
          <Link href="/glomt-losenord" className={link} style={{ color: C.accentInk }}>Nytt lösenord</Link>
        </Topic>
        <Topic title="Inget konto">
          <p>Din arbetsgivare skapar kontot åt dig.</p>
        </Topic>
        <Topic title="Fel pass eller timmar">
          <p>Kontakta din arbetsledare eller administratör, som kan rätta det.</p>
        </Topic>
        <Topic title="Radera ditt konto">
          <p>Öppna din profil, tryck på Radera mitt konto längst ned och bekräfta.</p>
          <Link href="/integritetspolicy" className={link} style={{ color: C.accentInk }}>Integritetspolicy</Link>
        </Topic>
        <p className="px-1 text-[15px] font-medium leading-[1.45]" style={{ color: C.text2 }}>
          UrKoll tillhandahålls av Korpera AB, Backavägen 5, 214 32 Malmö.
        </p>
      </div>
    </SoftScreen>
  );
}
