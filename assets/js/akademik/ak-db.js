/*
 * assets/js/akademik/ak-db.js — Akademik Kütüphane kayıtları Cloudflare D1'de (akademik-kutuphane-worker).
 * supabase-js'in bu modülde kullanılan alt kümesini taklit eder: { data, error } döner, hata fırlatmaz.
 * Demo modunda Worker'a gidilmez: sahte veriler supabase taklidinden okunur.
 */
import { supabase, AKADEMIK_WORKER_URL } from "./ortak.js";
import { isDemoMode } from "../demo/demo-durum.js";

async function cagir(yol, govde, { oturumsuz = false } = {}) {
  try {
    const { data } = await supabase.auth.getSession();
    const t = data?.session?.access_token;
    if (!t && !oturumsuz) return { data: null, error: { message: "Oturum bulunamadı. Lütfen yeniden giriş yap.", code: "PGRST301" } };
    const r = await fetch(AKADEMIK_WORKER_URL + yol, { method: "POST", headers: { "Content-Type": "application/json", ...(t ? { Authorization: `Bearer ${t}` } : {}) }, body: JSON.stringify(govde) });
    const j = await r.json().catch(() => null);
    if (!r.ok || !j) return { data: null, error: { message: j?.error || `Sunucu hatası (${r.status})`, code: j?.code || String(r.status) } };
    return { data: j.data, error: null };
  } catch (h) {
    return { data: null, error: { message: h?.message || "Ağ hatası", code: "network" } };
  }
}

class Sorgu {
  constructor(tablo) { this.i = { tablo, islem: "select", filtreler: [], sirala: [] }; this.tek = null; }
  select(secim = "*") { this.i.secim = secim; if (this.i.islem !== "select") this.i.don = true; return this; }
  insert(veri) { this.i.islem = "insert"; this.i.veri = veri; return this; }
  update(veri) { this.i.islem = "update"; this.i.veri = veri; return this; }
  delete() { this.i.islem = "delete"; return this; }
  upsert(veri, { ignoreDuplicates = false } = {}) { this.i.islem = "upsert"; this.i.veri = veri; this.i.yoksay = ignoreDuplicates; return this; }
  eq(s, d) { this.i.filtreler.push(["eq", s, d]); return this; }
  in(s, d) { this.i.filtreler.push(["in", s, d]); return this; }
  is(s, d) { if (d !== null) throw new Error("is() yalnız null destekler"); this.i.filtreler.push(["bos", s]); return this; }
  not(s, islec, d) { if (islec !== "is" || d !== null) throw new Error("not() yalnız 'is null' destekler"); this.i.filtreler.push(["dolu", s]); return this; }
  order(sutun, { ascending = true, nullsFirst } = {}) { this.i.sirala.push({ sutun, artan: ascending, bosOnce: nullsFirst }); return this; }
  limit(n) { this.i.limit = n; return this; }
  range(a, b) { this.i.basla = a; this.i.limit = b - a + 1; return this; }
  single() { this.tek = "tek"; return this; }
  maybeSingle() { this.tek = "belki"; return this; }
  async calistir() {
    const c = await cagir("/db", { istek: this.i });
    if (c.error || !this.tek) return c;
    const l = c.data || [];
    if (l.length === 1) return { data: l[0], error: null };
    if (!l.length && this.tek === "belki") return { data: null, error: null };
    return { data: null, error: { message: "Kayıt bulunamadı.", code: "PGRST116" } };
  }
  then(tamam, ret) { return this.calistir().then(tamam, ret); }
}

export const akDb = isDemoMode
  ? { from: (t) => supabase.from(t), rpc: (ad, a) => supabase.rpc(ad, a) }
  : {
      from: (tablo) => new Sorgu(tablo),
      rpc: (ad, args = {}) => cagir(`/rpc/${ad}`, { args }, { oturumsuz: ad === "akademik_paylasim_getir" }),
    };

/** Bir üyenin tüm satırları (yalnız Site Sahibi ya da kendisi). Hata fırlatır: eksik veri sessizce indirilmesin. */
export async function akademikKayitlari(tablo, uye) {
  const hepsi = [];
  for (let ofset = 0; ; ofset += 500) {
    const { data, error } = await akDb.rpc("yedek_satirlar", { p_tablo: tablo, p_uyeler: [uye], p_ofset: ofset, p_adet: 500 });
    if (error) throw new Error(`${tablo}: ${error.message}`);
    hepsi.push(...data);
    if (data.length < 500) return hepsi;
  }
}
