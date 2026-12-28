import { getSupabase } from "@/lib/supabase/client";

/** Said when the picture could not be deleted; the account is then untouched. */
export const BILD_KVAR = "Profilbilden kunde inte tas bort, så kontot är kvar. Försök igen.";

/**
 * Deletes somebody's profile pictures, just before their account goes.
 *
 * BEFORE, because the storage policies ask about the account and afterwards
 * there is none, and SQL may not delete a storage object. The database refuses
 * to delete an account that still has a picture (app.shut_account()), so a
 * failure here is returned and the caller stops.
 *
 * Ask public.may_delete_account() first: this cannot be undone.
 */
export async function deletePictures(accountId: string): Promise<boolean> {
  const store = getSupabase().storage.from("avatars");

  async function empty(folder: string): Promise<boolean> {
    // The list comes a page at a time. A round that removes nothing would
    // otherwise go on for ever, so the rounds are counted.
    for (let round = 0; round < 20; round++) {
      const { data, error } = await store.list(folder, { limit: 1000 });
      if (error) return false;
      if (!data.length) return true;
      // An entry with no id is a folder.
      for (const d of data.filter((f) => !f.id)) if (!(await empty(`${folder}/${d.name}`))) return false;
      const files = data.filter((f) => f.id).map((f) => `${folder}/${f.name}`);
      if (files.length && (await store.remove(files)).error) return false;
    }
    return false;
  }

  try { return await empty(accountId); } catch { return false; }
}
