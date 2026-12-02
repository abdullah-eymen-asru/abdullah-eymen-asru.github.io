/**
 * assets/js/sistem-durumu/r2-kova-limitleri.js — "R2 kova limitleri": toplam + HER kova için depolama (GB) ve aylık Class A / Class B kullanımı & limiti.
 * Kullanım verisi r2-kota.js'in paylaşımlı sorgusundan gelir (ek Worker isteği yok). Limitler Supabase'te (r2_kova_limitleri, migration 0162).
 * Düzenleme YALNIZCA Site Sahibi + Admin: üyeler için düğme hiç çizilmez; asıl yetki RPC'dedir (r2_kova_limiti_kaydet → 42501).
 * CSP: innerHTML yok, inline olay/stil yok.
 */
import { r2KotaAbone } from "../sistem-yedek/r2-kota.js";

const GB = 1024 ** 3;
const VARSAYILAN = { kapasite_gb: 10, aylik_a: 1000000, aylik_b: 10000000 };
const sayi = (n) => Number(n || 0).toLocaleString("tr-TR");
const gb = (b) => (Number(b || 0) / GB).toLocaleString("tr-TR", { maximumFractionDigits: 3 });
const yuzde = (a, b) => (b > 0 ? Math.min(999, (a / b) * 100) : 0);
const el = (t, oz = {}, ...c) => { const n = document.createElement(t); for (const [k, v] of Object.entries(oz)) { if (v == null || v === false) continue; if (k === "class") n.className = v; else if (k === "text") n.textContent = v; else n.setAttribute(k, v === true ? "" : v); } for (const x of c.flat()) if (x != null && x !== false) n.append(x.nodeType ? x : document.createTextNode(String(x))); return n; };
const seviye = (y) => (y >= 90 ? "rk-tehlike" : y >= 70 ? "rk-uyari" : "");

function olcu(ad, kullanilan, sinir, birim) {
  const y = yuzde(kullanilan, sinir);
  const ust = birim === "gb" ? `${gb(kullanilan)} / ${sinir.toLocaleString("tr-TR")} GB` : `${sayi(kullanilan)} / ${sayi(sinir)}`;
  return el("div", { class: `rk-satir ${seviye(y)}` },
    el("div", { class: "rk-ust" }, el("span", { text: ad }), el("span", { text: `${ust} · %${y.toLocaleString("tr-TR", { maximumFractionDigits: 1 })}` })),
    el("progress", { max: "100", value: String(Math.min(100, y)), "aria-label": `${ad} kullanımı` }));
}

export function r2KovaLimitleriKutusu({ supabase, duzenleyebilir }) {
  const kok = el("section", { class: "rk-kart rk-kova-kart", id: "sd-r2-kova-limit", "aria-label": "R2 kova limitleri" });
  const durum = el("p", { class: "rk-not", role: "status" });
  const liste = el("div", { class: "sd-ic-kaydirma rk-kova-liste" });
  kok.append(el("h3", { text: "🪣 R2 kova limitleri" }),
    el("p", { class: "muted", text: "Her kovanın depolama kapasitesi (GB) ile aylık Class A (yazma/listeleme) ve Class B (okuma) işlem limiti. Kullanım Cloudflare Analytics'ten gelir; limitler bu sayfadaki panel değerleridir." }), durum, liste);

  let limitler = new Map(), kota = null;

  async function limitleriOku() {
    try { const { data, error } = await supabase.rpc("r2_kova_limitleri_getir"); if (error) throw error; limitler = new Map((data || []).map((x) => [x.kova, x])); return true; }
    catch (h) { durum.textContent = /42501|yetkin yok/i.test(`${h?.code}${h?.message}`) ? "Bu bölümü görme yetkin yok." : /does not exist|PGRST202|schema cache/i.test(`${h?.code}${h?.message}`) ? "Limit tablosu kurulu değil (migration 0162 çalıştırılmalı); varsayılan Cloudflare ücretsiz katman değerleri gösteriliyor." : "Limitler okunamadı."; return false; }
  }

  function satirCiz(ad, depoBayt, op, limit) {
    const l = { ...VARSAYILAN, ...(limit || {}) };
    const govde = el("div", { class: "rk-kova" }, el("h4", { text: limit?.etiket ? `${limit.etiket} (${ad})` : ad }));
    govde.append(olcu("Depolama", depoBayt, Number(l.kapasite_gb), "gb"), olcu("Class A (ay)", op?.a || 0, Number(l.aylik_a)), olcu("Class B (ay)", op?.b || 0, Number(l.aylik_b)));
    if (duzenleyebilir) {
      const duz = el("button", { type: "button", class: "sd-btn sd-btn-kucuk", text: "Limitleri düzenle" });
      const form = el("form", { class: "rk-form", hidden: true });
      const alan = (etiket, deger, ad2, adim) => { const g = el("input", { type: "number", min: "0", step: adim, value: String(deger), name: ad2, required: true, "aria-label": etiket }); return [el("label", {}, el("span", { text: etiket }), g), g]; };
      const [l1, gGb] = alan("Kapasite (GB)", l.kapasite_gb, "gb", "0.001"), [l2, gA] = alan("Aylık Class A", l.aylik_a, "a", "1"), [l3, gB] = alan("Aylık Class B", l.aylik_b, "b", "1");
      const kaydet = el("button", { type: "submit", class: "sd-btn", text: "Kaydet" }), iptal = el("button", { type: "button", class: "sd-btn sd-btn-kucuk", text: "Vazgeç" }), sonuc = el("span", { class: "muted", role: "status" });
      form.append(l1, l2, l3, el("div", { class: "sd-eylemler" }, kaydet, iptal, sonuc));
      duz.addEventListener("click", () => { form.hidden = !form.hidden; });
      iptal.addEventListener("click", () => { form.hidden = true; });
      form.addEventListener("submit", async (e) => {
        e.preventDefault(); kaydet.disabled = true; sonuc.textContent = "Kaydediliyor…";
        const { error } = await supabase.rpc("r2_kova_limiti_kaydet", { p_kova: ad, p_etiket: limit?.etiket || null, p_kapasite_gb: Number(gGb.value), p_aylik_a: Math.round(Number(gA.value)), p_aylik_b: Math.round(Number(gB.value)) });
        kaydet.disabled = false;
        if (error) { sonuc.textContent = /42501|Yetkisiz/i.test(`${error.code}${error.message}`) ? "Yetkin yok." : `Kaydedilemedi: ${error.message}`; return; }
        sonuc.textContent = "Kaydedildi ✓"; await limitleriOku(); ciz();
      });
      govde.append(duz, form);
    }
    return govde;
  }

  function ciz() {
    const v = kota?.veri;
    if (!v || v.yapilandirilmadi || kota.hata) { liste.replaceChildren(el("p", { class: "rk-not rk-hata", text: kota?.hata === "yetki" ? "Yetkin yok." : v?.yapilandirilmadi ? "R2 kota izleme kurulu değil (Worker'da CF_ACCOUNT_ID ve CF_API_TOKEN gerekir)." : "Kullanım verisi henüz okunamadı." })); return; }
    const kovalar = new Set([...Object.keys(v.depolama?.kovalar || {}), ...Object.keys(v.aylik?.kovalar || {}), ...limitler.keys()]);
    const toplamLimit = { kapasite_gb: 0, aylik_a: 0, aylik_b: 0 };
    for (const k of kovalar) { const l = { ...VARSAYILAN, ...(limitler.get(k) || {}) }; toplamLimit.kapasite_gb += Number(l.kapasite_gb); toplamLimit.aylik_a += Number(l.aylik_a); toplamLimit.aylik_b += Number(l.aylik_b); }
    const toplam = el("div", { class: "rk-kova rk-kova-toplam" }, el("h4", { text: "Toplam (tüm kovalar)" }),
      olcu("Depolama", v.depolama?.bayt || 0, toplamLimit.kapasite_gb, "gb"), olcu("Class A (ay)", v.aylik?.a || 0, toplamLimit.aylik_a), olcu("Class B (ay)", v.aylik?.b || 0, toplamLimit.aylik_b));
    liste.replaceChildren(toplam, ...[...kovalar].sort((x, y) => x.localeCompare(y, "tr")).map((k) => satirCiz(k, v.depolama?.kovalar?.[k]?.bayt || 0, v.aylik?.kovalar?.[k], limitler.get(k))));
  }

  limitleriOku().then(() => { if (kota) ciz(); });
  r2KotaAbone((k) => { kota = k; ciz(); });
  return kok;
}
