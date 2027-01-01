/** Taslağı "Silinenler"e taşır (migration 0205/0208; kopyayı veritabanı alır). Kurulu değilse eskisi gibi kalıcı siler. */
import { supabase } from "./supabase-client.js";

export async function taslagiCopeAt(id) {
  const { error } = await supabase.rpc("taslak_cope_at", { p_id: id });
  if (error && /PGRST202|schema cache|does not exist/i.test(`${error.code} ${error.message}`)) {
    return supabase.from("taslak_icerikler").delete().eq("id", id);
  }
  return { error };
}
