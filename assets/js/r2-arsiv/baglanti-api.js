/* Paylaşım bağlantıları Cloudflare D1'dedir (r2-arsiv-worker /baglanti/*). Dönüş biçimi supabase.rpc ile aynıdır: { data, error }. */
import { supabase } from "../core/supabase-client.js";
import { isDemoMode } from "../demo/demo-durum.js";
import { ARSIV_WORKER_URL } from "./e2ee.js";

export async function bg(islem, govde = {}) {
  if (isDemoMode) return supabase.rpc(`r2_baglanti_${islem}`, govde);
  try {
    const jeton = (await supabase.auth.getSession()).data?.session?.access_token || "";
    const r = await fetch(`${ARSIV_WORKER_URL}/baglanti/${islem}`, { method: "POST", cache: "no-store", headers: { Authorization: `Bearer ${jeton}`, "Content-Type": "application/json" }, body: JSON.stringify(govde) });
    const j = await r.json().catch(() => null);
    if (!r.ok) return { data: null, error: { message: j?.hata || j?.error || `HTTP ${r.status}`, code: String(r.status) } };
    return { data: j?.veri ?? null, error: null };
  } catch (h) { return { data: null, error: { message: h.message || String(h), code: "" } }; }
}
