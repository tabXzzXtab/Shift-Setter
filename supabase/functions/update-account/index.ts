/**
 * update-account -- no longer called by the app. public.update_account() does
 * the whole change in the database, tenancy check included.
 *
 * Kept for apps already installed. The version deployed before 2026-12-28 took
 * an account id from the caller and wrote to it with the service-role key
 * without asking whose company it was in. The database now refuses that write
 * (app.tg_login_belongs_to_its_company), so the old deployment answers with an
 * error; this one, once deployed, works again for those apps.
 *
 * THE RPC IS CALLED AS THE CALLER. There is no service-role key in this file,
 * and there must not be: it is what let one company reach another's logins.
 */
import { createClient } from "jsr:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return json({ error: "Inte inloggad." }, 401);

  const caller = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: authHeader } },
  });

  let body: { account_id?: string; name?: string; email?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Ogiltig begäran." }, 400);
  }

  const { error } = await caller.rpc("update_account", {
    p_account: body.account_id ?? null, p_name: body.name ?? "", p_email: body.email ?? "",
  });
  // The app puts the database's own sentences into Swedish (src/lib/fel.ts).
  if (error) return json({ error: error.message }, 400);

  return json({ account_id: body.account_id, name: body.name, email: body.email });
});
