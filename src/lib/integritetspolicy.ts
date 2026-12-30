/**
 * Integritetspolicyn, word for word as it is published at /integritetspolicy.
 *
 * What it says is deleted is deleted by app.retention_run() (20261230120000).
 * Change one and the other has to follow, and "Senast uppdaterad" with them.
 */
export const INTEGRITETSPOLICY = `# Integritetspolicy för UrKoll

Senast uppdaterad: 30 december 2026

## Vilka vi är

- **Företag:** UrKoll tillhandahålls av Korpera AB, org.nr 559588-0039.
- **Adress:** Backavägen 5, 214 32 Malmö.
- **Kontakt:** Skriv till info@korpera.se om du har frågor om dina personuppgifter.

## Vem som ansvarar för dina uppgifter

- **Din arbetsgivare:** Företaget du arbetar för är personuppgiftsansvarigt och bestämmer varför och hur dina uppgifter används i UrKoll.
- **Korpera AB:** Vi är personuppgiftsbiträde och behandlar uppgifterna åt din arbetsgivare.
- **Vårt eget ansvar:** Vi är själva ansvariga för kontakten med våra kunder och för statistiken om hur appen används.

## Uppgifter vi behandlar

- **Konto:** Vi behandlar namn, e-post, roll och lösenord, och lösenordet sparas så att ingen kan läsa det.
- **Profil:** Du kan lägga till telefon, adress, profilbild och namn och telefon till närmast anhörig.
- **Lön:** Du kan lägga till personnummer, clearingnummer och kontonummer.
- **Eget företag:** Har du ett företag kan du lägga till firmanamn, organisationsnummer, bankgiro, adress, momsnummer och F-skatt.
- **Arbete:** Vi behandlar pass, projekt, stämplingar, raster, timmar, förseningar, vilka dagar du kan arbeta och texten i arbetsdagboken.
- **Egna ärenden:** Vi sparar titel, beskrivning, tid och vilka du delar ärendet med.
- **Notiser:** Vi sparar notiserna i appen och en kod för din telefon om du tillåter notiser.
- **Inloggning:** Vi sparar tid, IP-adress och typ av enhet när du loggar in.
- **Statistik:** Vi sparar vilka sidor som öppnas, hur länge och var på skärmen någon trycker, tillsammans med roll och företag men utan namn, och i iPhone-appen sparas ingen statistik.
- **Kunder och beställare:** Vi sparar företagsuppgifter, kontaktperson, telefon och e-post för faktura, samt beställarens namn, adress och organisationsnummer.

## Var uppgifterna kommer ifrån

- **Från arbetsgivaren:** Din arbetsgivare skapar kontot och lägger in namn, e-post, roll och pass.
- **Från dig:** Du fyller i din profil, stämplar in och ut och väljer vilka dagar du kan arbeta.
- **Från appen:** Inloggningsuppgifter och statistik skapas när appen används.
- **Närmast anhörig:** Berätta för personen att du har lagt in namnet och telefonnumret.

## Det här gör vi inte

- **Position:** Appen hämtar och sparar inte din position.
- **Försäljning och reklam:** Vi säljer inga uppgifter och visar ingen reklam.
- **Spårning:** Vi följer dig inte i andra appar eller på andra webbplatser.

## Varför vi behandlar uppgifterna

- **Arbete och lön:** Uppgifterna används för att planera pass, registrera tid och ta fram löneunderlag och arbetsdagbok.
- **Arbetsgivarens rättsliga grund:** Din arbetsgivare bestämmer grunden, som oftast är avtal, rättslig skyldighet eller berättigat intresse.
- **Personnummer:** Används bara av din arbetsgivare för lön, skatt och personalliggare.
- **Säkerhet:** Inloggningsuppgifter används för att skydda konton, med stöd av berättigat intresse.
- **Bättre app:** Statistiken används för att förstå och förbättra appen, med stöd av vårt berättigade intresse.
- **Kundkontakt:** Vi använder kundens kontaktuppgifter för avtal, support och faktura, med stöd av avtal och berättigat intresse.

## Måste du lämna uppgifterna?

- **Behövs:** Namn, e-post och lösenord behövs för att du ska kunna använda appen.
- **Frivilligt i appen:** Resten av profilen kan lämnas tom, men din arbetsgivare kan behöva vissa uppgifter för att betala lön.
- **Tillstånd i telefonen:** Kamera, bilder och notiser är frivilliga och kan stängas av i telefonens inställningar.

## Hur pass fördelas automatiskt

- **Vad som händer:** Appen kan placera dig på ett pass en dag som du har markerat att du kan arbeta.
- **Vad som avgör:** De som arbetsgivaren har valt går först, sedan de med minst antal pass den veckan, och en markerad försening flyttar en person ett steg ned nästa gång appen placerar personen men inte efter det.
- **Om något blir fel:** Kontakta din arbetsgivare, som kan ändra vem som arbetar.

## Vilka som får se uppgifterna

- **Administratörer:** De ser konton, profiler, löneuppgifter, pass och timmar i sitt eget företag.
- **Arbetsledare:** De ser namn, pass, stämplingar, timmar och förseningar som de behöver för att leda arbetet.
- **Egna ärenden:** Andra i företaget ser bara ärenden som du delar med dem.
- **Andra företag:** De har ingen tillgång till dina uppgifter i UrKoll, men en arbetsdagbok med namn och timmar kan lämnas till beställaren.
- **Korpera AB:** Behörig personal kan se uppgifter när det behövs för support och drift.

## Tjänster vi använder

- **Supabase:** Sköter databas, inloggning och filer, som sparas i London i Storbritannien.
- **Brevo:** Skickar mejl om nytt lösenord och får då din e-postadress och mejlets innehåll.
- **Google Firebase:** Skickar notiser till Android-telefoner och får telefonens kod och notisens text, som kan innehålla projekt, datum och namn.
- **Google Workspace:** Tar emot mejl som du skickar till info@korpera.se.
- **GitHub:** Visar webbplatsen urkoll.se och sparar besökarens IP-adress av säkerhetsskäl.
- **OpenStreetMap:** Visar kartor och får projektets adress och din IP-adress.
- **Photon från Komoot:** Ger adressförslag och får adressen som skrivs in och din IP-adress.
- **Google Maps:** Öppnas bara när du själv trycker på vägbeskrivning och får då adressen.
- **Skydd hos tjänsterna:** Vi delar bara det som varje tjänst behöver, och de som behandlar uppgifter åt oss ska skydda dem minst lika väl som vi gör.

## Uppgifter utanför EU och EES

- **Storbritannien:** EU-kommissionen har beslutat att landet har en tillräcklig skyddsnivå.
- **USA:** Google och GitHub är anslutna till EU–US Data Privacy Framework, som EU-kommissionen har godkänt.
- **Supabase:** När uppgifter behandlas i andra länder, till exempel Singapore eller USA, gäller EU-kommissionens standardavtalsklausuler.
- **Kopia:** Skriv till info@korpera.se om du vill veta mer om skyddet eller få en kopia av klausulerna.

## Hur länge uppgifterna sparas

- **Konto och profil:** Sparas så länge kontot finns.
- **Arbete:** Pass, timmar och arbetsdagböcker sparas i 7 till 10 år efter årets slut, beroende på vad din arbetsgivare har valt, och raderas sedan automatiskt.
- **Löneuppgifter efter raderat konto:** Tas bort när arbetsgivaren har markerat lönen som utbetald, dock senast 12 månader efter att kontot raderades.
- **Inloggningsuppgifter:** Tas bort senast när kontot raderas.
- **Statistik:** Raderas automatiskt efter 12 månader.
- **Företag som slutar:** Företagets uppgifter raderas automatiskt inom 90 dagar efter att avtalet eller provperioden har tagit slut.
- **Säkerhetskopior och loggar:** Raderade uppgifter kan finnas kvar en begränsad tid hos våra tjänster innan de försvinner även där.

## Radera ditt konto

- **Så gör du:** Öppna din profil, tryck på **Radera mitt konto** längst ned och bekräfta.
- **När det gäller:** Kontot raderas direkt och du loggas ut.
- **Tas bort:** Inloggning, e-post, telefon, adress, profilbild, närmast anhörig, egna ärenden och notiser.
- **Finns kvar hos arbetsgivaren:** Har du arbetat finns pass, stämplingar, timmar och förseningar kvar med ditt namn.
- **Löneuppgifter:** Personnummer, bankuppgifter och uppgifter om eget företag kan finnas kvar tills lönen är klar, enligt tiderna ovan.
- **Enda administratören:** Du väljer vem som tar över innan ditt konto raderas.
- **Sista personen:** Finns ingen annan aktiv person stängs företaget, och uppgifterna raderas inom 90 dagar.
- **Utan appen:** Du kan också be din arbetsgivare eller info@korpera.se om hjälp.

## Dina rättigheter

- **Tillgång:** Du har rätt att få veta vilka uppgifter som finns om dig och få en kopia.
- **Rättelse:** Du har rätt att få fel uppgifter rättade.
- **Radering och begränsning:** Du kan i vissa fall få uppgifter raderade eller få användningen begränsad.
- **Flytt:** Du kan i vissa fall få ut dina uppgifter för att använda dem någon annanstans.
- **Invändning:** Du kan invända mot behandling som bygger på berättigat intresse, till exempel statistiken, som vi då stänger av för ditt konto.
- **Samtycke:** Du kan när som helst ta tillbaka ett tillstånd, till exempel för notiser, i telefonens inställningar.
- **Vem du kontaktar:** Vänd dig först till din arbetsgivare, eller skriv till info@korpera.se.
- **Klagomål:** Du kan klaga hos Integritetsskyddsmyndigheten på imy.se.

## Ändringar

- **Ny version:** Vi ändrar datumet högst upp när policyn uppdateras.
- **Större ändringar:** Vi informerar i appen eller via ditt företag.
`;
