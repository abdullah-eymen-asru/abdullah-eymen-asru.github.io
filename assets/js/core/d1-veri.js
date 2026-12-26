/*
 * assets/js/core/d1-veri.js — D1'e taşınan tablolar için küçük sorgu istemcisi (veri-api-worker).
 * supabase-js ile aynı zincir biçimi: d1.from("t").select("a, b").eq("x", 1).order("a").maybeSingle() → { data, error, count }.
 * Yalnızca sitede kullanılan işlemler vardır. Kullanıcı kimliği sunucuda oturumdan belirlenir.
 */
import { supabase } from "./supabase-client.js";
import { isDemoMode } from "../demo/demo-durum.js";
import { workerUrl } from "./worker-envanteri.js";

export async function d1Istek(yol, govde) {
  const jeton = (await supabase.auth.getSession()).data?.session?.access_token || "";
  if (!jeton) throw Object.assign(new Error("Oturum yok."), { code: "401" });
  const r = await fetch(`${workerUrl("veri-api-worker")}${yol}`, { method: govde ? "POST" : "GET", cache: "no-store", headers: { Authorization: `Bearer ${jeton}`, ...(govde ? { "Content-Type": "application/json" } : {}) }, ...(govde ? { body: JSON.stringify(govde) } : {}) });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw Object.assign(new Error(j?.message || `HTTP ${r.status}`), { code: j?.code || String(r.status) });
  return j;
}

/** Ad/soyad değişince D1'deki `kullanici_adi` sütunlarını hemen günceller. Başarısızlık profil kaydını etkilemez (gece eşitlemesi de vardır). */
export function d1AdEsitle(uid) {
  if (isDemoMode) return;
  d1Istek("/ad-esitle", uid ? { uid } : {}).catch((h) => console.warn("D1 ad eşitlemesi yapılamadı:", h.message));
}

class Sorgu {
  constructor(tablo) { this.g = { tablo, islem: "select", filtreler: [], sira: [] }; this.tek = 0; }
  select(sutunlar = "*", secenek = {}) { this.g.sutunlar = sutunlar; if (secenek.count) this.g.say = true; if (secenek.head) this.g.bas = true; return this; }
  insert(veri) { this.g.islem = "insert"; this.g.veri = veri; return this; }
  update(veri) { this.g.islem = "update"; this.g.veri = veri; return this; }
  upsert(veri) { this.g.islem = "upsert"; this.g.veri = veri; return this; }   // çakışma anahtarı sunucuda tablo tanımındadır
  delete() { this.g.islem = "delete"; return this; }
  eq(s, d) { this.g.filtreler.push([s, "eq", d]); return this; }
  neq(s, d) { this.g.filtreler.push([s, "neq", d]); return this; }
  in(s, d) { this.g.filtreler.push([s, "in", d]); return this; }
  range(bas, son) { this.g.ofset = bas; this.g.limit = son - bas + 1; return this; }
  order(s, { ascending = true } = {}) { this.g.sira.push([s, ascending]); return this; }
  limit(n) { this.g.limit = n; return this; }
  single() { this.tek = 2; return this; }
  maybeSingle() { this.tek = 1; return this; }
  async calistir() {
    try {
      const c = await d1Istek("/sorgu", this.g);
      let data = c.veri;
      if (this.tek) {
        const n = data?.length || 0;
        if (n > 1 || (this.tek === 2 && !n)) return { data: null, error: { message: "Tek satır bekleniyordu.", code: "PGRST116" }, count: c.adet };
        data = data?.[0] ?? null;
      }
      return { data, error: null, count: c.adet ?? null };
    } catch (h) { return { data: null, error: { message: h.message, code: h.code || "" }, count: null }; }
  }
  then(coz, red) { return this.calistir().then(coz, red); }
}
// Demo modunda hiçbir Worker'a gidilmez: aynı çağrı sahte Supabase istemcisinden yanıtlanır.
export const d1 = { from: (tablo) => (isDemoMode ? supabase.from(tablo) : new Sorgu(tablo)) };
