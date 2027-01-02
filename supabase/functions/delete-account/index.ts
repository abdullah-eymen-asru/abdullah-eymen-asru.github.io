// ============================================================================
// supabase/functions/delete-account/index.ts
//
// NEDEN BİR EDGE FUNCTION GEREKİYOR?
// Supabase'te bir kullanıcının auth.users tablosundaki KENDİ (veya başka
// birinin) satırını silebilmesi için "service_role" yetkisi gerekir; normal
// (anon/authenticated) istemci anahtarı bunu YAPAMAZ (bilinçli bir güvenlik
// kısıtı, yoksa herkes başkasının hesabını silebilirdi). Bu yüzden:
//   1) Kullanıcı (veya owner) kendi tarayıcısından bu fonksiyonu KENDİ
//      oturum token'ıyla çağırır ("Authorization: Bearer <access_token>").
//   2) Fonksiyon önce bu token'ın GERÇEKTEN kime ait olduğunu doğrular.
//   3) İstek gövdesinde "hedef_kullanici_id" YOKSA -> çağıran kendi hesabını
//      (ya da kendi verilerinin bir kısmını) siler. HERKES kendi hesabını silebilir (kişisel hak, rol farketmez).
//      "hedef_kullanici_id" VARSA VE kendi id'sinden FARKLIYSA -> yani
//      BAŞKA birini silmeye çalışıyorsa, SADECE çağıran Site Sahibi
//      (owner) ise izin verilir (bkz. migration 0027 § B).
//
// MİGRATION 0164 İLE DEĞİŞTİ — ÜÇ KATMANLI YASAL SİLME (KVKK + 5651):
//   KATMAN 1 — ASKIYA ALMA + 30 GÜN (migration 0166, KVKK Md.13): Üye KENDİ hesabını silmek isterse hesap ANINDA askıya alınır
//     (tüm oturumlar kapatılır, profil/içerik siteden gizlenir) ve 30 günlük geri sayım başlar; üye bu sürede giriş yapıp
//     "Silme Talebini İptal Et" diyebilir. 30. günde Worker cron'u bu fonksiyonu ortak anahtarla (X-Hesap-Silme-Anahtari) çağırır ve
//     hesap R2 + Storage + veritabanı + auth dahil kalıcı silinir (otomatik imha makbuzu). Yalnızca kısmi veri temizliği HEMEN yapılır; boş hesap dahil tüm tam silme talepleri 30 gün askıya alınır.
//     Site Sahibi'nin BAŞKASINI silmesi eski kuyruk akışında kalır.
//   KATMAN 2 — GÜVENLİK LOGLARI: maskeli IP + ip_hash ile 180 gün (veri_saklama_ayarlari) tutulur; hesap silinince kullanıcı bağı koparılır.
//   KATMAN 3 — ANONİM SİLME MAKBUZU: işlem bitince silme_makbuzlari'na kişisel veri İÇERMEYEN (tuzlanmış SHA-256 kimlik özeti, kaynak,
//     kategoriler, UTC+TR damgası, bütünlük mührü) bir kayıt düşer ve yanıtta `makbuz` olarak kullanıcıya döner (10 yıl saklanır).
//
// KİMLİK DOĞRULAMA (yalnızca KENDİ hesabını silerken):
//   • "Taze giriş": auth.users.last_sign_in_at son 10 dakika içindeyse (parola ile yeniden giriş, e-posta OTP/bağlantı ya da
//     Google OAuth ile yeniden doğrulama bunu günceller) → kabul.
//   • Yalnızca Google ile (parolasız) kayıtlı hesap: gövdede dogrulama.onay_metni = "HESABIMI SİL" → kabul (tek adım).
//   • Aksi halde 403 + { yeniden_dogrula: true }.
//   Boş hesap (KVKK onayı hiç verilmemiş, Google ile gelip vazgeçen): doğrulama istenmez AMA diğer hesaplar gibi askıya alınır ve 30 gün sonra silinir (makbuz her iki aşamada üretilir).
//
// İSTEK GÖVDESİ (hepsi isteğe bağlı):
//   { hedef_kullanici_id?, mod?: "talep"|"kalici"|"geri_al"|"kismi",
//     secimler?: { arsiv, icerik }                                  // owner: başkasını kalıcı silerken eski seçimler
//     kapsam?: { listeler, r2_dosyalari, yorumlar_notlar }          // mod:"kismi" (hesap KAPANMAZ)
//     dogrulama?: { onay_metni?, yontem?: "parola"|"eposta_otp"|"google_oauth"|"onay_metni" },
//     kaynak?: "kullanici_paneli"|"google_play_web"|"google_oauth" }
//
// R2 nesneleri sistem-yedek-worker'ın /uye-temizle ucuyla silinir. Üye kendi hesabını sildiği için çağrı artık üye JWT'siyle değil,
// Edge Function ↔ Worker ORTAK GİZLİ ANAHTARIYLA (Secret: HESAP_SILME_ANAHTARI, iki tarafta AYNI değer) yapılır.
// Anahtar yoksa eski davranış: çağıranın JWT'si (yalnızca owner) kullanılır. Worker tanımlı değilse ve silinecek R2 verisi varsa
// İŞLEM DURDURULUR (veri kaybı/iz kalması yerine açık hata).
//
// Deploy:  Supabase Dashboard › Edge Functions › delete-account › Code: bu dosyanın TAMAMINI yapıştır › Deploy.
//          CLI GEREKMEZ. Bu dosya TEK BAŞINA çalışır; başka dosya (_shared vb.) import etmez — Dashboard yalnızca tek dosya deploy eder.
// Secrets: SUPABASE_URL ve SUPABASE_SERVICE_ROLE_KEY, Supabase projelerinde Edge Function ortamına otomatik enjekte edilir.
//          Elle eklenecekler: SISTEM_YEDEK_WORKER_URL, HESAP_SILME_ANAHTARI (bkz. rehber/02-supabase-sistemi.md › Adım 5).
//          İsteğe bağlı (silme makbuzu e-postası): MAIL_GONDEREN, BREVO_API_KEY (ya da EPOSTA_SAGLAYICI=resend + RESEND_API_KEY), SITE_URL.
//          SERVICE_ROLE_KEY'i ASLA frontend koduna KOYMA.
// ============================================================================

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
// Yeni anahtar sistemi (SUPABASE_PUBLISHABLE_KEYS / SUPABASE_SECRET_KEYS) varsa onu, yoksa eski otomatik değişkeni kullanır.
function sbAnahtar(yeni: string, eski: string): string {
  try { const k = JSON.parse(Deno.env.get(yeni) ?? "{}"); const v = k.default ?? Object.values(k)[0]; if (v) return String(v); } catch { /* eski değişkene düş */ }
  return Deno.env.get(eski)!;
}
const SERVICE_ROLE_KEY = sbAnahtar("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY");
const WORKER_URL = (Deno.env.get("SISTEM_YEDEK_WORKER_URL") ?? "").replace(/\/+$/, "");
const WORKER_ANAHTARI = Deno.env.get("HESAP_SILME_ANAHTARI") ?? "";

const TAZE_GIRIS_MS = 10 * 60 * 1000;

// CORS: sadece kendi sitenin domainlerinden çağrılabilsin.
// admin-change-email/index.ts ile AYNI listeyi kullan — domain
// değiştirirsen ikisini birlikte güncellemeyi unutma.
//
// ÖNEMLİ: Buradaki listede OLMAYAN bir adresten (ör. kendi özel domainin,
// "www." önekli/eksiz farklı bir varyant, ya da Cloudflare Pages'in
// otomatik ürettiği bir preview URL'i) siteyi açıp bu fonksiyonu
// çağırırsan, tarayıcıda "Load failed" / "Failed to fetch" hatası alırsın
// — fonksiyon çalışır ama tarayıcı yanıtı CORS nedeniyle bloklar. Siteni
// hangi adres(ler)den yayınlıyorsan HEPSİNİ buraya ekle.
const ALLOWED_ORIGINS = [
  "https://abdullah-eymen-asru.pages.dev",
  "https://abdullah-eymen-asru.github.io",
  "http://localhost:4000", // yerel Jekyll geliştirme
  // "https://kendi-domainim.com",   // özel domain kullanıyorsan yorumdan çıkar
  // "https://www.kendi-domainim.com",
];

function corsHeaders(origin: string | null) {
  if (origin && ALLOWED_ORIGINS.includes(origin)) {
    return {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Headers": "authorization, content-type",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
    };
  }
  // İzin verilmeyen bir origin'den geldiyse Access-Control-Allow-Origin
  // header'ını HİÇ döndürmüyoruz — tarayıcı bu durumda yanıtı otomatik
  // olarak engeller. Gerçek yetki kontrolü zaten aşağıda token doğrulamasıyla yapılıyor.
  return {
    "Access-Control-Allow-Headers": "authorization, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
}

/** "hesabımı sil" / "HESABIMI SİL" / "HESABIMI SIL" → hepsi "HESABIMI SIL" (Türkçe İ/I farkından bağımsız). */
function onayMetniNormal(s: unknown): string {
  return String(s ?? "").trim().toLocaleUpperCase("tr-TR").replace(/İ/g, "I").replace(/\s+/g, " ");
}

const KAYNAKLAR = ["kullanici_paneli", "google_play_web", "google_oauth"];
const YONTEMLER = ["parola", "eposta_otp", "google_oauth", "onay_metni"];


class HataDurum extends Error {
  durum: number;
  constructor(durum: number, mesaj: string) { super(mesaj); this.durum = durum; }
}

const TAM_KATEGORILER = ["Hesap profili ve kimlik kaydı", "Okuma/izleme ve erişim listeleri", "Yorum ve not kayıtları", "Yüklenen dosyalar ve ekler", "Özel içerik ve taslaklar", "Mesajlaşma kayıtları", "Aktif oturumlar (tüm cihazlar)"];
const TAM_KATMANLAR = ["Supabase Auth", "Supabase Veritabanı", "Cloudflare R2 Nesne Depolama", "Yerel Oturumlar"];
const BEKLEME_GUN = 30; // KVKK Md.13: başvuru en geç 30 gün içinde sonuçlandırılır

/** Sabit zamanlı karşılaştırma (gizli anahtar). */
function gizliEsit(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let fark = 0;
  for (let i = 0; i < a.length; i++) fark |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return fark === 0;
}

type TemizlikSecenek = {
  kismi: boolean;
  kapsam: { listeler: boolean; r2_dosyalari: boolean; yorumlar_notlar: boolean };
  ownerSecimli: boolean;
  secimler: { arsiv: boolean; icerik: boolean };
  bearer: string | null; // Worker anahtarı yoksa eski yol (owner JWT'si)
};

/**
 * Depolama envanteri → R2 temizliği → Storage → satır temizliği → (tam silmede) auth hesabı.
 * Hata olursa HataDurum fırlatır; R2/Worker aşamasında hata olduysa HİÇBİR veri satırı silinmemiştir.
 */
async function veriTemizle(admin: any, hedef: string, o: TemizlikSecenek) {
  const { data: yollar, error: yolErr } = await admin.rpc("hesap_silme_depolama_yollari", { p_user: hedef });
  if (yolErr) throw yolErr;
  const ozet = yollar?.ozet ?? {};
  const { kismi, kapsam, ownerSecimli, secimler } = o;
  const arsivDahil = kismi ? kapsam.r2_dosyalari : (ownerSecimli ? secimler.arsiv : true);
  const notekDahil = kismi ? kapsam.yorumlar_notlar : true;
  const akademikDahil = kismi ? kapsam.r2_dosyalari : true;
  const storageDahil = kismi ? false : (ownerSecimli ? secimler.icerik : true);
  const arsivAnahtarlari: string[] = arsivDahil ? (yollar?.arsiv_anahtarlari ?? []) : [];
  const ozelDosyalar: string[] = storageDahil ? (yollar?.ozel_dosya_yollari ?? []) : [];
  const r2Beklenen =
    arsivAnahtarlari.length + (notekDahil ? Number(ozet.not_ek ?? 0) : 0) + (akademikDahil ? Number(ozet.akademik_pdf ?? 0) : 0);

  // Akademik kayıtlar Cloudflare D1'de: Supabase temizliğiyle aynı kapsam Worker'a da gönderilir (R2 dosyası olmasa bile).
  const akademikD1 = kismi
    ? { pdf: !!kapsam.r2_dosyalari, listeler: !!kapsam.listeler, notlar: !!kapsam.yorumlar_notlar, icerik: false, hesap: false }
    : ownerSecimli
      ? { pdf: true, listeler: true, notlar: true, icerik: !!secimler.icerik, hesap: true }
      : { pdf: true, listeler: true, notlar: true, icerik: true, hesap: true };

  let r2Silinen: Record<string, number> = {};
  if (r2Beklenen > 0 || (WORKER_URL && (WORKER_ANAHTARI || o.bearer) && Object.values(akademikD1).some(Boolean))) {
    if (!WORKER_URL) throw new HataDurum(500, "Bu üyenin R2 dosyaları var ama SISTEM_YEDEK_WORKER_URL tanımlı değil; hiçbir şey silinmedi. Edge Function Secret'ını ekleyip tekrar dene.");
    const workerBasliklari: Record<string, string> = { "Content-Type": "application/json" };
    if (WORKER_ANAHTARI) workerBasliklari["X-Hesap-Silme-Anahtari"] = WORKER_ANAHTARI;
    else if (o.bearer) workerBasliklari["Authorization"] = `Bearer ${o.bearer}`; // eski yol: yalnızca owner JWT'si Worker'da kabul edilir
    else throw new HataDurum(500, "HESAP_SILME_ANAHTARI tanımlı değil; R2 dosyaları silinemedi. Hiçbir şey silinmedi.");
    const wr = await fetch(`${WORKER_URL}/uye-temizle`, {
      method: "POST",
      headers: workerBasliklari,
      body: JSON.stringify({ hedef, arsiv_anahtarlari: arsivAnahtarlari, kapsam: { arsiv: arsivDahil, notek: notekDahil, akademik: akademikDahil }, akademik_d1: akademikD1 }),
    });
    const wj = await wr.json().catch(() => ({}));
    if (!wr.ok) throw new HataDurum(502, `R2 temizliği başarısız (${wr.status}): ${wj?.error ?? "bilinmeyen"}. Hiçbir veri satırı silinmedi.`);
    r2Silinen = wj?.silinen ?? {};
    const bagsiz: string[] = wj?.bagsiz ?? [];
    if (
      (bagsiz.includes("notek") && notekDahil && Number(ozet.not_ek ?? 0) > 0) ||
      (bagsiz.includes("akademik") && akademikDahil && Number(ozet.akademik_pdf ?? 0) > 0) ||
      bagsiz.includes("akademik_d1") ||
      (bagsiz.includes("arsiv") && arsivAnahtarlari.length > 0)
    ) throw new HataDurum(501, `Worker'da şu R2 kovası bağlı değil: ${bagsiz.join(", ")}. Hiçbir veri satırı silinmedi.`);
  }

  if (ozelDosyalar.length) {
    const { error: stErr } = await admin.storage.from("ozel-dosyalar").remove(ozelDosyalar);
    if (stErr) console.warn("Storage temizliği uyarısı:", stErr);
  }

  let temizlik: unknown;
  if (ownerSecimli) {
    const { data, error } = await admin.rpc("hesap_silme_kalici_temizle", { p_user: hedef, p_secimler: secimler });
    if (error) throw error;
    temizlik = data;
  } else {
    const { data, error } = await admin.rpc("hesap_silme_anlik_temizle", { p_user: hedef, p_kapsam: kismi ? kapsam : { tam: true } });
    if (error) throw error;
    temizlik = data;
  }

  if (!kismi) {
    try {
      const { error: rpcErr } = await admin.rpc("admin_delete_user_data", { p_user_id: hedef });
      if (rpcErr) console.warn("admin_delete_user_data RPC uyarısı (cascade zaten halledecek):", rpcErr);
    } catch (e) {
      console.warn("admin_delete_user_data RPC uyarısı (cascade zaten halledecek):", e);
    }
    const { error: delErr } = await admin.auth.admin.deleteUser(hedef);
    if (delErr) throw delErr;
  }
  return { ozet, r2Silinen, temizlik };
}

/* ------------------------------ silme makbuzunu e-postayla gönder ------------------------------
   İsteğe bağlıdır: MAIL_GONDEREN + BREVO_API_KEY (ya da EPOSTA_SAGLAYICI=resend + RESEND_API_KEY) tanımlıysa gönderilir.
   E-posta gönderilemese de silme işlemi geri alınmaz. E-posta adresi hiçbir yere kaydedilmez. */
const kacis = (v: unknown) => String(v ?? "—").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

async function makbuzPostala(eposta: string, makbuz: any): Promise<boolean> {
  const gonderen = Deno.env.get("MAIL_GONDEREN") ?? "";
  const resend = (Deno.env.get("EPOSTA_SAGLAYICI") ?? "").toLowerCase() === "resend";
  const anahtar = Deno.env.get(resend ? "RESEND_API_KEY" : "BREVO_API_KEY") ?? "";
  if (!gonderen || !anahtar || !eposta || !makbuz) return false;
  const site = (Deno.env.get("SITE_URL") ?? "").replace(/\/+$/, "");
  const { kac_gun_once: _atla, ...kayit } = makbuz;
  const kayitlar = [kayit];
  const ozetBaytlari = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(kayitlar)));
  const paketOzeti = Array.from(new Uint8Array(ozetBaytlari), (b) => b.toString(16).padStart(2, "0")).join("");
  const paket = JSON.stringify({ paket_turu: "kvkk_silme_imha_denetim_paketi", olusturulma_utc: new Date().toISOString(), belge_sayisi: 1, paket_sha256: paketOzeti, kayitlar }, null, 2);
  const liste = (a: unknown) => (Array.isArray(a) && a.length ? a.map((x) => `<li>${kacis(x)}</li>`).join("") : "<li>—</li>");
  const html = `<div style="font-family:Arial,sans-serif;max-width:640px;margin:auto;color:#1a1a1a">
<h2>KVKK Veri İmha &amp; Silme Makbuzu</h2>
<p>Hesap / veri silme işlemin kayda alındı. Bu e-postayı ve ekindeki JSON dosyasını sakla.</p>
<p><b>Makbuz No:</b> ${kacis(makbuz.makbuz_no)}<br><b>İşlem zamanı:</b> ${kacis(makbuz.islem_zamani_tr ?? makbuz.islem_zamani_utc ?? makbuz.islem_zamani)}<br><b>Açıklama:</b> ${kacis(makbuz.neden)}<br><b>Bütünlük özeti (SHA-256):</b> <code style="word-break:break-all">${kacis(makbuz.belge_sha256_hash)}</code></p>
<p><b>Kapsam</b></p><ul>${liste(makbuz.silinen_kategoriler)}</ul>
${site ? `<p>Ekteki dosyayı <a href="${kacis(site)}/hukuki/dogrula/">${kacis(site)}/hukuki/dogrula/</a> adresinde doğrulayabilirsin.</p>` : ""}
</div>`;
  const ekAdi = `silme-makbuzu-${String(makbuz.makbuz_no ?? "").replace(/[^A-Za-z0-9-]/g, "")}.json`;
  const b64 = btoa(Array.from(new TextEncoder().encode(paket), (b) => String.fromCharCode(b)).join(""));
  const konu = `Silme makbuzun: ${makbuz.makbuz_no ?? ""}`;
  try {
    const r = await fetch(resend ? "https://api.resend.com/emails" : "https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(resend ? { Authorization: `Bearer ${anahtar}` } : { "api-key": anahtar }) },
      body: JSON.stringify(resend
        ? { from: gonderen, to: [eposta], subject: konu, html, attachments: [{ filename: ekAdi, content: b64 }] }
        : { sender: { email: gonderen }, to: [{ email: eposta }], subject: konu, htmlContent: html, attachment: [{ name: ekAdi, content: b64 }] }),
    });
    if (!r.ok) console.warn("Makbuz e-postası gönderilemedi:", r.status);
    return r.ok;
  } catch (e) {
    console.warn("Makbuz e-postası gönderilemedi:", e);
    return false;
  }
}

/** Anonim Silme Makbuzu (2 deneme). Hata olsa bile işlem geri alınmaz: çağırana makbuz_hatasi döner. */
async function makbuzUret(admin: any, govde: Record<string, unknown>) {
  let makbuz: unknown = null;
  let hata: string | null = null;
  for (let deneme = 0; deneme < 2 && !makbuz; deneme++) {
    const { data, error } = await admin.rpc("silme_makbuzu_olustur", govde);
    if (error) hata = String(error.message ?? error).slice(0, 200);
    else { makbuz = data; hata = null; }
  }
  const epostaGonderildi = makbuz ? await makbuzPostala(String(govde.p_eposta ?? ""), makbuz) : false;
  return { makbuz, hata, epostaGonderildi };
}

function sayilarOzet(ozet: Record<string, unknown> | null | undefined) {
  const sayilar: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(ozet ?? {})) if (typeof v === "number") sayilar[k] = v;
  return sayilar;
}

/** Zamanlanmış çağrı (Worker cron → X-Hesap-Silme-Anahtari): 30 günlük bekleme süresi dolan TÜM kendi-talepleri kalıcı siler. */
async function otomatikSil(admin: any) {
  const { data: liste, error } = await admin.rpc("hesap_silme_suresi_dolanlar");
  if (error) throw error;
  const sonuclar: Array<Record<string, unknown>> = [];
  for (const r of (liste ?? []) as Array<{ user_id: string; kaynak?: string }>) {
    try {
      const { data: hu } = await admin.auth.admin.getUserById(r.user_id);
      const eposta = hu?.user?.email ?? null;
      const { data: pr } = await admin.from("profiles").select("kvkk_onay_verildi").eq("id", r.user_id).maybeSingle();
      const bos = pr?.kvkk_onay_verildi === false;
      const t = await veriTemizle(admin, r.user_id, {
        kismi: false, kapsam: { listeler: true, r2_dosyalari: true, yorumlar_notlar: true }, ownerSecimli: false,
        secimler: { arsiv: true, icerik: true }, bearer: null,
      });
      const { makbuz, hata } = await makbuzUret(admin, {
        p_eposta: eposta, p_user: r.user_id, p_kaynak: KAYNAKLAR.includes(String(r.kaynak)) ? r.kaynak : "kullanici_paneli",
        p_tur: "tam_hesap", p_yontem: "otomatik_30_gun", p_rol: "sistem",
        p_kategoriler: bos ? ["Hesap profili ve kimlik kaydı (içerik/veri bulunmayan boş hesap)", "Aktif oturumlar (tüm cihazlar)"] : TAM_KATEGORILER,
        p_katmanlar: bos ? ["Supabase Auth", "Yerel Oturumlar"] : TAM_KATMANLAR,
        p_ozet: { asama: "kalici_imha", bos_hesap: bos, silinmeden_onceki_sayilar: sayilarOzet(t.ozet), r2_silinen: t.r2Silinen, temizlik: t.temizlik },
        p_neden: `${BEKLEME_GUN} günlük bekleme süresi doldu; hesap otomatik olarak kalıcı silindi`,
      });
      sonuclar.push({ id: r.user_id, ok: true, makbuz_no: (makbuz as any)?.makbuz_no ?? null, makbuz_hatasi: hata });
    } catch (e: any) {
      console.error("otomatik silme hatası", r.user_id, e);
      sonuclar.push({ id: r.user_id, ok: false, hata: String(e?.message ?? e).slice(0, 200) });
    }
  }
  return sonuclar;
}


/** Süresi dolan BEKLEYEN silmeleri (migration 0183) kalıcı siler: veri+hesap+R2 → e-posta engeli → silme makbuzu. Hata olursa kayıt 'hata' olur, diğerleri sürer. */
async function bekleyenSil(admin: any) {
  const { data: liste, error } = await admin.rpc("bekleyen_silme_suresi_dolanlar");
  if (error) throw error;
  const sonuclar: Array<Record<string, unknown>> = [];
  for (const r of (liste ?? []) as Array<{ id: string; hedef: string; talep_eden_rol: string; sonuc_notu?: string }>) {
    try {
      const { data: hu } = await admin.auth.admin.getUserById(r.hedef);
      const eposta = hu?.user?.email ?? null;
      const { data: pr } = await admin.from("profiles").select("role,kvkk_onay_verildi").eq("id", r.hedef).maybeSingle();
      if (pr?.role === "owner") { await admin.rpc("bekleyen_silme_sonuclandir", { p_id: r.id, p_durum: "hata", p_not: "Site sahibi hesabı silinemez." }); continue; }
      const bos = pr?.kvkk_onay_verildi === false;
      const t = await veriTemizle(admin, r.hedef, {
        kismi: false, kapsam: { listeler: true, r2_dosyalari: true, yorumlar_notlar: true }, ownerSecimli: false,
        secimler: { arsiv: true, icerik: true }, bearer: null,
      });
      const onayli = /onayladı/i.test(String(r.sonuc_notu ?? ""));
      const neden = r.talep_eden_rol === "owner"
        ? "Site sahibi üyeyi sildi; geri alma süresi doldu, hesap kalıcı silindi"
        : onayli ? "Yönetici talebi site sahibince onaylandı; hesap kalıcı silindi" : "Yönetici talebi süresi içinde onaylanmadığı için hesap otomatik kalıcı silindi";
      const { makbuz, hata } = await makbuzUret(admin, {
        p_eposta: eposta, p_user: r.hedef, p_kaynak: "yonetici", p_tur: "tam_hesap", p_yontem: "yonetici", p_rol: r.talep_eden_rol === "owner" ? "owner" : "admin",
        p_kategoriler: bos ? ["Hesap profili ve kimlik kaydı (içerik/veri bulunmayan boş hesap)", "Aktif oturumlar (tüm cihazlar)"] : TAM_KATEGORILER,
        p_katmanlar: bos ? ["Supabase Auth", "Yerel Oturumlar"] : TAM_KATMANLAR,
        p_ozet: { asama: "kalici_imha", bekleyen_silme: r.id, bos_hesap: bos, silinmeden_onceki_sayilar: sayilarOzet(t.ozet), r2_silinen: t.r2Silinen, temizlik: t.temizlik },
        p_neden: neden,
      });
      await admin.rpc("bekleyen_silme_sonuclandir", { p_id: r.id, p_durum: "uygulandi", p_not: `${neden}${hata ? " (makbuz hatası)" : ""}` });
      sonuclar.push({ id: r.id, ok: true, makbuz_no: (makbuz as any)?.makbuz_no ?? null, makbuz_hatasi: hata });
    } catch (e: any) {
      console.error("bekleyen silme hatası", r.id, e);
      await admin.rpc("bekleyen_silme_sonuclandir", { p_id: r.id, p_durum: "hata", p_not: String(e?.message ?? e).slice(0, 200) });
      sonuclar.push({ id: r.id, ok: false, hata: String(e?.message ?? e).slice(0, 200) });
    }
  }
  return sonuclar;
}

/* 2FA sunucuda da zorunlu: doğrulanmış uygulaması olan hesap, kodu girmeden (AAL2 olmadan) işlem yapamaz.
   Jeton bu çağrıdan önce Supabase Auth'a doğrulatılmıştır; burada yalnızca içindeki "aal" alanı okunur. */
// deno-lint-ignore no-explicit-any
function aal2Eksik(kullanici: any, jeton: string): boolean {
  if (!(kullanici?.factors || []).some((f: { status?: string }) => f.status === "verified")) return false;
  try { return JSON.parse(atob(String(jeton).split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).aal !== "aal2"; } catch { return true; }
}

Deno.serve(async (req) => {
  const origin = req.headers.get("origin");
  const headers = { ...corsHeaders(origin), "Content-Type": "application/json" };

  if (req.method === "OPTIONS") {
    return new Response("ok", { headers });
  }
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Sadece POST." }), { status: 405, headers });
  }

  // Zamanlanmış otomatik silme (Worker cron): sunucudan sunucuya, ortak gizli anahtarla.
  const cronAnahtar = req.headers.get("x-hesap-silme-anahtari") ?? "";
  if (cronAnahtar) {
    if (!WORKER_ANAHTARI || !gizliEsit(cronAnahtar, WORKER_ANAHTARI)) {
      return new Response(JSON.stringify({ error: "Geçersiz anahtar." }), { status: 401, headers });
    }
    try {
      const cronAdmin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
      const sonuclar = [...(await otomatikSil(cronAdmin)), ...(await bekleyenSil(cronAdmin))];
      return new Response(JSON.stringify({ success: true, islenen: sonuclar.length, sonuclar }), { status: 200, headers });
    } catch (e: any) {
      console.error("otomatik silme hatası:", e);
      return new Response(JSON.stringify({ error: String(e?.message ?? e) }), { status: 500, headers });
    }
  }

  const authHeader = req.headers.get("authorization") ?? "";
  const accessToken = authHeader.replace(/^Bearer\s+/i, "");
  if (!accessToken) {
    return new Response(JSON.stringify({ error: "Oturum token'ı eksik." }), { status: 401, headers });
  }

  // İsteğe bağlı gövde. Boş/geçersiz JSON gövde de kabul edilir (eski istemciler hiç gövde göndermiyordu).
  let hedefKullaniciId: string | null = null;
  let secimler: { arsiv: boolean; icerik: boolean } = { arsiv: true, icerik: true };
  let kaliciIstendi = false;
  let geriAlIstendi = false;
  let kismiIstendi = false;
  let kapsam = { listeler: false, r2_dosyalari: false, yorumlar_notlar: false };
  let onayMetni = "";
  let bodyMod = "";
  let istenenYontem = "";
  let istenenKaynak = "";
  try {
    const body = await req.json();
    bodyMod = String(body?.mod ?? "");
    kaliciIstendi = body?.mod === "kalici";
    geriAlIstendi = body?.mod === "geri_al";
    kismiIstendi = body?.mod === "kismi";
    if (body && typeof body.secimler === "object" && body.secimler) {
      secimler = { arsiv: body.secimler.arsiv !== false, icerik: body.secimler.icerik !== false };
    }
    if (body && typeof body.kapsam === "object" && body.kapsam) {
      kapsam = {
        listeler: body.kapsam.listeler === true,
        r2_dosyalari: body.kapsam.r2_dosyalari === true,
        yorumlar_notlar: body.kapsam.yorumlar_notlar === true,
      };
    }
    if (body && typeof body.hedef_kullanici_id === "string" && body.hedef_kullanici_id.trim()) {
      hedefKullaniciId = body.hedef_kullanici_id.trim();
    }
    if (body && typeof body.dogrulama === "object" && body.dogrulama) {
      onayMetni = String(body.dogrulama.onay_metni ?? "");
      istenenYontem = String(body.dogrulama.yontem ?? "");
    }
    istenenKaynak = String(body?.kaynak ?? "");
  } catch {
    // Gövde yok veya JSON değil -> sorun değil.
  }

  // service_role client: yönetimsel işlemler için (auth.admin.*)
  const adminClient = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // 1) Token gerçekten kime ait? (service_role client ile token doğrulama)
  const { data: userData, error: userErr } = await adminClient.auth.getUser(accessToken);
  if (userErr || !userData?.user) {
    return new Response(JSON.stringify({ error: "Geçersiz veya süresi dolmuş oturum." }), {
      status: 401,
      headers,
    });
  }
  if (aal2Eksik(userData.user, accessToken)) {
    return new Response(JSON.stringify({ error: "İki aşamalı doğrulama kodunu girerek oturumu tamamla." }), { status: 403, headers });
  }
  const callerId = userData.user.id;

  const json = (govde: unknown, status = 200) => new Response(JSON.stringify(govde), { status, headers });

  // 1b) Süresi dolan bekleyen silmeleri HEMEN uygula (site sahibi "onayla" dedikten ya da süre 0 iken istemci tetikler; yalnızca owner).
  if (bodyMod === "bekleyen_uygula") {
    const { data: cp } = await adminClient.from("profiles").select("role").eq("id", callerId).maybeSingle();
    if (cp?.role !== "owner") return json({ error: "Yetkisiz işlem." }, 403);
    try { const sonuclar = await bekleyenSil(adminClient); return json({ success: true, islenen: sonuclar.length, sonuclar }); }
    catch (e: any) { return json({ error: String(e?.message ?? e).slice(0, 200) }, 500); }
  }

  // 2) Silinecek hedef kimliği belirle + yetki kontrolü.
  let targetId = callerId;
  let callerRol = "uye";
  {
    const { data: callerProfile, error: profileErr } = await adminClient
      .from("profiles")
      .select("role, is_suspended")
      .eq("id", callerId)
      .maybeSingle();
    if (profileErr) return json({ error: "Profil okunamadı." }, 500);
    // Askıdaki yönetici hiçbir yönetici yetkisi kullanamaz (kendi hesabını silme hakkı sürer).
    callerRol = callerProfile?.role === "owner" ? "owner" : callerProfile?.role === "admin" && !callerProfile?.is_suspended ? "admin" : "uye";

    if (hedefKullaniciId && hedefKullaniciId !== callerId) {
      // Başkasını silmeye çalışıyor -> çağıran GERÇEKTEN Site Sahibi (owner) mi? (MİGRATION 0027 § B: admin başkasını silemez.)
      if (callerProfile?.role !== "owner") {
        return json({ error: "Yetkisiz işlem: başka bir kullanıcıyı sadece Site Sahibi (owner) silebilir." }, 403);
      }
      targetId = hedefKullaniciId;
    }
  }

  try {
    const kendiHesabi = targetId === callerId;

    // Hedefin rolü + KVKK durumu (service_role ile okunur; istemci beyanına güvenilmez).
    const { data: hedefProfil } = await adminClient.from("profiles").select("*").eq("id", targetId).maybeSingle();
    const hedefOwner = hedefProfil?.role === "owner";
    const bosHesap = hedefProfil?.kvkk_onay_verildi === false; // hiç kayıt/onay olmamış (ör. Google ile gelip vazgeçen)

    // Makbuz için kimlik özeti girdisi (hesap silinmeden ÖNCE okunur; makbuza e-posta YAZILMAZ, yalnızca tuzlanmış hash üretilir).
    let hedefEposta: string | null = kendiHesabi ? (userData.user.email ?? null) : null;
    if (!kendiHesabi) {
      const { data: hu } = await adminClient.auth.admin.getUserById(targetId);
      hedefEposta = hu?.user?.email ?? hedefProfil?.email ?? null;
    }

    // GERİ ALMA: yalnızca owner (hedef başkası olduğu için yukarıda owner doğrulandı); kendi kendine geri alma yok.
    if (geriAlIstendi) {
      if (kendiHesabi) return json({ error: "Silme talebini yalnızca Site Sahibi geri alabilir." }, 403);
      const { data: iptal, error: iptalErr } = await adminClient.rpc("hesap_silme_talebi_iptal", { p_user: targetId });
      if (iptalErr) throw iptalErr;
      if (!iptal) return json({ error: "Bu üye için bekleyen silme talebi yok." }, 404);
      const { error: banKaldirErr } = await adminClient.auth.admin.updateUserById(targetId, { ban_duration: "none" });
      if (banKaldirErr) throw banKaldirErr;
      return json({ success: true, geri_alindi: true, kullanici_id: targetId });
    }

    // ---- KENDİ HESABI: kimlik doğrulama (boş hesap hariç) ----
    let dogrulamaYontemi = "bilinmiyor";
    if (kendiHesabi && !bosHesap) {
      const sonGiris = userData.user.last_sign_in_at ? Date.parse(userData.user.last_sign_in_at) : 0;
      const taze = Number.isFinite(sonGiris) && Date.now() - sonGiris <= TAZE_GIRIS_MS;
      const saglayicilar = ((userData.user.identities ?? []) as Array<{ provider?: string }>).map((i) => i.provider ?? "");
      const googleVar = saglayicilar.includes("google") || userData.user.app_metadata?.provider === "google";
      const parolaVar = saglayicilar.includes("email");
      const sadeceOAuth = saglayicilar.length > 0 && !parolaVar;
      const onayTamam = onayMetniNormal(onayMetni) === "HESABIMI SIL";

      if (taze) {
        dogrulamaYontemi = YONTEMLER.includes(istenenYontem) && istenenYontem !== "onay_metni" ? istenenYontem : "bilinmiyor";
        if (dogrulamaYontemi === "google_oauth" && !googleVar) dogrulamaYontemi = "bilinmiyor";
        if (dogrulamaYontemi === "parola" && !parolaVar) dogrulamaYontemi = "bilinmiyor";
      } else if (sadeceOAuth && onayTamam) {
        dogrulamaYontemi = "onay_metni";
      } else {
        return json(
          {
            error: sadeceOAuth
              ? "Kimlik doğrulaması gerekli: Google ile yeniden doğrula ya da \"HESABIMI SİL\" yaz."
              : "Kimlik doğrulaması gerekli: parolanla (ya da e-postana gelen kodla) yeniden doğrulayıp tekrar dene.",
            yeniden_dogrula: true,
            saglayici: sadeceOAuth ? "google" : "eposta",
          },
          403
        );
      }
    }

    // ---- OWNER → BAŞKASI: varsayılan KUYRUK (veriler indirilebilsin); kalıcı yalnızca mod:"kalici" ----
    if (!kendiHesabi && hedefProfil && !hedefOwner && !bosHesap && !kaliciIstendi) {
      const { error: talepErr } = await adminClient.rpc("hesap_silme_talebi_olustur", { p_user: targetId, p_tur: "owner" });
      if (talepErr) throw talepErr;
      const { error: banErr } = await adminClient.auth.admin.updateUserById(targetId, { ban_duration: "876000h" });
      if (banErr) throw banErr;
      return json({ success: true, bekliyor: true, silinen_id: targetId });
    }

    const kaynak = kendiHesabi
      ? (KAYNAKLAR.includes(istenenKaynak) && !(istenenKaynak === "google_oauth" && dogrulamaYontemi !== "google_oauth") ? istenenKaynak : "kullanici_paneli")
      : "yonetici";

    // ---- KENDİ HESABI, TAM SİLME → ANINDA ASKIYA ALMA + 30 günlük bekleme (İSTİSNASIZ: veri bulunmayan boş hesap dahil) ----
    if (kendiHesabi && !kismiIstendi && !kaliciIstendi) {
      const { data: son, error: askiErr } = await adminClient.rpc("hesap_silme_askiya_al", {
        p_user: targetId, p_kaynak: kaynak, p_yontem: dogrulamaYontemi, p_gun: BEKLEME_GUN,
      });
      if (askiErr) throw askiErr;
      try { await adminClient.auth.admin.signOut(accessToken, "global"); } catch (e) { console.warn("Oturum kapatma uyarısı:", e); }
      const { data: yollar } = await adminClient.rpc("hesap_silme_depolama_yollari", { p_user: targetId });
      const tarihTr = new Date(String(son)).toLocaleDateString("tr-TR", { timeZone: "Europe/Istanbul" });
      const { makbuz, hata, epostaGonderildi } = await makbuzUret(adminClient, {
        p_eposta: hedefEposta, p_user: targetId, p_kaynak: kaynak, p_tur: "tam_hesap", p_yontem: dogrulamaYontemi, p_rol: "uye",
        p_kategoriler: bosHesap
          ? ["Oturumlar kapatıldı (tüm cihazlar)", `Hesap profili ve kimlik kaydı (içerik/veri bulunmayan boş hesap) — ${tarihTr} tarihinde kalıcı silinecek`]
          : ["Oturumlar kapatıldı (tüm cihazlar)", "Profil ve içerikler siteden gizlendi", ...TAM_KATEGORILER.slice(0, 6).map((k) => `${k} — ${tarihTr} tarihinde kalıcı silinecek`)],
        p_katmanlar: bosHesap ? ["Supabase Auth (oturumlar)", `Supabase Auth ve profil (${tarihTr} tarihinde)`] : ["Supabase Auth (oturumlar)", ...TAM_KATMANLAR.slice(0, 3).map((k) => `${k} (${tarihTr} tarihinde)`)],
        p_ozet: { asama: "talep_alindi", bos_hesap: bosHesap, otomatik_silme_tarihi: son, bekleme_gun: BEKLEME_GUN, silinmeden_onceki_sayilar: sayilarOzet(yollar?.ozet) },
        p_neden: `Kullanıcı talebiyle hesap silme: hesap askıya alındı; ${BEKLEME_GUN} gün içinde iptal edilmezse ${tarihTr} tarihinde kalıcı silinecek`,
      });
      return json({ success: true, askida: true, bekliyor: false, kismi: false, otomatik_silme_tarihi: son, silinen_id: targetId, makbuz, makbuz_hatasi: hata, makbuz_epostasi: epostaGonderildi });
    }

    // ---- KALICI / ANINDA SİLME (kısmi veri · owner kalıcı silme) ----
    const kismi = kendiHesabi && kismiIstendi && !bosHesap;
    if (kismi && !(kapsam.listeler || kapsam.r2_dosyalari || kapsam.yorumlar_notlar)) {
      return json({ error: "Silinecek en az bir veri grubu seç." }, 400);
    }
    const ownerSecimli = !kendiHesabi && kaliciIstendi; // eski "Silinen Hesap Verileri" sekmesi: arşiv/içerik seçimi

    const t = await veriTemizle(adminClient, targetId, { kismi, kapsam, ownerSecimli, secimler, bearer: accessToken });

    // KATMAN 3 — Anonim Silme Makbuzu: boş hesap dahil HER silmede üretilir.
    const kategoriler: string[] = [];
    const katmanlar: string[] = [];
    if (!kismi) {
      kategoriler.push(...(bosHesap ? ["Hesap profili ve kimlik kaydı (içerik/veri bulunmayan boş hesap)", "Aktif oturumlar (tüm cihazlar)"] : TAM_KATEGORILER));
      katmanlar.push(...(bosHesap ? ["Supabase Auth", "Yerel Oturumlar"] : TAM_KATMANLAR));
    } else {
      if (kapsam.listeler) kategoriler.push("Okuma/izleme ve erişim listeleri");
      if (kapsam.yorumlar_notlar) kategoriler.push("Yorum ve not kayıtları");
      if (kapsam.r2_dosyalari) kategoriler.push("Yüklenen dosyalar ve ekler");
      katmanlar.push("Supabase Veritabanı");
      if (kapsam.r2_dosyalari || kapsam.yorumlar_notlar) katmanlar.push("Cloudflare R2 Nesne Depolama");
    }
    const { makbuz, hata: makbuzHata, epostaGonderildi } = await makbuzUret(adminClient, {
      p_eposta: hedefEposta,
      p_user: targetId,
      p_kaynak: kaynak,
      p_tur: kismi ? "kismi_veri" : "tam_hesap",
      p_yontem: kendiHesabi ? dogrulamaYontemi : "yonetici",
      p_rol: kendiHesabi ? "uye" : callerRol,
      p_kategoriler: kategoriler,
      p_katmanlar: katmanlar,
      p_ozet: { asama: "kalici_imha", bos_hesap: bosHesap, silinmeden_onceki_sayilar: sayilarOzet(t.ozet), r2_silinen: t.r2Silinen, temizlik: t.temizlik },
      p_neden: kendiHesabi
        ? (kismi ? "Kullanıcı talebiyle kısmi veri silme" : bosHesap ? "Kullanıcı talebiyle boş hesap silme" : "Kullanıcı talebiyle hesap silme")
        : "Site Sahibi işlemiyle hesap silme",
    });

    return json({ success: true, bekliyor: false, kismi, silinen_id: targetId, temizlik: t.temizlik, makbuz, makbuz_hatasi: makbuzHata, makbuz_epostasi: epostaGonderildi });
  } catch (err: any) {
    if (err instanceof HataDurum) return json({ error: err.message }, err.durum);
    console.error("delete-account error:", err);
    return json({ error: "Hesap silinirken bir hata oluştu: " + (err?.message ?? String(err)) }, 500);
  }
});
