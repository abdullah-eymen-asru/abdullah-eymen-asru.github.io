/*
 * assets/js/auth/hesap-sorgu-durum.js — "Hesabım ve verilerim var mı?" özelliğinin AÇIK/KAPALI durumu (migration 0186; herkese açık RPC hesap_sorgu_durum).
 * Ağ hatasında / RPC yoksa özellik AÇIK sayılır (asıl kapı sunucudadır: Edge Function kapalıyken sorguyu zaten reddeder).
 */
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "../core/supabase-client.js";

export const KAPALI_METNI = "Bu özellik şu anda yönetici tarafından geçici olarak devre dışı bırakılmıştır.";

export async function hesapSorguAcikMi() {
  try {
    const kd = new AbortController(); const z = setTimeout(() => kd.abort(), 4000);
    try {
      const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/hesap_sorgu_durum`, {
        method: "POST", signal: kd.signal, headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${SUPABASE_ANON_KEY}`, "Content-Type": "application/json" }, body: "{}",
      });
      if (!r.ok) return true;
      const d = await r.json();
      return d?.acik !== false;
    } finally { clearTimeout(z); }
  } catch { return true; }
}
