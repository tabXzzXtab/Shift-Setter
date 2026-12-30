import { Support } from "@/components/support";

/**
 * The support link in App Store Connect, open to everybody. Nothing in the app
 * links here and the native shell sends it home (owner, 2026-12-30).
 */
export const metadata = { title: "Support – UrKoll" };

export default function Page() {
  return <Support />;
}
