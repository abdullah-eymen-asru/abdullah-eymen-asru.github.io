/*
 * assets/js/sistem-durumu/turnstile-sinama.js — Sistem Durumu › "Cloudflare Turnstile sınaması" (yalnızca Site Sahibi + Admin).
 * Worker sınamasından AYRI bir kartta durur ve yalnızca düğmeyle çalışır. Üç adım, her biri yeşil/kırmızı/sarı rozetle ve açık Türkçe sonuçla:
 *   1) Veritabanı: merkezi ayar tablosu (turnstile_ayar_getir) + herkese açık durum RPC'si (turnstile_durum_getir) — migration 0157
 *   2) Worker: _config.yml › turnstile_worker_url dolu mu ve Worker GET /saglik'e yanıt veriyor mu (TURNSTILE_SECRET tanımlı mı)
 *   3) İstemci: challenges.cloudflare.com betiği CSP'ye takılmadan yükleniyor mu ve Site Key geçerli + bu alan adına izinli mi
 * Hiçbir secret okunmaz/gösterilmez. innerHTML YOK, satır içi stil YOK (CSP).
 */
import { supabase } from "../core/supabase-client.js";
import { hata as trHata } from "../core/hata-metni.js";

const API = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

function el(t, oz = {}, ...c) {
  const n = document.createElement(t);
  for (const [k, v] of Object.entries(oz)) { if (v == null || v === false) continue; if (k === "class") n.className = v; else if (k === "text") n.textContent = v; else n.setAttribute(k, v === true ? "" : String(v)); }
  for (const x of c) if (x != null) n.append(x);
  return n;
}
const meta = (ad) => document.querySelector(`meta[name="${ad}"]`)?.content?.trim() || "";
const yok = (h) => /does not exist|42883|PGRST202|schema cache/i.test(`${h?.message || ""} ${h?.code || ""}`);

/** Adım 1 */
export async function veritabaniSina() {
  const t0 = performance.now(); const ms = () => Math.round(performance.now() - t0);
  const ayar = await supabase.rpc("turnstile_ayar_getir");
  if (ayar.error) {
    if (yok(ayar.error)) return { seviye: "hata", metin: "Turnstile ayar tablosu/RPC'si bulunamadı. Supabase SQL Editor'da 0157_turnstile_merkezi_yonetim.sql dosyasını çalıştır." };
    if (ayar.error.code === "42501") return { seviye: "hata", metin: "Ayar tablosunu okuma yetkin yok (yalnızca Site Sahibi ve Admin okuyabilir)." };
    console.error("turnstile_ayar_getir:", ayar.error);
    return { seviye: "hata", metin: `Ayar tablosu okunamadı. ${trHata(ayar.error, "Veritabanına ulaşılamadı.")}` };
  }
  const durum = await supabase.rpc("turnstile_durum_getir");
  if (durum.error || !durum.data || typeof durum.data !== "object" || !durum.data.moduller) {
    if (durum.error) console.error("turnstile_durum_getir:", durum.error);
    return { seviye: "hata", metin: `Ayar tablosu okundu ama herkese açık durum RPC'si (turnstile_durum_getir) yanıt vermedi. 0157'yi yeniden çalıştır.` };
  }
  const d = durum.data;
  return { seviye: "ok", metin: `Ayar tablosu okundu ve durum RPC'si yanıt verdi (${ms()} ms). Koruma şu an ${d.etkin ? "AKTİF" : "PASİF"}, Bot Kalkanı ${d.kalkan ? "AÇIK" : "kapalı"}.` };
}

/** Adım 2 — sonda: sistem-durumu.js içindeki zaman aşımlı fetch yardımcısı */
export async function workerSina(sonda) {
  const url = meta("turnstile-worker");
  if (!url) return { seviye: "hata", metin: "_config.yml içinde turnstile_worker_url boş. Worker'ı deploy edip adresini oraya yaz (rehber/04-cloudflare-secretlar.md › 4.15), siteyi yeniden yayınla." };
  if (!/^https:\/\//.test(url)) return { seviye: "hata", metin: `turnstile_worker_url geçersiz ("${url.slice(0, 60)}"). https:// ile başlamalı.` };
  const r = await sonda(`${url.replace(/\/+$/, "")}/saglik`, { ms: 7000, json: true });
  if (!r.durum) return { seviye: "hata", metin: `Worker'a ulaşılamadı (${r.hata}, ${r.ms} ms). Adres doğru mu, Worker deploy edildi mi, günlük sınırı doldu mu kontrol et.` };
  if (r.durum === 404 || r.durum === 405) return { seviye: "hata", metin: `Worker yanıt verdi ama /saglik yok (HTTP ${r.durum}). Worker kodunu güncel sürümle yeniden deploy et.` };
  if (!r.ok || !r.veri) return { seviye: "hata", metin: `Worker beklenmeyen yanıt verdi (HTTP ${r.durum}, ${r.ms} ms).` };
  if (r.veri.secret_tanimli === false) return { seviye: "hata", metin: `Worker ayakta (${r.ms} ms) ama TURNSTILE_SECRET tanımlı değil. Worker › Settings › Variables and Secrets bölümünden ekleyip yeniden deploy et.` };
  return { seviye: r.ms > 3000 ? "uyari" : "ok", metin: `Worker ayakta ve TURNSTILE_SECRET tanımlı (${r.ms} ms${r.ms > 3000 ? ", yavaş" : ""}).` };
}

/** Adım 3: betik yüklenir (CSP ihlali dinlenir) → widget görünmez modda çizilir → belirteç gelirse Site Key + alan adı geçerlidir. */
export function istemciSina({ zamanAsimiMs = 20000 } = {}) {
  const siteKey = meta("turnstile-sitekey");
  if (!siteKey) return Promise.resolve({ seviye: "hata", metin: "Site Key boş. _config.yml › turnstile_sitekey alanına Cloudflare'deki herkese açık Site Key'i yaz." });
  return new Promise((coz) => {
    let bitti = false, widgetId = null, kap = null, zamanlayici = null;
    const bitir = (sonuc) => {
      if (bitti) return; bitti = true; clearTimeout(zamanlayici); document.removeEventListener("securitypolicyviolation", csp);
      try { if (widgetId != null && window.turnstile?.remove) window.turnstile.remove(widgetId); } catch { /* yok say */ }
      kap?.remove(); coz(sonuc);
    };
    const csp = (e) => { if (String(e.blockedURI || "").includes("challenges.cloudflare.com")) bitir({ seviye: "hata", metin: `Tarayıcı güvenlik politikası (CSP) Turnstile'ı engelledi (${e.violatedDirective}). _headers ve _layouts/default.html içindeki script-src/frame-src/connect-src'ye https://challenges.cloudflare.com ekle.` }); };
    document.addEventListener("securitypolicyviolation", csp);
    zamanlayici = setTimeout(() => bitir({ seviye: "uyari", metin: `Betik yüklendi ama ${Math.round(zamanAsimiMs / 1000)} sn içinde doğrulama sonucu gelmedi. Etkileşim istenmiş ya da ağ yavaş olabilir; tekrar dene.` }), zamanAsimiMs);
    const baslat = () => {
      if (bitti) return;
      if (!window.turnstile?.render) { bitir({ seviye: "hata", metin: "Betik yüklendi ama Turnstile başlatılamadı (tarayıcı eklentisi/reklam engelleyici engellemiş olabilir)." }); return; }
      kap = el("div", { class: "sd-turnstile-test", "aria-hidden": "true" }); document.body.append(kap);
      try {
        widgetId = window.turnstile.render(kap, {
          sitekey: siteKey, appearance: "interaction-only", action: "sistem_sinama",
          callback: () => bitir({ seviye: "ok", metin: "Betik CSP'ye takılmadan yüklendi; Site Key geçerli ve bu alan adı için izinli (deneme belirteci alındı)." }),
          "error-callback": (kod) => {
            const k = String(kod || "");
            let m = `Turnstile hata verdi (kod ${k || "?"}).`;
            if (/^1102/.test(k)) m = `Site Key bu alan adına izinli değil (kod ${k}). Cloudflare › Turnstile › widget › Hostname listesine ${location.hostname} ekle.`;
            else if (/^1101|^1100/.test(k)) m = `Site Key geçersiz görünüyor (kod ${k}). _config.yml › turnstile_sitekey değerini Cloudflare'dekiyle karşılaştır.`;
            else if (/^(10|11|12)\d{4}$/.test(k) && k.startsWith("11")) m = `Site Key / widget yapılandırma hatası (kod ${k}).`;
            else if (/^(300|600)/.test(k)) m = `Doğrulama tamamlanamadı (kod ${k}). Tarayıcı ya da ağ engeli olabilir; tekrar dene.`;
            bitir({ seviye: "hata", metin: m }); return true;
          },
          "unsupported-callback": () => bitir({ seviye: "uyari", metin: "Bu tarayıcı Turnstile'ı desteklemiyor." }),
        });
      } catch (h) { bitir({ seviye: "hata", metin: `Turnstile çizilemedi: ${h?.message || "bilinmeyen hata"}.` }); }
    };
    if (window.turnstile?.render) { baslat(); return; }
    const s = el("script", { src: API, async: true, defer: true });
    s.addEventListener("load", baslat);
    s.addEventListener("error", () => bitir({ seviye: "hata", metin: "Turnstile betiği (challenges.cloudflare.com) yüklenemedi: ağ, CSP ya da reklam engelleyici engelliyor olabilir." }));
    document.head.append(s);
  });
}

const ROZET = { ok: ["✓", "ok"], uyari: ["!", "uyari"], hata: ["✕", "hata"] };
const ADIMLAR = [["Veritabanı", "ayar tablosu + durum RPC'si"], ["Worker", "doğrulama Worker'ı"], ["İstemci", "betik + Site Key"]];

/** Kartı kurar. sonda: sistem-durumu.js'teki zaman aşımlı fetch yardımcısı; yonetici: yalnızca Site Sahibi/Admin çalıştırabilir. */
export function turnstileSinamaKutusu({ sonda, yonetici }) {
  const kutu = el("div", { class: "sd-kart", id: "sd-turnstile-kart" }, el("h3", { text: "Cloudflare Turnstile" }),
    el("p", { text: "Üç şeyi sınar: veritabanı ayarları, doğrulama Worker'ı ve tarayıcıdaki Turnstile betiği + Site Key. Worker sınamasından ayrıdır; yalnızca düğmeyle çalışır." }));
  const btn = el("button", { type: "button", class: "sd-btn", id: "sd-turnstile-sina", text: "Turnstile'ı sına" });
  const liste = el("ul", { class: "sd-liste", id: "sd-turnstile-sonuc", role: "status" });
  const satir = (i, s) => { const [isaret, sev] = ROZET[s.seviye] || ROZET.hata; return el("li", {}, el("span", { class: `sd-rozet-m sd-rozet-${sev}`, text: isaret }), ` ${i + 1}) ${ADIMLAR[i][0]} — ${s.metin}`); };
  btn.addEventListener("click", async () => {
    if (!yonetici) { liste.replaceChildren(el("li", { text: "Bu sınama yalnızca Admin ve Site Sahibi içindir." })); return; }
    btn.disabled = true; btn.classList.add("ui-yukleniyor");
    const sonuc = [null, null, null];
    const ciz = () => liste.replaceChildren(...ADIMLAR.map((a, i) => (sonuc[i] ? satir(i, sonuc[i]) : el("li", { class: "muted", text: `${i + 1}) ${a[0]} — sınanıyor…` }))));
    ciz();
    const calistir = async (i, fn) => { try { sonuc[i] = await fn(); } catch (h) { console.error("Turnstile sınaması:", h); sonuc[i] = { seviye: "hata", metin: trHata(h, "Beklenmeyen hata.") }; } ciz(); };
    await Promise.all([calistir(0, veritabaniSina), calistir(1, () => workerSina(sonda)), calistir(2, istemciSina)]);
    const kotu = sonuc.filter((s) => s.seviye === "hata").length, uyari = sonuc.filter((s) => s.seviye === "uyari").length;
    liste.append(el("li", { class: "muted", text: kotu ? `Sonuç: ${kotu} adımda sorun var. Kırmızı satırdaki yönergeyi uygula.` : uyari ? "Sonuç: çalışıyor, ancak sarı satırı kontrol et." : "Sonuç: Turnstile sistemi sağlıklı." }));
    btn.disabled = false; btn.classList.remove("ui-yukleniyor");
  });
  kutu.append(btn, liste);
  return kutu;
}
