/**
 * assets/js/sistem-durumu/sinama-motoru.js — ÇOKLU OLASILIK DENEYEN AKILLI SINAMA MOTORU
 * ---------------------------------------------------------------------------------------------------------------------
 * Tek bir uca bakıp pes ETMEZ. Bir Worker (ya da Worker arkasındaki Render servisi) için sırasıyla olası uçları dener
 * (/saglik → /health → kök "/" → gerekirse Worker proxy ucu) ve HANGİ olasılığın çalıştığını ya da tam olarak hangi aşamada
 * takıldığını sınıflandırır:
 *   ok · saglik_ucu_yok · kimlik_gerekli · cors · csp · dns_ag · zaman_asimi · http_401 · http_403 · http_404 · http_429 · kapali · sunucu_hatasi
 * Ayırt etme hilesi: bir istek TypeError ile düşerse aynı adrese bir de { mode: "no-cors" } istek atılır. Bu ikincisi sonuçlanıyorsa sunucu
 * AYAKTA, sorun CORS başlığıdır; o da düşüyorsa DNS/ağ/TLS ya da workers.dev adresi sert kapatılmıştır. securitypolicyviolation olayı CSP'yi yakalar.
 * Hiçbir Secret değeri okunmaz. innerHTML yok, inline stil/olay yok (CSP).
 */
import { workerUrl, workerBul, eksikSecretlar, RENDER_SERVISLERI } from "../core/worker-envanteri.js";

export const ZAMAN_ASIMI = { hizli: 7000, normal: 10000, uyku: 70000 };
/** Yavaşlık uyarı eşikleri (ms): Cloudflare Worker 3 sn; Render/dış servis (Cobalt, yt-dlp, LibreOffice) uykudan uyanabildiği için 12 sn. */
export const YAVAS_MS = { worker: 3000, dis: 12000 };

/** Worker kotası harcayan HER sınama yalnızca Site Sahibi ve Yönetici içindir. Arayüzü atlayıp doğrudan çağıranlar da burada durur. */
export const YETKILI_ROLLER = ["owner", "admin"];
export const yetkiliRolMu = (rol) => YETKILI_ROLLER.includes(rol);
const YETKISIZ = (w) => ({ w, kod: "yetkisiz", seviye: "uyari", metin: "Bu sınama yalnızca Site Sahibi ve Admin içindir.", ms: 0, denemeler: [], veri: null, eksik: { zorunlu: [], istege: [], bilinen: false }, secilenYol: "" });

const olc = (t0) => Math.round(performance.now() - t0);

/** Tek deneme. Asla fırlatmaz. */
export async function tekDeneme(url, { ms = ZAMAN_ASIMI.normal, baslik = {}, yontem = "GET", json = true } = {}) {
  const t0 = performance.now(), k = new AbortController(), z = setTimeout(() => k.abort(), ms);
  let csp = null;
  const dinle = (e) => { if (String(e.blockedURI || "").includes(new URL(url, location.href).host)) csp = e.violatedDirective || "connect-src"; };
  document.addEventListener("securitypolicyviolation", dinle);
  try {
    const r = await fetch(url, { method: yontem, cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer", signal: k.signal, headers: baslik });
    let veri = null;
    if (json) { try { veri = await r.json(); } catch { /* JSON değil */ } }
    return { yol: new URL(url, location.href).pathname || "/", durum: r.status, ok: r.ok, veri, ms: olc(t0) };
  } catch (h) {
    const yol = new URL(url, location.href).pathname || "/";
    if (csp) return { yol, durum: 0, ok: false, veri: null, ms: olc(t0), hata: "csp", ayrinti: csp };
    if (h?.name === "AbortError") return { yol, durum: 0, ok: false, veri: null, ms: olc(t0), hata: "zaman_asimi" };
    return { yol, durum: 0, ok: false, veri: null, ms: olc(t0), hata: "ag" };
  } finally { clearTimeout(z); document.removeEventListener("securitypolicyviolation", dinle); }
}

/** CORS mu, DNS/ağ mı? no-cors istek sonuçlanırsa sunucu ayaktadır (yalnızca CORS başlığı eksiktir). */
export async function sunucuAyaktaMi(url, ms = 6000) {
  const k = new AbortController(), z = setTimeout(() => k.abort(), ms);
  try { await fetch(url, { mode: "no-cors", cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer", signal: k.signal }); return true; }
  catch { return false; }
  finally { clearTimeout(z); }
}

/**
 * Olası uçları sırayla dener; HTTP yanıtı alınır ve gövde işe yararsa durur.
 * @returns {{denemeler: object[], secilen: object|null, ayakta: boolean, cors: boolean}}
 */
export async function ucDene(taban, uclar, { ms, baslik = {}, durdur = (d) => d.ok } = {}) {
  const denemeler = [];
  let secilen = null, cors = false;
  for (const uc of uclar) {
    const d = await tekDeneme(`${taban}${uc}`, { ms, baslik });
    denemeler.push(d);
    if (durdur(d)) { secilen = d; break; }
    if (d.hata === "zaman_asimi" || d.hata === "csp") break;               // aynı adres → aynı sonuç; boşuna bekleme
    if (d.hata === "ag" && !cors) {                                        // CORS mu DNS mi? bir kez ayırt et
      cors = await sunucuAyaktaMi(`${taban}${uc}`);
      d.cors = cors;
      if (!cors) break;                                                    // DNS/TLS/kapatılmış: diğer uçlar da düşer
    }
  }
  const ayakta = cors || denemeler.some((d) => d.durum > 0);
  return { denemeler, secilen, ayakta, cors };
}

const UC_YOKTU = new Set([404, 405, 501]);

/** Deneme listesini tek bir teşhis koduna indirger. */
export function teshisEt(denemeler, { cors = false, yonetici = false } = {}) {
  const son = denemeler[denemeler.length - 1];
  const ilk = denemeler[0];
  const hicYanitYok = denemeler.every((d) => !d.durum);
  if (denemeler.some((d) => d.hata === "csp")) return "csp";
  if (hicYanitYok) {
    if (denemeler.some((d) => d.hata === "zaman_asimi")) return "zaman_asimi";
    return cors || denemeler.some((d) => d.cors) ? "cors" : "dns_ag";
  }
  const iyi = denemeler.find((d) => d.ok);
  if (iyi) return iyi === ilk || !UC_YOKTU.has(ilk?.durum) ? "ok" : "saglik_ucu_yok_ama_ayakta";
  if (denemeler.some((d) => d.durum === 503 && d.veri?.kapali)) return "kapali";
  if (denemeler.some((d) => d.durum === 429)) return "http_429";
  if (denemeler.some((d) => d.durum === 401)) return yonetici ? "http_401" : "kimlik_gerekli";
  if (denemeler.some((d) => d.durum === 403)) return "http_403";
  if (denemeler.some((d) => d.durum >= 500)) return "sunucu_hatasi";
  if (denemeler.every((d) => d.durum === 404 || d.durum === 405)) return "http_404";
  return `http_${son?.durum || 0}`;
}

/** Teşhis → görünür seviye ve tek cümlelik Türkçe sonuç. */
export function ozetle(kod, { ms = 0, denemeler = [], etiket = "Worker", secilenYol = "", yavasMs = YAVAS_MS.worker } = {}) {
  const uclar = denemeler.map((d) => `${d.yol}${d.durum ? ` → ${d.durum}` : ` → ${{ zaman_asimi: "zaman aşımı", csp: "CSP engeli", ag: "ağ/CORS hatası" }[d.hata] || "yanıt yok"}`}`).join(" · ");
  switch (kod) {
    case "ok": return { seviye: ms > yavasMs ? "uyari" : "ok", metin: `yanıt veriyor · ${ms} ms${ms > yavasMs ? " (yavaş)" : ""}${secilenYol && secilenYol !== "/saglik" ? ` · çalışan uç: ${secilenYol}` : ""}` };
    case "saglik_ucu_yok_ama_ayakta": return { seviye: "uyari", metin: `ayakta ama /saglik ucu yok (${uclar}). Worker'ı güncel sürümle yeniden dağıt; o zamana dek yalnızca ulaşılabilirlik doğrulanır` };
    case "kimlik_gerekli": return { seviye: "ok", metin: `ayakta · ${ms} ms (sağlık ayrıntısı oturum ister; ${uclar})` };
    case "kapali": return { seviye: "uyari", metin: "panelden KAPATILMIŞ ya da günlük sınırı doldu (Worker 503 ile reddediyor)" };
    case "csp": return { seviye: "hata", metin: `tarayıcı güvenlik politikası (CSP) bağlantıyı ENGELLEDİ (${denemeler.find((d) => d.hata === "csp")?.ayrinti || "connect-src"})` };
    case "cors": return { seviye: "hata", metin: `sunucu AYAKTA ama CORS başlığı yok: tarayıcı yanıtı okuyamıyor (${uclar})` };
    case "dns_ag": return { seviye: "hata", metin: `adrese hiç ulaşılamadı (DNS/ağ/TLS): Worker silinmiş, adı değişmiş ya da workers.dev adresi sert kapatılmış olabilir (${uclar})` };
    case "zaman_asimi": return { seviye: "hata", metin: `zaman aşımı (${uclar}); uykudaki servis uyanıyor ya da Cloudflare yanıt vermiyor olabilir` };
    case "http_401": return { seviye: "uyari", metin: "oturum Worker tarafından kabul edilmedi (HTTP 401): oturum süresi dolmuş olabilir" };
    case "http_403": return { seviye: "uyari", metin: `erişim reddedildi (HTTP 403): bu sayfanın alan adı Worker'ın izinli listesinde değil ya da yetkin yok (${uclar})` };
    case "http_404": return { seviye: "hata", metin: `Worker bu adreste yok ya da hiçbir uca yanıt vermiyor (HTTP 404; ${uclar})` };
    case "http_429": return { seviye: "uyari", metin: "hız/kota sınırı (HTTP 429): günlük istek sınırı dolmuş ya da Cloudflare kısıtlıyor" };
    case "sunucu_hatasi": return { seviye: "hata", metin: `Worker hata veriyor (${uclar})` };
    default: return { seviye: "uyari", metin: `beklenmeyen yanıt (${uclar})` };
  }
}

/**
 * Bir envanter Worker'ını sınar. jeton: oturum erişim belirteci ("!" ile işaretli uçlar için). Çıktı kartı doğrudan çizilebilir.
 * @returns {Promise<{w, kod, seviye, metin, ms, denemeler, veri, eksik, secilenYol}>}
 */
export async function workerSina(w, { jeton = "", yonetici = false } = {}) {
  const o = typeof w === "string" ? workerBul(w) : w;
  if (yonetici !== true) return YETKISIZ(o);                        // varsayılan: REDDET (Worker kotası harcanmaz)
  const taban = workerUrl(o);
  const t0 = performance.now();
  const sablonlar = o.saglik?.length ? o.saglik : ["/saglik"];
  const uclar = [...new Set([...sablonlar.map((u) => u.replace(/^!/, "")), "/health", "/"])];
  const kimlikli = sablonlar.some((u) => u.startsWith("!"));
  const baslik = kimlikli && jeton ? { Authorization: `Bearer ${jeton}` } : {};
  const { denemeler, secilen, cors } = await ucDene(taban, uclar, {
    baslik, ms: kimlikli ? ZAMAN_ASIMI.uyku : ZAMAN_ASIMI.normal,
    durdur: (d) => d.ok || (d.durum > 0 && !UC_YOKTU.has(d.durum)),   // anlamlı bir HTTP yanıtı (401/403/429/5xx dahil) alındıysa dur; 404/405 ise sıradaki ucu dene
  });
  let kod = teshisEt(denemeler, { cors, yonetici });
  if (kimlikli && !jeton && (kod === "http_401" || kod === "kimlik_gerekli")) kod = "kimlik_gerekli";
  const ms = secilen?.ms ?? olc(t0);
  const veri = secilen?.veri && typeof secilen.veri === "object" ? secilen.veri : null;
  const eksik = eksikSecretlar(o, veri);
  let { seviye, metin } = ozetle(kod, { ms, denemeler, etiket: o.etiket, secilenYol: secilen?.yol, yavasMs: o.render ? YAVAS_MS.dis : YAVAS_MS.worker });
  // Render arkasındaki Worker'da uzun ilk yanıt, ücretsiz sunucunun uykudan uyanmasıdır; arıza değildir.
  if (o.render && kod === "ok" && ms > YAVAS_MS.dis) { seviye = "ok"; metin = `yanıt veriyor · ${ms} ms (Render sunucusu uykudan uyandı; sonraki sınama hızlı olur)`; }
  if (kod === "ok" && eksik.zorunlu.length) { seviye = "hata"; metin = `ayakta · ${ms} ms ama ŞU SECRET/AYAR EKSİK: ${eksik.zorunlu.map((e) => `${e.ad} (${e.etki})`).join("; ")}`; kod = "secret_eksik"; }
  else if (kod === "ok" && eksik.istege.length) metin += " · İsteğe bağlı ek servis kapalı";
  else if (kod === "ok" && eksik.bilinen) metin += " · tanımlı Secret'ların hepsi görünüyor";
  return { w: o, kod, seviye, metin, ms, denemeler, veri, eksik, secilenYol: secilen?.yol || "" };
}

/**
 * Render servislerini Worker proxy'si üzerinden sınar (Worker'lar kendi içinde /saglik → /health → /healthz → / dener ve denemeleri raporlar).
 * İsteğe bağlı: <meta name="render-<id>-url"> verilmişse önce TARAYICIDAN doğrudan çoklu uç denenir (CSP connect-src *.onrender.com izinli).
 */
export async function renderSina(servis, { jeton, ortak = {}, yonetici = false } = {}) {
  if (yonetici !== true) return { ...YETKISIZ(null), servis };
  const sonuc = { servis, kod: "bilinmiyor", seviye: "uyari", metin: "", ms: 0, denemeler: [], dogrudan: null, veri: null };
  const t0 = performance.now();
  const dogrudanAdres = typeof document !== "undefined" ? document.querySelector(`meta[name="${servis.metaAdres}"]`)?.content?.trim().replace(/\/+$/, "") : "";
  if (dogrudanAdres && /^https:\/\//.test(dogrudanAdres)) {
    const d = await ucDene(dogrudanAdres, ["/saglik", "/health", "/healthz", "/"], { ms: ZAMAN_ASIMI.uyku });
    sonuc.dogrudan = { denemeler: d.denemeler, cors: d.cors, ayakta: d.ayakta };
    if (d.secilen) { sonuc.ms = d.secilen.ms; sonuc.denemeler = d.denemeler; sonuc.veri = d.secilen.veri; sonuc.kod = "ok"; sonuc.seviye = "ok"; sonuc.metin = `tarayıcıdan doğrudan yanıt veriyor (${d.secilen.yol}) · ${d.secilen.ms} ms`; return sonuc; }
  }
  // Worker proxy: Worker kendi tarafında olası uçları dener ve ayrıntı (denemeler) döndürür
  const w = workerBul(servis.workerAd);
  const taban = workerUrl(w);
  const baslik = jeton ? { Authorization: `Bearer ${jeton}` } : {};
  const proxy = ortak.proxyYaniti || await tekDeneme(`${taban}/saglik`, { ms: 110000, baslik });
  sonuc.ms = proxy.ms || olc(t0);
  if (!proxy.durum) {
    const d = [proxy]; const cors = proxy.hata === "ag" ? await sunucuAyaktaMi(`${taban}/saglik`) : false; proxy.cors = cors;
    sonuc.kod = teshisEt(d, { cors, yonetici: true }); sonuc.denemeler = d;
    const o = ozetle(sonuc.kod, { ms: sonuc.ms, denemeler: d }); sonuc.seviye = o.seviye; sonuc.metin = `${w?.etiket || servis.workerAd} vekil Worker'ına ulaşılamadı: ${o.metin}`; return sonuc;
  }
  if (proxy.durum === 401 || proxy.durum === 403) { sonuc.kod = proxy.durum === 401 ? "http_401" : "http_403"; sonuc.seviye = "uyari"; sonuc.metin = proxy.durum === 401 ? "oturum süresi dolmuş (HTTP 401); çıkış yapıp yeniden gir" : "bu sınama yalnızca Admin ve Site Sahibi içindir (HTTP 403)"; return sonuc; }
  if (proxy.durum === 503 && proxy.veri?.kapali) { sonuc.kod = "kapali"; sonuc.seviye = "uyari"; sonuc.metin = "vekil Worker panelden KAPATILMIŞ"; return sonuc; }
  if (!proxy.ok || !proxy.veri) { sonuc.kod = proxy.durum >= 500 ? "sunucu_hatasi" : "http_404"; sonuc.seviye = "hata"; sonuc.metin = `vekil Worker beklenmeyen yanıt verdi (HTTP ${proxy.durum})`; return sonuc; }
  const v = proxy.veri[servis.alan];
  sonuc.veri = v || null;
  if (!v || v.yapilandirildi === false) { sonuc.kod = "yapilandirilmadi"; sonuc.seviye = "uyari"; sonuc.metin = `Worker'da adres tanımlı değil (${servis.secretlar.join(" / ")})`; return sonuc; }
  sonuc.denemeler = Array.isArray(v.denemeler) ? v.denemeler : [];
  if (!v.ulasilabilir) {
    sonuc.kod = v.neden_kodu || (/zaman/.test(v.neden || "") ? "zaman_asimi" : "dns_ag");
    sonuc.seviye = "hata";
    const uclar = sonuc.denemeler.map((d) => `${d.yol} → ${d.durum || d.hata || "yanıt yok"}`).join(" · ");
    sonuc.metin = `ulaşılamadı (${v.neden || "bilinmiyor"}, ${v.ms ?? sonuc.ms} ms${uclar ? `; denenen uçlar: ${uclar}` : ""})`;
    return sonuc;
  }
  const ek = [];
  if (v.surum) ek.push(`sürüm ${v.surum}`);
  if (v.yol && v.yol !== "/saglik") ek.push(`çalışan uç: ${v.yol}`);
  if ("deno" in v) ek.push(`deno ${v.deno ? "✓" : "✗"}`);
  if ("ffmpeg" in v) ek.push(`ffmpeg ${v.ffmpeg ? "✓" : "✗"}`);
  if ("soffice" in v) ek.push(`LibreOffice ${v.soffice ? "✓" : "✗"}`);
  if (v.auth_sorunu) ek.push("⚠ kimlik doğrulama sorunu (Cobalt API_AUTH_REQUIRED=1 ama geçerli anahtar yok)");
  const kotu = v.auth_sorunu || v.deno === false || v.ffmpeg === false || v.soffice === false;
  sonuc.kod = v.auth_sorunu ? "render_auth" : kotu ? "render_yetenek" : "ok";
  sonuc.seviye = kotu ? "uyari" : "ok";
  const msV = v.ms ?? sonuc.ms;
  sonuc.metin = `yanıt veriyor · ${msV} ms${msV > YAVAS_MS.dis ? " (çok yavaş)" : msV > 8000 ? " (uykudan uyanmış)" : ""}${ek.length ? ` · ${ek.join(" · ")}` : ""}`;
  sonuc.ms = msV;
  return sonuc;
}

export { RENDER_SERVISLERI };
