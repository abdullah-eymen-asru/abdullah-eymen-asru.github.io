// ============================================================================
// supabase/functions/hesap-var-mi/index.ts — "Hesabım ve verilerim var mı?" (KVKK/GDPR) — migration 0185
//
// AKIŞ: Giriş ekranından kişi e-postasını yazar → EKRANDA HER ZAMAN AYNI NÖTR CEVAP ("Sonucu e-postana gönderdik") →
//   • hesap VARSA  → o adrese "bu adrese kayıtlı hesap var (giriş yöntemleri, kayıt tarihi, tutulan veri türleri)" e-postası;
//   • hesap YOKSA  → o adrese "bu adres için hesap ve kişisel veri kaydı BULUNAMADI" e-postası (referans no + UTC zamanı; KVKK/GDPR kanıtı).
// Hesap ASLA oluşturulmaz. Sonuç yalnızca e-posta sahibinin posta kutusuna gider → hesap numaralandırma (enumeration) sızıntısı yok.
//
// GÜVENLİK: service_role anahtarı Supabase'in kendi ortamından gelir (kodda/repoda YOK). Hız sınırı: aynı e-posta 3/saat, aynı IP 10/saat
// (Turnstile KAPALIYSA IP için 3/saat). Turnstile Kontrol Merkezi'nde bu modül için AÇIKSA belirteç ZORUNLU ve sunucuda doğrulanır (TURNSTILE_SECRET gerekir; yoksa 503).
// ÖZELLİK ANAHTARI (migration 0186): kapalıyken sorgu kabul edilmez (403 kapali), e-posta gitmez. Her sorgu Veri Sorgu Makbuzu olarak (maskeli e-posta) kaydedilir.
// E-POSTA: TR + EN, satır içi CSS, düz metin yedeği (sablonYap).
//
// SECRET'LAR (Supabase › Edge Functions › Secrets): OZET_TUZ (İSTEĞE BAĞLI ama ÖNERİLİR: uzun rastgele metin; e-posta/IP özetleri HMAC-SHA256 olur)
//   EPOSTA_SAGLAYICI (brevo|resend|gmail; yoksa brevo) + sağlayıcıya göre anahtarlar → gönderici kodu bu dosyanın içinde
//   TURNSTILE_SECRET (Turnstile Secret Key; Turnstile bu sayfa için açıkken ZORUNLU → rehber/02 'TURNSTILE_SECRET')
// Deploy:  Supabase Dashboard › Edge Functions › hesap-var-mi › Code: bu dosyanın TAMAMINI yapıştır › Deploy. ('Verify JWT' ayarını KAPAT: bu fonksiyon girişsiz çağrılır)
//          CLI GEREKMEZ. Bu dosya TEK BAŞINA çalışır; başka dosya (_shared vb.) import etmez — Dashboard yalnızca tek dosya deploy eder.
// ============================================================================
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
// ---- E-POSTA GÖNDERİCİ (Dashboard tek dosya deploy ettiği için buraya gömülü; ayrı _shared dosyası YOK) ----
type Eposta = { kime: string; konu: string; html: string; metin: string; yanitAdresi?: string };
type Sonuc = { ok: boolean; saglayici: string; hata?: string };

const env = (k: string) => Deno.env.get(k) ?? "";
const saglayici = () => (env("EPOSTA_SAGLAYICI") || "brevo").toLowerCase();

function epostaYapilandirildi(): boolean {
  switch (saglayici()) {
    case "resend": return Boolean(env("RESEND_API_KEY") && env("MAIL_GONDEREN"));
    case "gmail": return Boolean(env("GMAIL_ADRES") && env("GMAIL_UYGULAMA_SIFRESI"));
    default: return Boolean(env("BREVO_API_KEY") && env("MAIL_GONDEREN"));
  }
}

async function brevo(m: Eposta): Promise<Sonuc> {
  const r = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST", headers: { "api-key": env("BREVO_API_KEY"), "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      sender: { email: env("MAIL_GONDEREN"), name: env("MAIL_GONDEREN_AD") || "Site bildirimi" }, to: [{ email: m.kime }],
      replyTo: m.yanitAdresi ? { email: m.yanitAdresi } : { email: env("MAIL_GONDEREN") }, subject: m.konu, htmlContent: m.html, textContent: m.metin,
    }),
  });
  return r.ok ? { ok: true, saglayici: "brevo" } : { ok: false, saglayici: "brevo", hata: `Brevo ${r.status}` };
}

async function resend(m: Eposta): Promise<Sonuc> {
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST", headers: { Authorization: `Bearer ${env("RESEND_API_KEY")}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: env("MAIL_GONDEREN"), to: [m.kime], subject: m.konu, html: m.html, text: m.metin, reply_to: m.yanitAdresi }),
  });
  return r.ok ? { ok: true, saglayici: "resend" } : { ok: false, saglayici: "resend", hata: `Resend ${r.status}` };
}

// ---- Gmail SMTP: KENDİ MIME + SMTP istemcimiz (denomailer kaldırıldı) ----------------------------------------------------------------
// Neden: denomailer uzun/Türkçe karakterli konu satırını yanlış katlayıp üst bilgileri gövdeye döküyordu (konu "=?utf-8?Q?...", gövdede "From:/To:/Content-Type" görünüyordu).
// Burada: konu RFC 2047 (UTF-8 base64, ≤75 karakterlik kelimeler, karakter sınırında bölünür), gövdeler base64 (76 sütun) → Gmail, Outlook, Apple Mail,
// Proton Mail vb. TÜM istemcilerde aynı görünür. multipart/alternative: önce düz metin, sonra HTML.
const enc = new TextEncoder();
const b64 = (u: Uint8Array) => { let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const b64Satir = (u: Uint8Array) => (b64(u).match(/.{1,76}/g) ?? []).join("\r\n");
/** RFC 2047 encoded-word dizisi; ASCII ise olduğu gibi. Karakter (kod noktası) sınırında böler. */
function baslikKodla(metin: string): string {
  const temiz = metin.replace(/[\r\n]+/g, " ").trim();
  if (/^[\x20-\x7e]*$/.test(temiz)) return temiz;
  const parcalar: string[] = []; let tampon = "";
  for (const ch of temiz) {
    if (enc.encode(tampon + ch).length > 36) { parcalar.push(tampon); tampon = ""; }
    tampon += ch;
  }
  if (tampon) parcalar.push(tampon);
  return parcalar.map((p) => `=?UTF-8?B?${b64(enc.encode(p))}?=`).join("\r\n ");
}
const adresTemiz = (a: string) => a.replace(/[\r\n<>"]/g, "").trim();
function mimeOlustur(o: { gonderen: string; gonderenAd: string; kime: string; yanit?: string; konu: string; html: string; metin: string }): string {
  const sinir = `=_asru_${crypto.randomUUID().replace(/-/g, "")}`;
  const alan = adresTemiz(o.gonderen).split("@")[1] || "localhost";
  const satirlar = [
    `From: ${baslikKodla(o.gonderenAd)} <${adresTemiz(o.gonderen)}>`,
    `To: <${adresTemiz(o.kime)}>`,
    ...(o.yanit ? [`Reply-To: <${adresTemiz(o.yanit)}>`] : []),
    `Subject: ${baslikKodla(o.konu)}`,
    `Date: ${new Date().toUTCString().replace("GMT", "+0000")}`,
    `Message-ID: <${crypto.randomUUID()}@${alan}>`,
    "MIME-Version: 1.0",
    "Auto-Submitted: auto-generated",
    "X-Auto-Response-Suppress: All",
    `Content-Type: multipart/alternative; boundary="${sinir}"`,
    "",
    `--${sinir}`, 'Content-Type: text/plain; charset="UTF-8"', "Content-Transfer-Encoding: base64", "", b64Satir(enc.encode(o.metin)),
    `--${sinir}`, 'Content-Type: text/html; charset="UTF-8"', "Content-Transfer-Encoding: base64", "", b64Satir(enc.encode(o.html)),
    `--${sinir}--`, "",
  ];
  return satirlar.join("\r\n");
}

type Baglanti = { read(p: Uint8Array): Promise<number | null>; write(p: Uint8Array): Promise<number>; close(): void };
/** Minimal SMTP istemcisi (örtük TLS). Çok satırlı cevapları ("250-...") sonuna kadar okur. */
async function smtpGonder(c: Baglanti, o: { kullanici: string; sifre: string; gonderen: string; kime: string; ileti: string }): Promise<void> {
  const dec = new TextDecoder(); let tampon = "";
  const oku = async (): Promise<{ kod: number; metin: string }> => {
    for (;;) {
      const satirlar = tampon.split("\r\n");
      for (let i = 0; i < satirlar.length - 1; i++) {
        if (/^\d{3} /.test(satirlar[i]) || /^\d{3}$/.test(satirlar[i])) {
          const metin = satirlar.slice(0, i + 1).join("\n"); tampon = satirlar.slice(i + 1).join("\r\n");
          return { kod: Number(satirlar[i].slice(0, 3)), metin };
        }
      }
      const kutu = new Uint8Array(4096); const n = await c.read(kutu);
      if (n === null) throw new Error("SMTP bağlantısı kapandı");
      tampon += dec.decode(kutu.subarray(0, n));
    }
  };
  const yaz = async (satir: string) => { await c.write(enc.encode(satir + "\r\n")); };
  const bekle = async (kodlar: number[], ad: string) => { const r = await oku(); if (!kodlar.includes(r.kod)) throw new Error(`SMTP ${ad}: ${r.metin.slice(0, 120)}`); return r; };
  await bekle([220], "karşılama");
  await yaz("EHLO asru.local"); await bekle([250], "EHLO");
  await yaz(`AUTH PLAIN ${b64(enc.encode(`\0${o.kullanici}\0${o.sifre}`))}`); await bekle([235], "kimlik doğrulama");
  await yaz(`MAIL FROM:<${adresTemiz(o.gonderen)}>`); await bekle([250], "MAIL FROM");
  await yaz(`RCPT TO:<${adresTemiz(o.kime)}>`); await bekle([250, 251], "RCPT TO");
  await yaz("DATA"); await bekle([354], "DATA");
  // nokta-doldurma (satır başındaki "." → "..") + bitiş "\r\n.\r\n"
  const govde = o.ileti.split("\r\n").map((l) => (l.startsWith(".") ? "." + l : l)).join("\r\n");
  await c.write(enc.encode(govde + "\r\n.\r\n")); await bekle([250], "ileti kabulü");
  try { await yaz("QUIT"); } catch { /* yok say */ }
}

async function gmail(m: Eposta): Promise<Sonuc> {
  // smtp.gmail.com:465 (örtük TLS). Supabase Edge ortamında 25/587 engellidir; 465 çalışmazsa Brevo kullan.
  const adres = env("GMAIL_ADRES");
  let c: Baglanti | null = null;
  try {
    // deno-lint-ignore no-explicit-any
    c = await (Deno as any).connectTls({ hostname: "smtp.gmail.com", port: 465 });
    const ileti = mimeOlustur({ gonderen: adres, gonderenAd: env("MAIL_GONDEREN_AD") || "Site bildirimi", kime: m.kime, yanit: m.yanitAdresi, konu: m.konu, html: m.html, metin: m.metin });
    await smtpGonder(c!, { kullanici: adres, sifre: env("GMAIL_UYGULAMA_SIFRESI").replace(/\s+/g, ""), gonderen: adres, kime: m.kime, ileti });
    return { ok: true, saglayici: "gmail" };
  } catch (h) { return { ok: false, saglayici: "gmail", hata: `Gmail SMTP: ${String((h as Error)?.message || h).slice(0, 160)}` }; }
  finally { try { c?.close(); } catch { /* yok say */ } }
}

async function epostaGonder(m: Eposta): Promise<Sonuc> {
  try {
    const s = saglayici();
    return s === "resend" ? await resend(m) : s === "gmail" ? await gmail(m) : await brevo(m);
  } catch (h) { return { ok: false, saglayici: saglayici(), hata: `gönderim istisnası: ${String((h as Error)?.message || h).slice(0, 120)}` }; }
}

// ---- /E-POSTA GÖNDERİCİ ----

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
// Yeni anahtar sistemi (SUPABASE_PUBLISHABLE_KEYS / SUPABASE_SECRET_KEYS) varsa onu, yoksa eski otomatik değişkeni kullanır.
function sbAnahtar(yeni: string, eski: string): string {
  try { const k = JSON.parse(Deno.env.get(yeni) ?? "{}"); const v = k.default ?? Object.values(k)[0]; if (v) return String(v); } catch { /* eski değişkene düş */ }
  return Deno.env.get(eski)!;
}
const SERVICE_ROLE_KEY = sbAnahtar("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY");
const TURNSTILE_SECRET = Deno.env.get("TURNSTILE_SECRET") ?? "";

const ALLOWED_ORIGINS = ["https://abdullah-eymen-asru.pages.dev", "https://abdullah-eymen-asru.github.io", "http://localhost:4000"];
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const cors = (origin: string | null) => {
  const h: Record<string, string> = {
    "Access-Control-Allow-Headers": "authorization, content-type, apikey", "Access-Control-Allow-Methods": "POST, OPTIONS", "Content-Type": "application/json",
    // Güvenlik başlıkları: yanıt önbelleğe alınmaz, tür koklanmaz, çerçeveye gömülemez, referrer sızmaz.
    "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY", "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
    "Vary": "Origin",
  };
  if (origin && ALLOWED_ORIGINS.includes(origin)) h["Access-Control-Allow-Origin"] = origin;
  return h;
};
const json = (o: unknown, s: number, origin: string | null) => new Response(JSON.stringify(o), { status: s, headers: cors(origin) });
// E-posta / IP özeti: OZET_TUZ secret'ı VARSA HMAC-SHA256 (anahtarlı; veritabanı sızsa bile e-posta/IP sözlük saldırısıyla geri çözülemez),
// YOKSA düz SHA-256 (eski davranış). Secret sonradan eklenirse sayaçlar bir kez sıfırdan başlar (24 saatlik pencere olduğu için sorun olmaz).
const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b)).map((x) => x.toString(16).padStart(2, "0")).join("");
let hmacAnahtar: CryptoKey | null = null;
const ozet = async (m: string) => {
  const tuz = Deno.env.get("OZET_TUZ") ?? "";
  if (!tuz) return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(m)));
  hmacAnahtar ??= await crypto.subtle.importKey("raw", new TextEncoder().encode(tuz), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", hmacAnahtar, new TextEncoder().encode(m)));
};
const kac = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

async function turnstileGecerli(belirtec: string, ip: string): Promise<boolean> {
  try {
    const f = new FormData(); f.set("secret", TURNSTILE_SECRET); f.set("response", belirtec); if (ip) f.set("remoteip", ip);
    const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: f });
    return Boolean((await r.json())?.success);
  } catch { return false; }
}

// ============================================================================ E-POSTA ŞABLONU (TR + EN, satır içi CSS, düz metin yedeği)
type Sablon = { konu: string; html: string; metin: string };
const SITE_ADI = "Abdullah Eymen Asru";
const ANA_SITE = "https://abdullah-eymen-asru.github.io";
const YEDEK_SITE = "https://abdullah-eymen-asru.pages.dev";
const YONTEM: Record<string, [string, string]> = { email: ["E-posta + şifre", "Email + password"], google: ["Google ile giriş", "Sign in with Google"] };
const VERI_TURLERI: [string, string] = ["Profil bilgileri; hesabınla kullandığın bölümlere (notlar, yorumlar, dosyalar vb.) kaydettiğin içerikler", "Profile details and content you saved in sections used with your account (notes, comments, files, etc.)"];

function sablonYap(o: { var: boolean; s: Record<string, unknown> | null; eposta: string; referans: string; zaman: string; taban: string }): Sablon {
  const { eposta, referans, zaman, taban } = o; const bulundu = o.var; const s = o.s ?? {};
  const yontem = (Array.isArray(s.saglayicilar) ? (s.saglayicilar as string[]) : []).map((p) => YONTEM[p] ?? [p, p]);
  const yTR = yontem.map((x) => x[0]).join(", ") || "Belirtilmemiş"; const yEN = yontem.map((x) => x[1]).join(", ") || "Not specified";
  const tarih = String(s.kayit_tarihi ?? "").slice(0, 10) || "—";
  const evet = (b: unknown): [string, string] => (b ? ["Evet", "Yes"] : ["Hayır", "No"]);
  const dogr = evet(s.eposta_dogrulandi), prof = evet(s.profil);
  const konu = `Hesap ve Veri Sorgu Sonucu / Account & Data Inquiry Result — ${bulundu ? "Kayıt var / Record found" : "Kayıt yok / No record"}`;

  const satirlar = (d: "tr" | "en"): [string, string][] => bulundu
    ? (d === "tr"
      ? [["Giriş yöntemi", yTR], ["Kayıt tarihi", tarih], ["E-posta doğrulandı mı", dogr[0]], ["Profil kaydı", prof[0]], ["Bağlı veri türleri", VERI_TURLERI[0]], ...(s.askida ? [["Durum", "Hesap şu anda giriş için askıda"] as [string, string]] : [])]
      : [["Sign-in method", yEN], ["Registration date", tarih], ["Email verified", dogr[1]], ["Profile record", prof[1]], ["Linked data types", VERI_TURLERI[1]], ...(s.askida ? [["Status", "Account is currently suspended for sign-in"] as [string, string]] : [])])
    : (d === "tr" ? [["Sonuç", "Kayıtlı hesap ve kişisel veri bulunamadı"], ["Yeni hesap", "Bu sorguda hesap OLUŞTURULMADI"]] : [["Result", "No account or personal data found"], ["New account", "No account was CREATED by this inquiry"]]);

  const baslik = (d: "tr" | "en") => bulundu ? (d === "tr" ? "Bu e-posta adresine kayıtlı bir hesap VAR" : "An account IS registered with this email address") : (d === "tr" ? "Bu e-posta adresine kayıtlı hesap ve veri BULUNAMADI" : "NO account or data is registered with this email address");
  const giris = (d: "tr" | "en") => d === "tr"
    ? (bulundu ? `Bu e-posta adresi (${eposta}) için sitede bir hesap bulunuyor. Verilerini görmek, indirmek ya da hesabını silmek için giriş yapıp Hesabım bölümünü kullanabilirsin.` : `Bu e-posta adresi (${eposta}) için sitede kayıtlı bir hesap yoktur ve bu adrese bağlı kişisel veri kaydı bulunamamıştır. Adresin hiçbir yerde saklanmadı (yalnızca hız sınırı için geri döndürülemez özet tutulur). Daha önce bir hesabın olduysa ve silindiyse silme tamamlanmıştır; başka bir adresle hesap açmış olabilirsin.`)
    : (bulundu ? `An account exists on the site for this email address (${eposta}). Sign in and use the My Account section to view or download your data or delete your account.` : `There is no registered account and no personal data linked to this email address (${eposta}). Your address was not stored anywhere (only an irreversible digest is kept for rate limiting). If you once had an account and it was deleted, the deletion is complete; you may have registered with another address.`);

  const GR = "#0f172a", MAVI = "#1d4ed8", KENAR = "#e2e8f0", GRI = "#64748b";
  const kart = (d: "tr" | "en") => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid ${KENAR};border-radius:10px;border-collapse:separate;background:#f8fafc;margin:14px 0 4px">${satirlar(d).map(([k, v], n) => `<tr><td style="padding:10px 14px;width:38%;font:600 13px/1.4 Arial,Helvetica,sans-serif;color:${GRI};vertical-align:top;${n ? `border-top:1px solid ${KENAR};` : ""}">${kac(k)}</td><td style="padding:10px 14px;font:14px/1.5 Arial,Helvetica,sans-serif;color:${GR};vertical-align:top;${n ? `border-top:1px solid ${KENAR};` : ""}">${kac(v)}</td></tr>`).join("")}</table>`;
  const dugme = (yaz: string, href: string, dolu: boolean) => `<td style="padding:6px 8px 6px 0"><a href="${kac(href)}" target="_blank" rel="noopener" style="display:inline-block;padding:11px 18px;border-radius:8px;font:600 14px/1 Arial,Helvetica,sans-serif;text-decoration:none;${dolu ? `background:${MAVI};color:#ffffff;border:1px solid ${MAVI}` : `background:#ffffff;color:${MAVI};border:1px solid ${MAVI}`}">${kac(yaz)}</a></td>`;
  const eylem = (d: "tr" | "en") => `<table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:12px"><tr>${bulundu
    ? dugme(d === "tr" ? "Hesabım Sayfasına Git" : "Go to My Account", `${taban}/hesap/giris.html`, true) + dugme(d === "tr" ? "Şifremi Unuttum" : "Forgot Password", `${taban}/hesap/sifremi-unuttum.html`, false)
    : dugme(d === "tr" ? "Kayıt Ol" : "Sign Up", `${taban}/hesap/kayit.html`, true)}</tr></table>`;
  const bolum = (d: "tr" | "en") => `<h2 style="margin:0 0 8px;font:700 18px/1.35 Arial,Helvetica,sans-serif;color:${GR}">${kac(baslik(d))}</h2><p style="margin:0;font:14px/1.6 Arial,Helvetica,sans-serif;color:#334155">${kac(giris(d))}</p>${kart(d)}${eylem(d)}`;
  const etiket = (t: string) => `<p style="margin:0 0 10px;font:700 11px/1 Arial,Helvetica,sans-serif;letter-spacing:.08em;color:${GRI}">${t}</p>`;

  const html = `<!doctype html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${kac(konu)}</title></head>
<body style="margin:0;padding:0;background:#eef2f7"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef2f7"><tr><td align="center" style="padding:20px 10px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border:1px solid ${KENAR};border-radius:12px;border-collapse:separate;overflow:hidden">
<tr><td style="background:${GR};padding:20px 26px"><div style="font:700 18px/1.3 Arial,Helvetica,sans-serif;color:#ffffff">${kac(SITE_ADI)}</div><div style="margin-top:4px;font:13px/1.4 Arial,Helvetica,sans-serif;color:#cbd5e1">Hesap ve Veri Sorgu Sonucu · Account &amp; Data Inquiry Result</div></td></tr>
<tr><td style="padding:24px 26px 8px">${etiket("TÜRKÇE")}${bolum("tr")}</td></tr>
<tr><td style="padding:8px 26px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="border-top:1px solid ${KENAR};font-size:0;line-height:0;height:1px">&nbsp;</td></tr></table></td></tr>
<tr><td style="padding:8px 26px 24px">${etiket("ENGLISH")}${bolum("en")}</td></tr>
<tr><td style="padding:0 26px 24px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;border-radius:10px;border-collapse:separate"><tr><td style="padding:14px 16px;font:12px/1.6 Arial,Helvetica,sans-serif;color:${GRI}">
<strong style="color:#334155">Referans No / Reference:</strong> ${kac(referans)}<br><strong style="color:#334155">Sorgu zamanı (UTC) / Inquiry time (UTC):</strong> ${kac(zaman)}<br><strong style="color:#334155">Site / Yedek adres (Backup):</strong> ${kac(ANA_SITE.replace("https://", ""))} · ${kac(YEDEK_SITE.replace("https://", ""))}<br><br>
Bu sorguyu sen yapmadıysan bu e-postayı dikkate almayabilirsin; hesabında hiçbir değişiklik yapılmadı.<br>If you did not request this, you can ignore this email; no change was made to any account.</td></tr></table></td></tr>
</table></td></tr></table></body></html>`;

  const dizi = (d: "tr" | "en") => [baslik(d), "", giris(d), "", ...satirlar(d).map(([k, v]) => `• ${k}: ${v}`)].join("\n");
  const metin = [`${SITE_ADI} — Hesap ve Veri Sorgu Sonucu / Account & Data Inquiry Result`, "", "=== TÜRKÇE ===", dizi("tr"),
    bulundu ? `\nHesabım: ${taban}/hesap/giris.html\nŞifremi unuttum: ${taban}/hesap/sifremi-unuttum.html` : `\nKayıt ol: ${taban}/hesap/kayit.html`, "", "----------------------------------------", "", "=== ENGLISH ===", dizi("en"),
    bulundu ? `\nMy account: ${taban}/hesap/giris.html\nForgot password: ${taban}/hesap/sifremi-unuttum.html` : `\nSign up: ${taban}/hesap/kayit.html`, "", "----------------------------------------",
    `Referans No / Reference: ${referans}`, `Sorgu zamanı (UTC) / Inquiry time (UTC): ${zaman}`, `Site / Yedek adres (Backup): ${ANA_SITE} · ${YEDEK_SITE}`, "",
    "Bu sorguyu sen yapmadıysan bu e-postayı dikkate almayabilirsin; hesabında hiçbir değişiklik yapılmadı.", "If you did not request this, you can ignore this email; no change was made to any account."].join("\n");
  return { konu, html, metin };
}
// ============================================================================

Deno.serve(async (req) => {
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(origin) });
  if (req.method !== "POST") return json({ error: "yontem" }, 405, origin);
  if (!origin || !ALLOWED_ORIGINS.includes(origin)) return json({ error: "origin" }, 403, origin);

  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  // 1) Özellik anahtarı + Turnstile koşulu (migration 0186). Kapalıyken HİÇBİR sorgu kabul edilmez, e-posta gönderilmez.
  const host = new URL(origin).hostname;
  const alan = /(^|\.)github\.io$/.test(host) ? "github" : /(^|\.)pages\.dev$/.test(host) ? "pages" : "diger";
  const kos = await admin.rpc("hesap_sorgu_kosullar", { p_alan: alan });
  if (kos.error || !kos.data) return json({ error: "sunucu" }, 500, origin);   // 0186 çalıştırılmadıysa burada durur (güvenli yön)
  if (kos.data.acik !== true) return json({ error: "kapali" }, 403, origin);
  if (!epostaYapilandirildi()) return json({ error: "yapilandirma" }, 503, origin);

  let govde: { eposta?: string; belirtec?: string } = {};
  if (!(req.headers.get("content-type") ?? "").toLowerCase().includes("application/json")) return json({ error: "gecersiz" }, 415, origin);
  if (Number(req.headers.get("content-length") ?? "0") > 8192) return json({ error: "gecersiz" }, 413, origin);   // gövde en çok 8 KB (e-posta + Turnstile belirteci)
  try { const ham = await req.text(); if (ham.length > 8192) return json({ error: "gecersiz" }, 413, origin); govde = JSON.parse(ham); } catch { return json({ error: "gecersiz" }, 400, origin); }
  if (!govde || typeof govde !== "object" || Array.isArray(govde)) return json({ error: "gecersiz" }, 400, origin);
  const eposta = String(govde.eposta ?? "").trim().toLowerCase();
  if (!EMAIL_REGEX.test(eposta) || eposta.length > 254) return json({ error: "eposta" }, 400, origin);
  const belirtec = typeof govde.belirtec === "string" ? govde.belirtec.slice(0, 4096) : "";
  const ip = (req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim();

  // 2) Turnstile: Kontrol Merkezi'nde bu modül (ve bu alan adı) için AÇIKSA zorunlu; kapalıysa istenmez.
  const zorunlu = kos.data.turnstile_gerekli === true;
  if (zorunlu) {
    if (!TURNSTILE_SECRET) return json({ error: "turnstile_yapilandirma" }, 503, origin);   // secret eklenmemiş → güvenli yön: sorgu kabul edilmez
    if (!belirtec || !(await turnstileGecerli(belirtec, ip))) return json({ error: "dogrulama" }, 403, origin);
  }

  // Hız sınırı (migration 0187/0189): e-posta başına / IP başına / genel günlük sınırlar veritabanındaki ayarlardan okunur. Doğrulama kodu YOK.
  // 0189 çalıştırıldıysa hangi limitin dolduğu bilinir; çalıştırılmadıysa eski fonksiyona düşülür (neden: "genel").
  const eposta_ozet = await ozet(eposta), ip_ozet = await ozet(`ip:${ip}`);
  let neden = "ok", bekleSn = 0;
  const yeni = await admin.rpc("hesap_var_mi_hiz_nedeni", { p_eposta_ozet: eposta_ozet, p_ip_ozet: ip_ozet });
  if (!yeni.error && yeni.data && typeof yeni.data === "object") { neden = String(yeni.data.neden ?? "ok"); bekleSn = Number(yeni.data.bekle_sn ?? 0) || 0; }
  else {
    if (yeni.error) console.warn("hesap_var_mi_hiz_nedeni yok/başarısız (0189 çalıştırıldı mı?); eski fonksiyona düşülüyor:", yeni.error.message);
    const izin = await admin.rpc("hesap_var_mi_hiz", { p_eposta_ozet: eposta_ozet, p_ip_ozet: ip_ozet, p_ip_sinir: zorunlu ? 10 : 3 });
    if (izin.error) { console.error("hesap_var_mi_hiz hatası:", izin.error.message); return json({ error: "sunucu" }, 500, origin); }
    if (izin.data !== true) { neden = "genel"; bekleSn = 3600; }
  }
  // Sınır doluysa: e-posta GÖNDERİLMEZ ve kullanıcıya NET söylenir (429). Bu bilgi yalnızca SAYAÇLARDAN gelir; o e-postanın bir hesabı olup olmadığını ifşa etmez.
  if (neden !== "ok") {
    // Panelde "Sınır aşıldı (mail gönderilmedi)" + nedeni görünür (migration 0188/0189).
    try { await admin.rpc("hesap_sorgu_engel_yaz", { p_referans: crypto.randomUUID().slice(0, 8).toUpperCase(), p_eposta: eposta, p_neden: ["eposta", "ip", "global"].includes(neden) ? neden : "genel" }); } catch (h) { console.error("hesap_sorgu_engel_yaz:", String(h)); }
    console.warn(`hesap_var_mi: sınır nedeniyle e-posta gönderilmedi (${neden})`);
    const h = cors(origin); h["Retry-After"] = String(Math.max(60, bekleSn));
    return new Response(JSON.stringify({ ok: false, limit: ["eposta", "ip", "global"].includes(neden) ? neden : "genel", bekle_sn: Math.max(60, bekleSn) }), { status: 429, headers: h });
  }

  const { data: s, error } = await admin.rpc("hesap_var_mi_ozet", { p_eposta: eposta });
  if (error) { console.error("hesap_var_mi_ozet hatası:", error.message); return json({ error: "sunucu" }, 500, origin); }

  const referans = crypto.randomUUID().slice(0, 8).toUpperCase();
  const zaman = new Date().toISOString();
  const bulundu = s?.var === true;
  // Veri Sorgu Makbuzu ÖNCE yazılır (mail gitmese de kayıt kalsın). rpc() hata FIRLATMAZ, {error} döndürür → burada açıkça kontrol edilir.
  try {
    const mk = await admin.rpc("hesap_sorgu_makbuz_yaz", { p_referans: referans, p_eposta: eposta, p_bulundu: bulundu, p_zaman: zaman });
    if (mk.error) console.error("hesap_sorgu_makbuz_yaz hatası (0186/0187 çalıştırıldı mı?):", mk.error.message);
  } catch (h) { console.error("hesap_sorgu_makbuz_yaz istisna:", String(h)); }
  const sb = sablonYap({ var: bulundu, s, eposta, referans, zaman, taban: origin });
  const sonuc = await epostaGonder({ kime: eposta, konu: sb.konu, html: sb.html, metin: sb.metin }); // sonuç ekrana YANSITILMAZ (nötr cevap)
  if (!sonuc.ok) console.error("e-posta gönderilemedi:", sonuc.saglayici, sonuc.hata);
  try { await admin.rpc("hesap_sorgu_makbuz_durum", { p_referans: referans, p_gonderildi: sonuc.ok, p_hata: sonuc.ok ? null : `${sonuc.saglayici}: ${sonuc.hata ?? "bilinmeyen"}` }); } catch (h) { console.error("hesap_sorgu_makbuz_durum:", String(h)); }
  return json({ ok: true }, 200, origin);
});
