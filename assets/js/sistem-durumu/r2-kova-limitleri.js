/**
 * assets/js/sistem-durumu/r2-kova-limitleri.js — "R2 kova dağılımı": HER kovanın depolama (GB) ve aylık Class A / Class B kullanımı.
 * Cloudflare limitleri HESAP geneli ortaktır (kova başına ayrı kota yok): toplam, en üstteki HESAP limitine (r2_hesap_limitleri) göre ölçülür.
 * Kova limiti yalnızca İSTEĞE BAĞLI iç bütçedir (r2_kova_limitleri); tanımlı değilse kova hesap kotasının payı olarak gösterilir.
 * Kullanım verisi r2-kota.js'in paylaşımlı sorgusundan gelir (ek Worker isteği yok). Limitler Supabase'te (r2_kova_limitleri, migration 0162).
 * Düzenleme YALNIZCA Site Sahibi + Admin: üyeler için düğme hiç çizilmez; asıl yetki RPC'dedir (r2_kova_limiti_kaydet → 42501).
 * CSP: innerHTML yok, inline olay/stil yok.
 */
import { r2KotaAbone, r2HesapAbone, r2HesapLimitleri, gecerliSinirlar } from "../sistem-yedek/r2-kota.js";

const GB = 1024 ** 3;
const sayi = (n) => Number(n || 0).toLocaleString("tr-TR");
const gb = (b) => (Number(b || 0) / GB).toLocaleString("tr-TR", { maximumFractionDigits: 3 });
const yuzde = (a, b) => (b > 0 ? Math.min(999, (a / b) * 100) : 0);
const el = (t, oz = {}, ...c) => { const n = document.createElement(t); for (const [k, v] of Object.entries(oz)) { if (v == null || v === false) continue; if (k === "class") n.className = v; else if (k === "text") n.textContent = (v === "null" || v === "undefined" || v === "NaN" ? "—" : v); else n.setAttribute(k, v === true ? "" : v); } for (const x of c.flat()) if (x != null && x !== false) n.append(x.nodeType ? x : document.createTextNode(String(x))); return n; };
const seviye = (y) => (y >= 90 ? "rk-tehlike" : y >= 70 ? "rk-uyari" : "");

function olcu(ad, kullanilan, sinir, birim, not) {
  const y = yuzde(kullanilan, birim === "gb" ? sinir * GB : sinir);
  const ust = birim === "gb" ? `${gb(kullanilan)} / ${sinir.toLocaleString("tr-TR")} GB` : `${sayi(kullanilan)} / ${sayi(sinir)}`;
  return el("div", { class: `rk-satir ${seviye(y)}` },
    el("div", { class: "rk-ust" }, el("span", { text: ad }), el("span", { text: `${ust} · %${y.toLocaleString("tr-TR", { maximumFractionDigits: 1 })}` })),
    el("progress", { max: "100", value: String(Math.min(100, y)), "aria-label": `${ad} kullanımı` }), not ? el("div", { class: "rk-not", text: not }) : null);
}

export function r2KovaLimitleriKutusu({ supabase, duzenleyebilir }) {
  const kok = el("section", { class: "rk-kart rk-kova-kart", id: "sd-r2-kova-limit", "aria-label": "R2 kova limitleri" });
  const durum = el("p", { class: "rk-not", role: "status" });
  const liste = el("div", { class: "sd-ic-kaydirma rk-kova-liste" });
  kok.append(el("h3", { text: "🪣 R2 kova dağılımı" }),
    el("p", { class: "muted", text: "Cloudflare R2 limitleri tüm hesap için ORTAKTIR (depolama GB, aylık Class A ve Class B); kova başına ayrı kota yoktur. Aşağıda toplam kullanım, en üstteki hesap limitine göre ölçülür. Her kovanın kullanımı ve hesap kotasındaki payı gösterilir; istersen bir kovaya kendi iç bütçeni de tanımlayabilirsin (isteğe bağlı)." }), durum, liste);

  let limitler = new Map(), kota = null;

  async function limitleriOku() {
    try { const { data, error } = await supabase.rpc("r2_kova_limitleri_getir"); if (error) throw error; limitler = new Map((data || []).map((x) => [x.kova, x])); return true; }
    catch (h) { durum.textContent = /42501|yetkin yok/i.test(`${h?.code}${h?.message}`) ? "Bu bölümü görme yetkin yok." : /does not exist|PGRST202|schema cache/i.test(`${h?.code}${h?.message}`) ? "Kova bütçe tablosu kurulu değil (migration 0162 çalıştırılmalı); bütçe tanımlanmamış sayılıyor." : "Limitler okunamadı."; return false; }
  }

  function satirCiz(ad, depoBayt, op, limit, hesapSinir) {
    const butce = limit || null;
    const govde = el("div", { class: "rk-kova" }, el("h4", { text: limit?.etiket ? `${limit.etiket} (${ad})` : ad }));
    const ref = (b, h, birim) => (b != null ? { sinir: Number(b), not: "Kova bütçesine göre" } : { sinir: h, not: "Hesap kotasına göre" });
    const d = ref(butce?.kapasite_gb, hesapSinir.kapasite_gb, "gb"), a = ref(butce?.aylik_a, hesapSinir.aylik_a), b = ref(butce?.aylik_b, hesapSinir.aylik_b);
    govde.append(olcu("Depolama", depoBayt, d.sinir, "gb", d.not), olcu("Class A (ay)", op?.a || 0, a.sinir, undefined, a.not), olcu("Class B (ay)", op?.b || 0, b.sinir, undefined, b.not));
    if (duzenleyebilir) {
      const duz = el("button", { type: "button", class: "sd-btn sd-btn-kucuk", text: butce ? "Kova bütçesini düzenle" : "Kova bütçesi tanımla (isteğe bağlı)" });
      const form = el("form", { class: "rk-form", hidden: true });
      const alan = (etiket, deger, ad2, adim) => { const g = el("input", { type: "number", min: "0", step: adim, value: String(deger), name: ad2, required: true, "aria-label": etiket }); return [el("label", {}, el("span", { text: etiket }), g), g]; };
      const [l1, gGb] = alan("Kova bütçesi: depolama (GB)", butce?.kapasite_gb ?? hesapSinir.kapasite_gb, "gb", "0.001"), [l2, gA] = alan("Kova bütçesi: aylık Class A", butce?.aylik_a ?? hesapSinir.aylik_a, "a", "1"), [l3, gB] = alan("Kova bütçesi: aylık Class B", butce?.aylik_b ?? hesapSinir.aylik_b, "b", "1");
      const kaydet = el("button", { type: "submit", class: "sd-btn", text: "Kaydet" }), iptal = el("button", { type: "button", class: "sd-btn sd-btn-kucuk", text: "Vazgeç" }), sonuc = el("span", { class: "muted", role: "status" });
      const kaldir = butce ? el("button", { type: "button", class: "sd-btn sd-btn-kucuk", text: "Bütçeyi kaldır" }) : null;
      form.append(el("p", { class: "rk-not", text: "Bu değerler yalnızca senin iç ayrımındır; Cloudflare'in gerçek limiti en üstteki hesap limitidir." }), l1, l2, l3, el("div", { class: "sd-eylemler" }, kaydet, kaldir, iptal, sonuc));
      duz.addEventListener("click", () => { form.hidden = !form.hidden; });
      iptal.addEventListener("click", () => { form.hidden = true; });
      kaldir?.addEventListener("click", async () => {
        sonuc.textContent = "Kaldırılıyor…";
        const { error } = await supabase.rpc("r2_kova_limiti_sil", { p_kova: ad });
        if (error) { sonuc.textContent = /42501|Yetkisiz/i.test(`${error.code}${error.message}`) ? "Yetkin yok." : `Kaldırılamadı: ${error.message}`; return; }
        await limitleriOku(); ciz();
      });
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
    const gs = gecerliSinirlar(v);
    const hesapSinir = { kapasite_gb: Number(gs.depolamaBayt || 0) / GB, aylik_a: Number(gs.a || 0), aylik_b: Number(gs.b || 0) };
    // Cloudflare, bir kovaya ait olmayan hesap işlemlerini (ör. kova listeleme) kova adı BOŞ döndürür: bunlar kova değildir.
    const gercek = (k) => k && k !== "?";
    const kovalar = new Set([...Object.keys(v.depolama?.kovalar || {}), ...Object.keys(v.aylik?.kovalar || {})].filter(gercek));
    const bossa = v.aylik?.kovasiz || v.aylik?.kovalar?.["?"];
    const butceler = [...limitler.values()];
    const asim = [];
    const topla = (alan) => butceler.reduce((t, x) => t + Number(x[alan] || 0), 0);
    if (topla("kapasite_gb") > hesapSinir.kapasite_gb) asim.push("depolama");
    if (topla("aylik_a") > hesapSinir.aylik_a) asim.push("Class A");
    if (topla("aylik_b") > hesapSinir.aylik_b) asim.push("Class B");
    const toplam = el("div", { class: "rk-kova rk-kova-toplam" }, el("h4", { text: "Hesap toplamı (tüm kovalar)" }),
      olcu("Depolama", v.depolama?.bayt || 0, hesapSinir.kapasite_gb, "gb"), olcu("Class A (ay)", v.aylik?.a || 0, hesapSinir.aylik_a), olcu("Class B (ay)", v.aylik?.b || 0, hesapSinir.aylik_b),
      bossa && (bossa.a || bossa.b) ? el("div", { class: "rk-not", text: `Toplamın ${sayi(bossa.a)} Class A ve ${sayi(bossa.b)} Class B işlemi belirli bir kovaya ait değil (kova listeleme gibi hesap işlemleri).` }) : null,
      el("div", { class: "rk-not", text: r2HesapLimitleri() ? "Limit kaynağı: yukarıdaki hesap limitleri (düzenlenebilir)." : "Limit kaynağı: Cloudflare ücretsiz katman varsayılanı (hesap limitleri henüz kaydedilmedi)." }));
    const uyari = asim.length ? el("p", { class: "rk-not rk-hata", text: `Dikkat: kova bütçelerinin toplamı hesap limitini aşıyor (${asim.join(", ")}). Cloudflare gerçek limiti hesap geneline uygular.` }) : null;
    liste.replaceChildren(...[toplam, uyari].filter(Boolean), ...[...kovalar].sort((x, y) => x.localeCompare(y, "tr")).map((k) => satirCiz(k, v.depolama?.kovalar?.[k]?.bayt || 0, v.aylik?.kovalar?.[k], limitler.get(k), hesapSinir)));
  }

  limitleriOku().then(() => { if (kota) ciz(); });
  r2KotaAbone((k) => { kota = k; ciz(); });
  r2HesapAbone(() => { if (kota) ciz(); });
  return kok;
}
