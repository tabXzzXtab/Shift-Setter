/**
 * What a failed sign-in actually was, in Swedish.
 *
 * Every failure used to read "Fel e-post eller lösenord." -- a wrong API key
 * baked into an app build, a network that never reached Supabase and a
 * mistyped password all looked the same, and the first TestFlight build could
 * not be told apart from a typo (2026-12-28). Wrong credentials still get that
 * sentence, and still do not say which half was wrong. Everything else says
 * what it is.
 *
 * The detail line names the error code and the Supabase project the build
 * talks to. A project ref is not a secret -- it is in every bundle's URL --
 * and it is the one fact that tells a build pointed at the wrong project from
 * a person who mistyped.
 */

type AuthLikeError = {
  message?: string;
  code?: string;
  status?: number;
  name?: string;
};

export function supabaseRef(): string {
  try {
    return new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").host.split(".")[0] || "okänd";
  } catch {
    return "okänd";
  }
}

export function loginFel(err: unknown): { text: string; detail: string } {
  const e = (err ?? {}) as AuthLikeError;
  const msg = e.message ?? String(err);
  const code = e.code ?? (e.status ? `http ${e.status}` : e.name ?? "okänt");
  const detail = `Kod: ${code} · Server: ${supabaseRef()}`;

  const has = (s: string) => msg.toLowerCase().includes(s.toLowerCase());

  if (e.code === "invalid_credentials" || has("Invalid login credentials")) {
    return { text: "Fel e-post eller lösenord.", detail };
  }
  if (e.status === 401 || has("Invalid API key") || has("No API key")) {
    return {
      text: "Appen kommer inte åt inloggningen: API-nyckeln i den här appversionen är ogiltig. Det är ett fel i appen, inte i ditt konto. Kontakta UrKoll.",
      detail,
    };
  }
  if (e.name === "AuthRetryableFetchError" || e.status === 0 || has("Failed to fetch") || has("Load failed") || has("NetworkError")) {
    return { text: "Ingen kontakt med servern. Kontrollera nätet och försök igen.", detail };
  }
  if (e.code === "email_not_confirmed" || has("Email not confirmed")) {
    return { text: "Kontot är inte bekräftat än. Be administratören aktivera det.", detail };
  }
  if (e.code === "user_banned" || has("banned")) {
    return { text: "Kontot är spärrat. Kontakta administratören.", detail };
  }
  if (e.status === 429 || e.code === "over_request_rate_limit" || has("rate limit")) {
    return { text: "För många inloggningsförsök. Vänta en stund och försök igen.", detail };
  }
  return { text: `Inloggningen misslyckades: ${msg}`, detail };
}
