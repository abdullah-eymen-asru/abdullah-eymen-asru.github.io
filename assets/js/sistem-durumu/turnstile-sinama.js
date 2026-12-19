/*
 * assets/js/sistem-durumu/turnstile-sinama.js — Sistem Durumu › "Cloudflare Turnstile sınaması" (yalnızca Site Sahibi + Admin).
 * Worker sınamasından AYRI bir bölümde durur ve yalnızca düğmeyle çalışır. ÜÇ AYRI DURUM KUTUCUĞU (her birinin kendi "↻ Sına" düğmesi + açılır çözüm rehberi var):
 *   1) Veritabanı: merkezi ayar tablosu (turnstile_ayar_getir) + herkese açık durum RPC'si (turnstile_durum_getir) — migration 0157
 *   2) Worker: _config.yml › turnstile_worker_url dolu mu ve Worker GET /saglik'e yanıt veriyor mu (TURNSTILE_SECRET tanımlı mı)
 *   3) İstemci: challenges.cloudflare.com betiği CSP'ye takılmadan yükleniyor mu ve Site Key geçerli + bu alan adına izinli mi
 * Hiçbir secret okunmaz/gösterilmez. innerHTML YOK, satır içi stil YOK (CSP).
 */
import { supabase } from "../core/supabase-client.js";
import { hata as trHata } from "../core/hata-metni.js";
import { workerUrl, workerBul } from "../core/worker-envanteri.js";
import { ucDene, teshisEt, ozetle } from "./sinama-motoru.js";
import { rehberAkordeon } from "./rehber-akordeon.js";
import { izgaraKutusu, elOlustur } from "./kart-izgara.js";

const API = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

function el(t, oz = {}, ...c) {
  const n = document.createElement(t);
  for (const [k, v] of Object.entries(oz)) { if (v == null || v === false) continue; if (k === "class") n.className = v; else if (k === "text") n.textContent = (v === "null" || v === "undefined" || v === "NaN" ? "—" : v); else n.setAttribute(k, v === true ? "" : String(v)); }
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

/** Adım 2 — Worker: merkezi envanterdeki adres + çoklu uç (/saglik → /health → /) ve CORS/DNS/zaman aşımı ayrımı */
export async function workerSina() {
  const w = workerBul("turnstile-dogrulama-worker");
  const taban = workerUrl(w);
  if (!/^https:\/\//.test(taban)) return { seviye: "hata", kod: "http_404", metin: `Worker adresi geçersiz ("${String(taban).slice(0, 60)}"). _config.yml › turnstile_worker_url https:// ile başlamalı.` };
  const { denemeler, secilen, cors } = await ucDene(taban, ["/saglik", "/health", "/"], { ms: 8000, durdur: (d) => d.ok || (d.durum > 0 && d.durum !== 404 && d.durum !== 405) });
  const kod = teshisEt(denemeler, { cors, yonetici: true });
  const ms = secilen?.ms ?? denemeler.reduce((a, d) => a + d.ms, 0);
  if (kod !== "ok") { const o = ozetle(kod, { ms, denemeler }); return { seviye: o.seviye, kod, metin: `Worker: ${o.metin}.` }; }
  const v = secilen.veri;
  if (v && v.secret_tanimli === false) return { seviye: "hata", kod: "secret_eksik", metin: `Worker ayakta (${ms} ms) ama TURNSTILE_SECRET tanımlı değil. Worker › Settings › Variables and Secrets bölümünden ekleyip yeniden deploy et.` };
  if (v && v.yonetim_hazir === false) return { seviye: "uyari", kod: "secret_eksik", metin: `Worker ayakta ve TURNSTILE_SECRET tanımlı (${ms} ms), ancak Supabase yönetim Secret'larından biri eksik (captcha otomatik eşitlenemez).` };
  return { seviye: ms > 3000 ? "uyari" : "ok", kod: "ok", metin: `Worker ayakta ve TURNSTILE_SECRET tanımlı (${ms} ms${ms > 3000 ? ", yavaş" : ""}${secilen.yol !== "/saglik" ? `; çalışan uç: ${secilen.yol}` : ""}).` };
}

/* İstemci sınamaları ARDIŞIK çalışır (kilit): iki sınama aynı anda widget çizerse aralıklı hata ("3) İstemci") oluşuyordu. */
let sira = Promise.resolve();
const kilitli = (fn) => { const s = sira.then(fn, fn); sira = s.catch(() => {}); return s; };
const GEÇİCİ_KOD = /^(300|600|110600|1106)/;

/** api.js ZATEN sayfada (layout önyükleme / auth) varsa İKİNCİ KEZ eklenmez (çift yükleme aralıklı hata verir); yüklenmesi beklenir. */
function betikHazir(zamanAsimiMs = 12000) {
  return new Promise((coz, reddet) => {
    if (window.turnstile?.render) { coz(); return; }
    const var_ = document.querySelector('script[src*="challenges.cloudflare.com/turnstile/v0/api.js"]');
    const baslangic = Date.now();
    const bekle = () => { if (window.turnstile?.render) coz(); else if (Date.now() - baslangic > zamanAsimiMs) reddet(new Error("yuklenemedi")); else setTimeout(bekle, 150); };
    if (var_) { var_.addEventListener("error", () => reddet(new Error("yuklenemedi")), { once: true }); bekle(); return; }
    const s = el("script", { src: API, async: true, defer: true });
    s.addEventListener("load", () => bekle()); s.addEventListener("error", () => reddet(new Error("yuklenemedi")));
    document.head.append(s);
  });
}

/** Adım 3 — istemci: betik yüklenir (CSP ihlali dinlenir) → İZOLE kapsayıcıda widget çizilir → belirteç gelirse Site Key + alan adı geçerlidir.
 *  Her deneme kendi kapsayıcısını kullanır ve turnstile.remove() ile temizler; geçici hata kodlarında (300xxx/600xxx) bir kez kendiliğinden yeniden dener. */
export function istemciSina({ zamanAsimiMs = 20000 } = {}) { return kilitli(() => istemciSinaIc({ zamanAsimiMs })); }
async function istemciSinaIc({ zamanAsimiMs }) {
  const siteKey = meta("turnstile-sitekey");
  if (!siteKey) return { seviye: "hata", kod: "site_key", metin: "Site Key boş. _config.yml › turnstile_sitekey alanına Cloudflare'deki herkese açık Site Key'i yaz." };
  const bir = (deneme) => new Promise((coz) => {
    let bitti = false, widgetId = null, kap = null, zamanlayici = null;
    const bitir = (sonuc) => {
      if (bitti) return; bitti = true; clearTimeout(zamanlayici); document.removeEventListener("securitypolicyviolation", csp);
      try { if (widgetId != null && window.turnstile?.remove) window.turnstile.remove(widgetId); } catch { /* yok say */ }
      kap?.remove(); coz(sonuc);
    };
    const csp = (e) => { if (String(e.blockedURI || "").includes("challenges.cloudflare.com")) bitir({ seviye: "hata", kod: "csp", metin: `Tarayıcı güvenlik politikası (CSP) Turnstile'ı engelledi (${e.violatedDirective}). _headers ve _layouts/default.html içindeki script-src/frame-src/connect-src'ye https://challenges.cloudflare.com ekle.` }); };
    document.addEventListener("securitypolicyviolation", csp);
    zamanlayici = setTimeout(() => bitir({ seviye: "uyari", kod: "zaman_asimi", metin: `Betik yüklendi ama ${Math.round(zamanAsimiMs / 1000)} sn içinde doğrulama sonucu gelmedi. Etkileşim istenmiş ya da ağ yavaş olabilir; tekrar dene.` }), zamanAsimiMs);
    betikHazir().then(() => {
      if (bitti) return;
      if (!window.turnstile?.render) { bitir({ seviye: "hata", kod: "betik", metin: "Betik yüklendi ama Turnstile başlatılamadı (tarayıcı eklentisi/reklam engelleyici engellemiş olabilir)." }); return; }
      kap = el("div", { class: "sd-turnstile-test", "aria-hidden": "true", "data-deneme": String(deneme) }); document.body.append(kap);   // izole, benzersiz kapsayıcı
      try {
        widgetId = window.turnstile.render(kap, {
          sitekey: siteKey, appearance: "interaction-only", action: "sistem_sinama", retry: "never", "refresh-expired": "manual",
          callback: () => bitir({ seviye: "ok", kod: "ok", metin: "Betik CSP'ye takılmadan yüklendi; Site Key geçerli ve bu alan adı için izinli (deneme belirteci alındı)." }),
          "error-callback": (kod) => {
            const k = String(kod || "");
            let m = `Turnstile hata verdi (kod ${k || "?"}).`, gecici = false;
            if (/^1102/.test(k)) m = `Site Key bu alan adına izinli değil (kod ${k}). Cloudflare › Turnstile › widget › Hostname listesine ${location.hostname} ekle.`;
            else if (/^1101|^1100/.test(k)) m = `Site Key geçersiz görünüyor (kod ${k}). _config.yml › turnstile_sitekey değerini Cloudflare'dekiyle karşılaştır.`;
            else if (GEÇİCİ_KOD.test(k)) { m = `Doğrulama tamamlanamadı (kod ${k}). Tarayıcı ya da ağ engeli olabilir.`; gecici = true; }
            else if (/^11/.test(k)) m = `Site Key / widget yapılandırma hatası (kod ${k}).`;
            bitir({ seviye: "hata", kod: "istemci_hata", gecici, metin: m }); return true;
          },
          "timeout-callback": () => bitir({ seviye: "uyari", kod: "zaman_asimi", gecici: true, metin: "Doğrulama zaman aşımına uğradı; tekrar dene." }),
          "unsupported-callback": () => bitir({ seviye: "uyari", kod: "betik", metin: "Bu tarayıcı Turnstile'ı desteklemiyor." }),
        });
      } catch (h) { bitir({ seviye: "hata", kod: "betik", metin: `Turnstile çizilemedi: ${h?.message || "bilinmeyen hata"}.` }); }
    }).catch(() => bitir({ seviye: "hata", kod: "betik", metin: "Turnstile betiği (challenges.cloudflare.com) yüklenemedi: ağ, CSP ya da reklam engelleyici engelliyor olabilir." }));
  });
  let s = await bir(1);
  if (s.gecici) { await new Promise((q) => setTimeout(q, 1500)); s = await bir(2); if (s.gecici) s.metin += " (otomatik yeniden deneme de başarısız oldu)"; }
  else if (s.seviye === "ok") await new Promise((q) => setTimeout(q, 600));     // widget DOM'u tamamen temizlensin
  return s;
}

const ADIMLAR = [
  { kimlik: "veritabani", baslik: "1. Veritabanı Ayarları", alt: "ayar tablosu + durum RPC'si (migration 0157)", rehber: "turnstile_db", fn: veritabaniSina },
  { kimlik: "worker", baslik: "2. Doğrulama Worker'ı", alt: "turnstile-dogrulama-worker · TURNSTILE_SECRET", rehber: "turnstile_worker", fn: () => workerSina() },
  { kimlik: "istemci", baslik: "3. İstemci & Site Key", alt: "challenges.cloudflare.com betiği + Site Key + alan adı", rehber: "turnstile_istemci", fn: istemciSina },
];
const SEV = { ok: "ok", uyari: "uyari", hata: "hata" };

/** Üç kutucuk (ızgara). yonetici: yalnızca Site Sahibi/Admin çalıştırabilir. sonda parametresi geriye dönük uyumluluk için kabul edilir (kullanılmaz). */
export function turnstileSinamaKutusu({ yonetici }) {
  const hepsi = elOlustur("button", { type: "button", class: "sd-btn", id: "sd-turnstile-sina", text: "Turnstile'ı sına" });
  const ozet = elOlustur("p", { class: "muted", role: "status" });
  const sonuclar = {};
  const ogeler = ADIMLAR.map((a) => ({
    kimlik: a.kimlik, baslik: a.baslik, altBaslik: a.alt, seviye: "bekliyor", grup: "sorunlu", metin: "Henüz sınanmadı.",
    rehber: rehberAkordeon(a.rehber, {}),
    dugme: { metin: "↻ Sına", calistir: async () => {
      if (!yonetici) return { seviye: "uyari", metin: "Bu sınama yalnızca Admin ve Site Sahibi içindir." };
      let s; try { s = await a.fn(); } catch (h) { console.error("Turnstile sınaması:", h); s = { seviye: "hata", metin: trHata(h, "Beklenmeyen hata.") }; }
      sonuclar[a.kimlik] = s; ozetYaz();
      return { seviye: SEV[s.seviye] || "hata", grup: s.seviye === "ok" ? "saglikli" : "sorunlu", metin: s.metin, rehber: rehberAkordeon(a.rehber, {}) };
    } },
  }));
  const izgara = izgaraKutusu({
    id: "sd-turnstile-kart", baslik: "Cloudflare Turnstile",
    aciklama: "Üç şeyi sınar: veritabanı ayarları, doğrulama Worker'ı ve tarayıcıdaki Turnstile betiği + Site Key. Worker sınamasından ayrıdır; yalnızca düğmeyle çalışır.",
    durumlar: [{ kimlik: "tumu", etiket: "Tümü" }, { kimlik: "saglikli", etiket: "Sağlıklı" }, { kimlik: "sorunlu", etiket: "Sorunlu" }],
    aramaYer: "Adım ara...", ogeler, ustEylem: elOlustur("div", { class: "sd-eylemler" }, hepsi), altNot: ozet,
  });
  function ozetYaz() {
    const l = Object.values(sonuclar); if (!l.length) return;
    const kotu = l.filter((s) => s.seviye === "hata").length, uyari = l.filter((s) => s.seviye === "uyari").length;
    ozet.textContent = kotu ? `Sonuç: ${kotu} adımda sorun var. Kırmızı kutucuktaki rehberi aç.` : uyari ? "Sonuç: çalışıyor, ancak sarı kutucuğu kontrol et." : l.length < ADIMLAR.length ? `${l.length}/${ADIMLAR.length} adım sınandı.` : "Sonuç: Turnstile sistemi sağlıklı.";
  }
  hepsi.addEventListener("click", async () => {
    if (!yonetici) { ozet.textContent = "Bu sınama yalnızca Admin ve Site Sahibi içindir."; return; }
    hepsi.disabled = true; hepsi.classList.add("ui-yukleniyor");
    try { await izgara.hepsiniCalistir(); } finally { hepsi.disabled = false; hepsi.classList.remove("ui-yukleniyor"); }
  });
  return izgara.kok;
}
