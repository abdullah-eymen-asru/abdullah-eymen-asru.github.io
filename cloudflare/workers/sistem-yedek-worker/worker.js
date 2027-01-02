/**
 * sistem-yedek-worker — Cloudflare Worker
 * -----------------------------------------------------------------------
 * "Sistem Yedekleme & Depolama Yönetimi" modülünün sunucu kapısı (migration 0074).
 * Bu Worker ZIP ÜRETMEZ ve veritabanı satırı taşımaz: yalnızca tarayıcının yedek paketine koyacağı
 * BÜYÜK parçaları (R2 dosyaları, GitHub kaynak zip'i) yetkiyi doğrulayarak AKIŞ olarak iletir.
 * ZIP tarayıcıda kurulur → Worker'da CPU/bellek sınırına takılmaz (Free planda 10 ms CPU yeter,
 * çünkü baytlar sadece aktarılır; CRC/sıkıştırma hesabı yok).
 *
 * YETKİ — service_role YOK. Worker kullanıcının KENDİ JWT'siyle Supabase RPC çağırır:
 *   - Her istek bir dışa aktarma OTURUMU kimliği (?e=<uuid>) taşır; oturumu sistem_export_baslat()
 *     açar (denetim günlüğüne önce yazılır) ve yalnızca sahibi, 6 saat boyunca kullanabilir.
 *   - R2: sistem_export_r2_izinli_mi(oturum, kaynak, anahtar) — anahtar, oturumun kapsamındaki
 *     dosya listesinde değilse 403. Yönetici yalnızca kendi dosyalarını, owner (tam kapsamda) hepsini.
 *   - GitHub: sistem_export_bilesen_izinli_mi(oturum, 'github' | 'icerik_md').
 *   - /depolama: yalnızca owner (is_owner()).
 *
 * API (Authorization: Bearer <supabase access_token>; GET /saglik hariç)
 *   GET /saglik                                   → {ok, kaynaklar:{...bağlı kovalar}, github:bool}
 *   GET /r2/liste?e=<oturum>                      → [{kaynak, anahtar, ad, boyut, sifreli}]
 *   GET /r2/dosya?e=<oturum>&b=<kaynak>&k=<anahtar> → dosya baytları (akış)
 *   GET /github/zip?e=<oturum>&b=github|icerik_md → deponun zipball'ı (akış)
 *   GET /depolama                                 → R2 kovalarının GERÇEK tarama özeti (owner)
 *   POST /uye-temizle {hedef, arsiv_anahtarlari, kapsam?:{arsiv,notek,akademik}} → (owner JWT'si VEYA X-Hesap-Silme-Anahtari = HESAP_SILME_ANAHTARI secret'ı; delete-account Edge Function çağırır, migration 0164) silinen üyenin
 *                                                   R2 nesnelerini siler: Dosya Yöneticisi anahtarları + notlar/<id>/ + akademik-kutuphane/users/<id>/
 *                                                   Yanıt: {ok, silinen:{arsiv,notek,akademik}, bagsiz:[bağlı olmayan kovalar]}
 *                                                   İşlem bütçesi aşılırsa 409 (kısmi silme) → Edge Function DB satırlarına DOKUNMAZ; tekrar çalıştırmak güvenlidir.
 *
 * v2 (migration 0081) — YENİ uç noktalar (hepsi YALNIZCA owner; yetki is_owner() RPC'siyle doğrulanır):
 *   GET  /r2/gezgin?b=<kaynak>&o=<önek>&c=<imleç>  → klasörler + nesneler (sayfa başına 200) + veritabanı kayıt durumu
 *   GET  /r2/boyut?b=<kaynak>&o=<önek>             → önek altındaki toplam adet/bayt (sınırlı tarama)
 *   POST /r2/sil {kaynak, anahtarlar[], islem}     → ÖNCE DB indeks satırı + silme kuyruğu (atomik RPC), SONRA R2 silme.
 *                                                    Anahtar deseni bilinen biçimlerden biriyle eşleşmezse (korumalı) 400.
 *                                                    Kova (bucket) silme uç noktası YOKTUR: kovalar bu Worker'dan silinemez.
 *   POST /r2/kuyruk-isle                           → silme kuyruğunda kalmış (yarım) işlemleri tamamlar
 *   PUT  /r2/yukle?b=&k=&m=eksikleri|uzerine       → geri yükleme: tek R2 nesnesi yazar (gövde = dosya baytları)
 *   GET  /uye/dosya?u=<üye>&b=&k=                  → silme kuyruğundaki üyenin dosyasını akıtır (önizleme/indirme)
 * v3 (migration 0084):
 *   PUT  /uye/yukle?b=&k=&m=eksikleri|uzerine      → HER ÜYE: kendi yedeğini geri yüklerken R2'ye dosya yazar. Yalnızca üyenin KENDİ
 *                                                    kaydının işaret ettiği anahtara izin verilir (uye_r2_yukleme_izinli_mi RPC).
 *   GET  /kota                                     → (owner/yönetici, 0114) Cloudflare ücretsiz GraphQL Analytics: bugünkü (UTC) Worker istek sayısı.
 *                                                    Secret'lar: CF_ACCOUNT_ID, CF_API_TOKEN (izin: Account › Account Analytics › Read).
 *                                                    Sonuç 60 sn edge cache'te tutulur (Analytics API'yi yormaz).
 *   GET  /kota/analitik                            → (owner/yönetici, 0114) SAATLİK dökümü (son ~31 gün, Workers + Pages Functions); günlük toplamlar worker_kota_gecmis'e (0106) yazılır.
 *
 * Ortam değişkenleri (Worker > Settings > Variables and Secrets):
 *   SUPABASE_URL        https://<proje-ref>.supabase.co          (Text)
 *   SUPABASE_ANON_KEY   herkese açık anon key                     (Text)
 *   HESAP_SILME_ANAHTARI  Edge Function 'delete-account' ile AYNI rastgele uzun değer (Secret) — üyenin KENDİ hesabını anında silerken R2 temizliği için (migration 0164)
 *   GITHUB_OWNER        GitHub kullanıcı adın                     (Text)  — GitHub zip için
 *   GITHUB_REPO         site reposunun adı                        (Text)  — GitHub zip için
 *   GITHUB_PAT          Contents: Read-only fine-grained token    (Secret, YALNIZCA repo özelse gerekir)
 *   GITHUB_REF          (isteğe bağlı) dal adı, varsayılan main   (Text)
 *   MAX_TARAMA_SAYFA    (isteğe bağlı) /depolama + /r2/boyut TOPLAM sayfa (list çağrısı) bütçesi, varsayılan 40 (Text).
 *                       Cloudflare Workers Free planda istek başına 50 alt-istek sınırı vardır; bütçe TÜM kovalar için ORTAKTIR.
 *   CF_ACCOUNT_ID, CF_API_TOKEN  (isteğe bağlı) /kota için. Yoksa panel sayacı "yapılandırılmadı" der, başka hiçbir şey bozulmaz.
 *   GUNLUK_ISTEK_LIMITI (isteğe bağlı, Text) varsayılan 100000 (Workers Free günlük istek sınırı).
 *   MAX_YUKLEME_MB     (isteğe bağlı) /r2/yukle tek dosya üst sınırı, varsayılan 95 (Text). Workers istek gövdesi sınırı
 *                       Free/Pro planda 100 MB'dır; daha büyük dosyalar geri yüklenemez ve raporda "atlandı" görünür.
 * R2 Binding'leri (hepsi isteğe bağlı; bağlamadığın kaynak pakete girmez, hata vermez):
 *   AKADEMIK_BUCKET → Akademik Kütüphane kovası   (akademik_kutuphane_worker ile AYNI kova)
 *   ARSIV_BUCKET    → Dosya Yöneticisi kovası      (r2_arsiv_worker'daki MY_R2_BUCKET ile AYNI kova)
 *   NOT_EK_BUCKET   → Not ekleri kovası            (r2_not_ek_worker ile AYNI kova)
 * SUPABASE_YONETIM_TOKEN (Secret, isteğe bağlı): Edge Function çağrı sayısını otomatik toplar (yalnızca okuma yetkili token).
 * D1 Binding:
 *   NOTLAR_DB       → D1 `notlar` (veri-api-worker'daki NOTLAR_DB ile AYNI veritabanı): not eki kayıtları orada.
 *   ICERIK_DB       → D1 `icerik` (akademik-kutuphane-worker ile AYNI veritabanı): akademik PDF kayıtları orada.
 * -----------------------------------------------------------------------
 */

/* Supabase anahtarı: eski (eyJ…, JWT) anahtar Authorization başlığında da gönderilir; yeni (sb_publishable_/sb_secret_) anahtar YALNIZ apikey ile gider. */
const sbYetki = (k) => (String(k || "").startsWith("eyJ") ? { Authorization: `Bearer ${k}` } : {});
const IZINLI_ORIGINLER = [
  "https://abdullah-eymen-asru.github.io",
  "https://abdullah-eymen-asru.pages.dev",
  "http://localhost:4000",
  "http://127.0.0.1:5500",
];

const UUID_DESENI = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KAYNAKLAR = { akademik: "AKADEMIK_BUCKET", arsiv: "ARSIV_BUCKET", notek: "NOT_EK_BUCKET" };

// Silinebilir / geri yüklenebilir R2 anahtarlarının BİLİNEN biçimleri. Bunlara uymayan her anahtar KORUMALIDIR
// (silinemez, üzerine yazılamaz). Biçimler veritabanı CHECK kısıtlarıyla birebir aynıdır (0057, 0056, 0072).
const ANAHTAR_DESENLERI = {
  arsiv: /^arsiv\/[0-9a-f-]{36}$/i,
  notek: /^notlar\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/i,
  akademik: /^akademik-kutuphane\/users\/[0-9a-f-]{36}\/[^\\]{1,400}$/i,
};
const anahtarSilinebilirMi = (kaynak, k) => !!ANAHTAR_DESENLERI[kaynak] && anahtarGuvenliMi(k) && ANAHTAR_DESENLERI[kaynak].test(k);
const ONIZLEME_TURLERI = new Set(["application/pdf", "image/png", "image/jpeg", "image/webp", "image/gif"]);

/* ----------------------------- yardımcılar ----------------------------- */

function corsBasliklari(istek) {
  const origin = istek.headers.get("Origin") || "";
  const izinli = IZINLI_ORIGINLER.includes(origin);
  return {
    "Access-Control-Allow-Origin": izinli ? origin : IZINLI_ORIGINLER[0],
    "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Expose-Headers": "Content-Length, X-Dosya-Boyut",
    "Access-Control-Max-Age": "3600",
    Vary: "Origin",
  };
}

function json(govde, durum, cors) {
  return new Response(JSON.stringify(govde), {
    status: durum,
    headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function anahtarGuvenliMi(k) {
  return typeof k === "string" && k.length > 0 && k.length <= 600 && !k.includes("..") && !k.includes("\\") && !k.startsWith("/");
}

/** Kullanıcının KENDİ jetonuyla RPC. PostgREST hata (400/401/403) → {hata}. */
async function rpc(env, kimlik, ad, govde) {
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${ad}`, {
    method: "POST",
    headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: kimlik, "Content-Type": "application/json" },
    body: JSON.stringify(govde || {}),
  });
  let veri = null;
  try { veri = await r.json(); } catch { /* boş gövde */ }
  if (!r.ok) return { hata: veri?.message || `rpc ${r.status}`, durum: r.status };
  return { veri };
}

const yetkisizMi = (s) => s === 401 || s === 400 || s === 403;

/* ------------------------------ uç noktalar ----------------------------- */

async function r2Liste(env, kimlik, oturum, cors) {
  const s = await rpc(env, kimlik, "sistem_export_r2_listesi", { p_id: oturum });
  if (s.hata) return json({ error: s.hata }, yetkisizMi(s.durum) ? 403 : 502, cors);
  const baglilar = Object.entries(KAYNAKLAR).filter(([, b]) => env[b]).map(([k]) => k);
  const liste = (s.veri || []).map((x) => ({ ...x, bagli: baglilar.includes(x.kaynak) }));
  return json(liste, 200, cors);
}

async function r2Dosya(env, kimlik, url, cors) {
  const oturum = url.searchParams.get("e") || "";
  const kaynak = url.searchParams.get("b") || "";
  const anahtar = url.searchParams.get("k") || "";
  if (!UUID_DESENI.test(oturum) || !KAYNAKLAR[kaynak] || !anahtarGuvenliMi(anahtar)) {
    return json({ error: "Geçersiz istek." }, 400, cors);
  }
  const kova = env[KAYNAKLAR[kaynak]];
  if (!kova) return json({ error: `${KAYNAKLAR[kaynak]} binding'i bağlı değil.` }, 501, cors);

  const s = await rpc(env, kimlik, "sistem_export_r2_izinli_mi", { p_id: oturum, p_kaynak: kaynak, p_anahtar: anahtar });
  if (s.hata) return json({ error: s.hata }, yetkisizMi(s.durum) ? 403 : 502, cors);
  if (s.veri !== true) return json({ error: "Bu dosya bu dışa aktarma kapsamında değil." }, 403, cors);

  const nesne = await kova.get(anahtar);
  if (!nesne) return json({ error: "Dosya R2'de bulunamadı." }, 404, cors);
  return new Response(nesne.body, {
    status: 200,
    headers: {
      ...cors,
      "Content-Type": "application/octet-stream",
      "Content-Length": String(nesne.size),
      "X-Dosya-Boyut": String(nesne.size),
      "Cache-Control": "no-store",
    },
  });
}

async function githubZip(env, kimlik, url, cors) {
  const oturum = url.searchParams.get("e") || "";
  const bilesen = url.searchParams.get("b") === "icerik_md" ? "icerik_md" : "github";
  if (!UUID_DESENI.test(oturum)) return json({ error: "Geçersiz istek." }, 400, cors);
  if (!env.GITHUB_OWNER || !env.GITHUB_REPO) {
    return json({ error: "GITHUB_OWNER / GITHUB_REPO tanımlı değil." }, 501, cors);
  }
  const s = await rpc(env, kimlik, "sistem_export_bilesen_izinli_mi", { p_id: oturum, p_bilesen: bilesen });
  if (s.hata) return json({ error: s.hata }, yetkisizMi(s.durum) ? 403 : 502, cors);
  if (s.veri !== true) return json({ error: "Bu bileşen bu oturumda yok." }, 403, cors);

  const dal = env.GITHUB_REF || "main";
  const basliklar = {
    "User-Agent": "sistem-yedek-worker",
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (env.GITHUB_PAT) basliklar.Authorization = `Bearer ${env.GITHUB_PAT}`;
  const r = await fetch(
    `https://api.github.com/repos/${encodeURIComponent(env.GITHUB_OWNER)}/${encodeURIComponent(env.GITHUB_REPO)}/zipball/${encodeURIComponent(dal)}`,
    { headers: basliklar, redirect: "follow" }
  );
  if (!r.ok || !r.body) {
    return json({ error: `GitHub zip alınamadı (${r.status}). Repo özelse GITHUB_PAT gerekir.` }, 502, cors);
  }
  const ek = {};
  const uzunluk = r.headers.get("Content-Length");
  if (uzunluk) ek["Content-Length"] = uzunluk;
  return new Response(r.body, {
    status: 200,
    headers: { ...cors, ...ek, "Content-Type": "application/zip", "Cache-Control": "no-store" },
  });
}

/** Owner: R2 kovalarının gerçek (DB'den bağımsız) taraması. Sayfa bütçesi TÜM kovalar için ORTAKTIR (alt-istek sınırı). */
async function depolamaTara(env, kimlik, cors) {
  if (!(await ownerMi(env, kimlik))) return json({ error: "Yalnızca Site Sahibi." }, 403, cors);

  let butce = Math.max(3, Math.min(parseInt(env.MAX_TARAMA_SAYFA || "40", 10) || 40, 200));
  const sonuc = {};
  const bagli = Object.entries(KAYNAKLAR).filter(([, b]) => env[b]);
  for (const [kaynak, bagAdi] of Object.entries(KAYNAKLAR)) {
    const kova = env[bagAdi];
    if (!kova) { sonuc[kaynak] = { bagli: false }; continue; }
    // Kalan bütçeyi kalan kovalara eşit paylaştır (ilk kova tüm bütçeyi yutmasın).
    const kalanKova = bagli.findIndex(([k]) => k === kaynak);
    const pay = Math.max(1, Math.floor(butce / Math.max(1, bagli.length - kalanKova)));
    let adet = 0, bayt = 0, imlec, sayfa = 0, kismi = false;
    for (;;) {
      const l = await kova.list({ limit: 1000, cursor: imlec });
      for (const o of l.objects) { adet += 1; bayt += o.size; }
      sayfa += 1;
      if (!l.truncated) break;
      if (sayfa >= pay) { kismi = true; break; }
      imlec = l.cursor;
    }
    butce -= sayfa;
    sonuc[kaynak] = { bagli: true, adet, bayt, kismi };
  }
  return json({ kaynaklar: sonuc }, 200, cors);
}

/** Owner: silinen üyenin R2 nesnelerini kalıcı siler (hesap silme onayı sonrası; bkz. migration 0078).
 *  İşlem bütçesi (alt-istek sınırı) aşılırsa 409 döner: kısmi silme OLDUĞU için çağıran DB satırlarına dokunmamalı,
 *  aynı isteği tekrarlamalıdır (silme idempotent; kalan nesneler sonraki turda gider). */
/** Sabit-zamanlı karşılaştırma (zamanlama yan kanalı olmasın). */
function gizliEsitMi(a, b) {
  const x = new TextEncoder().encode(String(a || "")), y = new TextEncoder().encode(String(b || ""));
  if (!x.length || x.length !== y.length) return false;
  let f = 0;
  for (let i = 0; i < x.length; i++) f |= x[i] ^ y[i];
  return f === 0;
}

async function uyeTemizle(env, kimlik, istek, cors, servisYetkili) {
  let govde;
  try { govde = await istek.json(); } catch { return json({ error: "Geçersiz gövde." }, 400, cors); }
  const hedef = String(govde?.hedef || "");
  if (!UUID_DESENI.test(hedef)) return json({ error: "Geçersiz hedef." }, 400, cors);
  // Üye KENDİ hesabını sildiğinde (migration 0164) çağıran owner değildir: Edge Function ↔ Worker ortak gizli anahtarı (HESAP_SILME_ANAHTARI) yeterlidir.
  if (!servisYetkili && !(await ownerMi(env, kimlik))) return json({ error: "Yalnızca Site Sahibi." }, 403, cors);
  // Kısmi silme: hangi kovalar temizlensin? (eski çağıranlar kapsam göndermez → hepsi)
  const kapsam = { arsiv: govde?.kapsam?.arsiv !== false, notek: govde?.kapsam?.notek !== false, akademik: govde?.kapsam?.akademik !== false };

  const silinen = { arsiv: 0, notek: 0, akademik: 0 };
  const bagsiz = [];
  let butce = 40; // 50 alt-istek sınırının altında kal (is_owner RPC'si + pay)

  // Dosya Yöneticisi: yalnızca r2_key biçimine uyan anahtarlar (arsiv/<uuid>)
  const anahtarlar = (kapsam.arsiv && Array.isArray(govde?.arsiv_anahtarlari) ? govde.arsiv_anahtarlari : [])
    .filter((k) => anahtarSilinebilirMi("arsiv", k));
  if (anahtarlar.length) {
    if (!env.ARSIV_BUCKET) bagsiz.push("arsiv");
    else {
      for (let i = 0; i < anahtarlar.length; i += 1000) {
        if (butce-- <= 0) return json({ error: "Çok fazla nesne: işlem bütçesi doldu (kısmi silme). Aynı işlemi tekrar çalıştır." }, 409, cors);
        await env.ARSIV_BUCKET.delete(anahtarlar.slice(i, i + 1000));
      }
      silinen.arsiv = anahtarlar.length;
    }
  }

  // Not ekleri ve Akademik PDF'ler: üyeye ait önek altındaki HER ŞEY (DB satırı olmasa da yetim kalmasın)
  const onekler = [
    ["notek", "NOT_EK_BUCKET", `notlar/${hedef}/`],
    ["akademik", "AKADEMIK_BUCKET", `akademik-kutuphane/users/${hedef}/`],
  ];
  for (const [ad, bagAdi, onek] of onekler) {
    if (!kapsam[ad]) continue;
    const kova = env[bagAdi];
    if (!kova) { bagsiz.push(ad); continue; }
    let imlec;
    for (;;) {
      if (butce-- <= 0) return json({ error: "Çok fazla nesne: işlem bütçesi doldu (kısmi silme). Aynı işlemi tekrar çalıştır." }, 409, cors);
      const l = await kova.list({ prefix: onek, limit: 1000, cursor: imlec });
      const keys = l.objects.map((o) => o.key);
      if (keys.length) {
        if (butce-- <= 0) return json({ error: "Çok fazla nesne: işlem bütçesi doldu (kısmi silme). Aynı işlemi tekrar çalıştır." }, 409, cors);
        await kova.delete(keys);
        silinen[ad] += keys.length;
      }
      if (!l.truncated) break;
      imlec = l.cursor;
    }
  }
  if (kapsam.notek && env.NOTLAR_DB) await d1EkSil(env, "user_id = ?", hedef);
  const d1 = govde?.akademik_d1 || { pdf: kapsam.akademik };
  if (d1.hesap && env.ICERIK_DB) await bgUyeTemizle(env, hedef.toLowerCase());
  if (Object.values(d1).some(Boolean)) {
    if (await akHazir(env)) await akUyeTemizle(env, hedef.toLowerCase(), d1);
    else if (!env.ICERIK_DB) bagsiz.push("akademik_d1");
  }
  return json({ ok: true, silinen, bagsiz }, 200, cors);
}

/* ------------------------- Akademik kayıtlar D1 `icerik` içinde ------------------------- */
/* akademik-kutuphane-worker Supabase'ten kopyalamayı bitirdiyse (akademik_durum › tasindi) akademik PDF'ler için TEK doğru kaynak D1'dir.
 * ICERIK_DB bağlı değilse akademik dosya temizliği YAPILMAZ: yeni yüklenen PDF'ler Supabase'te görünmez, yetim sanılıp silinebilirdi. */
const AK_BAG_HATASI = "sistem-yedek-worker'a ICERIK_DB (D1 icerik) bağlantısı ekle; akademik kayıtlar artık orada. Eklenmeden akademik dosyalar taranmaz ve silinmez.";
async function akHazir(env) {
  if (!env.ICERIK_DB) return false;
  try { return !!(await env.ICERIK_DB.prepare("SELECT 1 AS v FROM akademik_durum WHERE ad = 'tasindi'").first()); }
  catch (h) { if (/no such table/i.test(String(h?.message))) return false; throw h; }
}
/** Hesap tamamen siliniyorsa üyenin paylaşım bağlantıları ve bağlantı klasörleri de gider (D1). */
async function bgUyeTemizle(env, uid) {
  const var_ = await env.ICERIK_DB.prepare("SELECT 1 AS v FROM sqlite_master WHERE type = 'table' AND name = 'r2_baglantilari'").first();
  if (var_) await env.ICERIK_DB.batch([env.ICERIK_DB.prepare("DELETE FROM r2_baglantilari WHERE user_id = ?").bind(uid), env.ICERIK_DB.prepare("DELETE FROM r2_baglanti_klasorleri WHERE user_id = ?").bind(uid)]);
}
/** anahtar → { uye, ad } */
const akKayitlari = async (env, anahtarlar) => new Map((await env.ICERIK_DB.prepare("SELECT pdf_r2_yolu AS k, user_id, COALESCE(pdf_dosya_adi, baslik) AS ad FROM akademik_kaynaklar WHERE pdf_r2_yolu IN (SELECT value FROM json_each(?))").bind(JSON.stringify(anahtarlar)).all()).results.map((x) => [x.k, { uye: x.user_id, ad: x.ad }]));
const AK_PDF_SIFIRLA = "UPDATE akademik_kaynaklar SET pdf_r2_yolu = NULL, pdf_dosya_adi = NULL, pdf_boyut_bayt = NULL, pdf_guncelleme_tarihi = NULL";
/** Hesap silme: kapsam = { pdf, listeler, notlar, icerik } (delete-account'taki Supabase temizliğinin D1 karşılığı). */
async function akUyeTemizle(env, uid, k) {
  const q = (sql) => env.ICERIK_DB.prepare(sql).bind(uid);
  const l = [];
  if (k.listeler || k.icerik) l.push(q("DELETE FROM akademik_koleksiyon_ogeleri WHERE user_id = ?"), q("DELETE FROM akademik_koleksiyonlar WHERE user_id = ?"), q("DELETE FROM akademik_paylasimlari WHERE user_id = ?"));
  if (k.notlar || k.icerik) l.push(q("DELETE FROM akademik_notlar WHERE user_id = ?"));
  if (k.pdf && !k.icerik) l.push(q(`${AK_PDF_SIFIRLA} WHERE user_id = ?`));
  if (k.icerik) l.push(q("DELETE FROM akademik_notlar WHERE kaynak_id IN (SELECT id FROM akademik_kaynaklar WHERE user_id = ?)"), q("DELETE FROM akademik_kaynaklar WHERE user_id = ?"), q("DELETE FROM akademik_eklenti_ayarlari WHERE user_id = ?"));
  if (l.length) await env.ICERIK_DB.batch(l);
}

/* ------------------------- Not eki kayıtları artık D1 `notlar` içinde ------------------------- */
// NOTLAR_DB bağlıyken Supabase'teki yanıtlar D1 ile birleştirilir; aksi halde D1'e yazılmış ekler "kayıtsız/yetim" görünürdü.
async function d1Ek(env, sql, ...degerler) {
  try { return (await env.NOTLAR_DB.prepare(sql).bind(...degerler).all()).results || []; }
  catch (h) { if (/no such table/i.test(String(h?.message))) return []; throw h; } // veri-api-worker henüz tabloyu oluşturmadıysa D1'de kayıt da yoktur
}
const d1EkKayitlari = async (env, anahtarlar) => new Map((await d1Ek(env, "SELECT r2_key, user_id FROM not_ek_kayitlari WHERE r2_key IN (SELECT value FROM json_each(?))", JSON.stringify(anahtarlar))).map((x) => [x.r2_key, x.user_id]));
async function d1EkSil(env, sart, deger) {
  // _silinen işareti: Supabase'ten taşıma silinen kaydı geri getirmesin.
  await d1Ek(env, `INSERT OR IGNORE INTO _silinen (tablo, anahtar) SELECT 'not_ek_kayitlari', r2_key || '|' || user_id FROM not_ek_kayitlari WHERE ${sart}`, deger);
  await d1Ek(env, `DELETE FROM not_ek_kayitlari WHERE ${sart}`, deger);
}

/** Kilitli not kasası: üyenin R2 eklerini siler, sonra Supabase'teki eski satırları ve denetim kaydını işler (D1'deki satırları panel veri-api-worker'a sildirir). */
async function kasaTemizle(env, kimlik, istek, cors) {
  let g;
  try { g = await istek.json(); } catch { return json({ error: "Geçersiz gövde." }, 400, cors); }
  const hedef = String(g?.hedef || "");
  if (!UUID_DESENI.test(hedef)) return json({ error: "Geçersiz hedef." }, 400, cors);
  const h = await rpc(env, kimlik, "kilitli_kasa_temizleme_hazirla", { p_user: hedef }); // yetki denetimi burada
  if (h.hata) return json({ error: h.hata }, yetkisizMi(h.durum) ? 403 : 502, cors);
  if (!env.NOT_EK_BUCKET) return json({ error: "NOT_EK_BUCKET bağlantısı eklenmemiş; hiçbir şey silinmedi." }, 500, cors);
  let silinen = 0, imlec;
  for (let tur = 0; tur < 15; tur++) {
    const l = await env.NOT_EK_BUCKET.list({ prefix: `notlar/${hedef}/`, limit: 1000, cursor: imlec });
    if (l.objects.length) { await env.NOT_EK_BUCKET.delete(l.objects.map((o) => o.key)); silinen += l.objects.length; }
    if (!l.truncated) break;
    imlec = l.cursor;
  }
  const s = await rpc(env, kimlik, "kilitli_kasa_temizle", { p_user: hedef });
  if (s.hata) return json({ error: s.hata }, 502, cors);
  return json({ ok: true, not: s.veri?.not ?? 0, ek: s.veri?.ek ?? 0, r2_silinen: silinen }, 200, cors);
}

/* ------------------------- v2: owner uç noktaları (migration 0081) ------------------------- */

/** Worker istatistikleri (kota sayacı + analitik): Site Sahibi, askıda olmayan yönetici veya sistem yedekleme yetkisi olan roller (migration 0114). Yalnızca OKUMA. */
async function istatistikYetkiliMi(env, kimlik) {
  const s = await rpc(env, kimlik, "worker_istatistik_yetkili", {});
  if (!s.hata && s.veri === true) return true;
  // 0114 henüz çalıştırılmamışsa (RPC yok) eski kurala düş: yalnızca Site Sahibi.
  return s.hata ? await ownerMi(env, kimlik) : false;
}

async function ownerMi(env, kimlik) {
  const s = await rpc(env, kimlik, "is_owner", {});
  return !s.hata && s.veri === true;
}

function kaynakKovasi(env, kaynak, cors) {
  if (!KAYNAKLAR[kaynak]) return { hata: json({ error: "Geçersiz kaynak." }, 400, cors) };
  const kova = env[KAYNAKLAR[kaynak]];
  if (!kova) return { hata: json({ error: `${KAYNAKLAR[kaynak]} binding'i bağlı değil.` }, 501, cors) };
  return { kova };
}

function onekGuvenliMi(o) {
  return o === "" || (typeof o === "string" && o.length <= 600 && o.endsWith("/") && !o.includes("..") && !o.includes("\\") && !o.startsWith("/"));
}

async function r2Gezgin(env, kimlik, url, cors) {
  if (!(await ownerMi(env, kimlik))) return json({ error: "Yalnızca Site Sahibi." }, 403, cors);
  const kaynak = url.searchParams.get("b") || "";
  const onek = url.searchParams.get("o") || "";
  const imlec = url.searchParams.get("c") || undefined;
  if (!onekGuvenliMi(onek)) return json({ error: "Geçersiz önek." }, 400, cors);
  const { kova, hata } = kaynakKovasi(env, kaynak, cors);
  if (hata) return hata;

  const l = await kova.list({ prefix: onek, delimiter: "/", limit: 200, cursor: imlec });
  const anahtarlar = l.objects.map((o) => o.key);
  let durum = {};
  if (anahtarlar.length) {
    const s = await rpc(env, kimlik, "sistem_r2_kayit_durumu", { p_kaynak: kaynak, p_anahtarlar: anahtarlar });
    if (!s.hata) durum = s.veri || {};
    if (kaynak === "notek" && env.NOTLAR_DB) for (const [k, uye] of await d1EkKayitlari(env, anahtarlar)) durum[k] = { ...durum[k], kayitli: true, sahip: durum[k]?.sahip || uye, sifreli: true };
    if (kaynak === "akademik" && (await akHazir(env))) durum = Object.fromEntries([...(await akKayitlari(env, anahtarlar))].map(([k, x]) => [k, { kayitli: true, sahip: x.uye, ad: x.ad }]));
  }
  return json({
    kaynak,
    onek,
    klasorler: (l.delimitedPrefixes || []).map((p) => ({ onek: p, ad: p.slice(onek.length).replace(/\/$/, "") })),
    nesneler: l.objects.map((o) => ({
      anahtar: o.key,
      ad: o.key.slice(onek.length),
      boyut: o.size,
      yuklenme: o.uploaded ? new Date(o.uploaded).toISOString() : null,
      kayitli: !!durum[o.key]?.kayitli,
      sahip: durum[o.key]?.sahip || null,
      etiket: durum[o.key]?.ad || null,
      sifreli: !!durum[o.key]?.sifreli,
      silinebilir: anahtarSilinebilirMi(kaynak, o.key),
    })),
    imlec: l.truncated ? l.cursor : null,
  }, 200, cors);
}

async function r2Boyut(env, kimlik, url, cors) {
  if (!(await ownerMi(env, kimlik))) return json({ error: "Yalnızca Site Sahibi." }, 403, cors);
  const kaynak = url.searchParams.get("b") || "";
  const onek = url.searchParams.get("o") || "";
  if (!onekGuvenliMi(onek)) return json({ error: "Geçersiz önek." }, 400, cors);
  const { kova, hata } = kaynakKovasi(env, kaynak, cors);
  if (hata) return hata;
  const ust = Math.max(1, Math.min(parseInt(env.MAX_TARAMA_SAYFA || "40", 10) || 40, 200) - 3);
  let adet = 0, bayt = 0, imlec, sayfa = 0, kismi = false;
  for (;;) {
    const l = await kova.list({ prefix: onek, limit: 1000, cursor: imlec });
    for (const o of l.objects) { adet += 1; bayt += o.size; }
    sayfa += 1;
    if (!l.truncated) break;
    if (sayfa >= ust) { kismi = true; break; }
    imlec = l.cursor;
  }
  return json({ adet, bayt, kismi }, 200, cors);
}

/** Silme: ÖNCE veritabanı (indeks satırı kaldır + kuyruğa yaz; atomik RPC), SONRA R2. Ağ/zaman aşımı olsa bile
 *  anahtarlar kuyrukta kalır → /r2/kuyruk-isle ile tamamlanır; "DB'de kayıt yok ama dosya duruyor" kalıcı olmaz. */
async function r2Sil(env, kimlik, istek, cors) {
  let g;
  try { g = await istek.json(); } catch { return json({ error: "Geçersiz gövde." }, 400, cors); }
  const kaynak = String(g?.kaynak || "");
  const liste = Array.isArray(g?.anahtarlar) ? [...new Set(g.anahtarlar)] : [];
  const islem = UUID_DESENI.test(String(g?.islem || "")) ? g.islem : null;
  if (!liste.length || liste.length > 500) return json({ error: "1–500 anahtar gerekli." }, 400, cors);
  if (!(await ownerMi(env, kimlik))) return json({ error: "Yalnızca Site Sahibi." }, 403, cors);
  const { kova, hata } = kaynakKovasi(env, kaynak, cors);
  if (hata) return hata;
  const reddedilen = liste.filter((k) => !anahtarSilinebilirMi(kaynak, k));
  if (reddedilen.length) {
    return json({ error: `${reddedilen.length} anahtar korumalı/bilinmeyen biçimde; hiçbir şey silinmedi.`, korumali: reddedilen.slice(0, 20) }, 400, cors);
  }

  if (kaynak === "akademik" && !env.ICERIK_DB) return json({ error: AK_BAG_HATASI }, 500, cors);
  const h = await rpc(env, kimlik, "sistem_r2_silme_hazirla", { p_kaynak: kaynak, p_anahtarlar: liste, p_islem: islem });
  if (h.hata) return json({ error: h.hata }, yetkisizMi(h.durum) ? 403 : 502, cors);
  if (kaynak === "notek" && env.NOTLAR_DB) await d1EkSil(env, "r2_key IN (SELECT value FROM json_each(?))", JSON.stringify(liste));
  if (kaynak === "akademik" && (await akHazir(env))) await env.ICERIK_DB.prepare(`${AK_PDF_SIFIRLA} WHERE pdf_r2_yolu IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(liste)).run();

  try {
    await kova.delete(liste);
  } catch (e) {
    await rpc(env, kimlik, "sistem_r2_kuyruk_tamamla", { p_kaynak: kaynak, p_silinen: [], p_hatali: liste, p_hata: String(e?.message || e) });
    return json({ error: "R2 silme yarım kaldı; anahtarlar kuyrukta bekliyor (Depolama Gezgini › Bekleyen silmeler › Tekrar dene).", kuyrukta: liste.length }, 502, cors);
  }
  await rpc(env, kimlik, "sistem_r2_kuyruk_tamamla", { p_kaynak: kaynak, p_silinen: liste, p_hatali: [], p_hata: null });
  return json({ ok: true, silinen: liste.length, indeks: h.veri }, 200, cors);
}

async function r2KuyrukIsle(env, kimlik, cors) {
  if (!(await ownerMi(env, kimlik))) return json({ error: "Yalnızca Site Sahibi." }, 403, cors);
  const k = await rpc(env, kimlik, "sistem_r2_kuyruk_listesi", { p_limit: 500 });
  if (k.hata) return json({ error: k.hata }, 502, cors);
  const gruplar = {};
  for (const o of k.veri?.ogeler || []) {
    if (anahtarSilinebilirMi(o.kaynak, o.anahtar)) (gruplar[o.kaynak] ||= []).push(o.anahtar);
  }
  let silinen = 0, kalan = 0;
  for (const [kaynak, anahtarlar] of Object.entries(gruplar)) {
    const kova = env[KAYNAKLAR[kaynak]];
    if (!kova) { kalan += anahtarlar.length; continue; }
    try {
      await kova.delete(anahtarlar);
      await rpc(env, kimlik, "sistem_r2_kuyruk_tamamla", { p_kaynak: kaynak, p_silinen: anahtarlar, p_hatali: [], p_hata: null });
      silinen += anahtarlar.length;
    } catch (e) {
      await rpc(env, kimlik, "sistem_r2_kuyruk_tamamla", { p_kaynak: kaynak, p_silinen: [], p_hatali: anahtarlar, p_hata: String(e?.message || e) });
      kalan += anahtarlar.length;
    }
  }
  return json({ ok: true, silinen, kalan, toplam_kuyruk: Number(k.veri?.adet) || 0 }, 200, cors);
}

/** Geri yükleme: tek R2 nesnesi. Gövde dosya baytlarıdır; Content-Length ZORUNLU (akış boyutu belli olmalı). */
async function r2Yukle(env, kimlik, istek, url, cors) {
  const kaynak = url.searchParams.get("b") || "";
  const anahtar = url.searchParams.get("k") || "";
  const mod = url.searchParams.get("m") === "uzerine" ? "uzerine" : "eksikleri";
  if (!anahtarSilinebilirMi(kaynak, anahtar)) return json({ error: "Anahtar bilinen biçimlerden biriyle eşleşmiyor (korumalı)." }, 400, cors);
  const boy = parseInt(istek.headers.get("Content-Length") || "", 10);
  if (!Number.isFinite(boy) || boy < 0) return json({ error: "Content-Length gerekli." }, 411, cors);
  const ust = (parseInt(env.MAX_YUKLEME_MB || "95", 10) || 95) * 1024 * 1024;
  if (boy > ust) return json({ error: `Dosya ${Math.round(boy / 1048576)} MB; Worker yükleme sınırı ${Math.round(ust / 1048576)} MB.` }, 413, cors);
  if (!(await ownerMi(env, kimlik))) return json({ error: "Yalnızca Site Sahibi." }, 403, cors);
  const { kova, hata } = kaynakKovasi(env, kaynak, cors);
  if (hata) return hata;
  if (mod === "eksikleri" && (await kova.head(anahtar))) return json({ ok: true, durum: "atlandi" }, 200, cors);
  const tur = kaynak === "akademik" ? "application/pdf" : "application/octet-stream";
  await kova.put(anahtar, istek.body, { httpMetadata: { contentType: tur }, customMetadata: { geriyukleme: "1" } });
  return json({ ok: true, durum: "yazildi", boyut: boy }, 200, cors);
}

/** HER ÜYE: kendi geri yüklemesi için R2 yazımı. Yetki, üyenin kendi DB kaydının işaret ettiği anahtarla sınırlıdır. */
async function uyeYukle(env, kimlik, istek, url, cors) {
  const kaynak = url.searchParams.get("b") || "";
  const anahtar = url.searchParams.get("k") || "";
  const mod = url.searchParams.get("m") === "uzerine" ? "uzerine" : "eksikleri";
  if (!anahtarSilinebilirMi(kaynak, anahtar)) return json({ error: "Anahtar bilinen biçimlerden biriyle eşleşmiyor." }, 400, cors);
  const boy = parseInt(istek.headers.get("Content-Length") || "", 10);
  if (!Number.isFinite(boy) || boy < 0) return json({ error: "Content-Length gerekli." }, 411, cors);
  const ust = (parseInt(env.MAX_YUKLEME_MB || "95", 10) || 95) * 1024 * 1024;
  if (boy > ust) return json({ error: `Dosya ${Math.round(boy / 1048576)} MB; yükleme sınırı ${Math.round(ust / 1048576)} MB.` }, 413, cors);
  const iz = await rpc(env, kimlik, "uye_r2_yukleme_izinli_mi", { p_kaynak: kaynak, p_anahtar: anahtar });
  if (iz.hata) return json({ error: iz.hata }, yetkisizMi(iz.durum) ? 403 : 502, cors);
  let izinli = iz.veri === true;
  if (kaynak === "akademik" && (await akHazir(env))) {
    const u = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, { headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: kimlik } });
    const uid = u.ok ? (await u.json())?.id : null;
    izinli = !!uid && anahtar.startsWith(`akademik-kutuphane/users/${uid}/`) && (await akKayitlari(env, [anahtar])).get(anahtar)?.uye === uid;
  }
  if (!izinli && kaynak === "notek" && env.NOTLAR_DB) {
    // Ek kaydı D1'de: oturum sahibi doğrulanır ve anahtar onun kendi kaydıysa izin verilir.
    const u = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, { headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: kimlik } });
    const uid = u.ok ? (await u.json())?.id : null;
    izinli = !!uid && anahtar.startsWith(`notlar/${uid}/`) && (await d1EkKayitlari(env, [anahtar])).get(anahtar) === uid;
  }
  if (!izinli) return json({ error: "Bu dosya için kaydın yok: önce tablolar geri yüklenmeli (kayıt olmadan dosya yazılmaz)." }, 403, cors);
  const { kova, hata } = kaynakKovasi(env, kaynak, cors);
  if (hata) return hata;
  if (mod === "eksikleri" && (await kova.head(anahtar))) return json({ ok: true, durum: "atlandi" }, 200, cors);
  const tur = kaynak === "akademik" ? "application/pdf" : "application/octet-stream";
  await kova.put(anahtar, istek.body, { httpMetadata: { contentType: tur }, customMetadata: { geriyukleme: "uye" } });
  return json({ ok: true, durum: "yazildi", boyut: boy }, 200, cors);
}

/**
 * Owner: bugünkü (UTC) istek sayısı — Cloudflare ücretsiz GraphQL Analytics API. 60 sn edge cache.
 *
 * BUG FİX (panel sayacı Cloudflare'in "Requests today" değerinden çok küçük çıkıyordu — örn. 34 vs 84):
 * Cloudflare'in 100.000/gün ücretsiz kotası Workers VE Pages Functions isteklerini BİRLİKTE sayar. Eski kod yalnızca
 * `workersInvocationsAdaptive` (Workers betikleri) okuyordu; Pages Functions (functions/_middleware.js — Gatekeeper "kasa"
 * katmanı, pages.dev'e gelen HER sayfa isteğinde çalışır) ayrı bir veri kümesinde (`pagesFunctionsInvocationsAdaptiveGroups`)
 * durduğu için sayıya hiç girmiyordu. Artık iki küme AYRI sorgularla okunur ve toplanır (biri başarısız olsa diğeri
 * görünür kalır). Yanıt: istek = workers + pages (kotaya sayılan toplam), workers, pages (null = okunamadı).
 * Not: Cloudflare panelindeki Worker kartlarındaki sayılar SON 24 SAAT'tir; burası UTC günüdür (gün başı 03:00 TR).
 */
async function kotaGetir(env, kimlik, cors) {
  if (!(await istatistikYetkiliMi(env, kimlik))) return json({ error: "Bu istatistikleri görme yetkin yok." }, 403, cors);
  const limit = parseInt(env.GUNLUK_ISTEK_LIMITI || "100000", 10) || 100000;
  if (!env.CF_ACCOUNT_ID || !env.CF_API_TOKEN) return json({ yapilandirilmadi: true, limit }, 200, cors);
  const anahtar = new Request(`https://kota.invalid/v3/${env.CF_ACCOUNT_ID}`);
  const onbellek = caches.default;
  const var_ = await onbellek.match(anahtar);
  if (var_) return new Response(var_.body, { status: 200, headers: { ...cors, "Content-Type": "application/json", "X-Onbellek": "hit" } });

  const simdi = new Date();
  const gun = new Date(Date.UTC(simdi.getUTCFullYear(), simdi.getUTCMonth(), simdi.getUTCDate())).toISOString();
  const graphql = async (sorgu) => {
    const r = await fetch("https://api.cloudflare.com/client/v4/graphql", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.CF_API_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ query: sorgu, variables: { acc: env.CF_ACCOUNT_ID, from: gun, to: simdi.toISOString() } }),
    });
    const g = await r.json().catch(() => ({}));
    return { ok: r.ok && !(Array.isArray(g.errors) && g.errors.length), g };
  };

  const workersSorgu = `query($acc:String!,$from:Time!,$to:Time!){viewer{accounts(filter:{accountTag:$acc}){workersInvocationsAdaptive(limit:1000,filter:{datetime_geq:$from,datetime_leq:$to}){sum{requests errors subrequests}dimensions{scriptName}}}}}`;
  const pagesSorgu = `query($acc:String!,$from:Time!,$to:Time!){viewer{accounts(filter:{accountTag:$acc}){pagesFunctionsInvocationsAdaptiveGroups(limit:1000,filter:{datetime_geq:$from,datetime_leq:$to}){sum{requests}}}}}`;

  let w, p;
  try {
    [w, p] = await Promise.all([graphql(workersSorgu), graphql(pagesSorgu).catch(() => ({ ok: false, g: {} }))]);
  } catch (e) { return json({ error: "Cloudflare Analytics'e ulaşılamadı.", limit }, 502, cors); }

  const satirlar = w.g?.data?.viewer?.accounts?.[0]?.workersInvocationsAdaptive;
  if (!w.ok || !Array.isArray(satirlar)) {
    return json({ error: "Analytics yanıtı alınamadı (token izni: Account Analytics › Read olmalı).", limit }, 502, cors);
  }
  const perScript = {};
  let workers = 0, hataSayisi = 0, alt = 0;
  for (const s of satirlar) {
    const n = Number(s.sum?.requests) || 0;
    workers += n; hataSayisi += Number(s.sum?.errors) || 0; alt += Number(s.sum?.subrequests) || 0;
    const ad = s.dimensions?.scriptName || "?";
    perScript[ad] = (perScript[ad] || 0) + n;
  }

  // Pages Functions: okunamazsa null (kullanıcıya "dahil değil" denir; Workers sayısı yine de gösterilir).
  const pagesSatirlari = p.g?.data?.viewer?.accounts?.[0]?.pagesFunctionsInvocationsAdaptiveGroups;
  let pages = null;
  if (p.ok && Array.isArray(pagesSatirlari)) {
    pages = pagesSatirlari.reduce((t, x) => t + (Number(x.sum?.requests) || 0), 0);
    if (pages > 0) perScript["Pages Functions (Gatekeeper)"] = pages;
  }

  // TUTARLILIK: üst düzey toplamlar (workers/pages/istek) saatlik analitikle AYNI kaynaktan (saatlikVeriAl) gelir → "Bugün (UTC)" iki ekranda aynıdır.
  // Betik dağılımı (scriptler) ayrı, betik boyutlu sorgudan gelir ve örnekleme nedeniyle toplamdan birkaç istek sapabilir; arayüz bunu "yaklaşık" der.
  let workersToplam = workers, pagesToplam = pages, ortakKaynak = false, veriZamani = null;
  try {
    const sv = await saatlikVeriAl(env);
    if (!sv.hata) { const t = gunToplami(sv.saatlik, gun.slice(0, 10)); workersToplam = t.w; pagesToplam = sv.pages_okunamadi ? pages : t.p; ortakKaynak = true; veriZamani = sv.guncelleme; }
  } catch { /* ayrı sorgudaki toplamlarla devam */ }
  const istek = workersToplam + (pagesToplam || 0);
  const govde = JSON.stringify({
    istek, workers: workersToplam, pages: pagesToplam, hata: hataSayisi, subistek: alt, limit, gun: gun.slice(0, 10), guncelleme: simdi.toISOString(), ortak_kaynak: ortakKaynak, veri_zamani: veriZamani,
    scriptler: Object.entries(perScript).map(([ad, n]) => ({ ad, istek: n })).sort((a, b) => b.istek - a.istek).slice(0, 12),
  });
  await onbellek.put(anahtar, new Response(govde, { headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=60" } }));
  return new Response(govde, { status: 200, headers: { ...cors, "Content-Type": "application/json" } });
}

/**
 * Owner: SAATLİK kota dökümü (son ~31 gün) — GET /kota/analitik
 * Veri modeli (ek maliyet yok): Cloudflare ücretsiz GraphQL Analytics; iki küme (Workers + Pages Functions) AYRI sorgulanır,
 * yalnızca `datetimeHour` boyutuyla (≤ 31×24 = 744 satır). Yanıt 5 dk edge cache'te. Gün/hafta/ay/yıl toplamlarını istemci kurar.
 * Ayrıca günlük toplamlar owner'ın KENDİ jetonuyla worker_kota_gecmisine_yaz() RPC'sine (migration 0106) upsert edilir → Cloudflare'in
 * ~31 günlük saklama süresinden sonra da aylık/yıllık geçmiş korunur. Yanıt: { saatlik:[{t,w,p}], limit, gecmis_yazildi, pages_okunamadi }.
 */
/**
 * TEK VERİ KAYNAĞI: saatlik seri (son ~31 gün, UTC saat başları) — hem /kota/analitik hem /kota (genel sayaç) BURADAN beslenir; böylece
 * "bugünün toplamı" iki yerde de AYNI sayıdır (farklı sorgu/önbellek/gün tanımı kaynaklı sapma yok). 5 dk edge cache.
 * Döner: { saatlik:[{t,w,p}], pages_okunamadi, guncelleme } ya da { hata, durum }.
 */
async function saatlikVeriAl(env) {
  const simdi = new Date();
  const kova = Math.floor(simdi.getTime() / 300000);               // 5 dk'lık edge cache kovası
  const anahtar = new Request(`https://kota.invalid/analitik/v1/${env.CF_ACCOUNT_ID}/${kova}`);
  const onbellek = caches.default;
  const var_ = await onbellek.match(anahtar);
  if (var_) return JSON.parse(await var_.text());
  const bit = new Date(Math.floor(simdi.getTime() / 3600000) * 3600000 + 3600000);          // içinde bulunulan saati de kapsa
  const bas = new Date(bit.getTime() - 31 * 86400000 + 3600000);                            // 31 günü AŞMA (Cloudflare sınırı)
  const graphql = async (sorgu) => {
    const r = await fetch("https://api.cloudflare.com/client/v4/graphql", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.CF_API_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ query: sorgu, variables: { acc: env.CF_ACCOUNT_ID, from: bas.toISOString(), to: bit.toISOString() } }),
    });
    const g = await r.json().catch(() => ({}));
    return { ok: r.ok && !(Array.isArray(g.errors) && g.errors.length), g };
  };
  const wQ = `query($acc:String!,$from:Time!,$to:Time!){viewer{accounts(filter:{accountTag:$acc}){workersInvocationsAdaptive(limit:10000,filter:{datetime_geq:$from,datetime_leq:$to}){sum{requests}dimensions{datetimeHour}}}}}`;
  const pQ = `query($acc:String!,$from:Time!,$to:Time!){viewer{accounts(filter:{accountTag:$acc}){pagesFunctionsInvocationsAdaptiveGroups(limit:10000,filter:{datetime_geq:$from,datetime_leq:$to}){sum{requests}dimensions{datetimeHour}}}}}`;
  let w, p;
  try { [w, p] = await Promise.all([graphql(wQ), graphql(pQ).catch(() => ({ ok: false, g: {} }))]); }
  catch { return { hata: "Cloudflare Analytics'e ulaşılamadı.", durum: 502 }; }
  const wSatir = w.g?.data?.viewer?.accounts?.[0]?.workersInvocationsAdaptive;
  if (!w.ok || !Array.isArray(wSatir)) return { hata: "Analytics yanıtı alınamadı (token izni: Account Analytics › Read olmalı).", durum: 502 };
  const pSatir = p.g?.data?.viewer?.accounts?.[0]?.pagesFunctionsInvocationsAdaptiveGroups;
  const pagesOkundu = p.ok && Array.isArray(pSatir);
  const saat = new Map();
  const topla = (satirlar, alan) => {
    for (const s of satirlar) {
      const t = s.dimensions?.datetimeHour; if (!t) continue;
      const k = new Date(t).toISOString();
      const o = saat.get(k) || { t: k, w: 0, p: 0 };
      o[alan] += Number(s.sum?.requests) || 0;
      saat.set(k, o);
    }
  };
  topla(wSatir, "w"); if (pagesOkundu) topla(pSatir, "p");
  const veri = { saatlik: [...saat.values()].sort((a, b) => (a.t < b.t ? -1 : 1)), pages_okunamadi: !pagesOkundu, guncelleme: simdi.toISOString() };
  await onbellek.put(anahtar, new Response(JSON.stringify(veri), { headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=300" } }));
  return veri;
}

/** Saatlik seriden UTC gününün (YYYY-MM-DD) toplamı. */
function gunToplami(saatlik, gunUtc) {
  let w = 0, p = 0;
  for (const s of saatlik) if (s.t.slice(0, 10) === gunUtc) { w += s.w; p += s.p; }
  return { w, p };
}

async function kotaAnalitik(env, kimlik, cors) {
  if (!(await istatistikYetkiliMi(env, kimlik))) return json({ error: "Bu istatistikleri görme yetkin yok." }, 403, cors);
  const limit = parseInt(env.GUNLUK_ISTEK_LIMITI || "100000", 10) || 100000;
  if (!env.CF_ACCOUNT_ID || !env.CF_API_TOKEN) return json({ yapilandirilmadi: true, limit }, 200, cors);
  const veri = await saatlikVeriAl(env);
  if (veri.hata) return json({ error: veri.hata, limit }, veri.durum || 502, cors);
  veri.limit = limit;
  // Günlük (UTC) toplamlar → kalıcı geçmiş. Başarısız olursa analitik yine döner (migration 0106 henüz çalışmamış olabilir).
  const gun = new Map();
  for (const s of veri.saatlik) {
    const g = s.t.slice(0, 10); const o = gun.get(g) || { gun: g, workers: 0, pages: 0 };
    o.workers += s.w; o.pages += s.p; gun.set(g, o);
  }
  let yazildi = false;
  try { const r = await rpc(env, kimlik, "worker_kota_gecmisine_yaz", { p_satirlar: [...gun.values()] }); yazildi = !r.hata; } catch { /* geçmiş yazılamadı */ }
  veri.gecmis_yazildi = yazildi;
  return new Response(JSON.stringify(veri), { status: 200, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
}

/** Silme kuyruğundaki üyenin dosyası: yalnızca hesap_silme_dosya_izinli_mi() onaylarsa akıtılır.
 *  Önizleme güvenliği: yalnızca izinli türler (PDF/PNG/JPEG/WebP/GIF) "inline" sayılır; SVG/HTML asla. */
async function uyeDosya(env, kimlik, url, cors) {
  const uye = url.searchParams.get("u") || "";
  const kaynak = url.searchParams.get("b") || "";
  const anahtar = url.searchParams.get("k") || "";
  if (!UUID_DESENI.test(uye) || !anahtarSilinebilirMi(kaynak, anahtar)) return json({ error: "Geçersiz istek." }, 400, cors);
  const { kova, hata } = kaynakKovasi(env, kaynak, cors);
  if (hata) return hata;
  const s = await rpc(env, kimlik, "hesap_silme_dosya_izinli_mi", { p_user: uye, p_kaynak: kaynak, p_anahtar: anahtar });
  if (s.hata) return json({ error: s.hata }, yetkisizMi(s.durum) ? 403 : 502, cors);
  if (s.veri !== true) return json({ error: "Bu dosya bu üyenin silme kuyruğundaki verisi değil." }, 403, cors);
  const nesne = await kova.get(anahtar);
  if (!nesne) return json({ error: "Dosya R2'de bulunamadı." }, 404, cors);
  const tur = (nesne.httpMetadata?.contentType || "").toLowerCase().split(";")[0].trim();
  return new Response(nesne.body, {
    status: 200,
    headers: {
      ...cors,
      "Content-Type": ONIZLEME_TURLERI.has(tur) ? tur : "application/octet-stream",
      "Content-Length": String(nesne.size),
      "X-Dosya-Boyut": String(nesne.size),
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "sandbox; default-src 'none'",
      "Cache-Control": "no-store",
    },
  });
}

/* ------------------------- WORKER BAŞINA GÜNLÜK (UTC) SERT LİMİT ------------------------- */

/** Bugünün (UTC) Worker bazında istek sayıları: { gun, kullanim: { <script>: n } } ya da { hata }. cache=true → 60 sn edge cache (panel); cron için false. */
async function workerGunlukKullanim(env, cache) {
  const simdi = new Date();
  const gun = simdi.toISOString().slice(0, 10);
  const anahtar = new Request(`https://kota.invalid/worker-gunluk/v1/${env.CF_ACCOUNT_ID}/${Math.floor(simdi.getTime() / 60000)}`);
  if (cache) { const v = await caches.default.match(anahtar); if (v) return JSON.parse(await v.text()); }
  const bas = `${gun}T00:00:00Z`;
  const sorgu = `query($acc:String!,$from:Time!,$to:Time!){viewer{accounts(filter:{accountTag:$acc}){workersInvocationsAdaptive(limit:10000,filter:{datetime_geq:$from,datetime_leq:$to}){sum{requests}dimensions{scriptName}}}}}`;
  let g;
  try {
    const r = await fetch("https://api.cloudflare.com/client/v4/graphql", {
      method: "POST", headers: { Authorization: `Bearer ${env.CF_API_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ query: sorgu, variables: { acc: env.CF_ACCOUNT_ID, from: bas, to: simdi.toISOString() } }),
    });
    g = await r.json().catch(() => ({}));
    if (!r.ok || (Array.isArray(g.errors) && g.errors.length)) return { hata: "Analytics yanıtı alınamadı (token izni: Account Analytics › Read)." };
  } catch { return { hata: "Cloudflare Analytics'e ulaşılamadı." }; }
  const satirlar = g?.data?.viewer?.accounts?.[0]?.workersInvocationsAdaptive;
  if (!Array.isArray(satirlar)) return { hata: "Analytics yanıtı beklenen biçimde değil." };
  const kullanim = {};
  for (const x of satirlar) { const ad = x.dimensions?.scriptName; if (ad) kullanim[ad] = (kullanim[ad] || 0) + (Number(x.sum?.requests) || 0); }
  const veri = { gun, kullanim, guncelleme: simdi.toISOString() };
  if (cache) await caches.default.put(anahtar, new Response(JSON.stringify(veri), { headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=60" } }));
  return veri;
}

async function subdomainDurumu(env, ad) {
  const adres = `https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/workers/scripts/${encodeURIComponent(ad)}/subdomain`;
  try {
    const o = await fetch(adres, { headers: { Authorization: `Bearer ${env.CF_WORKERS_TOKEN}` } });
    const j = await o.json().catch(() => ({}));
    return o.ok && typeof j?.result?.enabled === "boolean" ? j.result.enabled : null;
  } catch { return null; }
}
async function subdomainAyarla(env, ad, acik) {
  const adres = `https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/workers/scripts/${encodeURIComponent(ad)}/subdomain`;
  for (const yontem of ["POST", "PUT"]) {
    const r = await fetch(adres, { method: yontem, headers: { Authorization: `Bearer ${env.CF_WORKERS_TOKEN}`, "Content-Type": "application/json" }, body: JSON.stringify({ enabled: acik }) });
    const j = await r.json().catch(() => ({}));
    if (r.status === 404 || r.status === 405) continue;
    return r.ok && j.success !== false;
  }
  return false;
}

/**
 * CRON (her dakika): limiti olan Worker'lar için bugünkü (UTC) kullanım >= limit ise workers.dev adresini KES (sert kapat → kotaya sayılmaz);
 * kullanım < limit (yeni gün ya da limit yükseltildi) ve servis yönetici tarafından kapatılmamışsa (acik=true) adresi yeniden AÇ.
 * Elle kapatılmış (acik=false) servise ve limitsiz servise dokunmaz. Gizli anahtar gerekmez: limitler herkese açık okunur.
 * DÜRÜST NOT: Cloudflare analitiği 1–3 dk gecikmeli; çok yoğun bir Worker'da sınır birkaç istek aşılabilir.
 */
async function limitleriUygula(env) {
  if (!env.CF_ACCOUNT_ID || !env.CF_API_TOKEN || !env.CF_WORKERS_TOKEN || !env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) return { atlandi: "yapılandırılmamış" };
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/worker_anahtarlari?select=ad,acik,tur,korumali,gunluk_limit&gunluk_limit=not.is.null`, {
    headers: { apikey: env.SUPABASE_ANON_KEY, ...sbYetki(env.SUPABASE_ANON_KEY) },
  }).catch(() => null);
  if (!r?.ok) return { atlandi: "limitler okunamadı" };
  const limitli = (await r.json().catch(() => [])).filter((x) => x.tur === "worker" && !x.korumali && x.gunluk_limit >= 1);
  if (!limitli.length) return { islenen: 0 };
  const k = await workerGunlukKullanim(env, false);
  if (k.hata) return { atlandi: k.hata };
  const sonuc = [];
  for (const w of limitli.slice(0, 40)) {
    const kullanilan = k.kullanim[w.ad] || 0;
    const asildi = kullanilan >= w.gunluk_limit;
    if (!w.acik) continue;                                    // elle kapatılmış: dokunma
    const mevcut = await subdomainDurumu(env, w.ad);
    if (mevcut === null) { sonuc.push({ ad: w.ad, hata: "durum okunamadı" }); continue; }
    if (asildi && mevcut) sonuc.push({ ad: w.ad, islem: "kapatildi", ok: await subdomainAyarla(env, w.ad, false) });
    else if (!asildi && !mevcut) sonuc.push({ ad: w.ad, islem: "acildi", ok: await subdomainAyarla(env, w.ad, true) });
  }
  return { gun: k.gun, islenen: limitli.length, sonuc };
}

/** Bugünün (UTC) Pages Functions istek sayısı (saatlik analitikten, 5 dk önbellekli); okunamazsa null. */
async function gatekeeperBugun(env) {
  if (!env.CF_ACCOUNT_ID || !env.CF_API_TOKEN) return null;
  const sv = await saatlikVeriAl(env).catch(() => ({ hata: "x" }));
  if (sv.hata || sv.pages_okunamadi) return null;
  return gunToplami(sv.saatlik, new Date().toISOString().slice(0, 10)).p;
}

/** HERKESE AÇIK, gizli değer yok: Gatekeeper günlük sınırı aşıldı mı? (Pages Function bunu sorar; yalnızca bir boolean döner.) */
async function gatekeeperLimitDurum(env, cors) {
  if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) return json({ asildi: false, neden: "yapılandırılmamış" }, 200, cors);
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/worker_anahtarlari?ad=eq.gatekeeper-function&select=gunluk_limit`, {
    headers: { apikey: env.SUPABASE_ANON_KEY, ...sbYetki(env.SUPABASE_ANON_KEY) },
  }).catch(() => null);
  const sat = r?.ok ? (await r.json().catch(() => []))[0] : null;
  const limit = sat?.gunluk_limit ?? null;
  if (limit == null) return json({ asildi: false, limit: null }, 200, { ...cors, "Cache-Control": "public, max-age=30" });
  const kul = await gatekeeperBugun(env);
  if (kul == null) return json({ asildi: false, neden: "kullanım okunamadı" }, 200, cors);   // okunamazsa açık kal
  return json({ asildi: kul >= limit, limit }, 200, { ...cors, "Cache-Control": "public, max-age=60" });
}

/** Panel için: bugünkü Worker bazlı kullanım (yalnızca istatistik yetkilileri). */
async function workerLimitKullanim(env, kimlik, cors) {
  if (!(await istatistikYetkiliMi(env, kimlik))) return json({ error: "Bu istatistikleri görme yetkin yok." }, 403, cors);
  if (!env.CF_ACCOUNT_ID || !env.CF_API_TOKEN) return json({ yapilandirilmadi: true }, 200, cors);
  const k = await workerGunlukKullanim(env, true);
  if (k.hata) return json({ error: k.hata }, 502, cors);
  const gp = await gatekeeperBugun(env);                      // Pages Function (Gatekeeper) kullanımı: ayrı veri kümesi
  if (gp != null) k.kullanim = { ...k.kullanim, "gatekeeper-function": gp };
  return json({ ...k, sert_destek: !!env.CF_WORKERS_TOKEN }, 200, cors);
}

/** D1 günlük okuma/yazma (UTC günü) ve veritabanı boyutları — Cloudflare Analytics'ten; birkaç dakika gecikmeli. */
async function d1Kota(env, kimlik, cors) {
  if (!(await istatistikYetkiliMi(env, kimlik))) return json({ error: "Bu istatistikleri görme yetkin yok." }, 403, cors);
  if (!env.CF_ACCOUNT_ID || !env.CF_API_TOKEN) return json({ yapilandirilmadi: true }, 200, cors);
  const gunMetni = (ms) => new Date(ms).toISOString().slice(0, 10);
  const bugun = gunMetni(Date.now()), hafta = gunMetni(Date.now() - 7 * 86400000);
  const sorgu = `query($acc: string!, $bugun: Date!, $hafta: Date!) { viewer { accounts(filter: { accountTag: $acc }) {
    kullanim: d1AnalyticsAdaptiveGroups(limit: 1000, filter: { date_geq: $bugun, date_leq: $bugun }) { sum { rowsRead rowsWritten readQueries writeQueries } dimensions { databaseId } }
    depo: d1StorageAdaptiveGroups(limit: 1000, filter: { date_geq: $hafta, date_leq: $bugun }, orderBy: [date_DESC]) { max { databaseSizeBytes } dimensions { databaseId date } }
  } } }`;
  const r = await fetch("https://api.cloudflare.com/client/v4/graphql", { method: "POST", headers: { Authorization: `Bearer ${env.CF_API_TOKEN}`, "Content-Type": "application/json" }, body: JSON.stringify({ query: sorgu, variables: { acc: env.CF_ACCOUNT_ID, bugun, hafta } }) });
  const g = await r.json().catch(() => ({}));
  const hesap = g?.data?.viewer?.accounts?.[0];
  if (!r.ok || g.errors?.length || !hesap) return json({ error: `Cloudflare Analytics okunamadı: ${g.errors?.[0]?.message || `HTTP ${r.status}`}` }, 502, cors);
  const vt = {};
  const al = (id) => (vt[id] ||= { id, okuma: 0, yazma: 0, okumaSorgu: 0, yazmaSorgu: 0, boyut: null });
  for (const s of hesap.depo || []) { const v = al(s.dimensions.databaseId); if (v.boyut === null) v.boyut = s.max.databaseSizeBytes; }   // en yeni gün önce gelir
  for (const s of hesap.kullanim || []) { const v = al(s.dimensions.databaseId); v.okuma += s.sum.rowsRead; v.yazma += s.sum.rowsWritten; v.okumaSorgu += s.sum.readQueries; v.yazmaSorgu += s.sum.writeQueries; }
  return json({ gun: bugun, veritabanlari: Object.values(vt) }, 200, cors);
}

/* ----------------------- Supabase kullanım toplayıcı ----------------------- *
 * Edge Function çağrı sayısı yalnızca Supabase Management API'nin log ucundan okunabilir (istek başına en çok 24 saat,
 * ücretsiz planda log saklama 1 gün). Bu yüzden gün gün sayılıp D1'de biriktirilir; fatura dönemi toplamı buradan çıkar.
 * Secret: SUPABASE_YONETIM_TOKEN (Supabase › Account › Access Tokens; yalnızca bu proje + log/analytics OKUMA yetkisi).
 */
const SB_TABLO = "CREATE TABLE IF NOT EXISTS _supabase_gunluk (gun TEXT PRIMARY KEY, edge INTEGER NOT NULL, guncelleme TEXT NOT NULL)";
const SB_TAZELIK_MS = 55 * 60 * 1000;

const projeRef = (env) => (String(env.SUPABASE_URL || "").match(/^https:\/\/([a-z0-9]+)\.supabase\.co/i) || [])[1] || "";

async function edgeSay(env, bas, bit) {
  const u = new URL(`https://api.supabase.com/v1/projects/${projeRef(env)}/analytics/endpoints/logs`);
  u.searchParams.set("sql", "select count() as adet from logs where source = 'function_edge_logs'");
  u.searchParams.set("iso_timestamp_start", bas);
  u.searchParams.set("iso_timestamp_end", bit);
  const r = await fetch(u, { headers: { Authorization: `Bearer ${env.SUPABASE_YONETIM_TOKEN}` } });
  const j = await r.json().catch(() => null);
  if (!r.ok || j?.error || !Array.isArray(j?.result)) {
    const neden = j?.error?.message || j?.message || (typeof j?.error === "string" ? j.error : "");
    throw new Error(`Supabase API ${r.status}${neden ? `: ${String(neden).slice(0, 160)}` : ""}`);
  }
  const adet = Number(j.result[0]?.adet ?? 0);
  if (!Number.isFinite(adet)) throw new Error("Supabase API beklenmeyen yanıt verdi.");
  return adet;
}

/** Bugünü (ve gün yeni döndüyse dünü) sayıp yazar. zorla=false → son ölçüm tazeyse hiçbir istek yapılmaz. */
async function supabaseKullanimTopla(env, { tazelik = SB_TAZELIK_MS } = {}) {
  if (!env.SUPABASE_YONETIM_TOKEN || !env.NOTLAR_DB || !projeRef(env)) return { atlandi: true };
  await env.NOTLAR_DB.prepare(SB_TABLO).run();
  const simdi = new Date(), bugun = simdi.toISOString().slice(0, 10);
  const son = await env.NOTLAR_DB.prepare("SELECT guncelleme FROM _supabase_gunluk WHERE gun = ?").bind(bugun).first();
  if (son && simdi - new Date(son.guncelleme) < tazelik) return { taze: true };
  const gunler = [[bugun, `${bugun}T00:00:00Z`, simdi.toISOString().slice(0, 19) + "Z"]];
  // Günün ilk ölçümü: dünün son saatleri eksik kalmasın diye dün bir kez daha, tam gün olarak sayılır.
  if (!son) { const dun = new Date(simdi - 86400000).toISOString().slice(0, 10); gunler.push([dun, `${dun}T00:00:00Z`, `${bugun}T00:00:00Z`]); }
  for (const [gun, bas, bit] of gunler) {
    const adet = await edgeSay(env, bas, bit);
    // MAX: log saklama süresi dolunca sayı AZALIR; daha önce ölçülen değer ezilmez.
    await env.NOTLAR_DB.prepare("INSERT INTO _supabase_gunluk (gun, edge, guncelleme) VALUES (?, ?, ?) ON CONFLICT(gun) DO UPDATE SET edge = MAX(edge, excluded.edge), guncelleme = excluded.guncelleme")
      .bind(gun, adet, simdi.toISOString()).run();
  }
  return { yazildi: gunler.length };
}

async function supabaseKullanim(env, kimlik, url, cors) {
  const y = await rpc(env, kimlik, "sistem_kota_yetkili", {});
  if (y.veri !== true) return json({ error: "Bu istatistikleri görme yetkin yok." }, 403, cors);
  if (!env.SUPABASE_YONETIM_TOKEN) return json({ yapilandirildi: false, eksik: "SUPABASE_YONETIM_TOKEN" }, 200, cors);
  if (!env.NOTLAR_DB) return json({ yapilandirildi: false, eksik: "NOTLAR_DB" }, 200, cors);
  const bas = url.searchParams.get("bas") || "";
  const donem = /^\d{4}-\d{2}-\d{2}$/.test(bas) ? bas : new Date().toISOString().slice(0, 8) + "01";
  let hata = null;
  try { await supabaseKullanimTopla(env, { tazelik: 60 * 1000 }); } catch (h) { hata = h.message; }
  await env.NOTLAR_DB.prepare(SB_TABLO).run();
  const gunler = (await env.NOTLAR_DB.prepare("SELECT gun, edge, guncelleme FROM _supabase_gunluk WHERE gun >= ? ORDER BY gun").bind(donem).all()).results || [];
  return json({
    yapilandirildi: true, hata, donem,
    edge: gunler.length ? gunler.reduce((t, g) => t + g.edge, 0) : null,
    bugun: gunler.find((g) => g.gun === new Date().toISOString().slice(0, 10))?.edge ?? null,
    ilk_gun: gunler[0]?.gun || null, gun_sayisi: gunler.length,
    guncelleme: gunler.at(-1)?.guncelleme || null,
  }, 200, cors);
}

/* -------------------------------- giriş -------------------------------- */

/**
 * SERT KAPATMA (isteğe bağlı, kota koruması): bir Worker'ın workers.dev adresini Cloudflare API ile KAPATIR/AÇAR. Kapalıyken o
 * adrese gelen istekler Worker çalışmadan reddedilir → Cloudflare kotasına SAYILMAZ (yumuşak anahtar yalnızca erken 503 döner ve
 * yine sayılır). Gereken secret'lar: CF_ACCOUNT_ID (zaten /kota için var) + CF_WORKERS_TOKEN (izin: Workers Scripts › Edit —
 * Account Analytics token'ından AYRI, daha geniş yetkili; yoksa bu uç 501 döner, hiçbir şey bozulmaz).
 * Yetki: Site Sahibi ya da sistem yedekleme yetkisi olan roller (sistem_export_yetkisi_var_mi). Yalnızca worker_anahtarlari'nda
 * kayıtlı, tur='worker' ve korumali=false servisler (sistem-yedek-worker kendini kapatamaz).
 */
async function workerSert(env, kimlik, istek, cors) {
  const yetki = await rpc(env, kimlik, "sistem_export_yetkisi_var_mi", {});
  if (yetki.hata || yetki.veri !== true) return json({ error: "Yetkisiz işlem." }, 403, cors);
  if (!env.CF_ACCOUNT_ID || !env.CF_WORKERS_TOKEN) {
    return json({ error: "Sert kapatma yapılandırılmamış (CF_WORKERS_TOKEN: Workers Scripts › Edit).", yapilandirilmadi: true }, 501, cors);
  }
  let g;
  try { g = await istek.json(); } catch { return json({ error: "Geçersiz istek." }, 400, cors); }
  const ad = String(g?.ad || "");
  if (!/^[a-z0-9-]{3,64}$/.test(ad) || typeof g?.acik !== "boolean") return json({ error: "Geçersiz istek." }, 400, cors);

  const kayit = await fetch(`${env.SUPABASE_URL}/rest/v1/worker_anahtarlari?ad=eq.${encodeURIComponent(ad)}&select=tur,korumali`, {
    headers: { apikey: env.SUPABASE_ANON_KEY, ...sbYetki(env.SUPABASE_ANON_KEY) },
  });
  const satirlar = kayit.ok ? await kayit.json().catch(() => []) : [];
  if (!Array.isArray(satirlar) || satirlar.length !== 1) return json({ error: "Bilinmeyen servis." }, 404, cors);
  if (satirlar[0].tur !== "worker" || satirlar[0].korumali) return json({ error: "Bu servis için sert kapatma yapılamaz." }, 403, cors);

  const adres = `https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/workers/scripts/${encodeURIComponent(ad)}/subdomain`;
  let r, j = {};
  for (const yontem of ["POST", "PUT"]) { // API sürümüne göre yöntem farkı olabilir: 404/405'te diğerini dene
    r = await fetch(adres, {
      method: yontem,
      headers: { Authorization: `Bearer ${env.CF_WORKERS_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: g.acik }),
    });
    j = await r.json().catch(() => ({}));
    if (r.status !== 404 && r.status !== 405) break;
  }
  if (!r.ok || j.success === false) {
    return json({ error: `Cloudflare reddetti: ${j?.errors?.[0]?.message || "HTTP " + r.status}` }, 502, cors);
  }
  // DOĞRULAMA: Cloudflare'ın 200'üne güvenme; workers.dev alt alan adının GERÇEK durumunu geri oku. (Okuma başarısız olursa dogrulandi: null)
  let gercek = null;
  try {
    const o = await fetch(adres, { headers: { Authorization: `Bearer ${env.CF_WORKERS_TOKEN}` } });
    const oj = await o.json().catch(() => ({}));
    if (o.ok && typeof oj?.result?.enabled === "boolean") gercek = oj.result.enabled;
  } catch { /* okuma başarısız: doğrulanamadı */ }
  return json({ ok: true, ad, workersDev: gercek ?? g.acik, dogrulandi: gercek === null ? null : gercek === g.acik }, 200, cors);
}

/** R2 ÇÖP TOPLAYICI (owner): bir sayfa (500 nesne) tarar; veritabanında karşılığı OLMAYAN ve 24 saatten eski nesneleri döndürür. SİLMEZ.
 *  Silme, onaydan sonra mevcut POST /r2/sil akışıyla (anahtar biçimi beyaz listesi + denetim) yapılır. 24 sa koruma: yüklenmekte olan dosya silinmesin. */
/** Artık (hayalet) R2 nesnesi için mantıksal tahmin: { kod, neden }. Tahmindir; silmeden önce kullanıcı listede görür ve onaylar. */
function artikNeden(kaynak, k) {
  if (kaynak === "notek") {
    if (k && k.sahip_id && !k.sahip_var) return { kod: "sahip_silinmis", neden: "Sahibi silinmiş hesaptan kalan, çözülemeyen eski şifreli not eki. Veritabanı kaydı bulunmuyor." };
    if (k && k.sahip_var && !k.kasa_var) return { kod: "kasa_yok", neden: "Not kasası sıfırlanmış/silinmiş hesaptan kalan, çözülemeyen şifreli ek. Veritabanı kaydı bulunmuyor." };
    return { kod: "yetim_not_eki", neden: "Yetim not eki: silinen (ya da hiç kaydedilmeyen) nota ait şifreli dosya. Veritabanı kaydı bulunmuyor." };
  }
  if (kaynak === "arsiv") return { kod: "yarim_yukleme", neden: "Yarım kalmış ya da silinmiş Dosya Yöneticisi yüklemesi: R2'de nesne var ama arşiv kaydı yok." };
  if (kaynak === "akademik") {
    if (k && k.sahip_id && !k.sahip_var) return { kod: "sahip_silinmis", neden: "Sahibi silinmiş hesaptan kalan akademik kütüphane PDF'i. Kaynak kaydı bulunmuyor." };
    return { kod: "yetim_akademik", neden: "Kaynak kaydı silinmiş ya da hiç oluşmamış akademik PDF. Veritabanı kaydı bulunmuyor." };
  }
  return { kod: "bilinmiyor", neden: "Veritabanında karşılığı yok." };
}

async function hayaletTara(env, kimlik, url, cors) {
  if (!(await ownerMi(env, kimlik))) return json({ error: "Yalnızca Site Sahibi." }, 403, cors);
  const kaynak = url.searchParams.get("b") || "";
  const { kova, hata } = kaynakKovasi(env, kaynak, cors);
  if (hata) return hata;
  const imlec = url.searchParams.get("c") || undefined;
  if (kaynak === "notek" && !env.NOTLAR_DB) return json({ error: "Not eki taraması için sistem-yedek-worker'a NOTLAR_DB (D1 notlar) bağlantısı ekle; kayıtlar artık orada. Eklenmeden taranırsa kullanımdaki dosyalar yetim görünürdü." }, 500, cors);
  if (kaynak === "akademik" && !env.ICERIK_DB) return json({ error: AK_BAG_HATASI }, 500, cors);
  const akD1 = kaynak === "akademik" && (await akHazir(env));
  const l = await kova.list({ limit: 500, cursor: imlec });
  const sinir = Date.now() - 24 * 3600 * 1000;
  const aday = l.objects.filter((o) => anahtarSilinebilirMi(kaynak, o.key) && new Date(o.uploaded).getTime() < sinir);
  let hayalet = [];
  if (aday.length) {
    const r = await rpc(env, kimlik, "sistem_r2_bilinmeyenleri", { p_kaynak: kaynak, p_anahtarlar: aday.map((o) => o.key) });
    if (r.hata) return json({ error: r.hata }, yetkisizMi(r.durum) ? 403 : 502, cors);
    const set = new Set(akD1 ? aday.map((o) => o.key) : r.veri || []);
    if (akD1 && set.size) for (const k of (await akKayitlari(env, [...set])).keys()) set.delete(k);
    if (kaynak === "notek" && set.size) for (const k of (await d1EkKayitlari(env, [...set])).keys()) set.delete(k);
    const bilinmeyen = aday.filter((o) => set.has(o.key));
    // "Neden artık dosya?" gerekçesi: sahibin hesabı/kasası var mı? (migration 0107; yoksa gerekçe genel kalır, tarama bozulmaz)
    const kanit = new Map();
    if (bilinmeyen.length) {
      const k = await rpc(env, kimlik, "sistem_r2_artik_aciklama", { p_kaynak: kaynak, p_anahtarlar: bilinmeyen.map((o) => o.key) });
      if (!k.hata && Array.isArray(k.veri)) for (const x of k.veri) kanit.set(x.anahtar, x);
      // Not kasası da D1'de: "kasa yok" gerekçesi oraya göre verilir.
      if (kaynak === "notek") {
        const kasali = new Set((await d1Ek(env, "SELECT user_id FROM not_kasasi")).map((x) => x.user_id));
        for (const x of kanit.values()) if (kasali.has(x.sahip_id)) x.kasa_var = true;
      }
    }
    hayalet = bilinmeyen.map((o) => ({ anahtar: o.key, boyut: o.size, yuklenme: o.uploaded, ...artikNeden(kaynak, kanit.get(o.key)) }));
  }
  return json({ taranan: l.objects.length, hayalet, sonraki: l.truncated ? l.cursor : null }, 200, cors);
}

/**
 * R2 KOTALARI (aylik, UTC ay basi -> simdi): Class A (yazma/liste), Class B (okuma), ucretsiz islemler (silme) ve depolama.
 * Cloudflare ucretsiz GraphQL Analytics (r2OperationsAdaptiveGroups / r2StorageAdaptiveGroups). 60 sn edge cache -> tum sekmeler ayni sayiyi gorur.
 * Ucretsiz katman: 10 GB depolama, 1.000.000 Class A, 10.000.000 Class B / ay; cikis (egress) UCRETSIZ. Yalnizca yetkili yonetici/owner.
 */
const R2_SINIF_A = new Set(["ListBuckets", "PutBucket", "ListObjects", "ListObjectsV2", "PutObject", "CopyObject", "CompleteMultipartUpload", "CreateMultipartUpload", "ListMultipartUploads", "UploadPart", "UploadPartCopy", "ListParts", "PutBucketEncryption", "PutBucketCors", "PutBucketLifecycleConfiguration", "DeleteBucketCors", "DeleteBucketLifecycle"]);
const R2_UCRETSIZ = new Set(["DeleteObject", "DeleteBucket", "AbortMultipartUpload", "DeleteObjects"]);
async function r2Kota(env, kimlik, cors) {
  // Site Sahibi + Yönetici (migration 0162: r2_kova_yonetim_yetkili). RPC henüz yoksa eski kurala düşer.
  const ky = await rpc(env, kimlik, "r2_kova_yonetim_yetkili", {});
  if (!(ky.hata ? await istatistikYetkiliMi(env, kimlik) : ky.veri === true)) return json({ error: "Bu istatistikleri gorme yetkin yok." }, 403, cors);
  const sinirlar = { a: 1000000, b: 10000000, depolamaBayt: 10 * 1024 * 1024 * 1024 };
  if (!env.CF_ACCOUNT_ID || !env.CF_API_TOKEN) return json({ yapilandirilmadi: true, sinirlar }, 200, cors);
  const anahtar = new Request(`https://r2kota.invalid/v3/${env.CF_ACCOUNT_ID}`);
  const onb = caches.default;
  const var_ = await onb.match(anahtar);
  if (var_) return new Response(var_.body, { status: 200, headers: { ...cors, "Content-Type": "application/json", "X-Onbellek": "hit" } });
  const simdi = new Date();
  const ayBasi = new Date(Date.UTC(simdi.getUTCFullYear(), simdi.getUTCMonth(), 1)).toISOString();
  const gunBasi = new Date(Date.UTC(simdi.getUTCFullYear(), simdi.getUTCMonth(), simdi.getUTCDate())).toISOString();
  const gql = async (sorgu, degiskenler) => {
    const r = await fetch("https://api.cloudflare.com/client/v4/graphql", { method: "POST", headers: { Authorization: `Bearer ${env.CF_API_TOKEN}`, "Content-Type": "application/json" }, body: JSON.stringify({ query: sorgu, variables: { acc: env.CF_ACCOUNT_ID, ...degiskenler } }) });
    const g = await r.json().catch(() => ({}));
    return { ok: r.ok && !(Array.isArray(g.errors) && g.errors.length), g };
  };
  const opQ = `query($acc:String!,$from:Time!,$to:Time!){viewer{accounts(filter:{accountTag:$acc}){r2OperationsAdaptiveGroups(limit:1000,filter:{datetime_geq:$from,datetime_leq:$to}){sum{requests}dimensions{actionType bucketName}}}}}`;
  const stQ = `query($acc:String!,$from:Time!,$to:Time!){viewer{accounts(filter:{accountTag:$acc}){r2StorageAdaptiveGroups(limit:100,orderBy:[datetime_DESC],filter:{datetime_geq:$from,datetime_leq:$to}){max{payloadSize metadataSize objectCount}dimensions{bucketName}}}}}`;
  let ay, gun, st;
  try {
    [ay, gun, st] = await Promise.all([
      gql(opQ, { from: ayBasi, to: simdi.toISOString() }),
      gql(opQ, { from: gunBasi, to: simdi.toISOString() }),
      gql(stQ, { from: new Date(simdi.getTime() - 48 * 3600 * 1000).toISOString(), to: simdi.toISOString() }).catch(() => ({ ok: false, g: {} })),
    ]);
  } catch { return json({ error: "Cloudflare Analytics'e ulasilamadi.", sinirlar }, 502, cors); }
  const topla = (r) => {
    const satirlar = r.g?.data?.viewer?.accounts?.[0]?.r2OperationsAdaptiveGroups;
    if (!r.ok || !Array.isArray(satirlar)) return null;
    const o = { a: 0, b: 0, ucretsiz: 0, ayrinti: {}, kovalar: {}, kovasiz: { a: 0, b: 0 } };
    for (const x of satirlar) {
      const ad = x.dimensions?.actionType || "?", n = Number(x.sum?.requests) || 0;
      o.ayrinti[ad] = (o.ayrinti[ad] || 0) + n;
      const kovaAdi = x.dimensions?.bucketName;   // boş ad = hesap geneli işlem (kova listeleme vb.), kova DEĞİL
      const kv = kovaAdi ? (o.kovalar[kovaAdi] ||= { a: 0, b: 0 }) : o.kovasiz;
      if (R2_UCRETSIZ.has(ad)) o.ucretsiz += n; else if (R2_SINIF_A.has(ad)) { o.a += n; kv.a += n; } else { o.b += n; kv.b += n; }
    }
    return o;
  };
  const aylik = topla(ay), gunluk = topla(gun);
  if (!aylik) return json({ error: "R2 analitigi alinamadi (token izni: Account Analytics - Read olmali).", sinirlar }, 502, cors);
  let depolama = null;
  const sr = st.g?.data?.viewer?.accounts?.[0]?.r2StorageAdaptiveGroups;
  if (st.ok && Array.isArray(sr) && sr.length) {
    const son = {};
    for (const x of sr) { const b = x.dimensions?.bucketName; if (b && !son[b]) son[b] = x.max; }
    depolama = { bayt: 0, nesne: 0, kovalar: {} };
    for (const [b, m] of Object.entries(son)) { const by = (Number(m.payloadSize) || 0) + (Number(m.metadataSize) || 0); depolama.bayt += by; depolama.nesne += Number(m.objectCount) || 0; depolama.kovalar[b] = { bayt: by, nesne: Number(m.objectCount) || 0 }; }
  }
  const govde = JSON.stringify({ sinirlar, aylik, gunluk, depolama, ayBasi, gunBasi, olusturuldu: simdi.toISOString() });
  const yanit = new Response(govde, { status: 200, headers: { "Content-Type": "application/json", "Cache-Control": "max-age=60" } });
  await onb.put(anahtar, yanit.clone());
  return new Response(govde, { status: 200, headers: { ...cors, "Content-Type": "application/json" } });
}

/**
 * Süresi dolan hesap silme taleplerini kalıcı silmek için Supabase Edge Function'ı (delete-account) ortak gizli anahtarla çağırır.
 * Gateway JWT doğrulaması için anon anahtar Authorization'a, asıl yetki X-Hesap-Silme-Anahtari (HESAP_SILME_ANAHTARI) ile verilir.
 * Anahtar/URL tanımlı değilse sessizce atlanır. Aynı çağrı birden fazla kez yapılsa da zararsızdır (işlenecek talep kalmaz).
 */
async function otomatikHesapSilmeyiTetikle(env) {
  if (!env.SUPABASE_URL || !env.HESAP_SILME_ANAHTARI) return;
  await fetch(`${String(env.SUPABASE_URL).replace(/\/+$/, "")}/functions/v1/delete-account`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...sbYetki(env.SUPABASE_ANON_KEY || ""),
      apikey: env.SUPABASE_ANON_KEY || "",
      "X-Hesap-Silme-Anahtari": env.HESAP_SILME_ANAHTARI,
    },
    body: JSON.stringify({ mod: "otomatik" }),
  });
}

async function kmAlan() { return "yonetim"; }
// KİLİT MODU (migration 0203): yazma isteklerinde Supabase'e "bu kullanıcı için kilitli mi?" diye sorulur.
// Site Sahibi hiçbir zaman engellenmez. İşlev yoksa/ulaşılamazsa istek normal yetki denetimine bırakılır.
async function kmEngelli(istek, env) {
  const auth = istek.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return false;
  const alan = await kmAlan(istek);
  if (!alan) return false;
  try {
    const anahtar = env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_ANON_KEY;
    const r = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/kilit_engeli`, {
      method: "POST",
      headers: { apikey: anahtar, Authorization: auth, "Content-Type": "application/json" },
      body: JSON.stringify({ p_alan: alan }),
    });
    return r.ok && (await r.json()) === true;
  } catch {
    return false;
  }
}
export default {
  /** Cron Trigger (Cloudflare › Workers › sistem-yedek-worker › Triggers › Cron: "* * * * *"): günlük Worker limitlerini uygular. */
  async scheduled(olay, env, ctx) {
    ctx.waitUntil(limitleriUygula(env).catch(() => {}));
    // Süresi dolan BEKLEYEN silmeler (0183) ve 30 günlük silme talepleri (0166). Her dakika Edge Function çağırmak Supabase'in
    // Edge/Log/Egress kotalarını boşuna harcıyordu (günde 1440 çağrı); artık 10 dakikada bir (günde 144).
    if (new Date(olay?.scheduledTime ?? Date.now()).getUTCMinutes() % 10 === 0) ctx.waitUntil(otomatikHesapSilmeyiTetikle(env).catch(() => {}));
    ctx.waitUntil(supabaseKullanimTopla(env).catch((h) => console.error("Supabase kullanım toplanamadı:", h.message)));
  },

  async fetch(istek, env) {
    const cors = corsBasliklari(istek);
    if (istek.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    const url = new URL(istek.url);
    const yol = url.pathname.replace(/\/+$/, "") || "/";

    if (yol === "/saglik") {
      return json({
        ok: true,
        kaynaklar: Object.fromEntries(Object.entries(KAYNAKLAR).map(([k, b]) => [k, !!env[b]])),
        github: !!(env.GITHUB_OWNER && env.GITHUB_REPO),
        secretlar: Object.fromEntries(["CF_ACCOUNT_ID", "CF_API_TOKEN", "CF_WORKERS_TOKEN", "GITHUB_PAT", "GITHUB_OWNER", "GITHUB_REPO", "NOTLAR_DB", "ICERIK_DB", "SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_YONETIM_TOKEN"].map((ad) => [ad, !!env[ad]])),
      }, 200, cors);
    }

    if (istek.method === "GET" && yol === "/gatekeeper-limit/durum") return await gatekeeperLimitDurum(env, cors);

    if (istek.method === "POST" && yol === "/uye-temizle") {
      const servisYetkili = gizliEsitMi(istek.headers.get("X-Hesap-Silme-Anahtari"), env.HESAP_SILME_ANAHTARI);
      const k = istek.headers.get("Authorization") || "";
      if (!servisYetkili) {
        if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) return json({ error: "Worker yapılandırması eksik (SUPABASE_URL, SUPABASE_ANON_KEY)." }, 500, cors);
        if (!k.startsWith("Bearer ")) return json({ error: "Oturum gerekli." }, 401, cors);
      }
      try { return await uyeTemizle(env, k, istek, cors, servisYetkili); } catch (hata) { console.error("Yedek worker hatası:", hata);
      return json({ error: "Beklenmeyen bir hata oluştu. Lütfen tekrar deneyin." }, 500, cors); }
    }
    if (istek.method === "POST" || istek.method === "PUT") {
      if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) return json({ error: "Worker yapılandırması eksik (SUPABASE_URL, SUPABASE_ANON_KEY)." }, 500, cors);
      const k = istek.headers.get("Authorization") || "";
      if (!k.startsWith("Bearer ")) return json({ error: "Oturum gerekli." }, 401, cors);
      if (await kmEngelli(istek, env)) return json({ error: "Kilit modu açık: bu işlem şu an yalnızca Site Sahibi tarafından yapılabilir.", kilit: true }, 503, cors);
      try {
        if (istek.method === "POST" && yol === "/worker-sert") return await workerSert(env, k, istek, cors);
        if (istek.method === "POST" && yol === "/r2/sil") return await r2Sil(env, k, istek, cors);
        if (istek.method === "POST" && yol === "/kasa/temizle") return await kasaTemizle(env, k, istek, cors);
        if (istek.method === "POST" && yol === "/r2/kuyruk-isle") return await r2KuyrukIsle(env, k, cors);
        if (istek.method === "PUT" && yol === "/r2/yukle") return await r2Yukle(env, k, istek, url, cors);
        if (istek.method === "PUT" && yol === "/uye/yukle") return await uyeYukle(env, k, istek, url, cors);
      } catch (hata) { return json({ error: "Beklenmeyen hata: " + (hata?.message || hata) }, 500, cors); }
      return json({ error: "Bulunamadı." }, 404, cors);
    }
    if (istek.method !== "GET") return json({ error: "Yöntem desteklenmiyor." }, 405, cors);
    if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) {
      return json({ error: "Worker yapılandırması eksik (SUPABASE_URL, SUPABASE_ANON_KEY)." }, 500, cors);
    }
    const kimlik = istek.headers.get("Authorization") || "";
    if (!kimlik.startsWith("Bearer ")) return json({ error: "Oturum gerekli." }, 401, cors);

    try {
      if (yol === "/r2/liste") {
        const oturum = url.searchParams.get("e") || "";
        if (!UUID_DESENI.test(oturum)) return json({ error: "Geçersiz istek." }, 400, cors);
        return await r2Liste(env, kimlik, oturum, cors);
      }
      if (yol === "/r2/dosya") return await r2Dosya(env, kimlik, url, cors);
      if (yol === "/github/zip") return await githubZip(env, kimlik, url, cors);
      if (yol === "/depolama") return await depolamaTara(env, kimlik, cors);
      if (yol === "/kota") return await kotaGetir(env, kimlik, cors);
      if (yol === "/kota/analitik") return await kotaAnalitik(env, kimlik, cors);
      if (yol === "/r2/kota") return await r2Kota(env, kimlik, cors);
      if (yol === "/d1-kota") return await d1Kota(env, kimlik, cors);
      if (yol === "/supabase-kullanim") return await supabaseKullanim(env, kimlik, url, cors);
      if (yol === "/worker-limit/kullanim") return await workerLimitKullanim(env, kimlik, cors);
      if (yol === "/worker-sert/durum") return json({ yapilandirildi: !!(env.CF_ACCOUNT_ID && env.CF_WORKERS_TOKEN) }, 200, cors);
      if (yol === "/r2/gezgin") return await r2Gezgin(env, kimlik, url, cors);
      if (yol === "/r2/hayalet-tara") return await hayaletTara(env, kimlik, url, cors);
      if (yol === "/r2/boyut") return await r2Boyut(env, kimlik, url, cors);
      if (yol === "/uye/dosya") return await uyeDosya(env, kimlik, url, cors);
    } catch (hata) {
      return json({ error: "Beklenmeyen hata: " + (hata?.message || hata) }, 500, cors);
    }
    return json({ error: "Bulunamadı." }, 404, cors);
  },
};
