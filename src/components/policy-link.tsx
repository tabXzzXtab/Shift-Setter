import Link from "next/link";
import { C } from "./soft";

/** The way to the privacy policy (App Store 5.1.1(i)). */
export function PolicyLink({ color = C.accentInk }: { color?: string }) {
  return (
    <div className="flex justify-center">
      <Link
        href="/integritetspolicy"
        className="flex min-h-[44px] items-center px-2 text-[15px] font-bold no-underline"
        style={{ color }}
      >
        Integritetspolicy
      </Link>
    </div>
  );
}
