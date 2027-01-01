/**
 * assets/js/sistem-durumu/gundem-saglik.js — Sistem Durumu › "Gündem 360 sağlığı" (yalnızca site sahibi/yönetici).
 * Kendi <details> bölümü, varsayılan KAPALI; kendiliğinden istek ATMAZ (Worker kotası korunur) — yalnızca "Sına" düğmesiyle
 * Worker'ın herkese açık GET /saglik ucunu çağırır ve ayarları (public.gundem_calisma_durumu) okur.
 * Çalışma mantığı ve kota koruması açıklanır. Hiçbir sır okunmaz/gösterilmez (yalnızca "tanımlı mı" bayrağı). innerHTML/inline stil YOK.
 */
import { workerUrl } from "../core/worker-envanteri.js";

const el = (t, oz = {}, ...c) => {
  const n = document.createElement(t);
  for (const [k, v] of Object.entries(oz)) { if (v == null || v === false) continue; if (k === "class") n.className = v; else if (k === "text") n.textContent = (v === "null" || v === "undefined" || v === "NaN" ? "—" : v); else n.setAttribute(k, v === true ? "" : String(v)); }
  for (const x of c.flat()) if (x != null && x !== false) n.append(x.nodeType ? x : document.createTextNode(String(x)));
  return n;
};

const MANTIK = [
  ["1 · Tarayıcıda saklama yok", "Gündem 360 tarayıcıda (IndexedDB/localStorage) hiçbir şey tutmaz; tercihler, okunanlar ve okuma listesi Cloudflare D1'dedir (icerik veritabanı, veri-api-worker)."],
  ["2 · Yalnızca bayat kaynaklar", "Taze kopyası olan kaynaklar D1'deki son çekim kopyasından gelir (Worker'a gitmez). Bayat/eksik olanlar POST /batch ile gider; ücretsiz planın 50 alt-istek sınırı yüzünden çoksa kaldığı yerden devam eden en çok 4 çağrı yapılır."],
  ["3 · Worker çeker", "5 paralel bağlantıyla önce tüm orijinal RSS'ler, sonra kalan bütçeyle çözülemeyenler için Google News → Bing News → okuma vekili denenir; Cloudflare Edge Cache TTL boyunca tutar (0 = önbelleksiz)."],
  ["4 · Yedek zinciri", "Orijinal RSS yoksa/engelliyse sırayla Google News, Bing News, vekil denenir; arayüzde rozet hangisinin kullanıldığını gösterir. Zincir ayar kartından kapatılabilir."],
  ["5 · Eski kopya & cihazlar arası", "Yenileme başarısızsa önceki başarılı çekim \"Eski kopya\" rozetiyle korunur. Son çekim künyeleri D1'de (gundem_akis) saklanır ve başka cihazda Worker kotası harcamadan görünür."],
  ["Koruma", "JWT + yetki RPC'si, SSRF koruması, IP başına hız sınırı (0 = sınırsız), orijinal 5 sn, yedek 6,5 sn, toplam 38 sn ve 1,5 MB sınırı, Sistem Yedeği'nden tek tuşla kapatma."],
];

export function gundemSaglikBolumu({ supabase }) {
  const rozet = el("span", { class: "sd-hv-rozet sd-hv-rozet--yok", text: "henüz sınanmadı" });
  const kok = el("details", { class: "sd-hv" });
  const gov = el("div", { class: "sd-hv-govde" });
  kok.append(el("summary", {}, el("span", { "aria-hidden": "true", text: "🧭 " }), el("strong", { text: "Gündem 360 sağlığı" }), el("span", { class: "muted sd-hv-alt", text: " · RSS toplu geçit Worker'ı" }), rozet), gov);

  const sonuc = el("div", { class: "sd-hv-grup" });
  const btn = el("button", { type: "button", class: "sd-btn sd-hv-btn", text: "▶ Worker'ı sına" });
  const satir = (ad, deger, sev) => el("p", { class: "sd-hv-giris" }, el("strong", { text: `${sev ? (sev === "ok" ? "✓ " : sev === "uyari" ? "! " : "✕ ") : ""}${ad}: ` }), el("span", { text: deger }));

  async function sina() {
    btn.disabled = true; sonuc.replaceChildren(el("p", { class: "muted", text: "Sınanıyor…" }));
    const satirlar = []; let sev = "ok";
    const kotarma = (s) => { if (s === "hata") sev = "hata"; else if (s === "uyari" && sev !== "hata") sev = "uyari"; };
    let ayar = null;
    try { const { data, error } = await supabase.rpc("gundem_calisma_durumu"); if (error) throw error; ayar = data; }
    catch (h) { satirlar.push(satir("Ayarlar (Supabase)", `okunamadı — migration 0175 çalıştırıldı mı? (${String(h?.message || h).slice(0, 100)})`, "hata")); kotarma("hata"); }
    if (ayar) {
      satirlar.push(satir("Worker anahtarı", ayar.acik ? "AÇIK" : "KAPALI (Sistem Yedeği › Gündem 360 Worker ayarları'ndan aç)", ayar.acik ? "ok" : "uyari")); kotarma(ayar.acik ? "ok" : "uyari");
      satirlar.push(satir("Ayarlar", `önbellek ${ayar.ttl_dk ? ayar.ttl_dk + " dk" : "yok"} · hız ${ayar.hiz_dk ? ayar.hiz_dk + "/dk/IP" : "sınırsız"} · Google yedeği ${ayar.google_yedek ? "açık" : "kapalı"}`));
    }
    const t0 = performance.now(), k = new AbortController(), z = setTimeout(() => k.abort(), 8000);
    try {
      const r = await fetch(`${workerUrl("gundem-360-worker")}/saglik`, { cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer", signal: k.signal });
      const ms = Math.round(performance.now() - t0);
      const v = r.ok ? await r.json().catch(() => null) : null;
      if (r.ok && v) {
        satirlar.push(satir("Worker yanıtı", `${ms} ms${v.acik === false ? " · anahtar kapalı" : ""}`, ms > 3500 ? "uyari" : "ok")); kotarma(ms > 3500 ? "uyari" : "ok");
        satirlar.push(satir("SUPABASE_URL / SUPABASE_ANON_KEY", `${v.supabase_url_var ? "tanımlı" : "tanımsız"} / ${v.supabase_anon_var ? "tanımlı" : "tanımsız"}${v.varsayilanlar_kullaniliyor ? " — Worker içindeki herkese açık varsayılanlar kullanılıyor (isteğe bağlı)" : ""}`));
      } else { satirlar.push(satir("Worker yanıtı", r.status === 503 ? "503 — Worker kapalı (anahtar) ya da günlük sınır doldu" : `HTTP ${r.status} — Worker dağıtıldı mı?`, "hata")); kotarma("hata"); }
    } catch (h) { satirlar.push(satir("Worker yanıtı", h?.name === "AbortError" ? "zaman aşımı" : "ulaşılamadı — Worker dağıtılmamış olabilir (wrangler deploy)", "hata")); kotarma("hata"); }
    finally { clearTimeout(z); }
    sonuc.replaceChildren(...satirlar);
    rozet.className = `sd-hv-rozet sd-hv-rozet--${sev}`; rozet.textContent = sev === "ok" ? "sağlıklı" : sev === "uyari" ? "uyarı" : "sorun var";
    btn.disabled = false;
  }
  btn.addEventListener("click", sina);

  gov.append(
    el("p", { class: "muted sd-hv-giris", text: "Gündem 360 içeriği hiçbir yerde saklanmaz. Bu bölüm kota harcamamak için kendiliğinden istek atmaz; yalnızca düğmeyle tek bir /saglik isteği yollar." }),
    el("div", { class: "sd-eylemler" }, btn), sonuc,
    el("h4", { text: "Çalışma mantığı ve kota koruması" }),
    el("ol", { class: "sd-hv-giris" }, ...MANTIK.map(([b, m]) => el("li", {}, el("strong", { text: `${b}: ` }), el("span", { text: m })))));
  return kok;
}
