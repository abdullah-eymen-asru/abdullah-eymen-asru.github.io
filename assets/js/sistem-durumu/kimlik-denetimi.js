/*
 * assets/js/sistem-durumu/kimlik-denetimi.js — "Anahtarlar ve bağlantılar" denetimi (Sistem Durumu, yalnızca Site Sahibi / Admin).
 * AMAÇ: Bir anahtar (API key / token / Secret) iptal edilmiş, süresi dolmuş, silinmiş ya da HİÇ tanımlanmamışsa bunu "Ne yapmalı?" ile söylemek.
 *   • Tarayıcıdan (Worker kotası harcamaz): Supabase anon anahtarı (boş mu, süresi doldu mu, sunucu kabul ediyor mu) · oturum · GitHub deposu ve son derleme ·
 *     CSP eklentisi (hash'li sıkı CSP mi, yedek mi).
 *   • Düğmeyle (her Worker için 1 istek): Worker /saglik → eksik Secret listesi · Supabase Management token'ı (Turnstile Worker üzerinden) ·
 *     GitHub token'ı (izleme-okuma-api üzerinden).
 * Hiçbir anahtar DEĞERİ okunmaz/gösterilmez: Worker'lar yalnızca "tanımlı mı?" bilgisini döndürür. Her kontrol bağımsız try/catch ile çalışır.
 * CSP: inline stil/olay yok, innerHTML yok.
 */
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "../core/supabase-client.js";

const GITHUB_SAHIP = "abdullah-eymen-asru", GITHUB_DEPO = "abdullah-eymen-asru.github.io";
const IZLEME_WORKER = "https://izleme-okuma-api.aeymena.workers.dev";
const el = (t, oz = {}, ...c) => { const n = document.createElement(t); for (const [k, v] of Object.entries(oz)) { if (v == null || v === false) continue; if (k === "class") n.className = v; else if (k === "text") n.textContent = v; else n.setAttribute(k, v); } for (const x of c.flat()) if (x != null && x !== false) n.append(x.nodeType ? x : document.createTextNode(String(x))); return n; };

/* Worker /saglik alanları → hangi Secret/ayar? (zorunlu = eksikse özellik çalışmaz) */
const ALAN = {
  groq_anahtari_var: ["GROQ_API_KEY", true, "HavaStil yapay zekâ yorumu çalışmaz"],
  anahtar_sifresi_var: ["HAVA_ANAHTAR_SIFRESI", true, "HavaStil'de kullanıcı AI anahtarları kaydedilemez"],
  open_meteo_anahtari_var: ["OPEN_METEO_API_KEY", false, "ücretsiz kota kullanılır"],
  openaq_anahtari_var: ["OPENAQ_API_KEY", false, "hava kalitesi için yedek kaynak kullanılır"],
  secret_tanimli: ["TURNSTILE_SECRET", true, "Turnstile doğrulaması her zaman başarısız olur"],
  yonetim_hazir: ["SUPABASE_MANAGEMENT_TOKEN / SUPABASE_PROJECT_REF / SUPABASE_URL / SUPABASE_ANON_KEY", true, "Supabase captcha otomatik eşitlenemez"],
  github: ["GITHUB_OWNER / GITHUB_REPO", true, "yedeğin GitHub bölümü çalışmaz"],
  buyuk_dosya_imzasi: ["büyük dosya imza anahtarı", false, "yalnızca çok büyük dosya yüklemesi etkilenir"],
};
const TURNSTILE_HATA = {
  yonetim_yetki: ["hata", "Supabase Management token'ı REDDEDİLDİ: iptal edilmiş, süresi dolmuş ya da proje referansı (SUPABASE_PROJECT_REF) yanlış.", "supabase.com › Account › Access Tokens'tan yeni bir token üret; Cloudflare › Workers › turnstile-dogrulama-worker › Settings › Variables and Secrets içinde SUPABASE_MANAGEMENT_TOKEN değerini güncelle ve Worker'ı yeniden dağıt."],
  yonetim_yapilandirma: ["hata", "Worker'da Supabase yönetim Secret'larından biri eksik.", "SUPABASE_MANAGEMENT_TOKEN, SUPABASE_PROJECT_REF, SUPABASE_URL, SUPABASE_ANON_KEY dördünün de Secret olarak tanımlı olduğunu kontrol et (rehber/04-cloudflare-secretlar.md › 4.15)."],
  zaman_asimi: ["uyari", "Supabase Management API zamanında yanıt vermedi.", "Birkaç dakika sonra tekrar dene; sürerse status.supabase.com'a bak."],
  ulasilamadi: ["uyari", "Turnstile ayarları okunamadı (Supabase'e ulaşılamıyor).", "Supabase durumuna bak; proje duraklatılmış olabilir."],
  yonetim_hatasi: ["uyari", "Supabase Management API beklenmeyen bir hata verdi.", "Birkaç dakika sonra tekrar dene."],
  origin: ["hata", "Bu sitenin adresi Worker'ın izinli adres listesinde değil.", "Worker'daki izinli alan adlarına (github.io / pages.dev) bu adresi ekle."],
  yetkisiz: ["uyari", "Bu hesap Management uç noktası için yetkili değil (yalnızca Site Sahibi/Admin).", "Site Sahibi hesabıyla tekrar dene."],
  cok_istek: ["uyari", "Çok sık denendi; Worker geçici olarak yavaşlattı.", "1 dakika bekleyip tekrar dene."],
};
const IZLEME_HATA = {
  github_token_gecersiz: ["hata", "Listeleri okuyan Worker'ın GitHub anahtarı (GITHUB_TOKEN) GEÇERSİZ ya da İPTAL EDİLMİŞ — Listelerim bu yüzden yüklenmez.", "github.com › Settings › Developer settings'ten yeni token üret (Projects okuma izni); izleme-okuma-api Worker'ında GITHUB_TOKEN Secret'ını güncelle."],
  github_token_yok: ["hata", "izleme-okuma-api Worker'ında GITHUB_TOKEN tanımlı DEĞİL.", "Worker'a GITHUB_TOKEN Secret'ı ekle ve yeniden dağıt."],
  github_izin_veya_limit: ["uyari", "GitHub isteği reddetti (token izni eksik ya da istek sınırı).", "Token'ın Projects okuma iznini kontrol et; sınırsa birkaç dakika bekle."],
  proje_yok: ["hata", "GitHub Projects panosu bulunamadı (silinmiş/taşınmış ya da numarası değişmiş).", "Worker'daki PROJECTS numaralarını panoyla karşılaştır."],
  github_hatasi: ["uyari", "GitHub beklenmeyen bir yanıt verdi.", "Birkaç dakika sonra tekrar dene; githubstatus.com'a bak."],
  kapali: ["uyari", "Bu Worker panelden KAPATILMIŞ.", "Yönetim Paneli › Worker anahtarlarından aç."],
};
const sonuc = (seviye, ad, metin, oneri) => ({ seviye, ad, metin, oneri: oneri || "" });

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
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || SUPABASE_ANON_KEY.length < 40) return sonuc("hata", "Supabase API anahtarı (anon)", "Anahtar BOŞ ya da eksik görünüyor.", "assets/js/core/supabase-client.js içindeki SUPABASE_URL ve SUPABASE_ANON_KEY değerlerini Supabase › Project Settings › API sayfasından yeniden kopyala.");
  const son = jwtSonu(SUPABASE_ANON_KEY);
  if (son && son < Date.now()) return sonuc("hata", "Supabase API anahtarı (anon)", `Anahtarın süresi ${new Date(son).toLocaleDateString("tr-TR")} tarihinde DOLMUŞ.`, "Supabase › Project Settings › API'den güncel anon anahtarını alıp supabase-client.js içine yaz.");
  const r = await getir(`${SUPABASE_URL}/auth/v1/settings`, { secenek: { headers: { apikey: SUPABASE_ANON_KEY } } });
  if (r.durum === 401 || r.durum === 403) return sonuc("hata", "Supabase API anahtarı (anon)", "Supabase anahtarı REDDETTİ (HTTP " + r.durum + "): anahtar iptal edilmiş/yenilenmiş ya da yanlış projeye ait olabilir. Giriş ve tüm veriler bu yüzden çalışmaz.", "Supabase › Project Settings › API'den güncel anon anahtarını kopyalayıp assets/js/core/supabase-client.js içine yapıştır ve yayınla.");
  if (!r.durum) return sonuc("uyari", "Supabase API anahtarı (anon)", `Supabase'e ulaşılamadı (${r.hata === "zaman_asimi" ? "zaman aşımı" : "ağ hatası"}); anahtar doğrulanamadı.`, "İnternetini kontrol et; sürerse Supabase projesinin duraklatılıp duraklatılmadığına bak.");
  if (r.durum >= 500) return sonuc("hata", "Supabase API anahtarı (anon)", `Supabase HTTP ${r.durum} döndürdü: proje DURAKLATILMIŞ (Paused) ya da kesintide olabilir.`, "Supabase panelinde projeyi aç › Restore project; status.supabase.com'a bak.");
  return sonuc("ok", "Supabase API anahtarı (anon)", `Anahtar geçerli ve Supabase kabul ediyor · ${r.ms} ms${son ? ` · son kullanma ${new Date(son).toLocaleDateString("tr-TR")}` : ""}.`);
}
async function oturumKontrol(supabase) {
  const { data } = await supabase.auth.getSession();
  const o = data?.session;
  if (!o) return sonuc("uyari", "Oturum (bu hesap)", "Açık oturum yok.", "Giriş yap.");
  const { error } = await supabase.auth.getUser();
  if (error) return sonuc("hata", "Oturum (bu hesap)", "Oturum belirteci sunucuda GEÇERSİZ (iptal edilmiş ya da süresi dolmuş).", "Çıkış yapıp yeniden gir. Başka cihazdan 'tüm oturumları kapat' yapıldıysa bu beklenen bir durumdur.");
  return sonuc("ok", "Oturum (bu hesap)", "Oturum belirteci sunucuda doğrulandı.");
}
async function githubDeposu() {
  const r = await getir(`https://api.github.com/repos/${GITHUB_SAHIP}/${GITHUB_DEPO}`, { secenek: { headers: { Accept: "application/vnd.github+json" } } });
  if (r.durum === 403 || r.durum === 429) return sonuc("yok", "GitHub deposu", "GitHub'ın anonim istek sınırı doldu; bu kontrol şimdi yapılamadı (bir saat sonra tekrar dene).", "");
  if (r.durum === 404) return sonuc("hata", "GitHub deposu", `${GITHUB_SAHIP}/${GITHUB_DEPO} deposu herkese açık API'de BULUNAMADI: depo özel yapılmış, silinmiş ya da adı değişmiş olabilir. Özel/silinmişse GitHub Pages ve Actions çalışmaz.`, "github.com'da depoyu aç; Settings › General bölümünden görünürlük ve adı kontrol et. Pages Source 'GitHub Actions' olmalı.");
  if (!r.ok) return sonuc("uyari", "GitHub deposu", r.durum ? `GitHub HTTP ${r.durum} döndürdü.` : "GitHub'a ulaşılamadı.", "githubstatus.com'a bak.");
  const kayit = [`depo erişilebilir (${r.veri?.private ? "özel" : "herkese açık"})`];
  const calisma = await getir(`https://api.github.com/repos/${GITHUB_SAHIP}/${GITHUB_DEPO}/actions/runs?per_page=5&branch=main`, { secenek: { headers: { Accept: "application/vnd.github+json" } } });
  const son = calisma.veri?.workflow_runs?.find((x) => /pages|build|deploy/i.test(x.name || "")) || calisma.veri?.workflow_runs?.[0];
  if (son) {
    const tarih = new Date(son.updated_at || son.created_at).toLocaleString("tr-TR");
    if (son.conclusion === "failure" || son.conclusion === "cancelled") return sonuc("hata", "GitHub deposu", `${kayit[0]}, ama son derleme/dağıtım BAŞARISIZ: “${son.name}” (${tarih}). Site eski haliyle ya da eklentisiz kalmış olabilir.`, `Actions sekmesinde ${son.html_url} adresindeki hatayı oku. 'Repository not found' görüyorsan Settings › Pages › Source = 'GitHub Actions' olmalı ve depo adı/izinleri doğru olmalı.`);
    kayit.push(`son iş akışı: “${son.name}” ${son.conclusion || son.status} (${tarih})`);
  }
  return sonuc("ok", "GitHub deposu", kayit.join(" · ") + ".");
}
function cspEklentisi() {
  const csp = document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content || "";
  if (!csp) return sonuc("uyari", "Güvenlik politikası (CSP)", "Bu sayfada CSP meta etiketi görünmüyor.", "_layouts/default.html içindeki CSP satırını kontrol et.");
  if (/sha256-/.test(csp)) return sonuc("ok", "Güvenlik politikası (CSP)", "Derleme eklentisi çalışıyor: satır içi betikler hash'le korunuyor (sıkı CSP).");
  return sonuc("uyari", "Güvenlik politikası (CSP)", "Hash eklentisi ÇALIŞMADI: site yedek 'unsafe-inline' ile açılıyor (çalışır ama CSP gevşek). GitHub Pages büyük olasılıkla Actions yerine doğrudan dal derlemesiyle yayınlanıyor.", "Settings › Pages › Source'u 'GitHub Actions' yap ve Actions'ta 'GitHub Pages Build ve Deploy' iş akışını çalıştır.");
}

/* ------------------------------------ WORKER kontrolleri (düğmeyle) ------------------------------------ */
function saglikYorumla(ad, r) {
  if (!r.durum) return sonuc("hata", ad, `Worker'a ulaşılamadı (${r.hata === "zaman_asimi" ? "zaman aşımı" : "ağ/CORS"}): silinmiş, adı değişmiş ya da sert kapatılmış olabilir.`, "Cloudflare › Workers & Pages'te bu Worker'ın var ve dağıtılmış olduğunu kontrol et.");
  if (r.durum === 404) return sonuc("hata", ad, "Worker bu adreste YOK (HTTP 404): silinmiş ya da adı değişmiş.", "Worker'ı yeniden dağıt ya da Yönetim Paneli › Worker anahtarlarındaki adı düzelt.");
  if (r.durum === 429 || r.durum === 503) return sonuc("uyari", ad, `Worker geçici olarak kapalı/sınırlı (HTTP ${r.durum}) — günlük kota ya da panelden kapatma olabilir.`, "Yönetim Paneli › Worker anahtarlarına bak.");
  if (r.durum >= 500) return sonuc("hata", ad, `Worker hata veriyor (HTTP ${r.durum}).`, "Cloudflare › Workers › Logs'ta son hataya bak.");
  const v = r.veri && typeof r.veri === "object" ? r.veri : null;
  if (!v) return sonuc("ok", ad, `Yanıt veriyor · ${r.ms} ms (Secret ayrıntısı bildirmiyor).`);
  const eksikZorunlu = [], eksikOps = [];
  for (const [k, [etiket, zorunlu, sonuc_]] of Object.entries(ALAN)) if (k in v && v[k] === false) (zorunlu ? eksikZorunlu : eksikOps).push(`${etiket} (${sonuc_})`);
  if (v.kaynaklar && typeof v.kaynaklar === "object") for (const [k, d] of Object.entries(v.kaynaklar)) if (d === false) eksikOps.push(`${k} bağlantısı (kova/binding tanımlı değil)`);
  if (eksikZorunlu.length) return sonuc("hata", ad, `Yanıt veriyor ama ŞU SECRET/AYAR EKSİK: ${eksikZorunlu.join("; ")}.`, "Cloudflare › Workers › bu Worker › Settings › Variables and Secrets'a ekle, sonra yeniden dağıt (rehber/04-cloudflare-secretlar.md).");
  if (eksikOps.length) return sonuc("ok", ad, `Çalışıyor · ${r.ms} ms. İsteğe bağlı olup tanımlı olmayanlar: ${eksikOps.join("; ")}.`);
  return sonuc("ok", ad, `Çalışıyor, tanımlı Secret'ların hepsi görünüyor · ${r.ms} ms.`);
}
async function turnstileYonetim(supabase, workerUrl) {
  const ad = "Supabase Management bağlantısı (Turnstile Worker)";
  const jeton = (await supabase.auth.getSession()).data?.session?.access_token;
  if (!jeton) return sonuc("uyari", ad, "Oturum yok; kontrol edilemedi.", "Giriş yap.");
  const r = await getir(`${workerUrl}/supabase-captcha`, { ms: 12000, secenek: { headers: { Authorization: `Bearer ${jeton}` } } });
  if (!r.durum) return sonuc("hata", ad, "Turnstile Worker'ına ulaşılamadı.", "turnstile_worker_url adresini ve Worker'ın dağıtıldığını kontrol et.");
  if (r.ok && r.veri?.ok) return sonuc(r.veri.eslesiyor ? "ok" : "uyari", ad, `Management token GEÇERLİ ve Supabase'e erişiliyor. Supabase captcha şu an ${r.veri.supabase_acik ? "AÇIK" : "KAPALI"}; panel ayarı ${r.veri.istenen ? "açık" : "kapalı"} istiyor${r.veri.eslesiyor ? " (eşleşiyor)" : " → eşleşmiyor"}.`, r.veri.eslesiyor ? "" : "Turnstile paneline git › 'Şimdi Eşitle'.");
  const k = r.veri?.hata, h = TURNSTILE_HATA[k];
  if (h) return sonuc(h[0], ad, h[1], h[2]);
  if (r.durum === 401) return sonuc("uyari", ad, "Oturum Worker tarafından kabul edilmedi (süre dolmuş olabilir).", "Çıkış yapıp yeniden gir.");
  if (r.durum === 403) return sonuc("uyari", ad, "Bu hesap Management uç noktası için yetkili değil (yalnızca Site Sahibi/Admin).", "");
  return sonuc("uyari", ad, `Beklenmeyen yanıt (HTTP ${r.durum}).`, "Worker loglarına bak.");
}
async function izlemeGithub() {
  const ad = "GitHub anahtarı (Listelerim · izleme-okuma-api)";
  const r = await getir(`${IZLEME_WORKER}?project=izleme`, { ms: 15000 });
  if (!r.durum) return sonuc("hata", ad, "izleme-okuma-api Worker'ına ulaşılamadı: silinmiş, adres yanlış ya da CORS/CSP engeli olabilir.", "Cloudflare'de Worker'ın dağıtılmış olduğunu ve _config.yml › cloudflare_worker_url adresini kontrol et.");
  if (r.ok && r.veri && Array.isArray(r.veri.items)) return sonuc("ok", ad, `GitHub anahtarı çalışıyor; ${r.veri.items.length} kayıt okundu · ${r.ms} ms.`);
  const h = IZLEME_HATA[r.veri?.kod || (r.veri?.kapali ? "kapali" : "")];
  if (h) return sonuc(h[0], ad, h[1], h[2]);
  if (r.durum >= 500) return sonuc("hata", ad, `Worker HTTP ${r.durum} döndürdü. Worker henüz güncel sürüme (hata kodu bildiren) dağıtılmamış olabilir; en olası neden GITHUB_TOKEN'ın iptal edilmesi.`, "cloudflare worker/izleme_okuma_api/worker.js dosyasını yeniden dağıt; GITHUB_TOKEN'ı yenile.");
  return sonuc("uyari", ad, `Beklenmeyen yanıt (HTTP ${r.durum}).`, "");
}

/* ------------------------------------ arayüz ------------------------------------ */
export function kimlikDenetimKutusu({ supabase, yonetici }) {
  const kutu = el("article", { class: "sd-kart", id: "sd-kimlik" }, el("h3", { text: "Anahtarlar ve bağlantılar" }),
    el("p", { text: "Bir anahtar, token ya da Secret iptal edilmiş, süresi dolmuş, silinmiş veya hiç tanımlanmamışsa burada nedeniyle birlikte görürsün. Anahtar değerleri okunmaz; yalnızca “tanımlı ve geçerli mi?” sorulur." }));
  const sonucYeri = el("ul", { class: "sd-liste sd-kimlik-liste" });
  const durum = el("p", { class: "muted", text: "Henüz denetlenmedi." });
  const tamBtn = el("button", { type: "button", class: "sd-btn" }, "🔑 Tümünü denetle (Worker'lar dahil)");
  const hizliBtn = el("button", { type: "button", class: "sd-btn" }, "Yalnızca ücretsiz kontroller");
  const IKON = { ok: "✓", uyari: "!", hata: "✕", yok: "–" };
  function ciz(liste, tam) {
    const sirali = [...liste].sort((a, b) => ({ hata: 0, uyari: 1, yok: 2, ok: 3 }[a.seviye] - { hata: 0, uyari: 1, yok: 2, ok: 3 }[b.seviye]));
    const hata = liste.filter((x) => x.seviye === "hata").length, uyari = liste.filter((x) => x.seviye === "uyari").length;
    sonucYeri.replaceChildren(...sirali.map((x) => el("li", { class: `sd-kimlik-${x.seviye}` },
      el("span", { class: `sd-rozet-m sd-rozet-${x.seviye === "yok" ? "uyari" : x.seviye}`, text: IKON[x.seviye] }), " ", el("strong", { text: x.ad }), ": ", x.metin,
      x.oneri ? el("div", { class: "sd-oneri" }, el("strong", { text: "Ne yapmalı? " }), x.oneri) : null)));
    durum.textContent = `${new Date().toLocaleTimeString("tr-TR")} · ${liste.length} kontrol: ${hata ? hata + " sorun, " : ""}${uyari ? uyari + " uyarı, " : ""}${liste.length - hata - uyari} sağlıklı${tam ? "" : " (Worker kontrolleri yapılmadı)"}.`;
    kutu.classList.remove("sd-ok", "sd-uyari", "sd-hata"); kutu.classList.add(hata ? "sd-hata" : uyari ? "sd-uyari" : "sd-ok");
  }
  const guvenli = async (ad, fn) => { try { return await fn(); } catch (h) { console.warn(`Kimlik denetimi "${ad}":`, h); return sonuc("uyari", ad, `Kontrol tamamlanamadı (${String(h?.message || "hata").slice(0, 80)}).`, "Tekrar dene."); } };
  async function calistir(tam) {
    tamBtn.disabled = hizliBtn.disabled = true; durum.textContent = "Denetleniyor…";
    try {
      const gorevler = [
        guvenli("Supabase API anahtarı (anon)", supabaseAnahtari), guvenli("Oturum (bu hesap)", () => oturumKontrol(supabase)),
        guvenli("GitHub deposu", githubDeposu), guvenli("Güvenlik politikası (CSP)", async () => cspEklentisi()),
      ];
      if (tam && yonetici) {
        const meta = document.querySelector('meta[name="turnstile-worker"]')?.content?.trim().replace(/\/+$/, "") || "";
        gorevler.push(guvenli("GitHub anahtarı (Listelerim · izleme-okuma-api)", izlemeGithub));
        if (meta) { gorevler.push(guvenli("Turnstile Worker", async () => saglikYorumla("Turnstile Worker (Secret'lar)", await getir(`${meta}/saglik`)))); gorevler.push(guvenli("Supabase Management", () => turnstileYonetim(supabase, meta))); }
        else gorevler.push(Promise.resolve(sonuc("uyari", "Turnstile Worker", "_config.yml içinde turnstile_worker_url BOŞ: Turnstile ve Supabase captcha eşitlemesi çalışmaz.", "Worker'ı dağıtıp adresini _config.yml › turnstile_worker_url alanına yaz.")));
        let liste = []; try { const { data } = await supabase.from("worker_anahtarlari").select("ad, etiket, acik, tur"); liste = (data || []).filter((w) => w.tur === "worker" && w.acik !== false && /^[a-z0-9-]+$/.test(w.ad) && !/^(turnstile-dogrulama-worker|izleme-okuma-api|medya-indirici-worker|belge-donusturucu-worker)$/.test(w.ad)); } catch { /* liste okunamadı */ }
        for (const w of liste) gorevler.push(guvenli(w.ad, async () => saglikYorumla(w.etiket || w.ad, await getir(`https://${w.ad}.aeymena.workers.dev/saglik`))));
      }
      const liste = await Promise.all(gorevler);
      ciz(liste, tam && yonetici);
      try { sessionStorage.setItem("aea_sd_kimlik_v1", JSON.stringify({ t: Date.now(), l: liste, tam: tam && yonetici })); } catch { /* yok say */ }
    } finally { tamBtn.disabled = hizliBtn.disabled = false; }
  }
  tamBtn.addEventListener("click", () => calistir(true)); hizliBtn.addEventListener("click", () => calistir(false));
  if (!yonetici) tamBtn.hidden = true;
  kutu.append(el("div", { class: "sd-eylemler" }, tamBtn, hizliBtn), durum, sonucYeri,
    el("p", { class: "muted", text: yonetici ? "“Tümünü denetle” her Worker için 1 istek harcar (günlük kotanın binde biri). Ücretsiz kontroller Cloudflare kotasını kullanmaz." : "Worker ve Secret denetimleri yalnızca Site Sahibi ve Admin içindir." }));
  try { const k = JSON.parse(sessionStorage.getItem("aea_sd_kimlik_v1") || "null"); if (k?.l && Date.now() - k.t < 10 * 60 * 1000) ciz(k.l, k.tam); else calistir(false); } catch { calistir(false); }
  return kutu;
}
