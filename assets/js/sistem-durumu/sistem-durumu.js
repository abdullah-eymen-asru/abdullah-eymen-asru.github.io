/*
 * assets/js/sistem-durumu/sistem-durumu.js — SİSTEM DURUMU sekmesi (Sistem & Güvenlik): sitenin ve bağımlı servislerin ANLIK durumu.
 * Tüm kontroller TARAYICIDAN doğrudan yapılır → Cloudflare Worker/Pages kotası HARCANMAZ (Worker sınaması yalnızca butonla ve açıkça uyarılır).
 * Kartlar: Supabase (giriş, veritabanı, gecikme) · site/internet · GitHub · Cloudflare · Open-Meteo · RainViewer · jsDelivr (PDF motoru) ·
 *          bu cihaz (çevrimdışı kasa, önbellek, bekleyen işlemler, depolama) · R2 kotası (yalnızca yetkililer).
 * CSP: inline stil/olay yok, innerHTML yok.
 */
import { supabase } from "../core/supabase-client.js";
import { isDemoMode } from "../demo/demo-durum.js";
import { rehberAkordeon } from "./rehber-akordeon.js";
import { cihazMerkeziKarti } from "../core/cihaz-merkezi.js";
import { durum as kd, saglikKontrol, kesintiOlay, kesintiOturumu } from "../core/kesinti.js";
import { durumDegerlendir } from "./durum-degerlendir.js";
import { d1Sina } from "./d1-sinama.js";

/* HATA İZOLASYONU: bu sekme TEK bir bölümün hatasıyla çökmez.
 *  • İkincil modüller (HavaStil sağlığı, Turnstile sınaması, Worker yardımcıları) statik import DEĞİL, tek tek dinamik yüklenir:
 *    biri yüklenemezse yalnızca onun kartı "yüklenemedi" der, diğer her şey çizilir.
 *  • Her kart kendi try/catch'iyle çizilir (guvenliKart); her ağ kontrolü Promise.allSettled ile bağımsız çalışır. */
const ikincil = (yol) => import(yol).catch((h) => { console.warn(`Sistem Durumu: ikincil modül yüklenemedi (${yol}):`, h); return null; });
const kok = document.getElementById("sd-kok");
const el = (t, oz = {}, ...c) => { const n = document.createElement(t); for (const [k, v] of Object.entries(oz)) { if (v == null || v === false) continue; if (k === "class") n.className = v; else if (k === "text") n.textContent = (v === "null" || v === "undefined" || v === "NaN" ? "—" : v); else n.setAttribute(k, v === true ? "" : v); } n.append(...c.filter((x) => x != null)); return n; };
const bayt = (n) => { const u = ["B", "KB", "MB", "GB"]; let i = 0, v = Number(n || 0); while (v >= 1024 && i < 3) { v /= 1024; i++; } return `${v.toLocaleString("tr-TR", { maximumFractionDigits: 1 })} ${u[i]}`; };

async function sonda(url, { ms = 7000, secenek = {}, json = false } = {}) {
  const t0 = performance.now(), kontrol = new AbortController(), z = setTimeout(() => kontrol.abort(), ms);
  try {
    const r = await fetch(url, { cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer", signal: kontrol.signal, ...secenek });
    return { ok: r.status < 500, durum: r.status, ms: Math.round(performance.now() - t0), veri: json && r.ok ? await r.json().catch(() => null) : null };
  } catch (h) { return { ok: false, durum: 0, ms: Math.round(performance.now() - t0), hata: h?.name === "AbortError" ? "zaman aşımı" : "ulaşılamadı" }; }
  finally { clearTimeout(z); }
}
/* Oturum içi ölçüm geçmişi (bellekte; sayfa kapanınca silinir): "bir an yavaşladı mı, sürekli mi?" sorusuna cevap verir. */
const gecmis = {};
function gecmisEkle(ad, ok, ms) { const g = (gecmis[ad] ||= []); g.push({ ok, ms }); if (g.length > 20) g.shift(); }
function gecmisYazi(ad) {
  const g = gecmis[ad]; if (!g || g.length < 2) return "";
  const basarili = g.filter((x) => x.ok), ort = basarili.length ? Math.round(basarili.reduce((a, x) => a + x.ms, 0) / basarili.length) : 0;
  return `Bu oturumda ${g.length} ölçüm: ${g.length - basarili.length} başarısız · ort. ${ort} ms · en yavaş ${Math.max(0, ...basarili.map((x) => x.ms))} ms`;
}
const sev = (ok, yavasMs, ms) => (!ok ? "hata" : yavasMs && ms > yavasMs ? "uyari" : "ok");
function kart(baslik, seviye, deger, aciklama, ek, oneri, gecmisAd, rehberKodu) {
  const gy = gecmisAd ? gecmisYazi(gecmisAd) : "";
  return el("article", { class: `sd-kart sd-${seviye}` }, el("h3", {}, el("span", { class: "sd-nokta", "aria-hidden": "true" }), baslik), el("div", { class: "sd-deger", text: deger }), aciklama ? el("p", { text: aciklama }) : null,
    gy ? el("p", { class: "muted sd-gecmis", text: gy }) : null,
    seviye !== "ok" && seviye !== "yok" && oneri ? el("p", { class: "sd-oneri" }, el("strong", { text: "Ne yapmalı? " }), oneri) : null, ek || null,
    rehberKodu ? (() => { try { return rehberAkordeon(rehberKodu); } catch { return null; } })() : null);
}
/* ---- Kart başına "↻ Sına" düğmesi + "Son sınama" zamanı (Genel Bakış'taki her kart) ---- */
const canli = new Map();            // kimlik → o anda ekranda olan kart düğümü (özet sayacı buradan hesaplanır)
let ozetYenileyici = null;
const zamanYazisi = (t) => new Date(t).toLocaleString("tr-TR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });
const REHBER_ESLEME = [[/Supabase — giriş/, "supabase_anahtar"], [/Supabase — veritabanı/, "supabase_anahtar"], [/Bu sitenin kendisi/, "site"], [/^GitHub/, "github_durum"], [/^Cloudflare/, "cloudflare_durum"],
  [/^Supabase platformu/, "supabase_anahtar"], [/^Render\.com platformu/, "render_platform"], [/^Oturum$/, "oturum"]];
function rehberliYap(k) {
  const ad = k.querySelector("h3")?.textContent.trim() || "";
  const e = REHBER_ESLEME.find(([re]) => re.test(ad));
  if (e && !k.querySelector(".sd-rehber")) { try { k.append(rehberAkordeon(e[1])); } catch (h) { console.warn("rehber:", h); } }
}
/** Kartı sınanabilir yapar: altına düğme + "Son sınama: tarih saat · otomatik/elle" satırı ekler. `yeniden` yalnızca O kartın kontrolünü yapıp yeni kart düğümü döndürür. */
function sinamaEkle(kimlik, dugum, yeniden, tur = "otomatik", t = Date.now()) {
  rehberliYap(dugum);
  const baslik = dugum.querySelector("h3")?.textContent.trim() || kimlik;
  const dugme = el("button", { type: "button", class: "sd-btn sd-btn-kucuk sd-k-dugme", "aria-label": `${baslik}: yeniden sına` }, "↻ Sına");
  const yazi = el("span", { class: "muted sd-son-sinama", text: `Son sınama: ${zamanYazisi(t)} · ${tur}` });
  const satir = el("div", { class: "sd-sinama-satir" }, dugme, yazi);
  const rehber = dugum.querySelector(":scope > .sd-rehber");
  if (rehber) dugum.insertBefore(satir, rehber); else dugum.append(satir);
  canli.set(kimlik, dugum);
  dugme.addEventListener("click", async () => {
    dugme.disabled = true; dugme.classList.add("ui-yukleniyor"); dugum.classList.add("sd-sinaniyor");
    let yeni;
    try { yeni = await yeniden(); }
    catch (h) { console.error(`Sistem Durumu: "${baslik}" sınaması:`, h); yeni = kart(baslik, "uyari", "Sınama tamamlanamadı", String(h?.message || "hata").slice(0, 120)); }
    const sarili = sinamaEkle(kimlik, yeni, yeniden, "elle");
    dugum.replaceWith(sarili);
    try { ozetYenileyici?.(); } catch { /* yok say */ }
  });
  return dugum;
}
const durumMetni = { ok: "Çalışıyor", yavas: "Yavaş", kesinti: "Kesinti", veritabani: "Veritabanı yanıt vermiyor", giris: "Giriş servisi yanıt vermiyor", cevrimdisi: "İnternet yok", bilinmiyor: "Kontrol ediliyor…" };


let kalici = null;   // Worker/Render sınama kutuları ve rehber: 60 sn'lik yenilemede SIFIRLANMAZ (sonuçlar kaybolmasın)

async function kaliciKur(oturum) {
  const [turnstileModul, havastilModul, gundemModul, ortakModul, kimlikModul, workerModul, renderModul] = await Promise.all([ikincil("./turnstile-sinama.js"), ikincil("./havastil-saglik.js"), ikincil("./gundem-saglik.js"), ikincil("../sistem-yedek/ortak.js"), ikincil("./kimlik-denetimi.js"), ikincil("./worker-bolumu.js"), ikincil("./render-bolumu.js")]);
  const workerJson = (...a) => (ortakModul?.workerJson ? ortakModul.workerJson(...a) : Promise.reject(new Error("Worker yardımcısı yüklenemedi")));
  const r2Yer = el("div", { hidden: true });
  let rol = null;
  try { const uid = oturum?.user?.id; if (uid) rol = (await supabase.from("profiles").select("role").eq("id", uid).maybeSingle()).data?.role || null; } catch { /* yok say */ }
  const yonetici = rol === "admin" || rol === "owner";
  // Worker sınaması: Site Sahibi her zaman; Admin için Yetki Ayarları › "Sistem Durumu: Worker sınaması" sürgüsü (varsayılan AÇIK). Üyelere asla açılmaz.
  let workerAdminAcik = true;
  if (rol === "admin") { try { const { data, error } = await supabase.rpc("ozellik_erisimi_var_mi", { p_ozellik: "sistem_durumu_worker", p_rol: "admin" }); if (!error) workerAdminAcik = data !== false; } catch { /* eski davranış: açık */ } }
  const workerYonetici = rol === "owner" || (rol === "admin" && workerAdminAcik);
  const workerIzin = workerYonetici;

  /* ---- Cloudflare Worker'lar: merkezi envanterden ızgara kartları (worker-bolumu.js) ---- */
  let workerKutu;
  try { workerKutu = workerModul ? workerModul.workerBolumu({ supabase, workerJson, yonetici: workerYonetici }) : kart("Cloudflare Worker'lar", "yok", "Bu bölüm yüklenemedi", "worker-bolumu.js yüklenemedi; sayfayı sert yenile."); }
  catch (h) { console.error("Worker bölümü çizilemedi:", h); workerKutu = kart("Cloudflare Worker'lar", "hata", "Bu bölüm çizilemedi", String(h?.message || "").slice(0, 160)); }
  let turnstileKutu;
  try { turnstileKutu = turnstileModul ? turnstileModul.turnstileSinamaKutusu({ yonetici }) : kart("Cloudflare Turnstile sınaması", "yok", "Bu kart yüklenemedi", "Sınama modülü (turnstile-sinama.js) yüklenemedi; sayfayı yenileyip tekrar dene. Diğer kartlar etkilenmez."); }
  catch (h) { console.error("Turnstile sınama kartı çizilemedi:", h); turnstileKutu = kart("Cloudflare Turnstile sınaması", "hata", "Bu kart çizilemedi", String(h?.message || "").slice(0, 160)); }   // Worker sınamasından AYRI kart (0157 + turnstile_dogrulama_worker + Site Key)

  /* ---- Render.com (kendi servislerim): 3 kutucuk (Cobalt, yt-dlp, LibreOffice) — render-bolumu.js ---- */
  let renderKutu;
  try { renderKutu = renderModul ? renderModul.renderBolumu({ supabase, rol, yonetici }) : kart("Render.com — benim servislerim", "yok", "Bu bölüm yüklenemedi", "render-bolumu.js yüklenemedi; sayfayı sert yenile."); }
  catch (h) { console.error("Render bölümü çizilemedi:", h); renderKutu = kart("Render.com — benim servislerim", "hata", "Bu bölüm çizilemedi", String(h?.message || "").slice(0, 160)); }

  /* ---- Kesinti olursa ne yapmalıyım? (bileşen bileşen) ---- */
  const rehberSatir = (baslik, ...adimlar) => el("details", { class: "sd-rehber" }, el("summary", { text: baslik }), el("ol", { class: "sd-liste" }, ...adimlar.map((a) => el("li", { text: a }))));
  const kesintiRehberi = el("section", { class: "sd-kart" }, el("h3", { text: "Kesinti olursa ne yapmalıyım?" }),
    el("p", { class: "muted", text: "Önce yukarıdaki kartlara bak: hangisi kırmızı/sarıysa aşağıdaki ilgili maddeyi aç." }),
    rehberSatir("Supabase (giriş/veritabanı) kırmızı",
      "status.supabase.com'a bak. Resmî kesintiyse bekle: site okuma önbelleğiyle ve (açıksa) çevrimdışı girişle kısıtlı çalışır, yaptığın değişiklikler kuyruğa alınır ve bağlantı gelince gönderilir.",
      "Resmî kesinti yoksa Supabase panelinde projenin 'Paused' (ücretsiz plan 7 gün hareketsizlikte uyutur) olup olmadığına bak → Restore project.",
      "Sürekli 'JWT/oturum' hatası varsa çıkış yapıp yeniden gir."),
    rehberSatir("Site (GitHub Pages) açılmıyor",
      "githubstatus.com'da 'Pages' bileşenine bak. Sorun yoksa deponun Actions sekmesinde son 'pages build and deployment' çalışmasının yeşil olduğunu doğrula.",
      "Son yayın hatalıysa son commit'i geri al (git revert) ve yeniden gönder. Özel alan adında Settings › Pages › Custom domain doğrulamasını kontrol et."),
    rehberSatir("Cloudflare Worker/R2 hatalı",
      "cloudflarestatus.com'a bak. 'Worker'ları sına' ile hangi Worker'ın yanıt vermediğini gör.",
      "Kota bitmiş olabilir (ücretsiz: günlük 100.000 istek) → Cloudflare paneli › Workers › Metrics. Gece yarısı UTC'de sıfırlanır.",
      "Yakın zamanda dağıttıysan Workers › Deployments'tan önceki sürüme dön (Rollback)."),
    rehberSatir("Medya indirici / belge dönüştürücü (Render) çalışmıyor",
      "'Render servislerini sına'ya bas. İlk yanıt 60 sn'ye kadar gecikebilir (uyku) — tekrar dene.",
      "Cobalt kartında 'kimlik doğrulama sorunu' varsa: Render › Cobalt › Environment: API_AUTH_REQUIRED=0 yap (ya da keys.json + API_KEY_URL tanımla ve aynı UUID'yi Worker'a COBALT_API_KEY olarak gir).",
      "deno ✗ / ffmpeg ✗ / LibreOffice ✗ görürsen: Render › yt-dlp servisi › Manual Deploy › 'Clear build cache & deploy'.",
      "YouTube özellikle başarısızsa: yt-dlp YouTube'da sık değişir → 'Clear build cache & deploy' ile güncelle. Bulut IP'leri YouTube tarafından 'bot' diye engellenebilir; bu durumda Cobalt'ı dene ya da bekle. Özel/yaş kısıtlı/DRM'li içerik indirilemez.",
      "Render panelinde servis 'Suspended' ise aylık 750 saatlik ücretsiz süre bitmiş olabilir; yeni ayı bekle veya hesabı doğrula.",
      "Hâlâ çözülmezse Yetki Ayarları › Worker anahtarlarından ilgili aracı geçici KAPAT (üyeler bozuk araç yerine açıklayıcı mesaj görür)."),
    rehberSatir("Bir Worker'ın 'günlük sınırı doldu' deniyor / adres ulaşılamıyor",
      "Yedekleme & Verilerim › Worker anahtarları'nda o Worker'ın satırına bak: 'hak kalmadı' yazıyorsa sınır dolmuş, workers.dev adresi bilerek kesilmiştir (kotaya sayılmaz).",
      "Sınırı yükselt ya da kaldır: 1 dk içinde adres kendiliğinden açılır. Aksi hâlde UTC 00:00'da (Türkiye saatiyle 03:00) otomatik açılır.",
      "Worker'ı elle kapattıysan (Kapalı rozeti) cron ona dokunmaz; 'Aç' ile sen aç."),
    rehberSatir("HavaStil / harita verisi yok",
      "Open-Meteo ve RainViewer kartlarına bak. Sağlayıcı kapalıysa tahmin/radar kendiliğinden döner; sitenin hatası değildir.",
      "Groq/AI özetleri çalışmıyorsa kasadaki anahtar süresi dolmuş olabilir: HavaStil › Ayarlar'dan anahtarı yenile."),
    rehberSatir("Hiçbiri kırmızı değil ama bir şey bozuk",
      "Sayfayı Ctrl+F5 ile yenile; 'Bu cihazdaki veriler' bölümünden önbelleği sil.",
      "Tarayıcı konsolunda (F12) kırmızı hata varsa ekran görüntüsüyle bildir; bekleyen işlem sayısı > 0 ise sağ alttaki düğmeden gönder."));


  if (yonetici) import("../r2-arsiv/depolama.js").then((m) => m.depolamaGostergesiKur(r2Yer, { esitle: false, sahip: rol === "owner" })).catch(() => {});
  if (yonetici) import("../sistem-yedek/r2-kota.js").then((m) => m.r2KotaKartiKur(r2Yer, { baslik: "R2 kullanımı (bu ay) — tüm kovalar" })).catch(() => {});
  /* R2 kova limitleri (toplam + kova başına GB / Class A / Class B): düzenleme yalnızca Site Sahibi + Admin; asıl yetki r2_kova_limiti_kaydet RPC'sinde */
  let r2KovaKutu = null;
  if (yonetici) { const m = await ikincil("./r2-kova-limitleri.js"); if (m) { try { r2KovaKutu = m.r2KovaLimitleriKutusu({ supabase, duzenleyebilir: yonetici }); } catch (h) { console.error("R2 kova limitleri kurulamadı:", h); } } }
  /* HavaStil sağlığı: kendi ayrı, varsayılan kapalı bölümü; yalnızca HavaStil'i kullanabilen hesaplara (Worker çağrıları o yetkiyi ister). Demo'da çizilmez. */
  /* Anahtar/Secret/bağlantı denetimi (iptal edilmiş token, boş anahtar, eksik Secret…) — yalnızca Site Sahibi/Admin */
  let kimlikKutu = null;
  if (yonetici) { try { kimlikKutu = kimlikModul ? kimlikModul.kimlikDenetimKutusu({ supabase, yonetici }) : kart("Anahtarlar ve bağlantılar", "yok", "Bu kart yüklenemedi", "kimlik-denetimi.js yüklenemedi; sayfayı sert yenile (Cmd+Shift+R)."); } catch (h) { console.error("Kimlik denetimi kurulamadı:", h); kimlikKutu = kart("Anahtarlar ve bağlantılar", "uyari", "Bu kart çizilemedi", String(h?.message || "").slice(0, 120)); } }
  let havastil = null;
  if (!isDemoMode && oturum) { try { const { data } = await supabase.rpc("havastil_yetkisi_var_mi"); if (data === true && havastilModul) havastil = havastilModul.havastilSaglikBolumu({ supabase, oturum, yonetici }); } catch { /* HavaStil yoksa bölüm de yok */ } }
  let gundem = null;
  if (!isDemoMode && oturum && yonetici && gundemModul) { try { gundem = gundemModul.gundemSaglikBolumu({ supabase }); } catch (h) { console.error("Gündem 360 sağlık bölümü kurulamadı:", h); } }
  return { r2Yer, r2KovaKutu, workerKutu, turnstileKutu, renderKutu, kesintiRehberi, rol, yonetici, workerIzin, havastil, gundem, kimlikKutu };
}

const SONDA_YOK = Object.freeze({ ok: false, durum: 0, ms: 0, hata: "ulaşılamadı", veri: null });
/** Her kontrol BAĞIMSIZDIR: biri reddedilse/çökse bile diğerlerinin sonucu gelir (reddedilen için "ulaşılamadı" sonucu). */
async function izoleSonuclar(sozler) {
  const r = await Promise.allSettled(sozler);
  return r.map((x, i) => (x.status === "fulfilled" ? x.value : (i === 0 ? null : SONDA_YOK)));
}
/** Bir kartı çizerken oluşan hata yalnızca O kartı etkiler. */
function guvenliKartDizi(dizi, baslik, fn) { try { fn(); } catch (h) { console.error(`Sistem Durumu: "${baslik}" kartı çizilemedi:`, h); dizi.push(kart(baslik, "uyari", "Bu kart çizilemedi", `Kaynak beklenmeyen bir yanıt verdi (${String(h?.message || "hata").slice(0, 120)}). Diğer kartlar etkilenmedi.`)); } }
function guvenliKart(baslik, fn) {
  try { return fn(); } catch (h) { console.error(`Sistem Durumu: "${baslik}" kartı çizilemedi:`, h); return kart(baslik, "uyari", "Bu kart çizilemedi", `Kaynak beklenmeyen bir yanıt verdi (${String(h?.message || "hata").slice(0, 120)}). Diğer kartlar etkilenmedi.`); }
}

async function ciz() {
  if (!kok) return;
  const oturum = (await supabase.auth.getSession()).data?.session;
  const [sb, site, gh, cf, sbs, rnd, rnd2, om, rv, jd, d1d] = await izoleSonuclar([
    saglikKontrol({ zorla: true }),
    sonda(`/surum.json?_=${Date.now()}`, { json: true }),
    sonda("https://www.githubstatus.com/api/v2/summary.json", { json: true }),
    sonda("https://www.cloudflarestatus.com/api/v2/summary.json", { json: true }),
    sonda("https://status.supabase.com/api/v2/summary.json", { json: true }),
    sonda("https://status.render.com/api/v2/summary.json", { json: true }),
    sonda("https://status.render.com/proxy/status.render.com", { json: true }),
    sonda("https://api.open-meteo.com/v1/forecast?latitude=41&longitude=29&current=temperature_2m"),
    sonda("https://api.rainviewer.com/public/weather-maps.json", { json: true }),
    sonda("https://cdn.jsdelivr.net/npm/pdfjs-dist/package.json", { secenek: { method: "HEAD" } }),
    d1Sina(sonda),
  ]);
  void sb;
  const kartlar = [];
  gecmisEkle("auth", !!kd.auth?.ok, kd.auth?.ms || 0); gecmisEkle("rest", !!kd.rest?.ok, kd.rest?.ms || 0); gecmisEkle("site", site.ok, site.ms);
  const sbSev = kd.durum === "ok" ? "ok" : kd.durum === "yavas" || kd.durum === "giris" ? "uyari" : "hata";
  canli.clear();
  const sinamali = (kimlik, ilk, yeniden) => { kartlar.push(sinamaEkle(kimlik, ilk, yeniden)); };
  const authKart = () => kart("Supabase — giriş (Auth)", sev(kd.auth?.ok, 2500, kd.auth?.ms), kd.auth?.ok ? `Çalışıyor · ${kd.auth.ms} ms` : "Yanıt yok", "Üye girişi, oturum yenileme, şifre sıfırlama.", null, "status.supabase.com'a bak; resmî kesinti yoksa Supabase panelinde projenin 'Paused' (7 gün hareketsizlikte uyur) olup olmadığına bak → Restore. Çevrimdışı giriş kasası açıksa bu cihazdan kısıtlı girebilirsin.", "auth");
  const restKart = () => kart("Supabase — veritabanı (REST)", sev(kd.rest?.ok, 2500, kd.rest?.ms), kd.rest?.ok ? `Çalışıyor · ${kd.rest.ms} ms` : "Yanıt yok", "Panel verileri, kütüphane, notlar, ayarlar.", null, "Birkaç dakika bekle; sürerse Supabase panelinde proje durumuna ve Logs › API'ye bak (kota/pause/yanlış RLS). Okuma önbelleği sayesinde site son görülen verileri gösterebilir.", "rest");
  const siteKart = (st) => kart("Bu sitenin kendisi", sev(st.ok, 2500, st.ms), st.ok ? `Ulaşılabilir · ${st.ms} ms` : "Ulaşılamıyor", st.veri?.surum || st.veri?.version ? `Sürüm: ${st.veri.surum || st.veri.version}` : "Statik dosya sunumu (GitHub Pages / Cloudflare Pages).", null, "githubstatus.com'da Pages bileşenine bak; sorun yoksa depoda Actions › 'pages build and deployment' çalışmasının yeşil olduğunu doğrula.", "site");
  sinamali("auth", authKart(), async () => { await saglikKontrol({ zorla: true }); gecmisEkle("auth", !!kd.auth?.ok, kd.auth?.ms || 0); return authKart(); });
  sinamali("rest", restKart(), async () => { await saglikKontrol({ zorla: true }); gecmisEkle("rest", !!kd.rest?.ok, kd.rest?.ms || 0); return restKart(); });
  sinamali("site", siteKart(site), async () => { const st = await sonda(`/surum.json?_=${Date.now()}`, { json: true }); gecmisEkle("site", st.ok, st.ms); return siteKart(st); });
  /* Resmî durum sayfaları (Atlassian Statuspage) → yalnızca BU SİTENİN kullandığı bileşenlere göre durum. Genel gösterge ("Partial System Outage")
   * dünyadaki herhangi bir veri merkezinin sorununu da yansıttığı için sürekli yanlış alarm veriyordu. */
  const BILESEN_DURUM = { operational: "Çalışıyor", degraded_performance: "Yavaş / kısmen bozuk", partial_outage: "Kısmi kesinti", major_outage: "Büyük kesinti", under_maintenance: "Bakımda" };
  const baglanti = (url, metin) => el("a", { class: "sd-btn", href: url, target: "_blank", rel: "noopener noreferrer", text: `${metin} ↗` });
  const durumKarti = (baslik, r, ilgili, sayfaUrl, aciklama, oneri) => guvenliKart(baslik, () => durumKartiIc(baslik, r, ilgili, sayfaUrl, aciklama, oneri));
  function durumKartiIc(baslik, r, ilgili, sayfaUrl, aciklama, oneri) {
    if (!r || !r.ok || !r.veri?.components) return kart(baslik, "yok", "Durum sayfasına ulaşılamadı", "Bu kontrol tarayıcından yapılır; ağ ya da reklam/gizlilik engelleyici durum sayfasını engelliyor olabilir.", el("div", { class: "sd-eylemler" }, baglanti(sayfaUrl, "Resmî durum sayfasını aç")));
    const { secili, kotu, gozardi, olaylar, bayat, seviye: sevi } = durumDegerlendir(r.veri, ilgili);
    const deger = !kotu.length && !olaylar.length ? `Kullandığımız ${secili.length - gozardi.length} bileşende güncel sorun yok` : kotu.length ? `${kotu.length} bileşende sorun` : `${olaylar.length} açık olay`;
    const ek = el("div", { class: "sd-detay" });
    if (kotu.length) ek.append(el("ul", { class: "sd-liste" }, ...kotu.map((c) => el("li", { text: `${c.name}: ${BILESEN_DURUM[c.status] || c.status}` }))));
    if (bayat.length) ek.append(el("p", { class: "muted", text: `Uyarıya katılmayan eski kayıt${gozardi.length ? ` (${gozardi.map((c) => c.name).join(", ")} hâlâ “yavaş” işaretli)` : ""}: ${bayat.slice(0, 2).map((o) => `${o.name} — son güncelleme ${new Date(o.updated_at || o.created_at).toLocaleDateString("tr-TR")}`).join("; ")}.` }));
    if (olaylar.length) ek.append(el("ul", { class: "sd-liste" }, ...olaylar.slice(0, 4).map((o) => el("li", {}, el("a", { href: o.shortlink || sayfaUrl, target: "_blank", rel: "noopener noreferrer", text: `${o.name} (${o.status})` })))));
    ek.append(el("p", { class: "muted", text: `Genel durum (tüm dünya, ilgisiz veri merkezleri dahil): ${r.veri.status?.description || "—"}.` }), el("div", { class: "sd-eylemler" }, baglanti(sayfaUrl, "Resmî durum sayfası")));
    return kart(baslik, sevi, deger, aciklama, ek, oneri);
  }
  const ghUrl = "https://www.githubstatus.com/api/v2/summary.json";
  const ghKart = (r) => durumKarti("GitHub (içerik deposu / Pages)", r, /pages|git operations|api requests|actions|webhooks/i, "https://www.githubstatus.com", "Yalnızca Pages, Git, API ve Actions bileşenleri sayılır.", "Site yayını etkileniyorsa bekle (yayın kuyruğa alınır); acil içerik değişikliği gerekiyorsa Actions'ı Re-run et.");
  sinamali("github", ghKart(gh), async () => ghKart(await sonda(ghUrl, { json: true })));
  const cfUrl = "https://www.cloudflarestatus.com/api/v2/summary.json";
  const cfKart = (r) => durumKarti("Cloudflare (Workers / R2 / Pages / DNS)", r, /\bworkers\b|\br2\b|\bd1\b|\bpages\b|\bdns\b|\bcdn\b/i, "https://www.cloudflarestatus.com", "Yalnızca Workers, R2, D1, Pages, DNS ve CDN bileşenleri sayılır; tek bir veri merkezindeki yerel sorun alarm vermez.", "Worker/R2 etkileniyorsa Yedekleme & Verilerim › Worker anahtarlarından gereksiz servisleri geçici kapat; resmî sayfadaki olayı izle.");
  sinamali("cloudflare", cfKart(cf), async () => cfKart(await sonda(cfUrl, { json: true })));
  const sbsUrl = "https://status.supabase.com/api/v2/summary.json";
  const sbsKart = (r) => durumKarti("Supabase platformu (resmî durum sayfası)", r, /database|auth|rest|api|storage|realtime|dashboard|edge|connection pooler|east|west|europe|frankfurt|london|ireland|paris/i, "https://status.supabase.com", "Veritabanı, giriş, API ve depolama bileşenleri sayılır. Yukarıdaki 'Auth' ve 'REST' kartları ise SENİN projenin anlık ölçümüdür.", "Platform kesintisindeyse bekle; yalnızca senin projen yanıt vermiyorsa panelde 'Paused' durumunu ve kotaları kontrol et.");
  sinamali("supabase-platform", sbsKart(sbs), async () => sbsKart(await sonda(sbsUrl, { json: true })));
  /* Render.com platformu: Atlassian biçimi (api/v2/summary.json) ya da incident.io biçimi (/proxy/…) — hangisi okunabiliyorsa. Kendi servislerin için 'Render.com — benim servislerim' bölümü var. */
  const renderPlatformKart = (rnd, rnd2) => guvenliKart("Render.com platformu", () => {
    const baslik = "Render.com platformu (medya indirme + belge dönüştürme)", url = "https://status.render.com";
    const oneri = "Render kesintisindeyse medya indirici ve sunucuda dönüştürme geçici çalışmaz; 'Tarayıcıda' dönüştürme etkilenmez. Kesinti bitince 1–2 dk içinde kendiliğinden düzelir.";
    if (rnd.ok && rnd.veri?.components) { return durumKarti(baslik, rnd, /web service|docker|build|deploy|dashboard|api|network|oregon|frankfurt|ohio|singapore|virginia|services/i, url, "Web hizmetleri, derleme/dağıtım ve ağ bileşenleri sayılır.", oneri); }
    const o = rnd2.veri?.summary;
    if (rnd2.ok && o) {
      const etkilenen = (o.affected_components || []).filter((c) => c.status && c.status !== "operational"), olaylar = o.ongoing_incidents || [];
      const sevi = etkilenen.some((c) => /full_outage|major/.test(c.status)) ? "hata" : etkilenen.length || olaylar.length ? "uyari" : "ok";
      const ek = el("div", { class: "sd-detay" }, ...(etkilenen.length ? [el("ul", { class: "sd-liste" }, ...etkilenen.map((c) => el("li", { text: `${c.name}: ${c.status}` })))] : []), ...(olaylar.length ? [el("ul", { class: "sd-liste" }, ...olaylar.slice(0, 4).map((x) => el("li", { text: x.name })))] : []), el("div", { class: "sd-eylemler" }, baglanti(url, "Resmî durum sayfası")));
      return kart(baslik, sevi, sevi === "ok" ? "Bildirilen sorun yok" : `${etkilenen.length} bileşende sorun · ${olaylar.length} açık olay`, "Render platformunun resmî durum sayfası.", ek, oneri);
    }
    return kart(baslik, "yok", "Durum sayfasına tarayıcıdan ulaşılamadı", "Render'ın durum sayfası bu tarayıcıdan okunamadı (ağ ya da CORS/engelleyici). Bu, Render'ın çöktüğü anlamına GELMEZ.", el("div", { class: "sd-eylemler" }, baglanti(url, "Resmî durum sayfasını aç")), "Aşağıdaki 'Render.com — benim servislerim' sınamasını kullan: asıl önemli olan senin servislerinin yanıt vermesidir.");
  });
  sinamali("render-platform", renderPlatformKart(rnd, rnd2), async () => { const [a1, a2] = await Promise.all([sonda("https://status.render.com/api/v2/summary.json", { json: true }), sonda("https://status.render.com/proxy/status.render.com", { json: true })]); return renderPlatformKart(a1, a2); });

  const omUrl = "https://api.open-meteo.com/v1/forecast?latitude=41&longitude=29&current=temperature_2m";
  const omKart = (r) => kart("Open-Meteo (HavaStil tahminleri)", sev(r.ok, 3000, r.ms), r.ok ? `Çalışıyor · ${r.ms} ms` : "Ulaşılamıyor", "Saatlik tahmin ve ızgara verisi.", null, "Open-Meteo kapalıysa HavaStil önbellekteki son tahmini gösterir; kendiliğinden düzelir. open-meteo.com'dan duyuruya bak.");
  sinamali("open-meteo", omKart(om), async () => omKart(await sonda(omUrl)));
  const rvUrl = "https://api.rainviewer.com/public/weather-maps.json";
  const rvKart = (r) => { const kare = r.veri?.radar?.past?.length; return kart("RainViewer (canlı radar)", sev(r.ok && kare, 4000, r.ms), r.ok ? `${kare || 0} radar karesi · ${r.ms} ms` : "Ulaşılamıyor", r.veri?.generated ? `Veri üretimi: ${new Date(r.veri.generated * 1000).toLocaleTimeString("tr-TR")} (${Math.max(0, Math.round((Date.now() / 1000 - r.veri.generated) / 60))} dk önce)` : "Radar (geçmiş ~2 saat)."); };
  sinamali("rainviewer", rvKart(rv), async () => rvKart(await sonda(rvUrl, { json: true })));
  const jdUrl = "https://cdn.jsdelivr.net/npm/pdfjs-dist/package.json";
  const jdKart = (r) => kart("jsDelivr (PDF okuyucu motoru)", sev(r.ok, 3000, r.ms), r.ok ? `Çalışıyor · ${r.ms} ms` : "Ulaşılamıyor", "PDF.js bu CDN'den yüklenir; kapalıysa okuyucu açılmayabilir.", null, "Reklam/gizlilik engelleyiciyi bu site için kapat; değilse jsDelivr kesintisidir, bekle.");
  sinamali("jsdelivr", jdKart(jd), async () => jdKart(await sonda(jdUrl, { secenek: { method: "HEAD" } })));

  /* Cloudflare D1: kendi veritabanlarımız (resmî sayfadan bağımsız, gerçek okuma). */
  const d1Kart = (r) => {
    if (!r?.liste) return kart("Cloudflare D1 (kendi veritabanlarımız)", "uyari", "Sınanamadı", "Sına düğmesiyle tekrar dene.");
    const bozuk = r.liste.filter((x) => x.ok === false), bilinmiyor = r.liste.filter((x) => x.ok === null);
    const ek = el("ul", { class: "sd-liste" }, ...r.liste.map((x) => el("li", { text: `${x.ok ? "✓" : x.ok === false ? "✕" : "?"} ${x.ad}: ${x.ayrinti}` })));
    return kart("Cloudflare D1 (kendi veritabanlarımız)", bozuk.length ? "hata" : bilinmiyor.length ? "uyari" : "ok", bozuk.length ? `${bozuk.length} veritabanında sorun` : bilinmiyor.length ? `${bilinmiyor.length} veritabanı doğrulanamadı` : `${r.liste.length} veritabanı okunuyor`, `Son sınama ${new Date(r.zaman).toLocaleTimeString("tr-TR")} · en çok 5 dakikada bir yenilenir.`, ek, "Bağlantı yoksa Cloudflare › Workers › ilgili Worker › Settings › Bindings; 'günlük kota dolmuş' ise gece 00:00 UTC'de sıfırlanır (D1 Veritabanı sekmesinde kullanım görülür).");
  };
  sinamali("d1", d1Kart(d1d), async () => d1Kart(await d1Sina(sonda, true)));

  /* cihaz */
  const depoKart = async () => { let kota = "—"; try { const e = await navigator.storage?.estimate?.(); if (e?.quota) kota = `${bayt(e.usage)} / ${bayt(e.quota)}`; } catch { /* yok say */ } return kart("Tarayıcı depolaması", "ok", kota, "Önbellek ve kuyruk burada (IndexedDB) şifreli tutulur. Ayrıntı ve temizlik: aşağıdaki Cihaz Depolaması ve Önbellek Merkezi."); };
  const oturumKart = (o) => kart("Oturum", o ? "ok" : "uyari", kesintiOturumu() ? "Kısıtlı (çevrimdışı) oturum" : o ? "Açık" : "Kapalı", o?.user?.email || "");
  const cihaz = [
    sinamaEkle("oturum", oturumKart(oturum), async () => oturumKart((await supabase.auth.getSession()).data?.session)),
    sinamaEkle("depolama", await depoKart(), depoKart),
  ];
  const tumKartlar = [...kartlar, ...cihaz];
  const ozetOlustur = (liste) => {
    const kotuIsim = (sinif) => liste.filter((k) => k.classList.contains(sinif)).map((k) => k.querySelector("h3")?.textContent.trim());
    const hatalar = kotuIsim("sd-hata"), uyarilar = kotuIsim("sd-uyari");
    const genelSev = hatalar.length ? "hata" : uyarilar.length ? "uyari" : "ok";
    const ozet = el("section", { class: `sd-ozet sd-${genelSev === "ok" ? sbSev : genelSev}` },
      el("h2", {}, el("span", { class: "sd-nokta", "aria-hidden": "true" }), genelSev === "ok" ? "Her şey normal görünüyor" : hatalar.length ? `${hatalar.length} serviste sorun var` : `${uyarilar.length} serviste dikkat gerekiyor`),
      el("p", { class: "sd-ozet-alt", text: `Supabase: ${durumMetni[kd.durum] || kd.durum} · ${liste.length} kontrol: ${liste.length - hatalar.length - uyarilar.length} sağlıklı, ${uyarilar.length} uyarı, ${hatalar.length} sorun.` }),
      ...(hatalar.length || uyarilar.length ? [el("ul", { class: "sd-liste" }, ...hatalar.map((x) => el("li", { text: `❌ ${x}` })), ...uyarilar.map((x) => el("li", { text: `⚠ ${x}` }))), el("p", { class: "muted", text: "Her kartta 'Ne yapmalı?' notu ve '↻ Sına' düğmesi var; ayrıntılı adımlar sayfanın altındaki 'Kesinti olursa ne yapmalıyım?' bölümünde." })] : []),
      el("div", { class: "sd-eylemler" }));
    const yenile = el("button", { type: "button", class: "sd-btn" }, "⟳ Tümünü yeniden sına");
    yenile.addEventListener("click", () => { yenile.disabled = true; yenile.textContent = "Kontrol ediliyor…"; ciz(); });
    const durak = el("a", { class: "sd-btn", href: "https://status.supabase.com", target: "_blank", rel: "noopener noreferrer" }, "Supabase resmî durum sayfası ↗");
    ozet.querySelector(".sd-eylemler").append(yenile, durak);
    return ozet;
  };
  let ozet = ozetOlustur([...canli.values()]);
  ozetYenileyici = () => { const yeni = ozetOlustur([...canli.values()]); ozet.replaceWith(yeni); ozet = yeni; };
  const alt = el("p", { class: "kst-alt", text: `Son kontrol: ${new Date().toLocaleTimeString("tr-TR")}. Kontroller tarayıcından yapılır; yalnızca D1 sınaması 5 dakikada bir 2 küçük Worker isteği kullanır. Sayfa açıkken 60 sn'de bir otomatik yenilenir.` });

  try { kalici ||= await kaliciKur(oturum); } catch (h) { console.error("Sistem Durumu: kalıcı bölümler kurulamadı:", h); }
  const kaliciKutular = kalici || { r2Yer: el("div", { hidden: true }), workerKutu: kart("Worker sınaması", "yok", "Bu bölüm kurulamadı", "Sayfayı yenileyip tekrar dene; diğer kartlar etkilenmedi."), turnstileKutu: el("div"), renderKutu: el("div"), kesintiRehberi: el("div"), rol: null, yonetici: false, workerIzin: false, havastil: null };
  const cihazVeriKarti = await cihazMerkeziKarti().catch((h) => { console.error("Sistem Durumu: cihaz merkezi:", h); return kart("Cihaz Depolaması ve Önbellek Merkezi", "uyari", "Okunamadı", String(h?.message || "").slice(0, 120)); });
  const { r2Yer, r2KovaKutu, workerKutu, turnstileKutu, renderKutu, kesintiRehberi, rol, yonetici, workerIzin, havastil, gundem, kimlikKutu } = kaliciKutular;

  /* ---- 4 alt sekme (yatay kaydırmalı; URL parçasıyla eşzamanlı: #sys-durum~workerlar) ---- */
  const genel = [
    el("h3", { class: "sd-bolum-baslik", text: "Çekirdek servisler" }), el("div", { class: "sd-izgara" }, ...kartlar.slice(0, 3)),
    el("h3", { class: "sd-bolum-baslik", text: "Bağımlı dış servisler" }), el("div", { class: "sd-izgara" }, ...kartlar.slice(3)),
    ...(yonetici ? [turnstileKutu, renderKutu] : []),
    el("h3", { class: "sd-bolum-baslik", text: "Bu cihaz" }), el("div", { class: "sd-izgara" }, ...cihaz), cihazVeriKarti,
    ...(yonetici ? [] : [el("p", { class: "kst-alt", text: "Worker ve kota harcayan sınamalar yalnızca site sahibi ve yöneticiler içindir. Yukarıdaki kontroller herkes için ücretsizdir ve kendi verilerinle çalışır." })]),
  ];
  if (havastil) genel.push(el("h3", { class: "sd-bolum-baslik", text: "HavaStil" }), havastil);   // AYNI düğüm: 60 sn'lik yenilemede durumunu korur
  if (gundem) genel.push(el("h3", { class: "sd-bolum-baslik", text: "Gündem 360" }), gundem);
  if (yonetici) genel.push(kesintiRehberi);
  const sekmeler = [{ k: "genel", ad: "Genel Bakış & Servisler", icerik: genel }];
  // Supabase Kotaları: yalnızca Site Sahibi; Yönetici ise Yetki Ayarları › "Sistem Durumu: Supabase Kotaları" sürgüsü açıksa (karar sunucuda: sistem_kota_yetkili).
  if (!isDemoMode && (rol === "owner" || rol === "admin")) {
    kotaYetki ??= rol === "owner" ? true : await supabase.rpc("sistem_kota_yetkili").then((r) => !r.error && r.data === true).catch(() => false);
    if (kotaYetki) { try { kotaKutu ||= (await import("./kota-supabase.js")).supabaseKotaKutusu({ supabase }); sekmeler.push({ k: "supabase-kota", ad: "Supabase Kotaları", icerik: [kotaKutu] }); } catch (h) { console.error("Supabase Kotaları yüklenemedi:", h); } }
  }
  // Supabase veritabanındaki kayıt tablolarının temizliği: yalnızca Site Sahibi (sunucuda da denetlenir). Sekme açılınca okunur.
  if (!isDemoMode && rol === "owner") { try { temizlikKutu ||= (await import("./supabase-temizlik.js")).supabaseTemizlikKutusu({ supabase }); sekmeler.push({ k: "supabase-temizlik", ad: "Supabase Temizlik", icerik: [temizlikKutu.kok] }); } catch (h) { console.error("Supabase Temizlik yüklenemedi:", h); } }
  if (yonetici || workerIzin) sekmeler.push(
    { k: "workerlar", ad: "Cloudflare Worker'lar", icerik: [workerKutu] },
    { k: "anahtarlar", ad: "Anahtarlar & Bağlantılar", icerik: kimlikKutu ? [kimlikKutu] : [el("p", { class: "muted", text: "Anahtar denetimi yüklenemedi." })] },
    { k: "kotalar", ad: "Kotalar & R2 Sınırları", icerik: [r2Yer, ...(r2KovaKutu ? [r2KovaKutu] : [])] });
  // D1: sağlık sınaması + günlük kullanım + düzenlenebilir sınırlar (yalnızca Site Sahibi; yetki Worker'da da doğrulanır). Sekme açılınca okunur.
  if (rol === "owner") { try { d1Kutu ||= (await import("./d1-kota.js")).d1KotaKutusu({ supabase }); sekmeler.push({ k: "d1", ad: "D1 Veritabanı", icerik: [d1Kutu.kok] }); } catch (h) { console.error("D1 bölümü yüklenemedi:", h); } }
  const hashSekme = () => (location.hash.split(/[~/]/)[1] || "");
  if (!aktifSekme || !sekmeler.some((x) => x.k === aktifSekme)) aktifSekme = sekmeler.some((x) => x.k === hashSekme()) ? hashSekme() : "genel";
  const sekmeSatiri = el("div", { class: "sd-altsekme", role: "tablist", "aria-label": "Sistem Durumu bölümleri" });
  const paneller = sekmeler.map((x) => el("div", { class: "sd-altpanel", role: "tabpanel", id: `sd-panel-${x.k}`, hidden: x.k !== aktifSekme }, ...x.icerik));
  const dugmeler = sekmeler.map((x, i) => {
    const d = el("button", { type: "button", role: "tab", id: `sd-sekme-${x.k}`, "aria-selected": String(x.k === aktifSekme), "aria-controls": `sd-panel-${x.k}`, "data-rota": x.k, text: x.ad });
    d.addEventListener("click", () => sekmeGec(x.k));
    return d;
  });
  function sekmeGec(k, { hash = true } = {}) {
    if (k === "d1") d1Kutu?.ac();
    if (k === "supabase-temizlik") temizlikKutu?.ac();
    aktifSekme = k;
    sekmeler.forEach((x, i) => { paneller[i].hidden = x.k !== k; dugmeler[i].setAttribute("aria-selected", String(x.k === k)); });
    if (hash) { const ana = location.hash.replace("#", "").split(/[~/]/)[0] || "sys-durum"; try { history.replaceState(null, "", `${location.pathname}${location.search}#${ana}${k === "genel" ? "" : `/${k}`}`); } catch { /* yok say */ } }
    dugmeler.find((d) => d.id === `sd-sekme-${k}`)?.scrollIntoView?.({ block: "nearest", inline: "center" });
  }
  sekmeSatiri.append(...dugmeler);
  if (aktifSekme === "d1") d1Kutu?.ac();
  if (aktifSekme === "supabase-temizlik") temizlikKutu?.ac();
  if (sekmeler.length > 1) { if (!hashDinleyici) { hashDinleyici = true; window.addEventListener("hashchange", () => { const k = hashSekme(); if (k && document.getElementById(`sd-panel-${k}`)) sekmeGecKur?.(k); }); } sekmeGecKur = (k) => sekmeGec(k, { hash: false }); }
  kok.replaceChildren(ozet, ...(sekmeler.length > 1 ? [sekmeSatiri] : []), ...paneller, alt);
}

let aktifSekme = null, hashDinleyici = false, sekmeGecKur = null, kotaYetki = null, kotaKutu = null, d1Kutu = null, temizlikKutu = null;
let zaman = null;
function planla() { clearTimeout(zaman); zaman = setTimeout(async () => { if (!document.hidden && kok && kok.offsetParent !== null) { window.__aeaArkaplan = true; try { await ciz(); } catch { /* yok say */ } finally { window.__aeaArkaplan = false; } } planla(); }, 60000); }
if (isDemoMode) {
  // Vitrin: ağ isteği YOK; tamamen örnek, salt okunur görünüm (gerçek servis/kota/anahtar bilgisi sızmaz).
  import("../demo/demo-sistem-durumu.js").then((m) => m.demoSistemDurumuCiz(kok)).catch(() => {});
} else {
  ciz().catch((h) => { if (kok) kok.textContent = `Durum okunamadı: ${h.message}`; });
  planla();
  kesintiOlay("kesinti-durum", () => { /* sonraki turda tazelenir */ });
}
