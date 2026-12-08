/* assets/js/core/groq-limitler.js — Groq limitleri için TEK KAYNAK (tarayıcı + Worker kopyaları). Worker dosyalarındaki "GROQ LİMİTLERİ" bloğu bunun aynısıdır. */
// Yeni bir Groq kullanan Worker/araç eklenince bu bloğu kopyala ve 429'da groqLimitMesaji(), başarılı yanıtta groqLimitGozlem() kullan:
// sade "429" yerine hangi limitin dolduğunu, ne kadar sonra açılacağını ve güncel ücretsiz katman değerlerini Türkçe söyler.
export const GROQ_LIMIT_PLANLARI = [
  // Groq duyurusu (e-posta): 14 Aralık 2026'dan itibaren Ücretsiz katman — her MODEL için dakikada 10 / günde 100 istek; Whisper için ses: saatte 30 dk, günde 2 saat.
  { gecerli: "2026-12-14", ad: "Ücretsiz katman", sohbet: { rpm: 10, rpd: 100 }, ses: { rpm: 10, rpd: 100, saatSn: 1800, gunSn: 7200 } },
  // Önceki değerler (console.groq.com/docs/rate-limits, Developer tabanı) — yalnızca geçiş öncesi mesajlar için.
  { gecerli: "0000-01-01", ad: "Ücretsiz katman (önceki)", sohbet: { rpm: 30, rpd: 1000 }, ses: { rpm: 20, rpd: 2000, saatSn: 7200, gunSn: 28800 } },
];
export const GROQ_LIMIT_SAYFASI = "console.groq.com/settings/limits";
export function groqPlan(tarih = new Date()) { const g = new Date(tarih).toISOString().slice(0, 10); return GROQ_LIMIT_PLANLARI.find((p) => g >= p.gecerli) || GROQ_LIMIT_PLANLARI[GROQ_LIMIT_PLANLARI.length - 1]; }
export function groqSureYaz(sn) {
  sn = Math.max(0, Math.round(Number(sn) || 0)); if (sn < 60) return `${sn} sn`;
  const s = Math.floor(sn / 3600), d = Math.floor((sn % 3600) / 60);
  return s ? `${s} sa${d ? ` ${d} dk` : ""}` : `${d} dk${sn % 60 ? ` ${sn % 60} sn` : ""}`;
}
function groqBekleSn(metin, retryAfter) {
  const m = /try again in\s+((?:\d+(?:\.\d+)?d)?(?:\d+(?:\.\d+)?h)?(?:\d+(?:\.\d+)?m(?!s))?(?:\d+(?:\.\d+)?s)?(?:\d+(?:\.\d+)?ms)?)/i.exec(String(metin || ""));
  if (m && m[1]) { let t = 0; for (const [, n, b] of m[1].matchAll(/(\d+(?:\.\d+)?)(ms|d|h|m|s)/g)) t += Number(n) * ({ d: 86400, h: 3600, m: 60, s: 1, ms: 0.001 })[b]; if (t > 0) return Math.ceil(t); }
  const r = Number(retryAfter); return Number.isFinite(r) && r > 0 ? Math.ceil(r) : null;
}
const GROQ_TURLER = { RPM: "dakikalık istek", RPD: "günlük istek", TPM: "dakikalık token", TPD: "günlük token", ASH: "saatlik ses süresi", ASD: "günlük ses süresi" };
/** Groq 429 gövdesi + başlıklar → { mesaj, tur (RPM|RPD|TPM|TPD|ASH|ASD|null), bekle_sn, limit, kullanilan }. Gövde metni (error.message) ya da JSON olabilir. */
export function groqLimitMesaji({ govde, retryAfter, model, ses = false, tarih } = {}) {
  let ham = govde; if (govde && typeof govde === "object") ham = govde?.error?.message || govde?.message || JSON.stringify(govde);
  ham = String(ham || "");
  const tur = (/\((RPM|RPD|TPM|TPD|ASH|ASD)\)/.exec(ham) || [])[1] || null;
  const lim = /Limit\s+(\d+(?:\.\d+)?)\s*,\s*Used\s+(\d+(?:\.\d+)?)/i.exec(ham);
  const limit = lim ? Number(lim[1]) : null, kullanilan = lim ? Number(lim[2]) : null;
  const bekle = groqBekleSn(ham, retryAfter);
  const sesTur = tur === "ASH" || tur === "ASD";
  const deger = (v) => (sesTur ? groqSureYaz(v) : String(v));
  const p = groqPlan(tarih), s = p.ses, c = p.sohbet;
  const plan = ses || sesTur
    ? `${p.ad}: model başına dakikada ${s.rpm} / günde ${s.rpd} istek; Whisper ses süresi saatte ${groqSureYaz(s.saatSn)}, günde ${groqSureYaz(s.gunSn)}.`
    : `${p.ad}: model başına dakikada ${c.rpm} / günde ${c.rpd} istek.`;
  const ne = tur ? `Groq ${GROQ_TURLER[tur]} limitin doldu` : "Groq limitin doldu";
  const parca = [`${ne}${model ? ` (${model})` : ""}${limit != null ? `: ${deger(kullanilan)} / ${deger(limit)} kullanıldı` : ""}.`];
  if (bekle) parca.push(`Yaklaşık ${groqSureYaz(bekle)} sonra yeniden açılır${tur === "RPD" || tur === "TPD" || tur === "ASD" ? " (günlük sınır)" : ""}.`);
  else parca.push("Süre dolunca yeniden dene.");
  parca.push(plan, `Güncel değerler: ${GROQ_LIMIT_SAYFASI}`);
  return { mesaj: parca.join(" "), tur, bekle_sn: bekle, limit, kullanilan };
}
/** Başarılı yanıtın başlıklarını (x-ratelimit-limit-requests = günlük istek sınırı) beklenen plana göre denetler. Fark varsa { uyari, gozlenen } döner → kullanıcıya/yöneticiye bildirilir ve tarayıcı gözlenen değeri hatırlar. */
export function groqLimitGozlem(basliklar, { ses = false, tarih } = {}) {
  const al = (k) => (typeof basliklar?.get === "function" ? basliklar.get(k) : basliklar?.[k]);
  const gunluk = Number(al("x-ratelimit-limit-requests")); if (!Number.isFinite(gunluk) || gunluk <= 0) return null;
  const p = groqPlan(tarih), beklenen = (ses ? p.ses : p.sohbet).rpd;
  const gozlenen = { rpd: gunluk, tpm: Number(al("x-ratelimit-limit-tokens")) || null, zaman: new Date().toISOString() };
  if (gunluk === beklenen) return { uyari: null, gozlenen };
  return { uyari: `Groq bu hesap için günlük ${gunluk} istek sınırı bildiriyor; kayıtlı beklenti ${beklenen} (${p.ad}). Groq limitleri değişmiş ya da planın farklı olabilir; ${GROQ_LIMIT_SAYFASI} sayfasına bak ve gerekirse assets/js/core/groq-limitler.js içindeki değerleri güncelle.`, gozlenen };
}
// ==== /GROQ LİMİTLERİ ====

/** Tarayıcı: Worker'ın bildirdiği gözlenen limiti hatırlar (otomatik uyum); arayüz kayıtlı beklenti yerine bunu gösterebilir. */
export function groqGozlemiKaydet(gozlenen) { try { if (gozlenen && gozlenen.rpd) localStorage.setItem("groq_limit_gozlem", JSON.stringify(gozlenen)); } catch { /* yok say */ } }
export function groqGozlemiOku() { try { return JSON.parse(localStorage.getItem("groq_limit_gozlem") || "null"); } catch { return null; } }
