/*
 * assets/js/sistem-durumu/kimlik-denetimi.js — "Anahtarlar ve bağlantılar" (Sistem Durumu, yalnızca Site Sahibi / Admin) — ızgara kartlar
 * AMAÇ: Bir anahtar (API key / token / Secret) iptal edilmiş, süresi dolmuş, silinmiş ya da HİÇ tanımlanmamışsa bunu kartın içinde nedeniyle + çözüm rehberiyle söylemek.
 *   • Tarayıcıdan (Worker kotası harcamaz — "Ücretsiz Kontrol"): Supabase anon anahtarı · oturum · GitHub deposu ve son derleme · CSP eklentisi.
 *   • Düğmeyle (her Worker için 1 istek): Worker /saglik → eksik Secret listesi (assets/js/core/worker-envanteri.js TEK KAYNAK) · Supabase Management token'ı · GitHub token'ı.
 * Worker listesi, adresleri ve Secret'ları YALNIZCA merkezi envanterden gelir (Sistem Durumu › Cloudflare Worker'lar ile birebir aynı adres/uç/motor) → bir yer
 * yeşil, diğeri HTTP 404 vermez. Hiçbir anahtar DEĞERİ okunmaz/gösterilmez. CSP: inline stil/olay yok, innerHTML yok.
 */
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "../core/supabase-client.js";
import { WORKERLAR, workerUrl, workerBul, KATEGORILER, SECRETLAR } from "../core/worker-envanteri.js";
import { workerSina, tekDeneme, ucDene, ZAMAN_ASIMI } from "./sinama-motoru.js";
import { rehberAkordeon } from "./rehber-akordeon.js";
import { izgaraKutusu, elOlustur as el } from "./kart-izgara.js";

const GITHUB_SAHIP = "abdullah-eymen-asru", GITHUB_DEPO = "abdullah-eymen-asru.github.io";

const TURNSTILE_HATA = {
  yonetim_yetki: ["hata", "Supabase Management token'ı REDDEDİLDİ: iptal edilmiş, süresi dolmuş ya da proje referansı (SUPABASE_PROJECT_REF) yanlış."],
  yonetim_yapilandirma: ["hata", "Worker'da Supabase yönetim Secret'larından biri eksik (SUPABASE_MANAGEMENT_TOKEN, SUPABASE_PROJECT_REF, SUPABASE_URL, SUPABASE_ANON_KEY)."],
  zaman_asimi: ["uyari", "Supabase Management API zamanında yanıt vermedi."],
  ulasilamadi: ["uyari", "Turnstile ayarları okunamadı (Supabase'e ulaşılamıyor)."],
  yonetim_hatasi: ["uyari", "Supabase Management API beklenmeyen bir hata verdi."],
  origin: ["hata", "Bu sitenin adresi Worker'ın izinli adres listesinde değil (github.io / pages.dev)."],
  yetkisiz: ["uyari", "Bu hesap Management uç noktası için yetkili değil (yalnızca Site Sahibi/Admin)."],
  cok_istek: ["uyari", "Çok sık denendi; Worker geçici olarak yavaşlattı. 1 dakika bekle."],
};
const IZLEME_HATA = {
  github_token_gecersiz: ["hata", "Listeleri okuyan Worker'ın GitHub anahtarı (GITHUB_TOKEN) GEÇERSİZ ya da İPTAL EDİLMİŞ — Listelerim bu yüzden yüklenmez."],
  github_token_yok: ["hata", "izleme-okuma-api Worker'ında GITHUB_TOKEN tanımlı DEĞİL."],
  github_izin_veya_limit: ["uyari", "GitHub isteği reddetti: token izni eksik (classic: `repo` + `read:project`; yalnızca `project` yetmez, GitHub yetkisiz token'a 404 der) ya da istek sınırı."],
  proje_yok: ["hata", "GitHub Projects panosu bulunamadı (silinmiş/taşınmış ya da numarası değişmiş)."],
  github_hatasi: ["uyari", "GitHub beklenmeyen bir yanıt verdi."],
  kapali: ["uyari", "Bu Worker panelden KAPATILMIŞ."],
};
const g = (seviye, metin, rehber, ek, rehberBaglam) => ({ seviye, metin, rehberAnahtar: rehber, ek, rehberBaglam });

async function getir(url, { ms = 8000, secenek = {} } = {}) {
  const k = new AbortController(), z = setTimeout(() => k.abort(), ms), t0 = performance.now();
  try {
    const r = await fetch(url, { cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer", signal: k.signal, ...secenek });
    let veri = null; try { veri = await r.json(); } catch { /* JSON değil */ }
    return { durum: r.status, ok: r.ok, veri, ms: Math.round(performance.now() - t0) };
  } catch (h) { return { durum: 0, ok: false, veri: null, ms: Math.round(performance.now() - t0), hata: h?.name === "AbortError" ? "zaman_asimi" : "ulasilamadi" }; }
  finally { clearTimeout(z); }
}
function jwtSonu(jwt) { try { const p = JSON.parse(atob(jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))); return p.exp ? p.exp * 1000 : null; } catch { return null; } }

/* ------------------------------------ ÜCRETSİZ (tarayıcı) kontroller ------------------------------------ */
async function supabaseAnahtari() {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || SUPABASE_ANON_KEY.length < 40) return g("hata", "Anahtar BOŞ ya da eksik görünüyor. assets/js/core/supabase-client.js içindeki SUPABASE_URL ve SUPABASE_ANON_KEY değerlerini Supabase › Project Settings › API sayfasından yeniden kopyala.", "supabase_anahtar");
  const son = jwtSonu(SUPABASE_ANON_KEY);
  if (son && son < Date.now()) return g("hata", `Anahtarın süresi ${new Date(son).toLocaleDateString("tr-TR")} tarihinde DOLMUŞ.`, "supabase_anahtar");
  const r = await getir(`${SUPABASE_URL}/auth/v1/settings`, { secenek: { headers: { apikey: SUPABASE_ANON_KEY } } });
  if (r.durum === 401 || r.durum === 403) return g("hata", `Supabase anahtarı REDDETTİ (HTTP ${r.durum}): anahtar iptal edilmiş/yenilenmiş ya da yanlış projeye ait olabilir. Giriş ve tüm veriler bu yüzden çalışmaz.`, "supabase_anahtar");
  if (!r.durum) return g("uyari", `Supabase'e ulaşılamadı (${r.hata === "zaman_asimi" ? "zaman aşımı" : "ağ hatası"}); anahtar doğrulanamadı.`, "supabase_servis");
  if (r.durum >= 500) return g("hata", `Supabase HTTP ${r.durum} döndürdü: proje DURAKLATILMIŞ (Paused) ya da kesintide olabilir.`, "supabase_servis");
  return g("ok", `Anahtar geçerli ve Supabase kabul ediyor · ${r.ms} ms${son ? ` · son kullanma ${new Date(son).toLocaleDateString("tr-TR")}` : ""}.`, "supabase_anahtar");
}
async function oturumKontrol(supabase) {
  const { data } = await supabase.auth.getSession();
  if (!data?.session) return g("uyari", "Açık oturum yok. Giriş yap.", "oturum");
  const { error } = await supabase.auth.getUser();
  if (error) return g("hata", "Oturum belirteci sunucuda GEÇERSİZ (iptal edilmiş ya da süresi dolmuş). Başka cihazdan 'tüm oturumları kapat' yapıldıysa bu beklenen bir durumdur.", "oturum");
  return g("ok", "Oturum belirteci sunucuda doğrulandı.", "oturum");
}
async function githubDeposu() {
  const r = await getir(`https://api.github.com/repos/${GITHUB_SAHIP}/${GITHUB_DEPO}`, { secenek: { headers: { Accept: "application/vnd.github+json" } } });
  if (r.durum === 403 || r.durum === 429) return g("yok", "GitHub'ın anonim istek sınırı doldu; bu kontrol şimdi yapılamadı (bir saat sonra tekrar dene).", "github_depo");
  if (r.durum === 404) return g("hata", `${GITHUB_SAHIP}/${GITHUB_DEPO} deposu herkese açık API'de BULUNAMADI: depo özel yapılmış, silinmiş ya da adı değişmiş olabilir. Özel/silinmişse GitHub Pages ve Actions çalışmaz.`, "github_depo");
  if (!r.ok) return g("uyari", r.durum ? `GitHub HTTP ${r.durum} döndürdü.` : "GitHub'a ulaşılamadı.", "github_depo");
  const kayit = [`depo erişilebilir (${r.veri?.private ? "özel" : "herkese açık"})`];
  const calisma = await getir(`https://api.github.com/repos/${GITHUB_SAHIP}/${GITHUB_DEPO}/actions/runs?per_page=5&branch=main`, { secenek: { headers: { Accept: "application/vnd.github+json" } } });
  const son = calisma.veri?.workflow_runs?.find((x) => /pages|build|deploy/i.test(x.name || "")) || calisma.veri?.workflow_runs?.[0];
  if (son) {
    const tarih = new Date(son.updated_at || son.created_at).toLocaleString("tr-TR");
    if (son.conclusion === "failure" || son.conclusion === "cancelled") return g("hata", `${kayit[0]}, ama son derleme/dağıtım BAŞARISIZ: “${son.name}” (${tarih}). Site eski haliyle ya da eklentisiz kalmış olabilir.`, "github_depo");
    kayit.push(`son iş akışı: “${son.name}” ${son.conclusion || son.status} (${tarih})`);
  }
  return g("ok", kayit.join(" · ") + ".", "github_depo");
}
function cspEklentisi() {
  const csp = document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content || "";
  if (!csp) return g("uyari", "Bu sayfada CSP meta etiketi görünmüyor. _layouts/default.html içindeki CSP satırını kontrol et.", "csp");
  if (/sha256-/.test(csp)) return g("ok", "Derleme eklentisi çalışıyor: satır içi betikler hash'le korunuyor (sıkı CSP).", "csp");
  return g("uyari", "Hash eklentisi ÇALIŞMADI: site yedek 'unsafe-inline' ile açılıyor (çalışır ama CSP gevşek). GitHub Pages büyük olasılıkla Actions yerine doğrudan dal derlemesiyle yayınlanıyor.", "csp");
}

/* ------------------------------------ WORKER kontrolleri (düğmeyle) ------------------------------------ */
async function jetonAl(supabase) { return (await supabase.auth.getSession()).data?.session?.access_token || ""; }

/** Bir Worker'ın Secret kartı: merkezi motorla sınar, eksik Secret'ları adlarıyla yazar. */
async function workerSecretSinama(w, supabase) {
  const jeton = await jetonAl(supabase);
  const s = await workerSina(w, { jeton, yonetici: true });
  const anahtar = s.kod === "secret_eksik" ? "worker:secret_eksik" : `worker:${s.kod}`;
  const baglam = { ad: w.ad, klasor: w.klasor };
  return { seviye: s.seviye, metin: s.metin, rehberAnahtar: anahtar, rehberBaglam: baglam, ek: secretListesi(w, s), kod: s.kod };
}
async function turnstileYonetim(supabase) {
  const w = workerBul("turnstile-dogrulama-worker"), taban = workerUrl(w);
  const jeton = await jetonAl(supabase);
  if (!jeton) return g("uyari", "Oturum yok; kontrol edilemedi. Giriş yap.", "oturum");
  const r = await getir(`${taban}/supabase-captcha`, { ms: 12000, secenek: { headers: { Authorization: `Bearer ${jeton}` } } });
  if (!r.durum) { const d = await ucDene(taban, ["/saglik", "/health", "/"], { ms: 8000 }); return g("hata", d.cors ? "Turnstile Worker'ına ulaşıldı ama CORS başlığı yok (tarayıcı yanıtı okuyamıyor)." : "Turnstile Worker'ına ulaşılamadı (silinmiş, adres yanlış ya da workers.dev kapalı).", `worker:${d.cors ? "cors" : "dns_ag"}`, null, { ad: w.ad, klasor: w.klasor }); }
  if (r.ok && r.veri?.ok) return g(r.veri.eslesiyor ? "ok" : "uyari", `Management token GEÇERLİ ve Supabase'e erişiliyor. Supabase captcha şu an ${r.veri.supabase_acik ? "AÇIK" : "KAPALI"}; panel ayarı ${r.veri.istenen ? "açık" : "kapalı"} istiyor${r.veri.eslesiyor ? " (eşleşiyor)" : " → eşleşmiyor: Turnstile Güvenliği › 'Şimdi Eşitle'"}.`, "supabase_yonetim");
  const h = TURNSTILE_HATA[r.veri?.hata];
  if (h) return g(h[0], h[1], "supabase_yonetim");
  if (r.durum === 401) return g("uyari", "Oturum Worker tarafından kabul edilmedi (süre dolmuş olabilir). Çıkış yapıp yeniden gir.", "oturum");
  if (r.durum === 403) return g("uyari", "Bu hesap Management uç noktası için yetkili değil (yalnızca Site Sahibi/Admin).", "supabase_yonetim");
  return g("uyari", `Beklenmeyen yanıt (HTTP ${r.durum}). Worker loglarına bak.`, "supabase_yonetim");
}
async function izlemeGithub() {
  const w = workerBul("izleme-okuma-api"), taban = workerUrl(w);
  const r = await getir(`${taban}?project=izleme`, { ms: 15000 });
  if (!r.durum) { const d = await ucDene(taban, ["/saglik", "/"], { ms: 8000 }); return g("hata", d.cors ? "izleme-okuma-api'ye ulaşıldı ama CORS başlığı yok." : "izleme-okuma-api Worker'ına ulaşılamadı: silinmiş, adres yanlış ya da CORS/CSP engeli olabilir.", `worker:${d.cors ? "cors" : "dns_ag"}`, null, { ad: w.ad, klasor: w.klasor }); }
  if (r.ok && r.veri && Array.isArray(r.veri.items)) return g("ok", `GitHub anahtarı çalışıyor; ${r.veri.items.length} kayıt okundu · ${r.ms} ms.`, "github_token");
  const h = IZLEME_HATA[r.veri?.kod || (r.veri?.kapali ? "kapali" : "")];
  if (h) return g(h[0], h[1], "github_token");
  if (r.durum >= 500) return g("hata", `Worker HTTP ${r.durum} döndürdü. En olası neden GITHUB_TOKEN'ın iptal edilmesi ya da Worker'ın güncel sürüme dağıtılmamış olması.`, "github_token");
  return g("uyari", `Beklenmeyen yanıt (HTTP ${r.durum}).`, "github_token");
}

/** Bir Worker'ın gerekli Secret listesini (ad + zorunlu/isteğe bağlı + etkisi) küçük bir liste olarak gösterir; eksik olanlar işaretlenir. */
function secretListesi(w, sonuc) {
  const zEksik = new Set((sonuc?.eksik?.zorunlu || []).map((e) => String(e.ad))), iEksik = new Set((sonuc?.eksik?.istege || []).map((e) => String(e.ad)));
  if (!w.secretlar.length) return el("p", { class: "muted", text: "Bu Worker Secret gerektirmez." });
  return el("ul", { class: "sd-secret-liste" }, ...w.secretlar.map(([ad, zorunlu, etki]) => {
    const eksik = zorunlu && [...zEksik].some((e) => e.includes(ad));
    const kapali = !zorunlu && [...iEksik].some((e) => e.includes(ad));   // isteğe bağlı + tanımsız: HATA/UYARI DEĞİL, yalnızca bilgi notu
    return el("li", { class: eksik ? "sd-secret-eksik" : "", title: etki }, el("code", { text: SECRETLAR[ad]?.etiket || ad }), " ", el("span", { class: `sd-mikro ${zorunlu ? "sd-mikro-zorunlu" : ""}`, text: zorunlu ? "zorunlu" : "isteğe bağlı" }), eksik ? el("span", { class: "sd-mikro sd-mikro-hata", text: "EKSİK" }) : kapali ? el("span", { class: "sd-mikro", text: "İsteğe bağlı ek servis kapalı" }) : null);
  }));
}

/* ------------------------------------ arayüz ------------------------------------ */
export function kimlikDenetimKutusu({ supabase, yonetici }) {
  const ozet = el("p", { class: "muted", text: "Henüz denetlenmedi." });
  const tamBtn = el("button", { type: "button", class: "sd-btn" }, "🔑 Tümünü denetle (Worker'lar dahil)");
  const hizliBtn = el("button", { type: "button", class: "sd-btn" }, "Yalnızca ücretsiz kontroller");
  if (!yonetici) tamBtn.hidden = true;

  const ucretsiz = [
    { kimlik: "supabase-anahtar", baslik: "Supabase API anahtarı (anon)", kategori: "veritabani", fn: supabaseAnahtari, ek: "supabase_anahtar" },
    { kimlik: "oturum", baslik: "Oturum (bu hesap)", kategori: "veritabani", fn: () => oturumKontrol(supabase), ek: "oturum" },
    { kimlik: "github-deposu", baslik: "GitHub deposu", kategori: "api", fn: githubDeposu, ek: "github_depo" },
    { kimlik: "csp", baslik: "Güvenlik politikası (CSP)", kategori: "guvenlik", fn: async () => cspEklentisi(), ek: "csp" },
  ];
  const workerKartlari = [
    { kimlik: "github-token", baslik: "GitHub anahtarı (Listelerim · izleme-okuma-api)", kategori: "api", fn: izlemeGithub, ek: "github_token" },
    { kimlik: "supabase-yonetim", baslik: "Supabase Management bağlantısı (Turnstile Worker)", kategori: "veritabani", fn: () => turnstileYonetim(supabase), ek: "supabase_yonetim" },
    ...WORKERLAR.filter((w) => w.tur === "worker" && !w.sadeceAcikKapali).map((w) => ({ kimlik: `secret-${w.ad}`, baslik: `${w.etiket} — Secret'lar`, kategori: "worker", worker: w, ek: "worker:secret_eksik" })),
  ];
  const tum = [...ucretsiz.map((o) => ({ ...o, ucretsiz: true })), ...(yonetici ? workerKartlari : [])];

  const ogeler = tum.map((o) => {
    const rehberBaslangic = o.worker ? rehberAkordeon("secret:genel", { secretAd: o.worker.secretlar[0]?.[0], workerAd: o.worker.ad, workerlar: [{ ad: o.worker.ad }] }) : rehberAkordeon(o.ek, { ad: o.worker?.ad });
    return {
      kimlik: o.kimlik, baslik: o.baslik, kategori: o.kategori, kategoriEtiketi: KATEGORILER[o.kategori], seviye: "bekliyor", grup: o.ucretsiz ? "ucretsiz" : "sorunlu",
      altBaslik: o.ucretsiz ? "Ücretsiz kontrol · Cloudflare kotası harcanmaz" : o.worker ? `Worker: ${o.worker.ad} · her denetim 1 istek` : "Worker üzerinden · 1 istek",
      metin: "Henüz denetlenmedi.", ek: o.worker ? secretListesi(o.worker, null) : null, rehber: rehberBaslangic,
      aranan: o.worker ? `${o.worker.ad} ${o.worker.secretlar.map((s) => s[0]).join(" ")} ${o.worker.secretlar.map((s) => SECRETLAR[s[0]]?.aciklama || "").join(" ")}` : "",
      dugme: { metin: "↻ Denetle", calistir: async () => {
        if (!o.ucretsiz && !yonetici) return { seviye: "uyari", metin: "Bu denetim yalnızca Site Sahibi ve Admin içindir." };
        const s = o.worker ? await workerSecretSinama(o.worker, supabase) : await o.fn();
        return uygula(o, s);
      } },
    };
  });

  const izgara = izgaraKutusu({
    id: "sd-kimlik", baslik: "Anahtarlar ve bağlantılar",
    aciklama: "Bir anahtar, token ya da Secret iptal edilmiş, süresi dolmuş, silinmiş veya hiç tanımlanmamışsa burada nedeniyle birlikte görürsün. Anahtar değerleri okunmaz; yalnızca “tanımlı ve geçerli mi?” sorulur. Worker/Secret listesi merkezi envanterden (assets/js/core/worker-envanteri.js) gelir.",
    durumlar: [{ kimlik: "tumu", etiket: "Tümü" }, { kimlik: "sorunlu", etiket: "Sorunlu" }, { kimlik: "saglikli", etiket: "Sağlıklı" }, { kimlik: "ucretsiz", etiket: "Ücretsiz Kontrol" }],
    kategoriler: [{ kimlik: "tumu", etiket: "Tüm kategoriler" }, ...Object.entries(KATEGORILER).map(([kimlik, etiket]) => ({ kimlik, etiket }))],
    aramaYer: "Anahtar, Secret, Worker veya servis adı ara...", ogeler,
    ustEylem: el("div", { class: "sd-eylemler" }, tamBtn, hizliBtn), altNot: el("div", {}, ozet, el("p", { class: "muted", text: yonetici ? "“Tümünü denetle” her Worker için 1 istek harcar (günlük kotanın binde biri). Ücretsiz kontroller Cloudflare kotasını kullanmaz." : "Worker ve Secret denetimleri yalnızca Site Sahibi ve Admin içindir." })),
  });

  function uygula(o, s) {
    const ek = s.ek || (o.worker ? secretListesi(o.worker, null) : null);
    return { seviye: s.seviye, grup: o.ucretsiz ? "ucretsiz" : (s.seviye === "ok" ? "saglikli" : "sorunlu"), metin: s.metin, ek,
      rehber: rehberAkordeon(s.rehberAnahtar || o.ek, { ...(s.rehberBaglam || {}), ad: s.rehberBaglam?.ad || o.worker?.ad, secretAd: o.worker?.secretlar?.[0]?.[0], workerAd: o.worker?.ad, workerlar: o.worker ? [{ ad: o.worker.ad }] : undefined, klasor: o.worker?.klasor }) };
  }
  function ozetYaz(etiket) {
    const o = izgara.ogeler().filter((x) => x.seviye !== "bekliyor");
    const hata = o.filter((x) => x.seviye === "hata").length, uyari = o.filter((x) => x.seviye === "uyari").length;
    ozet.textContent = `${new Date().toLocaleTimeString("tr-TR")} · ${o.length} kontrol: ${hata ? `${hata} sorun, ` : ""}${uyari ? `${uyari} uyarı, ` : ""}${o.length - hata - uyari} sağlıklı${etiket ? ` (${etiket})` : ""}.`;
    izgara.kok.classList.remove("sd-ok", "sd-uyari", "sd-hata"); izgara.kok.classList.add(hata ? "sd-hata" : uyari ? "sd-uyari" : "sd-ok");
  }
  async function calistir(tam) {
    tamBtn.disabled = hizliBtn.disabled = true; ozet.textContent = "Denetleniyor…";
    try {
      const secili = ogeler.filter((o) => o.grup === "ucretsiz" || tam);
      await Promise.all(secili.map(async (oge) => { try { const s = await oge.dugme.calistir(oge); if (s) izgara.guncelle(oge.kimlik, s); } catch (h) { console.warn(`Kimlik denetimi "${oge.baslik}":`, h); izgara.guncelle(oge.kimlik, { seviye: "uyari", grup: "sorunlu", metin: `Kontrol tamamlanamadı (${String(h?.message || "hata").slice(0, 80)}).` }); } }));
      ozetYaz(tam && yonetici ? "" : "Worker kontrolleri yapılmadı");
    } finally { tamBtn.disabled = hizliBtn.disabled = false; }
  }
  tamBtn.addEventListener("click", () => calistir(true)); hizliBtn.addEventListener("click", () => calistir(false));
  // Kart düğmeleriyle tek tek denetlenince de özet güncellensin
  izgara.kok.addEventListener("click", (e) => { if (e.target.closest?.(".sd-k-dugme")) setTimeout(() => ozetYaz(""), 1500); });
  calistir(false);
  return izgara.kok;
}
