/**
 * akademik-kutuphane-worker — Cloudflare Worker
 * -----------------------------------------------------------------------
 * "Akademik Kütüphane" PDF'lerinin R2'deki güvenli kapısı. Okuma (Range destekli),
 * yazma/üzerine yazma (PDF açıklamalarının geri yazımı), silme ve (isteğe bağlı) çok büyük
 * dosyalar için imzalı yükleme. Hepsi Supabase JWT'si ile doğrulanır.
 *
 * R2 YOLU:  akademik-kutuphane/users/<user_id>/<dosya_adi>.pdf
 *
 * BOYUT / KOTA: bu kodda HİÇBİR dosya boyutu ya da kullanıcı kotası sınırı YOKTUR (bilinçli istek).
 * Tek fiziksel sınır Cloudflare'in kendi "istek gövdesi" üst sınırıdır (Free/Pro 100 MB, Business
 * 200 MB, Enterprise 500 MB). Bunun üstündeki dosyalar için istemci otomatik olarak
 * /yukleme-imzasi uç noktasına geçer (tarayıcı R2'ye doğrudan, bu Worker'ın verdiği süreli imzalı
 * adresle yazar; Worker yine JWT'yi doğrular). O yol için R2_* secret'ları gerekir (rehber § 4.9).
 *
 * API (hepsi Authorization: Bearer <supabase access_token>; GET /saglik hariç)
 *   GET    /pdf/<kaynak_id>                  → PDF (Range destekli; ?indir=1 → indirme başlığı)
 *   PUT    /pdf/<kaynak_id>                  → gövde = PDF baytları (sadece kaynağın sahibi)
 *                                              başlıklar: X-Dosya-Adi (URI-encoded, ilk yüklemede),
 *                                                         X-Beklenen-Rev (iyimser kilit, isteğe bağlı)
 *   DELETE /pdf/<kaynak_id>                  → R2'den siler, satırın pdf_* alanlarını temizler
 *   POST   /pdf/<kaynak_id>/onceki-surum     → son geri yazımdan önceki kopyayı geri yükler
 *   POST   /pdf/<kaynak_id>/yukleme-imzasi   → {dosya_adi} → süreli imzalı PUT adresi (büyük dosya)
 *   POST   /pdf/<kaynak_id>/yukleme-tamam    → {anahtar} → R2'yi doğrula, satırı güncelle
 *   GET    /meta?url=<https adresi>          → makale sayfasındaki citation_* / Dublin Core / OpenGraph
 *                                              meta etiketlerinden künye önerisi (tarayıcı başka sitelerin
 *                                              HTML'ini CORS yüzünden okuyamaz; bu yüzden sunucuda yapılır)
 *   GET    /saglik                           → {ok, buyuk_dosya_imzasi}
 *
 * KAYITLAR CLOUDFLARE D1'DE (ICERIK_DB): kaynaklar, notlar, klasörler, paylaşımlar, eklenti ayarları.
 *   POST /db           → {istek}  tablo okuma/yazma (beyaz listeli; kurallar aşağıdaki d1.js bölümünde)
 *   POST /rpc/<ad>     → {args}   paylaşım, açıklama eşitleme, Site Sahibi listeleri
 *   Supabase'teki eski kayıtlar ilk istekte kendiliğinden D1'e KOPYALANIR (Supabase'tekiler silinmez).
 *
 * YETKİ (kim ne yapabilir sorusunun cevabı Supabase'te: akademik_bayraklar() kullanıcının KENDİ jetonuyla sorulur):
 *   - akademik_kutuphane_yetkili()  (Yetki Ayarları matrisi; kapalıysa 403)
 *   - Satırı görebilmek: sahibi / paylaşım (ekip, herkese_acik) / owner (salt okuma)
 *   - Yazma/silme: yalnızca kaynağın sahibi. owner bile başkasının PDF'ini değiştiremez.
 *   - R2 anahtarı DB'deki pdf_r2_yolu'ndan gelir ve "akademik-kutuphane/users/<sahip uid>/" önekine
 *     BİREBİR uymalıdır (DB'de CHECK de var — iki bağımsız savunma).
 *
 * Ortam değişkenleri (Worker > Settings > Variables and Secrets):
 *   SUPABASE_URL        https://<proje-ref>.supabase.co                      (Text)
 *   SUPABASE_ANON_KEY   herkese açık anon key                                 (Text)
 *   SUPABASE_SERVICE_ROLE_KEY  service_role / secret key (üye adları, gizli üye listesi, ilk kopyalama)  (Secret)
 * D1 Binding:  ICERIK_DB → veri-api-worker ile AYNI D1 veritabanı
 *   — yalnızca büyük dosya imzası için (isteğe bağlı) —
 *   ACCOUNT_ID          Cloudflare hesap kimliği                              (Text)
 *   BUCKET_NAME         bu Worker'ın AKADEMIK_BUCKET'ına bağlı kovanın adı     (Text)
 *   R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY   R2 API token çifti               (Secret)
 * R2 Binding:  AKADEMIK_BUCKET → akademik kütüphane kovası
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

const ANAHTAR_ONEKI = "akademik-kutuphane/users/";
const UUID_DESENI = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IMZA_SURESI_SN = 3600;
const enc = new TextEncoder();

/* ----------------------------- yardımcılar ----------------------------- */

function json(govde, durum, cors, ek = {}) {
  return new Response(JSON.stringify(govde), {
    status: durum,
    headers: { ...cors, ...ek, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function dosyaAdiTemizle(ham) {
  let ad = String(ham || "");
  try { ad = decodeURIComponent(ad); } catch { /* ham haliyle devam */ }
  ad = ad.split(/[\\/]/).pop() || "";
  ad = ad.replace(/\.pdf$/i, "").normalize("NFKC");
  ad = ad.replace(/[^\p{L}\p{N}._ -]+/gu, "-").replace(/\s+/g, " ").replace(/-{2,}/g, "-");
  ad = ad.replace(/^[.\s-]+|[.\s-]+$/g, "").slice(0, 120);
  return ad || "belge";
}

function anahtarGecerliMi(anahtar, sahipId) {
  return (
    typeof anahtar === "string" &&
    anahtar.startsWith(`${ANAHTAR_ONEKI}${String(sahipId).toLowerCase()}/`) &&
    anahtar.toLowerCase().endsWith(".pdf") &&
    !anahtar.includes("..") &&
    !anahtar.includes("\\") &&
    anahtar.length <= 400
  );
}

const oncekiAnahtar = (sahipId, kaynakId) => `${ANAHTAR_ONEKI}${sahipId}/.onceki/${kaynakId}.pdf`;

/* ------------------------------ Supabase ------------------------------- */

async function kimlikDogrula(env, istek) {
  const baslik = istek.headers.get("Authorization") || "";
  if (!baslik.startsWith("Bearer ")) return null;
  try {
    const r = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
      headers: { Authorization: baslik, apikey: env.SUPABASE_ANON_KEY },
    });
    if (!r.ok) return null;
    const uid = String((await r.json()).id || "").toLowerCase();
    return UUID_DESENI.test(uid) ? { uid, baslik } : null;
  } catch {
    return null;
  }
}

const servisBasliklari = (env, kim) => ({ apikey: env.SUPABASE_ANON_KEY, Authorization: kim.baslik });

async function kutuphaneYetkiliMi(env, kim) {
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/akademik_kutuphane_yetkili`, {
    method: "POST",
    headers: { ...servisBasliklari(env, kim), "Content-Type": "application/json" },
    body: "{}",
  });
  if (!r.ok) throw new Error("rpc");
  return (await r.json()) === true;
}

/** Satır, üyenin görebildiği kurallarla D1'den okunur; görünmüyorsa null. */
async function kaynakGetir(env, v, id) {
  const l = await sorgu(env.ICERIK_DB, v, { tablo: "akademik_kaynaklar", islem: "select", secim: "id,user_id,pdf_r2_yolu,pdf_dosya_adi,pdf_boyut_bayt,pdf_rev,gorunurluk", filtreler: [["eq", "id", id]] });
  return l[0] || null;
}

async function kaynakGuncelle(env, kim, id, alanlar) {
  try {
    const l = await sorgu(env.ICERIK_DB, kim.v, { tablo: "akademik_kaynaklar", islem: "update", veri: alanlar, filtreler: [["eq", "id", id]], don: true });
    return l[0] || null;
  } catch (e) {
    console.error("kaynak güncelle", e?.message || e);
    return null;
  }
}

/* ------------------------- SigV4 (büyük dosya imzası) ------------------------- */

const rfc3986 = (s) =>
  encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

async function hmac(anahtar, veri) {
  const k = await crypto.subtle.importKey("raw", anahtar, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", k, typeof veri === "string" ? enc.encode(veri) : veri);
}
async function sha256Hex(s) {
  return hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
}

function imzaYapilandirildiMi(env) {
  return !!(env.ACCOUNT_ID && env.BUCKET_NAME && env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY);
}

async function presignPut(env, key) {
  const host = `${env.ACCOUNT_ID}.r2.cloudflarestorage.com`;
  const bolge = "auto", servis = "s3";
  const amzTarih = new Date().toISOString().replace(/[:-]|\.\d{3}/g, "");
  const gun = amzTarih.slice(0, 8);
  const kapsam = `${gun}/${bolge}/${servis}/aws4_request`;
  const sorgu = {
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${env.R2_ACCESS_KEY_ID}/${kapsam}`,
    "X-Amz-Date": amzTarih,
    "X-Amz-Expires": String(IMZA_SURESI_SN),
    "X-Amz-SignedHeaders": "host",
  };
  const kanonikSorgu = Object.keys(sorgu).sort().map((k) => `${rfc3986(k)}=${rfc3986(sorgu[k])}`).join("&");
  const yol = `/${env.BUCKET_NAME}/${key.split("/").map(rfc3986).join("/")}`;
  const kanonikIstek = ["PUT", yol, kanonikSorgu, `host:${host}\n`, "host", "UNSIGNED-PAYLOAD"].join("\n");
  const imzalanacak = ["AWS4-HMAC-SHA256", amzTarih, kapsam, await sha256Hex(kanonikIstek)].join("\n");
  let k = await hmac(enc.encode("AWS4" + env.R2_SECRET_ACCESS_KEY), gun);
  k = await hmac(k, bolge); k = await hmac(k, servis); k = await hmac(k, "aws4_request");
  return `https://${host}${yol}?${kanonikSorgu}&X-Amz-Signature=${hex(await hmac(k, imzalanacak))}`;
}


/* --------------------------- URL → künye önerisi --------------------------- */

const META_UST_SINIR_BAYT = 1024 * 1024; // yalnızca <head> gerekir; 1 MB'ta kesilir

function ozelAdresMi(host) {
  // Cloudflare Workers zaten iç ağa ulaşamaz; yine de açık bir kötüye kullanım reddi:
  return (
    /^(localhost|.*\.localhost|.*\.local|.*\.internal|.*\.lan|.*\.home\.arpa|.*\.intranet)$/i.test(host) ||
    /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(host) ||
    /^\d+(\.\d+){0,3}$/.test(host) ||   // çıplak IPv4 (herkese açık olsa da): alan adı beklenir
    /^\[?(::1|fc|fd|fe80)/i.test(host) ||
    !host.includes(".")
  );
}

async function urlKunyesi(env, istek, cors) {
  const hedef = new URL(istek.url).searchParams.get("url") || "";
  let u;
  try { u = new URL(hedef); } catch { return json({ error: "Geçersiz adres." }, 400, cors); }
  if (u.protocol !== "https:" || ozelAdresMi(u.hostname)) {
    return json({ error: "Yalnızca herkese açık https adresleri çözümlenir." }, 400, cors);
  }

  // Yönlendirmeler ELLE izlenir: her adım yeniden doğrulanır (https + herkese açık ad); en çok 4 adım. (Eskiden redirect:"follow" ara adımları denetlemiyordu.)
  let yanit;
  let adres = u;
  try {
    for (let adim = 0; ; adim++) {
      yanit = await fetch(adres.toString(), {
        redirect: "manual",
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; AkademikKutuphane/1.0)",
          Accept: "text/html,application/xhtml+xml",
        },
        cf: { cacheTtl: 300 },
      });
      if (yanit.status >= 300 && yanit.status < 400 && yanit.headers.get("Location")) {
        if (adim >= 4) return json({ error: "Çok fazla yönlendirme." }, 422, cors);
        let sonraki;
        try { sonraki = new URL(yanit.headers.get("Location"), adres); } catch { return json({ error: "Geçersiz yönlendirme." }, 422, cors); }
        if (sonraki.protocol !== "https:" || ozelAdresMi(sonraki.hostname)) return json({ error: "Yönlendirme herkese açık bir https adresine gitmiyor." }, 422, cors);
        try { yanit.body?.cancel(); } catch { /* önemsiz */ }
        adres = sonraki;
        continue;
      }
      break;
    }
  } catch {
    return json({ error: "Sayfaya ulaşılamadı." }, 502, cors);
  }
  const tur = yanit.headers.get("Content-Type") || "";
  if (!yanit.ok || !/html|xml/i.test(tur)) {
    return json({ error: `Sayfa okunamadı (HTTP ${yanit.status}) ya da HTML değil.` }, 422, cors);
  }

  // Gövdenin yalnızca başını oku (</head>'e ya da 1 MB'a kadar).
  const okuyucu = yanit.body.getReader();
  const dec = new TextDecoder() /* varsayılan: utf-8, hatalı baytlarda fırlatmaz */;
  let html = "";
  let okunan = 0;
  for (;;) {
    const { done, value } = await okuyucu.read();
    if (done) break;
    okunan += value.byteLength;
    html += dec.decode(value, { stream: true });
    if (/<\/head\s*>/i.test(html) || okunan >= META_UST_SINIR_BAYT) break;
  }
  await okuyucu.cancel().catch(() => {});

  const meta = {};
  const ekle = (ad, deger) => {
    const k = String(ad || "").trim().toLowerCase();
    const v = String(deger || "").replace(/\s+/g, " ").trim();
    if (!k || !v) return;
    (meta[k] ||= []).push(v);
  };
  let baslikMetni = "";
  await new HTMLRewriter()
    .on("meta", {
      element(e) {
        ekle(e.getAttribute("name") || e.getAttribute("property"), e.getAttribute("content"));
      },
    })
    .on("title", { text(t) { baslikMetni += t.text; } })
    .transform(new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } }))
    .text();

  const ilk = (...anahtarlar) => {
    for (const a of anahtarlar) if (meta[a]?.length) return meta[a][0];
    return "";
  };
  const hepsi = (...anahtarlar) => {
    for (const a of anahtarlar) if (meta[a]?.length) return meta[a];
    return [];
  };
  const tarih = ilk("citation_publication_date", "citation_date", "citation_online_date", "dc.date", "dc.date.issued", "article:published_time", "date");
  const yil = (/(\d{4})/.exec(tarih) || [])[1] || "";
  const sayfaBas = ilk("citation_firstpage");
  const sayfaSon = ilk("citation_lastpage");

  return json(
    {
      ok: true,
      kunye: {
        baslik: ilk("citation_title", "dc.title", "og:title", "twitter:title") || baslikMetni.replace(/\s+/g, " ").trim(),
        yazarlar: hepsi("citation_author", "dc.creator", "article:author", "author"),
        yil,
        tarih,
        dergi: ilk("citation_journal_title", "citation_conference_title", "prism.publicationname"),
        cilt: ilk("citation_volume", "prism.volume"),
        sayi: ilk("citation_issue", "prism.number"),
        sayfa: sayfaBas ? (sayfaSon ? `${sayfaBas}-${sayfaSon}` : sayfaBas) : "",
        doi: ilk("citation_doi", "dc.identifier.doi", "prism.doi", "doi"),
        isbn: ilk("citation_isbn", "books:isbn"),
        ozet: ilk("citation_abstract", "dc.description", "og:description", "description"),
        yayinevi: ilk("citation_publisher", "dc.publisher"),
        site: ilk("og:site_name"),
        pdf_url: ilk("citation_pdf_url"),
        url: adres.toString(),
      },
    },
    200,
    cors
  );
}

/* ------------------------------ Range çözümü ------------------------------ */

/** R2'nin döndürdüğü range'i (offset/length ya da suffix) [baslangic, bitis] bayt aralığına çevirir. */
function aralikHesapla(range, boyut) {
  if (!range) return null;
  let bas, uzunluk;
  if (range.suffix !== undefined) {
    uzunluk = Math.min(range.suffix, boyut);
    bas = boyut - uzunluk;
  } else {
    bas = range.offset ?? 0;
    uzunluk = range.length ?? boyut - bas;
  }
  return [bas, Math.min(boyut - 1, bas + uzunluk - 1)];
}

/* >>> d1.js (elle düzenleme: scripts/akademik-worker-birlestir.mjs) */
/*
 * Akademik Kütüphane · D1 okuma ve paylaşım kuralları (worker.js bu dosyayı içine alarak yayımlanır).
 * Postgres karşılığı: migration 0072, 0117–0120, 0156, 0158 (RLS + işlevler). Eşdeğerlik: scripts/test/akademik-d1-esdegerlik.
 *
 * `v` = istek sahibinin bayrakları (Supabase'ten sorulur, istemciden ASLA alınmaz):
 *   uid (anonimse null) · sahip is_owner() · yetkili akademik_kutuphane_yetkili() · ekip akademik_ekip_uyesi_mi()
 *   eklenti akademik_eklenti_yetkili() · demo · ikiAdim · kilit · gizli: bu kişiden gizlenmesi gereken üye kimlikleri (kendisi hariç)
 */
const SEMA_AKADEMIK = [
  `CREATE TABLE IF NOT EXISTS akademik_kaynaklar (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, baslik TEXT NOT NULL, yazarlar TEXT NOT NULL DEFAULT '[]', yayin_yili INTEGER, dergi_veya_yayinevi TEXT, doi TEXT, isbn TEXT, url TEXT, ozet TEXT, etiketler TEXT NOT NULL DEFAULT '[]', ek_alanlar TEXT NOT NULL DEFAULT '{}', tur TEXT NOT NULL DEFAULT 'makale', pdf_r2_yolu TEXT, pdf_dosya_adi TEXT, pdf_boyut_bayt INTEGER, pdf_rev INTEGER NOT NULL DEFAULT 0, pdf_guncelleme_tarihi TEXT, gorunurluk TEXT NOT NULL DEFAULT 'ozel', olusturma_tarihi TEXT NOT NULL, guncelleme_tarihi TEXT NOT NULL, aciklama_db_otorite INTEGER NOT NULL DEFAULT 0, aciklama_metni TEXT, silindi_tarihi TEXT)`,
  `CREATE INDEX IF NOT EXISTS akademik_kaynaklar_user_idx ON akademik_kaynaklar (user_id, guncelleme_tarihi DESC)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS akademik_kaynaklar_doi_idx ON akademik_kaynaklar (user_id, lower(doi)) WHERE doi IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS akademik_notlar (id TEXT PRIMARY KEY, kaynak_id TEXT NOT NULL, user_id TEXT NOT NULL, tur TEXT NOT NULL DEFAULT 'not', sayfa INTEGER, metin TEXT, yorum TEXT, renk TEXT, etiketler TEXT NOT NULL DEFAULT '[]', konum TEXT, ek_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE (kaynak_id, ek_id))`,
  `CREATE INDEX IF NOT EXISTS akademik_notlar_user_idx ON akademik_notlar (user_id)`,
  `CREATE TABLE IF NOT EXISTS akademik_koleksiyonlar (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, ust_id TEXT, ad TEXT NOT NULL, sira INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, silindi_tarihi TEXT)`,
  `CREATE INDEX IF NOT EXISTS akademik_koleksiyon_ust_idx ON akademik_koleksiyonlar (ust_id)`,
  `CREATE INDEX IF NOT EXISTS akademik_koleksiyon_user_idx ON akademik_koleksiyonlar (user_id)`,
  `CREATE TABLE IF NOT EXISTS akademik_koleksiyon_ogeleri (koleksiyon_id TEXT NOT NULL, kaynak_id TEXT NOT NULL, user_id TEXT NOT NULL, PRIMARY KEY (koleksiyon_id, kaynak_id))`,
  `CREATE INDEX IF NOT EXISTS akademik_oge_kaynak_idx ON akademik_koleksiyon_ogeleri (kaynak_id)`,
  `CREATE TABLE IF NOT EXISTS akademik_paylasimlari (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, kapsam TEXT NOT NULL DEFAULT 'kutuphane', klasor_id TEXT, erisim TEXT NOT NULL DEFAULT 'link', token TEXT NOT NULL UNIQUE, baslik TEXT NOT NULL, aciklama TEXT, pdf_okuma INTEGER NOT NULL DEFAULT 1, aktif INTEGER NOT NULL DEFAULT 1, bitis TEXT, created_at TEXT NOT NULL, ozel_dahil INTEGER NOT NULL DEFAULT 1)`,
  `CREATE TABLE IF NOT EXISTS akademik_eklenti_ayarlari (user_id TEXT PRIMARY KEY, ayar TEXT NOT NULL DEFAULT '{}', updated_at TEXT NOT NULL)`,
];

const HAYIR = { sql: "0", a: [] };
/** Gizli üye süzgeci (Postgres'teki kısıtlayıcı politika). */
const acik = (v, sutun) => ({ sql: `${sutun} NOT IN (SELECT value FROM json_each(?))`, a: [JSON.stringify([...v.gizli])] });
const ve = (...p) => ({ sql: p.map((x) => `(${x.sql})`).join(" AND "), a: p.flatMap((x) => x.a) });
const veya = (...p) => ({ sql: p.map((x) => `(${x.sql})`).join(" OR "), a: p.flatMap((x) => x.a) });
const k_ = (sql, ...a) => ({ sql, a });

/** akademik_kaynak_gorunur_mu + gizli süzgeci; `t` tablo takma adı. */
function kaynakGorunur(v, t) {
  const rls = v.sahip ? k_("1") : !v.yetkili ? HAYIR
    : veya(k_(`${t}.user_id = ?`, v.uid), k_(`${t}.gorunurluk = 'herkese_acik'`), ...(v.ekip ? [k_(`${t}.gorunurluk = 'ekip'`)] : []));
  return ve(rls, acik(v, `${t}.user_id`));
}
/** Klasörün kendisinde ya da altında görülebilen kaynak var mı? (akademik_klasor_gorunur_mu: içeride gizli süzgeci YOK) */
function klasorIciGorunur(v, t) {
  if (!v.yetkili && !v.sahip) return HAYIR;
  const g = kaynakGorunur({ ...v, gizli: new Set() }, "kk");
  return k_(`EXISTS (WITH RECURSIVE alt(id) AS (SELECT ${t}.id UNION SELECT c.id FROM akademik_koleksiyonlar c JOIN alt ON c.ust_id = alt.id)
    SELECT 1 FROM alt JOIN akademik_koleksiyon_ogeleri o ON o.koleksiyon_id = alt.id JOIN akademik_kaynaklar kk ON kk.id = o.kaynak_id WHERE ${g.sql})`, ...g.a);
}
const OKUMA = {
  akademik_kaynaklar: (v) => kaynakGorunur(v, "x"),
  akademik_notlar: (v) => ve(v.sahip ? k_("1") : v.yetkili ? k_("x.user_id = ?", v.uid) : HAYIR, acik(v, "x.user_id")),
  akademik_koleksiyonlar: (v) => ve(v.sahip ? k_("1") : v.yetkili ? veya(k_("x.user_id = ?", v.uid), klasorIciGorunur(v, "x")) : HAYIR, acik(v, "x.user_id")),
  akademik_koleksiyon_ogeleri: (v) => {
    if (v.sahip) return acik(v, "x.user_id");
    if (!v.yetkili) return HAYIR;
    const g = kaynakGorunur(v, "kk");
    return ve(veya(k_("x.user_id = ?", v.uid), k_(`EXISTS (SELECT 1 FROM akademik_kaynaklar kk WHERE kk.id = x.kaynak_id AND ${g.sql})`, ...g.a)), acik(v, "x.user_id"));
  },
  akademik_paylasimlari: (v) => (v.yetkili && v.uid ? k_("x.user_id = ?", v.uid) : HAYIR),
  akademik_eklenti_ayarlari: (v) => (v.eklenti && v.uid ? k_("x.user_id = ?", v.uid) : HAYIR),
};
/** Tablodaki, bu kişinin görebildiği satırları süzen koşul (takma ad: x). Listede olmayan tablo okunamaz. */
function okumaKosulu(v, tablo) {
  if (!Object.hasOwn(OKUMA, tablo) || !v.uid) return HAYIR;
  return OKUMA[tablo](v);
}

/* ------------------------------ paylaşım ------------------------------ */
const hepsi = async (db, q, a = []) => (await db.prepare(q).bind(...a).all()).results || [];
const bir = async (db, q, a = []) => (await db.prepare(q).bind(...a).first()) || null;
const gecerliSql = "p.aktif = 1 AND (p.bitis IS NULL OR p.bitis > ?)";

/** akademik_paylasim_kaynaklari: paylaşımın kapsadığı kaynak kimlikleri için alt sorgu. */
function paylasimKaynakSql(v, p) {
  const g = acik(v, "k.user_id"), gk = acik(v, "c.user_id"), go = acik(v, "o.user_id");
  const a = [], q = [];
  let sql = "SELECT k.id FROM akademik_kaynaklar k WHERE k.user_id = ? AND " + g.sql;
  a.push(p.user_id, ...g.a);
  if (!p.ozel_dahil) sql += " AND k.gorunurluk <> 'ozel'";
  if (p.kapsam === "klasor") {
    sql += ` AND EXISTS (SELECT 1 FROM akademik_koleksiyon_ogeleri o WHERE o.kaynak_id = k.id AND ${go.sql} AND o.koleksiyon_id IN (
      WITH RECURSIVE alt(id) AS (SELECT c.id FROM akademik_koleksiyonlar c WHERE c.id = ? AND ${gk.sql}
        UNION SELECT c.id FROM akademik_koleksiyonlar c JOIN alt ON c.ust_id = alt.id WHERE ${gk.sql}) SELECT id FROM alt))`;
    q.push(...go.a, p.klasor_id, ...gk.a, ...gk.a);
  } else if (p.kapsam === "klasorsuz") {
    sql += ` AND NOT EXISTS (SELECT 1 FROM akademik_koleksiyon_ogeleri o WHERE o.kaynak_id = k.id AND ${go.sql})`;
    q.push(...go.a);
  }
  return { sql, a: [...a, ...q] };
}
async function paylasimGecerli(db, v, token, simdi = new Date().toISOString()) {
  const p = await bir(db, `SELECT * FROM akademik_paylasimlari p WHERE p.token = ? AND ${gecerliSql}`, [String(token), simdi]);
  return !p || (p.erisim === "uyeler" && !v.uid) ? null : p;
}
async function paylasimSayisi(db, v, p) {
  const k = paylasimKaynakSql(v, p);
  return (await bir(db, `SELECT COUNT(*) AS n FROM (${k.sql})`, k.a)).n;
}
const adi = (ad) => (ad && ad.trim()) || "Üye";
const jsonCoz = (m, y) => { try { return JSON.parse(m); } catch { return y; } };
/** akademik_paylasim_getir. `adlar(uid)` → üyenin görünen adı. */
async function paylasimGetir(db, v, token, adlar) {
  const p = await paylasimGecerli(db, v, token);
  if (!p) return null;
  const k = paylasimKaynakSql(v, p);
  const kaynaklar = (await hepsi(db, `SELECT * FROM akademik_kaynaklar WHERE id IN (${k.sql}) ORDER BY baslik, id`, k.a)).map((s) => ({
    id: s.id, tur: s.tur, baslik: s.baslik, yazarlar: jsonCoz(s.yazarlar, []), yayin_yili: s.yayin_yili, dergi_veya_yayinevi: s.dergi_veya_yayinevi, doi: s.doi, isbn: s.isbn, url: s.url, ozet: s.ozet,
    etiketler: jsonCoz(s.etiketler, []), ek_alanlar: jsonCoz(s.ek_alanlar, {}), pdf_var: !!(s.pdf_r2_yolu && p.pdf_okuma), pdf_boyut_bayt: s.pdf_boyut_bayt, aciklama_metni: s.aciklama_metni,
  }));
  const gk = acik(v, "c.user_id");
  const kok = p.kapsam === "kutuphane" ? k_("c.ust_id IS NULL") : p.kapsam === "klasor" ? k_("c.id = ?", p.klasor_id) : HAYIR;
  const klasorler = (await hepsi(db, `WITH RECURSIVE agac(id, ust_id, ad) AS (
      SELECT c.id, c.ust_id, c.ad FROM akademik_koleksiyonlar c WHERE c.user_id = ? AND ${kok.sql} AND ${gk.sql}
      UNION SELECT c.id, c.ust_id, c.ad FROM akademik_koleksiyonlar c JOIN agac a ON c.ust_id = a.id WHERE ${gk.sql}
    ) SELECT * FROM agac ORDER BY ad, id`, [p.user_id, ...kok.a, ...gk.a, ...gk.a])).map((c) => ({ id: c.id, ust_id: c.id === p.klasor_id ? null : c.ust_id, ad: c.ad }));
  const go = acik(v, "o.user_id");
  const ogeler = await hepsi(db, `SELECT o.koleksiyon_id AS k, o.kaynak_id AS s FROM akademik_koleksiyon_ogeleri o WHERE o.user_id = ? AND ${go.sql}
      AND o.kaynak_id IN (${k.sql}) AND o.koleksiyon_id IN (SELECT value FROM json_each(?))`, [p.user_id, ...go.a, ...k.a, JSON.stringify(klasorler.map((c) => c.id))]);
  const sahip = v.gizli.has(p.user_id) ? null : adi(await adlar(p.user_id));
  return { baslik: p.baslik, aciklama: p.aciklama, sahip, erisim: p.erisim, pdf_okuma: !!p.pdf_okuma, kapsam: p.kapsam, kaynaklar, klasorler, ogeler };
}
/** akademik_paylasim_pdf_yolu (0158: gizli üyenin dosyası açılmaz). */
async function paylasimPdfYolu(db, v, token, kaynakId) {
  const p = await paylasimGecerli(db, v, token);
  if (!p || !p.pdf_okuma || v.gizli.has(p.user_id)) return null;
  const k = paylasimKaynakSql(v, p);
  return bir(db, `SELECT pdf_r2_yolu, pdf_dosya_adi, user_id, pdf_rev FROM akademik_kaynaklar WHERE id = ? AND pdf_r2_yolu IS NOT NULL AND id IN (${k.sql})`, [String(kaynakId), ...k.a]);
}
/** Üyelere/herkese açık, geçerli paylaşımlar (isteğe bağlı: tek üyenin). */
async function acikPaylasimlar(db, v, erisimler, uye = null) {
  if (!v.uid) return [];
  return hepsi(db, `SELECT * FROM akademik_paylasimlari p WHERE ${gecerliSql} AND p.erisim IN (SELECT value FROM json_each(?)) ${uye ? "AND p.user_id = ?" : ""} ORDER BY p.created_at DESC LIMIT 200`,
    [new Date().toISOString(), JSON.stringify(erisimler), ...(uye ? [uye] : [])]).then((l) => l.filter((p) => !v.gizli.has(p.user_id)));
}
async function acikKutuphaneler(db, v, adlar) {
  const liste = (await acikPaylasimlar(db, v, ["herkes"])).slice(0, 100);
  return Promise.all(liste.map(async (p) => ({ token: p.token, baslik: p.baslik, aciklama: p.aciklama, sahip: adi(await adlar(p.user_id)), kaynak_sayisi: await paylasimSayisi(db, v, p) })));
}
async function uyePaylasimlari(db, v, uye) {
  const liste = await acikPaylasimlar(db, v, ["herkes", "uyeler"], uye);
  return Promise.all(liste.map(async (p) => ({ token: p.token, baslik: p.baslik, aciklama: p.aciklama, kapsam: p.kapsam, erisim: p.erisim, kaynak_sayisi: await paylasimSayisi(db, v, p) })));
}
async function paylasilanUyeler(db, v, adlar) {
  if (!v.uid) return [];
  const u = new Map();
  const al = (id) => u.get(id) || u.set(id, { user_id: id, kaynak_sayisi: 0, paylasim_sayisi: 0 }).get(id);
  if (v.yetkili) {
    const g = kaynakGorunur(v, "k");
    for (const s of await hepsi(db, `SELECT k.user_id, COUNT(*) AS n FROM akademik_kaynaklar k WHERE k.user_id <> ? AND ${g.sql} GROUP BY k.user_id`, [v.uid, ...g.a])) al(s.user_id).kaynak_sayisi = s.n;
  }
  for (const p of await acikPaylasimlar(db, v, ["herkes", "uyeler"])) if (p.user_id !== v.uid) al(p.user_id).paylasim_sayisi += 1;
  return Promise.all([...u.values()].map(async (x) => ({ ...x, ad: adi(await adlar(x.user_id)) })));
}

/* ============================== genel sorgu (okuma + yazma) ============================== */
/* İstemci supabase benzeri bir istek gönderir; tablo, sütun ve işleçler burada beyaz listeyle sınırlıdır.
 * Postgres karşılığı: RLS yazma politikaları + CHECK kısıtları + tetikleyiciler. Hata kodları aynı tutulur (23505, 23514, 42501…). */

const TUR = { m: "metin", s: "sayi", b: "mantik", j: "json" };
const sutunlar = (tanim) => Object.fromEntries(tanim.split(" ").map((x) => { const [ad, t] = x.split(":"); return [ad, TUR[t || "m"]]; }));
const TABLOLAR = {
  akademik_kaynaklar: { kimlik: "id", sutun: sutunlar("id user_id baslik yazarlar:j yayin_yili:s dergi_veya_yayinevi doi isbn url ozet etiketler:j ek_alanlar:j tur pdf_r2_yolu pdf_dosya_adi pdf_boyut_bayt:s pdf_rev:s pdf_guncelleme_tarihi gorunurluk olusturma_tarihi guncelleme_tarihi aciklama_db_otorite:b aciklama_metni silindi_tarihi"),
    varsayilan: (z) => ({ id: yeniKimlik(), yazarlar: [], etiketler: [], ek_alanlar: {}, tur: "makale", pdf_rev: 0, gorunurluk: "ozel", aciklama_db_otorite: false, olusturma_tarihi: z, guncelleme_tarihi: z }), guncellendi: "guncelleme_tarihi" },
  akademik_notlar: { kimlik: "id", sutun: sutunlar("id kaynak_id user_id tur sayfa:s metin yorum renk etiketler:j konum:j ek_id created_at updated_at"),
    varsayilan: (z) => ({ id: yeniKimlik(), tur: "not", etiketler: [], created_at: z, updated_at: z }), guncellendi: "updated_at" },
  akademik_koleksiyonlar: { kimlik: "id", sutun: sutunlar("id user_id ust_id ad sira:s created_at silindi_tarihi"), varsayilan: (z) => ({ id: yeniKimlik(), sira: 0, created_at: z }) },
  akademik_koleksiyon_ogeleri: { kimlik: null, sutun: sutunlar("koleksiyon_id kaynak_id user_id"), varsayilan: () => ({}) },
  akademik_paylasimlari: { kimlik: "id", sutun: sutunlar("id user_id kapsam klasor_id erisim token baslik aciklama pdf_okuma:b aktif:b bitis created_at ozel_dahil:b"),
    varsayilan: (z) => ({ id: yeniKimlik(), kapsam: "kutuphane", erisim: "link", token: yeniToken(), baslik: "Akademik kütüphanem", pdf_okuma: true, aktif: true, ozel_dahil: true, created_at: z }) },
  akademik_eklenti_ayarlari: { kimlik: "user_id", sutun: sutunlar("user_id ayar:j updated_at"), varsayilan: (z) => ({ ayar: {}, updated_at: z }) },
};
const yeniKimlik = () => crypto.randomUUID();
const yeniToken = () => (crypto.randomUUID() + crypto.randomUUID()).replace(/-/g, "").slice(0, 40);

class Ret extends Error { constructor(mesaj, code = "23514", durum = 400) { super(mesaj); this.code = code; this.durum = durum; } }
const yetkisiz = () => new Ret("Bu işlem için yetkin yok.", "42501", 403);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const nesneMi = (d) => d !== null && typeof d === "object" && !Array.isArray(d);
const uzun = (d, n) => typeof d === "string" && [...d].length > n;

/** Tek değerin CHECK kısıtları (null → NOT NULL sütunsa ret). */
const BOS_OLAMAZ = new Set("id user_id baslik yazarlar etiketler ek_alanlar tur pdf_rev gorunurluk olusturma_tarihi guncelleme_tarihi aciklama_db_otorite kaynak_id koleksiyon_id created_at updated_at ad sira kapsam erisim token pdf_okuma aktif ozel_dahil ayar".split(" "));
const KURAL = {
  akademik_kaynaklar: {
    baslik: (d) => typeof d === "string" && d.trim().length >= 1 && !uzun(d.trim(), 1000), yazarlar: Array.isArray, etiketler: Array.isArray, ek_alanlar: nesneMi,
    yayin_yili: (d) => Number.isInteger(d) && d >= 0 && d <= 3000, dergi_veya_yayinevi: (d) => !uzun(d, 500), doi: (d) => /^10\.[0-9]{4,9}\/\S+$/.test(d),
    isbn: (d) => /^[0-9Xx-]{10,17}$/.test(d), url: (d) => !uzun(d, 2000), ozet: (d) => !uzun(d, 20000), pdf_dosya_adi: (d) => !uzun(d, 300), pdf_boyut_bayt: (d) => d >= 0,
    tur: (d) => ["makale", "kitap", "kitap_bolumu", "bildiri", "tez", "rapor", "web", "diger"].includes(d), gorunurluk: (d) => ["ozel", "ekip", "herkese_acik"].includes(d),
  },
  akademik_notlar: {
    tur: (d) => ["not", "alinti", "vurgu", "altcizgi", "ustcizgi", "cizim", "sekil", "yapiskan", "metin"].includes(d), sayfa: (d) => Number.isInteger(d) && d >= 1,
    metin: (d) => !uzun(d, 200000), yorum: (d) => !uzun(d, 200000), renk: (d) => /^#[0-9a-fA-F]{6}$/.test(d), ek_id: (d) => !uzun(d, 100), konum: nesneMi, etiketler: Array.isArray,
  },
  akademik_koleksiyonlar: { ad: (d) => typeof d === "string" && d.trim().length >= 1 && !uzun(d, 500), sira: Number.isInteger },
  akademik_paylasimlari: {
    kapsam: (d) => ["kutuphane", "klasor", "klasorsuz"].includes(d), erisim: (d) => ["uyeler", "link", "herkes"].includes(d), token: (d) => /^[0-9a-f]{40}$/.test(d),
    baslik: (d) => typeof d === "string" && d.trim().length >= 1 && !uzun(d, 500), aciklama: (d) => !uzun(d, 5000),
  },
  akademik_eklenti_ayarlari: { ayar: (d) => nesneMi(d) && new TextEncoder().encode(JSON.stringify(d)).length <= 8192 },
};
const tarihMi = (s) => /(_tarihi|_at|^bitis)$/.test(s);

/** İstemciden gelen satırı denetler; bilinmeyen sütun reddedilir. */
function denetle(tablo, ham) {
  if (!nesneMi(ham)) throw new Ret("Geçersiz kayıt.", "22023");
  const t = TABLOLAR[tablo], s = {};
  for (const [ad, d0] of Object.entries(ham)) {
    if (d0 === undefined) continue;
    if (!Object.hasOwn(t.sutun, ad)) throw new Ret(`Bilinmeyen sütun: ${ad}`, "42703");
    let d = d0;
    if (d === null) { if (BOS_OLAMAZ.has(ad)) throw new Ret(`${ad} boş olamaz.`, "23502"); s[ad] = null; continue; }
    const tur = t.sutun[ad];
    if (tur === "metin") {
      if (typeof d !== "string") throw new Ret(`Geçersiz değer: ${ad}`, "22P02");
      if (tarihMi(ad)) { const z = Date.parse(d); if (Number.isNaN(z)) throw new Ret(`Geçersiz tarih: ${ad}`, "22007"); d = new Date(z).toISOString(); }
      else if ((ad === "id" || ad.endsWith("_id")) && ad !== "ek_id") { if (!UUID.test(d)) throw new Ret(`Geçersiz kimlik: ${ad}`, "22P02"); d = d.toLowerCase(); }
    } else if (tur === "sayi") { d = Number(d); if (!Number.isFinite(d)) throw new Ret(`Geçersiz sayı: ${ad}`, "22P02"); }
    else if (tur === "mantik") { if (typeof d !== "boolean") throw new Ret(`Geçersiz değer: ${ad}`, "22P02"); }
    const k = KURAL[tablo]?.[ad];
    if (k && !k(d)) throw new Ret(`Geçersiz değer: ${ad}`);
    s[ad] = d;
  }
  return s;
}
const kodla = (tur, d) => d === undefined || d === null ? null : tur === "json" ? JSON.stringify(d) : tur === "mantik" ? (d ? 1 : 0) : d;
const coz = (tur, d) => d === null || d === undefined ? null : tur === "json" ? jsonCoz(d, null) : tur === "mantik" ? !!d : d;
const satirCoz = (tablo, r) => Object.fromEntries(Object.entries(r).map(([a, d]) => [a, coz(TABLOLAR[tablo].sutun[a], d)]));

function sutunDenetle(tablo, ad) {
  if (typeof ad !== "string" || !Object.hasOwn(TABLOLAR[tablo].sutun, ad)) throw new Ret(`Bilinmeyen sütun: ${ad}`, "42703");
  return ad;
}
function filtreSql(tablo, filtreler = []) {
  if (!Array.isArray(filtreler) || filtreler.length > 10) throw new Ret("Geçersiz süzgeç.", "22023");
  return filtreler.map(([islec, ad, d]) => {
    const t = TABLOLAR[tablo].sutun[sutunDenetle(tablo, ad)], s = `x.${ad}`;
    if (islec === "eq") return k_(`${s} = ?`, kodla(t, d));
    if (islec === "in") { if (!Array.isArray(d)) throw new Ret("Geçersiz süzgeç.", "22023"); return k_(`${s} IN (SELECT value FROM json_each(?))`, JSON.stringify(d.map((y) => kodla(t, y)))); }
    if (islec === "bos") return k_(`${s} IS NULL`);
    if (islec === "dolu") return k_(`${s} IS NOT NULL`);
    throw new Ret("Geçersiz süzgeç.", "22023");
  });
}
const secimListesi = (tablo, secim) => (!secim || secim === "*" ? "x.*" : String(secim).split(",").map((a) => `x.${sutunDenetle(tablo, a.trim())}`).join(", "));

/** Parametre sınırı (100) ve sorgu sayısı sınırı yüzünden toplu yazımlar tek JSON parametresiyle yapılır; 900 KB'ta bölünür. */
function paketle(satirlar) {
  const paketler = []; let p = [], boy = 0;
  for (const s of satirlar) {
    const n = JSON.stringify(s).length;
    if (p.length && boy + n > 900000) { paketler.push(p); p = []; boy = 0; }
    p.push(s); boy += n;
  }
  if (p.length) paketler.push(p);
  return paketler.map((x) => JSON.stringify(x));
}
function topluEkle(db, tablo, satirlar, son = "") {
  const adlar = Object.keys(TABLOLAR[tablo].sutun);
  return paketle(satirlar.map((s) => Object.fromEntries(adlar.map((a) => [a, kodla(TABLOLAR[tablo].sutun[a], s[a])]))))
    .map((p) => db.prepare(`INSERT INTO ${tablo} (${adlar.join(", ")}) SELECT ${adlar.map((a) => `json_extract(value, '$.${a}')`).join(", ")} FROM json_each(?) WHERE true ${son}`).bind(p));
}
const sqlHatasi = (e) => {
  if (e instanceof Ret) return e;
  const m = String(e?.message || e);
  if (/UNIQUE constraint/i.test(m)) return new Ret("Bu kayıt zaten var (duplicate key).", "23505", 409);
  return e;
};
const topluCalistir = async (db, ifadeler) => { if (!ifadeler.length) return; try { await db.batch(ifadeler); } catch (e) { throw sqlHatasi(e); } };

const kimlikler = async (db, q, l) => new Set((await hepsi(db, q, [JSON.stringify(l)])).map((r) => r.id));
/** Verilen kimliklerin hepsi bu kullanıcının mı? (Postgres: WITH CHECK'teki EXISTS) */
async function benimOlmali(db, v, tablo, liste, mesaj) {
  const l = [...new Set(liste.filter(Boolean))];
  if (!l.length) return;
  const q = await db.prepare(`SELECT COUNT(*) AS n FROM ${tablo} WHERE user_id = ? AND id IN (SELECT value FROM json_each(?))`).bind(v.uid, JSON.stringify(l)).first();
  if (q.n !== l.length) throw new Ret(mesaj || "Bağlı kayıt sana ait değil.", "42501", 403);
}
async function iliskiDenetle(db, v, tablo, satirlar) {
  if (tablo === "akademik_kaynaklar") {
    const onek = `akademik-kutuphane/users/${v.uid}/`;
    for (const s of satirlar) { const y = s.pdf_r2_yolu; if (y && !(y.startsWith(onek) && !y.includes("..") && y.endsWith(".pdf"))) throw new Ret("Geçersiz PDF yolu."); }
  }
  if (tablo === "akademik_notlar") await benimOlmali(db, v, "akademik_kaynaklar", satirlar.map((s) => s.kaynak_id));
  if (tablo === "akademik_koleksiyonlar") await benimOlmali(db, v, "akademik_koleksiyonlar", satirlar.map((s) => s.ust_id));
  if (tablo === "akademik_koleksiyon_ogeleri") {
    await benimOlmali(db, v, "akademik_koleksiyonlar", satirlar.map((s) => s.koleksiyon_id));
    await benimOlmali(db, v, "akademik_kaynaklar", satirlar.map((s) => s.kaynak_id));
  }
  if (tablo === "akademik_paylasimlari") {
    await benimOlmali(db, v, "akademik_koleksiyonlar", satirlar.map((s) => s.klasor_id));
    for (const s of satirlar) if ((s.kapsam === "klasor") !== !!s.klasor_id) throw new Ret("Klasör paylaşımı için klasör seçilmeli.");
  }
}
/** Klasör kendi içine / altına taşınamaz. */
async function donguDenetle(db, idler, ust) {
  if (!ust) return;
  const atalar = await kimlikler(db, `WITH RECURSIVE a(id, n) AS (SELECT value, 0 FROM json_each(?) UNION SELECT c.ust_id, a.n + 1 FROM akademik_koleksiyonlar c JOIN a ON c.id = a.id WHERE c.ust_id IS NOT NULL AND a.n < 50) SELECT id FROM a`, [ust]);
  if (idler.some((i) => atalar.has(i))) throw new Ret("Klasör kendi içine ya da alt klasörüne taşınamaz.", "P0001");
}

function yazmaKapisi(v, tablo) {
  if (!v.uid || v.demo || !v.ikiAdim) throw yetkisiz();
  if (v.kilit) throw new Ret("Kilit modu açık: bu işlem şu an yalnızca Site Sahibi tarafından yapılabilir.", "42501", 503);
  if (tablo === "akademik_eklenti_ayarlari" ? !v.eklenti : !v.yetkili) throw yetkisiz();
}

/** Zincirleme silmeler (Postgres'te ON DELETE CASCADE). `idler`: JSON metni. */
function silmeIfadeleri(db, tablo, idler) {
  const q = (sql) => db.prepare(sql).bind(idler);
  const J = "(SELECT value FROM json_each(?))";
  if (tablo === "akademik_kaynaklar") return [q(`DELETE FROM akademik_notlar WHERE kaynak_id IN ${J}`), q(`DELETE FROM akademik_koleksiyon_ogeleri WHERE kaynak_id IN ${J}`), q(`DELETE FROM akademik_kaynaklar WHERE id IN ${J}`)];
  if (tablo === "akademik_koleksiyonlar") {
    const alt = `(WITH RECURSIVE alt(id) AS (SELECT value FROM json_each(?) UNION SELECT c.id FROM akademik_koleksiyonlar c JOIN alt ON c.ust_id = alt.id) SELECT id FROM alt)`;
    return [q(`DELETE FROM akademik_koleksiyon_ogeleri WHERE koleksiyon_id IN ${alt}`), q(`DELETE FROM akademik_paylasimlari WHERE klasor_id IN ${alt}`), q(`DELETE FROM akademik_koleksiyonlar WHERE id IN ${alt}`)];
  }
  return [q(`DELETE FROM ${tablo} WHERE ${TABLOLAR[tablo].kimlik || "rowid"} IN ${J}`)];
}

/**
 * istek = { tablo, islem: "select"|"insert"|"update"|"delete"|"upsert", secim, filtreler: [[işleç, sütun, değer]], sirala: [{ sutun, artan, bosOnce }],
 *           limit, basla, veri, yoksay (upsert: çakışanı atla), don (yazılan satırları döndür) }
 * Dönüş: satır dizisi.
 */
async function sorgu(db, v, istek) {
  const { tablo, islem } = istek || {};
  if (!Object.hasOwn(TABLOLAR, tablo)) throw new Ret("Bilinmeyen tablo.", "42P01", 404);
  const t = TABLOLAR[tablo];
  const filtre = filtreSql(tablo, istek.filtreler);

  if (islem === "select") {
    if (!v.uid || v.demo || !v.ikiAdim) return [];
    const kosul = ve(okumaKosulu(v, tablo), ...filtre);
    const sirala = (istek.sirala || []).slice(0, 4).map((s) => `x.${sutunDenetle(tablo, s.sutun)} ${s.artan === false ? "DESC" : "ASC"} NULLS ${s.bosOnce ?? s.artan === false ? "FIRST" : "LAST"}`);
    const limit = Math.min(Math.max(Number.parseInt(istek.limit ?? 1000, 10) || 0, 0), 5000), basla = Math.max(Number.parseInt(istek.basla ?? 0, 10) || 0, 0);
    const satirlar = await hepsi(db, `SELECT ${secimListesi(tablo, istek.secim)} FROM ${tablo} x WHERE ${kosul.sql} ORDER BY ${[...sirala, "x.rowid"].join(", ")} LIMIT ${limit} OFFSET ${basla}`, kosul.a);
    return satirlar.map((r) => satirCoz(tablo, r));
  }

  yazmaKapisi(v, tablo);
  const simdi = new Date().toISOString();
  const donus = async (idler) => (!istek.don || !idler.length ? [] : (await hepsi(db, `SELECT ${secimListesi(tablo, istek.secim)} FROM ${tablo} x WHERE x.user_id = ? AND x.${t.kimlik} IN (SELECT value FROM json_each(?)) ORDER BY x.rowid`, [v.uid, JSON.stringify(idler)])).map((r) => satirCoz(tablo, r)));

  if (islem === "insert" || islem === "upsert") {
    const ham = Array.isArray(istek.veri) ? istek.veri : [istek.veri];
    if (ham.length > 1000) throw new Ret("Tek seferde en fazla 1000 kayıt.", "54000");
    const satirlar = ham.map((h) => {
      const s = denetle(tablo, h);
      if (s.user_id && s.user_id !== v.uid) throw yetkisiz();
      const tam = { ...t.varsayilan(simdi), ...s, user_id: v.uid };
      for (const [ad] of Object.entries(t.sutun)) if (BOS_OLAMAZ.has(ad) && (tam[ad] === undefined || tam[ad] === null)) throw new Ret(`${ad} boş olamaz.`, "23502");
      return tam;
    });
    await iliskiDenetle(db, v, tablo, satirlar);
    let son = "";
    if (islem === "upsert") {
      if (tablo === "akademik_koleksiyon_ogeleri" && istek.yoksay) son = "ON CONFLICT (koleksiyon_id, kaynak_id) DO NOTHING";
      else if (tablo === "akademik_eklenti_ayarlari") son = "ON CONFLICT (user_id) DO UPDATE SET ayar = excluded.ayar, updated_at = excluded.updated_at";
      else throw new Ret("Bu tabloda desteklenmiyor.", "0A000");
    }
    if (tablo === "akademik_koleksiyonlar") for (const s of satirlar) if (s.ust_id === s.id) throw new Ret("Klasör kendi içine taşınamaz.", "P0001");
    await topluCalistir(db, topluEkle(db, tablo, satirlar, son));
    return donus(t.kimlik ? satirlar.map((s) => s[t.kimlik]) : []);
  }

  if (islem !== "update" && islem !== "delete") throw new Ret("Geçersiz işlem.", "22023");
  if (!filtre.length) throw new Ret("Süzgeçsiz toplu işlem yapılamaz.", "21000");
  const kosul = ve(k_("x.user_id = ?", v.uid), ...filtre);
  const hedef = await hepsi(db, `SELECT x.rowid AS _sira, x.* FROM ${tablo} x WHERE ${kosul.sql}`, kosul.a);
  if (!hedef.length) return [];
  const anahtarlar = hedef.map((r) => (t.kimlik ? r[t.kimlik] : r._sira));

  if (islem === "delete") {
    const sonuc = await donus(t.kimlik ? anahtarlar : []);
    await topluCalistir(db, silmeIfadeleri(db, tablo, JSON.stringify(anahtarlar)));
    return sonuc;
  }

  const yama = denetle(tablo, istek.veri);
  for (const a of ["user_id", ...(t.kimlik ? [t.kimlik] : [])]) if (a in yama) { if (hedef.some((r) => r[a] !== yama[a])) throw new Ret("Kayıt sahibi / kimliği değiştirilemez.", "42501", 403); delete yama[a]; }
  if (t.guncellendi) yama[t.guncellendi] = simdi;
  if (!Object.keys(yama).length) return donus(anahtarlar);
  await iliskiDenetle(db, v, tablo, hedef.map((r) => ({ ...satirCoz(tablo, r), ...yama })));
  if (tablo === "akademik_koleksiyonlar" && "ust_id" in yama) await donguDenetle(db, anahtarlar, yama.ust_id);
  const adlar = Object.keys(yama);
  try {
    await db.prepare(`UPDATE ${tablo} SET ${adlar.map((a) => `${a} = ?`).join(", ")} WHERE ${t.kimlik || "rowid"} IN (SELECT value FROM json_each(?))`)
      .bind(...adlar.map((a) => kodla(t.sutun[a], yama[a])), JSON.stringify(anahtarlar)).run();
  } catch (e) { throw sqlHatasi(e); }
  return donus(t.kimlik ? anahtarlar : []);
}

/* ============================== işlevler (RPC) ============================== */
/** akademik_aciklamalari_esitle: kaynağın PDF açıklama özetini birebir eşitler. */
async function aciklamalariEsitle(db, v, kaynakId, liste) {
  yazmaKapisi(v, "akademik_notlar");
  if (!Array.isArray(liste ?? [])) throw new Ret("p_aciklamalar bir dizi olmalı.", "P0001");
  const kid = String(kaynakId).toLowerCase();
  if (!(await bir(db, "SELECT 1 AS v FROM akademik_kaynaklar WHERE id = ?", [kid]))) throw new Ret("Kaynak artık yok (does not exist).", "P0002", 404);   // bekleyen taslak silinsin
  await benimOlmali(db, v, "akademik_kaynaklar", [kid], "Kaynak sana ait değil.");
  const simdi = new Date().toISOString();
  const tek = new Map();
  for (const a of liste || []) {
    if (!a || a.ek_id === undefined || a.ek_id === null) continue;
    const s = denetle("akademik_notlar", { kaynak_id: kid, tur: a.tur, sayfa: a.sayfa === "" || a.sayfa == null ? null : Number(a.sayfa), metin: a.metin ?? null, yorum: a.yorum ?? null, renk: a.renk || null, konum: nesneMi(a.konum) ? a.konum : null, ek_id: String(a.ek_id) });
    if (tek.has(s.ek_id)) throw new Ret("Aynı açıklama iki kez gönderildi.", "21000");
    tek.set(s.ek_id, { ...TABLOLAR.akademik_notlar.varsayilan(simdi), ...s, user_id: v.uid });
  }
  await topluCalistir(db, [
    db.prepare("DELETE FROM akademik_notlar WHERE kaynak_id = ? AND user_id = ? AND ek_id IS NOT NULL AND ek_id NOT IN (SELECT value FROM json_each(?))").bind(kid, v.uid, JSON.stringify([...tek.keys()])),
    ...topluEkle(db, "akademik_notlar", [...tek.values()], "ON CONFLICT (kaynak_id, ek_id) DO UPDATE SET tur = excluded.tur, sayfa = excluded.sayfa, metin = excluded.metin, yorum = excluded.yorum, renk = excluded.renk, konum = excluded.konum, updated_at = excluded.updated_at"),
    db.prepare("UPDATE akademik_kaynaklar SET aciklama_db_otorite = 1, guncelleme_tarihi = ? WHERE id = ? AND aciklama_db_otorite = 0").bind(simdi, kid),
  ]);
  return tek.size;
}
/** akademik_aciklamalari_r2ye_islendi: açıklamalar PDF'e yazıldı; satırlar aranabilir özete çevrilip silinir. */
async function aciklamalarIslendi(db, v, kaynakId, adet) {
  yazmaKapisi(v, "akademik_notlar");
  const kid = String(kaynakId).toLowerCase();
  await benimOlmali(db, v, "akademik_kaynaklar", [kid], "Yetkisiz işlem.");
  const l = await hepsi(db, "SELECT metin, yorum FROM akademik_notlar WHERE kaynak_id = ? AND ek_id IS NOT NULL ORDER BY rowid", [kid]);
  if (l.length !== Number(adet ?? -1)) return -1;
  const metin = l.map((r) => `${r.metin || ""} ${r.yorum || ""}`.trim()).join(" ").slice(0, 20000);
  await topluCalistir(db, [
    db.prepare("DELETE FROM akademik_notlar WHERE kaynak_id = ? AND ek_id IS NOT NULL").bind(kid),
    db.prepare("UPDATE akademik_kaynaklar SET aciklama_metni = ?, aciklama_db_otorite = 0, guncelleme_tarihi = ? WHERE id = ?").bind(metin || null, new Date().toISOString(), kid),
  ]);
  return l.length;
}
/** akademik_paylasimi_kutuphaneme_ekle: paylaşılan künye + klasörler kopyalanır (PDF kopyalanmaz). */
async function kutuphaneyeEkle(db, v, token) {
  yazmaKapisi(v, "akademik_kaynaklar");
  const p = await paylasimGecerli(db, v, token);
  if (!p) throw new Ret("Paylaşım bulunamadı.", "P0001", 404);
  if (p.user_id === v.uid) throw new Ret("Bu zaten senin kütüphanen.", "P0001");
  const simdi = new Date().toISOString();
  const klasor = (ad, ust) => ({ ...TABLOLAR.akademik_koleksiyonlar.varsayilan(simdi), user_id: v.uid, ust_id: ust, ad });
  const kok = klasor([...`${p.baslik} (paylaşılan)`].slice(0, 120).join(""), null);
  const agac = p.kapsam === "klasorsuz" ? [] : await hepsi(db, `WITH RECURSIVE a(id, ust_id, ad, sev) AS (
      SELECT id, ust_id, ad, 1 FROM akademik_koleksiyonlar WHERE user_id = ? AND ${p.kapsam === "klasor" ? "id = ?" : "ust_id IS NULL"}
      UNION SELECT c.id, c.ust_id, c.ad, a.sev + 1 FROM akademik_koleksiyonlar c JOIN a ON c.ust_id = a.id WHERE a.sev < 50) SELECT * FROM a ORDER BY sev`,
    [p.user_id, ...(p.kapsam === "klasor" ? [p.klasor_id] : [])]);
  const klasorler = [kok], harita = new Map();
  for (const r of agac) {
    const y = klasor(r.ad, r.id === p.klasor_id || !r.ust_id ? kok.id : harita.get(r.ust_id) || kok.id);
    harita.set(r.id, y.id); klasorler.push(y);
  }
  const k = paylasimKaynakSql(v, p);
  const kaynaklar = await hepsi(db, `SELECT * FROM akademik_kaynaklar WHERE id IN (${k.sql})`, k.a);
  const eskiOge = await hepsi(db, "SELECT koleksiyon_id AS k, kaynak_id AS s FROM akademik_koleksiyon_ogeleri WHERE kaynak_id IN (SELECT value FROM json_each(?))", [JSON.stringify(kaynaklar.map((s) => s.id))]);
  const doiVar = new Set((await hepsi(db, "SELECT lower(doi) AS d FROM akademik_kaynaklar WHERE user_id = ? AND doi IS NOT NULL", [v.uid])).map((r) => r.d));
  const yeni = [], ogeler = []; let atlanan = 0;
  for (const s of kaynaklar) {
    if (s.doi && doiVar.has(s.doi.toLowerCase())) { atlanan++; continue; }
    if (s.doi) doiVar.add(s.doi.toLowerCase());
    const e = satirCoz("akademik_kaynaklar", s);
    const y = { ...TABLOLAR.akademik_kaynaklar.varsayilan(simdi), user_id: v.uid };
    for (const a of ["baslik", "yazarlar", "yayin_yili", "dergi_veya_yayinevi", "doi", "isbn", "url", "ozet", "etiketler", "ek_alanlar", "tur"]) y[a] = e[a];
    yeni.push(y);
    const hedefler = eskiOge.filter((o) => o.s === s.id && harita.has(o.k)).map((o) => harita.get(o.k));
    for (const h of hedefler.length ? hedefler : [kok.id]) ogeler.push({ koleksiyon_id: h, kaynak_id: y.id, user_id: v.uid });
  }
  await topluCalistir(db, [
    ...topluEkle(db, "akademik_koleksiyonlar", klasorler),
    ...topluEkle(db, "akademik_kaynaklar", yeni),
    ...topluEkle(db, "akademik_koleksiyon_ogeleri", ogeler, "ON CONFLICT (koleksiyon_id, kaynak_id) DO NOTHING"),
  ]);
  return { eklenen: yeni.length, atlanan, klasor: kok.id };
}

/* ------------------------------ Site Sahibi görünümü ------------------------------ */
/** `kisi(uid)` → { full_name, email, role } | null */
async function sahipUyeleri(db, v, kisi) {
  if (!v.sahip || !v.ikiAdim) return [];
  const g = acik(v, "k.user_id");
  const l = await hepsi(db, `SELECT k.user_id, COUNT(*) AS n, COALESCE(SUM(k.pdf_boyut_bayt), 0) AS b FROM akademik_kaynaklar k WHERE ${g.sql} GROUP BY k.user_id`, g.a);
  const s = await Promise.all(l.map(async (r) => { const p = (await kisi(r.user_id)) || {}; return { id: r.user_id, full_name: p.full_name ?? null, email: p.email ?? null, role: p.role ?? null, kaynak_sayisi: r.n, toplam_boyut: r.b }; }));
  return s.sort((a, b) => String(a.full_name || "￿").localeCompare(String(b.full_name || "￿"), "tr"));
}
async function sahipKaynaklari(db, v, uye, kisi) {
  if (!v.sahip || !v.ikiAdim) return [];
  const g = acik(v, "k.user_id"), gn = acik(v, "n.user_id");
  const l = await hepsi(db, `SELECT k.*, (SELECT COUNT(*) FROM akademik_notlar n WHERE n.kaynak_id = k.id AND ${gn.sql}) AS not_sayisi FROM akademik_kaynaklar k
    WHERE ${g.sql} AND k.silindi_tarihi IS NULL ${uye ? "AND k.user_id = ?" : ""} ORDER BY k.guncelleme_tarihi DESC LIMIT 1000`, [...gn.a, ...g.a, ...(uye ? [String(uye)] : [])]);
  return Promise.all(l.map(async ({ not_sayisi, ...r }) => { const p = (await kisi(r.user_id)) || {}; return { ...satirCoz("akademik_kaynaklar", r), full_name: p.full_name ?? null, email: p.email ?? null, role: p.role ?? null, not_sayisi }; }));
}

/* ------------------------------ sistem yedeği / geri yükleme / silme kuyruğu ------------------------------ */
const ANAHTAR = { akademik_kaynaklar: "id", akademik_notlar: "id", akademik_koleksiyonlar: "id", akademik_koleksiyon_ogeleri: "koleksiyon_id, kaynak_id", akademik_paylasimlari: "id", akademik_eklenti_ayarlari: "user_id" };
const yedekTablosu = (ad) => { if (!Object.hasOwn(ANAHTAR, ad)) throw new Ret("Bilinmeyen tablo.", "42P01", 404); return ad; };

/** Yedek için sayfalı ham okuma. Kendi satırların herkese; başkalarınınki yalnızca Site Sahibine. `uyeler`: yok = kendisi, "hepsi" ya da kimlik listesi. */
async function yedekSatirlari(db, v, ad, uyeler, ofset, adet) {
  const tablo = yedekTablosu(ad);
  if (!v.uid || !v.ikiAdim || v.demo) throw yetkisiz();
  const l = uyeler === "hepsi" ? null : Array.isArray(uyeler) ? uyeler.map((x) => String(x).toLowerCase()) : [v.uid];
  if (!v.sahip && (!l || l.some((x) => x !== v.uid))) throw new Ret("Başkasının kayıtlarını yalnızca Site Sahibi okuyabilir.", "42501", 403);
  const n = Math.min(Math.max(Number.parseInt(adet, 10) || 100, 1), 500), o = Math.max(Number.parseInt(ofset, 10) || 0, 0);
  const s = await hepsi(db, `SELECT * FROM ${tablo} ${l ? "WHERE user_id IN (SELECT value FROM json_each(?))" : ""} ORDER BY ${ANAHTAR[tablo]} LIMIT ${n} OFFSET ${o}`, l ? [JSON.stringify(l)] : []);
  return s.map((r) => satirCoz(tablo, r));
}

/**
 * mod "eksikleri": var olana dokunulmaz; "uzerine": aynı kimlikli satır güncellenir (başka üyenin satırı ASLA devralınmaz).
 * Site Sahibi olmayanın satırları kendi hesabına bağlanır. Bağlı kaydı henüz gelmemiş satır "hatalı" sayılır (istemci sonraki turda yeniden dener).
 */
async function yedekGeriYukle(db, v, ad, satirlar, mod) {
  const tablo = yedekTablosu(ad), t = TABLOLAR[tablo];
  if (!v.uid || !v.ikiAdim || v.demo) throw yetkisiz();
  if (!v.sahip) yazmaKapisi(v, tablo);
  if (!Array.isArray(satirlar) || satirlar.length > 500) throw new Ret("En fazla 500 satır.", "54000");
  const simdi = new Date().toISOString(), hatalar = [];
  let hatali = 0;
  const hata = (m) => { hatali++; if (hatalar.length < 5 && !hatalar.includes(m)) hatalar.push(m); };
  const aday = [];
  for (const ham of satirlar) {
    try {
      const temiz = Object.fromEntries(Object.entries(ham || {}).filter(([a]) => Object.hasOwn(t.sutun, a)));   // bilinmeyen sütun atlanır
      const uid = v.sahip && UUID.test(String(temiz.user_id)) ? String(temiz.user_id).toLowerCase() : v.uid;
      delete temiz.user_id;
      if (temiz.pdf_r2_yolu) {
        const y = String(temiz.pdf_r2_yolu).replace(/^akademik-kutuphane\/users\/[0-9a-f-]{36}\//i, `akademik-kutuphane/users/${uid}/`);
        temiz.pdf_r2_yolu = y.startsWith(`akademik-kutuphane/users/${uid}/`) && !y.includes("..") && y.endsWith(".pdf") ? y : null;
      }
      const s = { ...t.varsayilan(simdi), ...denetle(tablo, temiz), user_id: uid };
      for (const a of Object.keys(t.sutun)) if (BOS_OLAMAZ.has(a) && (s[a] === undefined || s[a] === null)) throw new Ret(`${a} boş olamaz.`);
      aday.push(s);
    } catch (e) { if (!(e instanceof Ret)) throw e; hata(e.message); }
  }
  // Bağlı kayıtlar aynı üyenin olmalı (veritabanında ya da aynı pakette).
  const sahipHaritasi = async (tbl, idler) => new Map(idler.length ? (await hepsi(db, `SELECT id, user_id FROM ${tbl} WHERE id IN (SELECT value FROM json_each(?))`, [JSON.stringify(idler)])).map((r) => [r.id, r.user_id]) : []);
  const klasorler = await sahipHaritasi("akademik_koleksiyonlar", aday.flatMap((s) => [s.ust_id, s.klasor_id, s.koleksiyon_id]).filter(Boolean));
  if (tablo === "akademik_koleksiyonlar") for (const s of aday) if (!klasorler.has(s.id)) klasorler.set(s.id, s.user_id);
  const kaynaklar = await sahipHaritasi("akademik_kaynaklar", aday.map((s) => s.kaynak_id).filter(Boolean));
  const gecerli = aday.filter((s) => {
    const tamam = (!s.ust_id || (klasorler.get(s.ust_id) === s.user_id && s.ust_id !== s.id)) && (!s.klasor_id || klasorler.get(s.klasor_id) === s.user_id) &&
      (!s.koleksiyon_id || klasorler.get(s.koleksiyon_id) === s.user_id) && (!s.kaynak_id || kaynaklar.get(s.kaynak_id) === s.user_id) &&
      (tablo !== "akademik_paylasimlari" || (s.kapsam === "klasor") === !!s.klasor_id);
    if (!tamam) hata("Bağlı kayıt bulunamadı.");
    return tamam;
  });
  const say = async () => (await bir(db, `SELECT COUNT(*) AS n FROM ${tablo}`)).n;
  const once = await say();
  const anahtar = ANAHTAR[tablo];
  let var_ = 0;
  if (mod === "uzerine" && t.kimlik && gecerli.length) var_ = (await bir(db, `SELECT COUNT(*) AS n FROM ${tablo} WHERE ${t.kimlik} IN (SELECT value FROM json_each(?))`, [JSON.stringify(gecerli.map((s) => s[t.kimlik]))])).n;
  const guncelle = Object.keys(t.sutun).filter((a) => !anahtar.split(", ").includes(a) && a !== "user_id").map((a) => `${a} = excluded.${a}`).join(", ");
  const son = mod === "uzerine" && t.kimlik ? `ON CONFLICT (${anahtar}) DO UPDATE SET ${guncelle} WHERE ${tablo}.user_id = excluded.user_id ON CONFLICT DO NOTHING` : "ON CONFLICT DO NOTHING";
  await topluCalistir(db, topluEkle(db, tablo, gecerli, son));
  const eklenen = (await say()) - once;
  const guncellenen = Math.min(var_, gecerli.length - eklenen);
  return { eklenen, guncellenen, atlanan: satirlar.length - hatali - eklenen - guncellenen, hatali, hatalar };
}

/** Yedekteki tekil PDF'leri ad + boyutla kayda eşler (sistem_r2_dosya_esle'nin akademik kısmı). */
async function dosyaEsle(db, v, dosyalar, tumu) {
  if (!v.uid || !v.ikiAdim || v.demo || (tumu && !v.sahip)) throw yetkisiz();
  if (!Array.isArray(dosyalar) || dosyalar.length > 200) throw new Ret("En çok 200 dosya.", "54000");
  const l = await hepsi(db, `SELECT pdf_r2_yolu AS anahtar, user_id AS sahip, baslik AS etiket, pdf_dosya_adi AS ad, pdf_boyut_bayt AS boyut FROM akademik_kaynaklar
    WHERE pdf_r2_yolu IS NOT NULL AND pdf_dosya_adi IN (SELECT value FROM json_each(?)) ${tumu ? "" : "AND user_id = ?"}`,
    [JSON.stringify(dosyalar.map((d) => String(d?.ad))), ...(tumu ? [] : [v.uid])]);
  return dosyalar.map((d) => ({ ad: d?.ad, adaylar: l.filter((x) => x.ad === d?.ad && x.boyut === Number(d?.boyut)).map((x) => ({ kaynak: "akademik", anahtar: x.anahtar, sahip: x.sahip, etiket: x.etiket })) }));
}
/* <<< d1.js */

/* ------------------------- D1 bağlantı katmanı ------------------------- */

const sbServis = (env, yol, ek = {}) =>
  fetch(`${env.SUPABASE_URL}/rest/v1/${yol}`, { ...ek, headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, ...sbYetki(env.SUPABASE_SERVICE_ROLE_KEY), "Content-Type": "application/json", ...(ek.headers || {}) } });
async function servisJson(env, yol) {
  const r = await sbServis(env, yol);
  if (!r.ok) throw new Error(`Supabase ${r.status}: ${yol.split("?")[0]}`);
  return r.json();
}

let semaHazir = new WeakSet();
/** Tabloları kurar; Supabase'teki eski kayıtlar bir kez kopyalanır. Tamamlanmadan hiçbir istek yanıtlanmaz (boş kütüphane görünmesin). */
async function hazirla(env) {
  const db = env.ICERIK_DB;
  if (semaHazir.has(db)) return;
  await db.batch([...SEMA_AKADEMIK, "CREATE TABLE IF NOT EXISTS akademik_durum (ad TEXT PRIMARY KEY, deger TEXT)"].map((q) => db.prepare(q)));
  if (!(await db.prepare("SELECT 1 AS v FROM akademik_durum WHERE ad = 'tasindi'").first())) await tasi(env);
  semaHazir.add(db);
}
/** Yinelenen çalıştırma güvenlidir: var olan satır (aynı kimlik) atlanır. */
async function tasi(env) {
  const db = env.ICERIK_DB;
  const sirala = { akademik_koleksiyon_ogeleri: "koleksiyon_id,kaynak_id", akademik_eklenti_ayarlari: "user_id" };
  const sayilar = {};
  for (const [tablo, t] of Object.entries(TABLOLAR)) {
    sayilar[tablo] = 0;
    for (let basla = 0, sayfa = 0; ; basla += 1000, sayfa++) {
      if (sayfa >= 30) throw new Error(`${tablo} beklenenden büyük`);
      const r = await sbServis(env, `${tablo}?select=*&order=${sirala[tablo] || "id"}&limit=1000&offset=${basla}`);
      if (r.status === 404 && tablo === "akademik_eklenti_ayarlari") break;      // bu özellik hiç kurulmamış
      if (!r.ok) throw new Error(`Supabase ${r.status}: ${tablo}`);
      const l = await r.json();
      const satirlar = l.map((s) => {
        const y = {};
        for (const [a, tur] of Object.entries(t.sutun)) {
          let d = s[a];
          if (d !== null && d !== undefined && tur === "metin" && /(_tarihi|_at|^bitis)$/.test(a)) d = new Date(d).toISOString();   // D1'de tarihler metin olarak karşılaştırılır
          y[a] = d === undefined ? t.varsayilan(new Date().toISOString())[a] ?? null : d;
        }
        return y;
      });
      for (const q of topluEkle(db, tablo, satirlar, "ON CONFLICT DO NOTHING")) await q.run();
      sayilar[tablo] += l.length;
      if (l.length < 1000) break;
    }
  }
  await db.prepare("INSERT OR REPLACE INTO akademik_durum (ad, deger) VALUES ('tasindi', ?)").bind(JSON.stringify({ zaman: new Date().toISOString(), sayilar })).run();
}

/** Ziyaretçi için boş bayrak; üye için Supabase'e sorulur. Gizli üyeler: kendisi hariç. */
async function izleyici(env, kim) {
  const bos = { uid: null, sahip: false, yetkili: false, ekip: false, eklenti: false, demo: false, ikiAdim: true, kilit: false };
  let b = bos;
  if (kim) {
    const r = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/akademik_bayraklar`, { method: "POST", headers: { ...servisBasliklari(env, kim), "Content-Type": "application/json" }, body: "{}" });
    if (r.status === 403) b = { ...bos, uid: kim.uid, ikiAdim: false };         // 2FA kodu henüz girilmemiş
    else if (!r.ok) throw new Ret("Yetki doğrulanamadı.", "XX000", 502);
    else b = { ...bos, ...(await r.json()), uid: kim.uid };
  }
  const gizli = b.gor ? [] : (await servisJson(env, "gizli_uyeler?select=user_id")).map((x) => x.user_id).filter((x) => x !== b.uid);
  return { ...b, gizli: new Set(gizli) };
}
/** Üye adı/e-postası/rolü (istek boyunca önbellekli). */
function kisiOkuyucu(env) {
  let hepsiSozu = null;
  return async (uid) => {
    hepsiSozu ||= (async () => {
      const idler = (await env.ICERIK_DB.prepare("SELECT user_id FROM akademik_kaynaklar UNION SELECT user_id FROM akademik_paylasimlari").all()).results.map((x) => x.user_id);
      const m = new Map();
      for (let i = 0; i < idler.length; i += 200) {
        for (const p of await servisJson(env, `profiles?select=id,full_name,email,role&id=in.(${idler.slice(i, i + 200).join(",")})`)) m.set(p.id, p);
      }
      return m;
    })();
    return (await hepsiSozu).get(uid) || null;
  };
}

const ZIYARETCI_ISLEVLERI = new Set(["akademik_paylasim_getir"]);
async function akademikIslev(env, v, ad, a) {
  const db = env.ICERIK_DB, kisi = kisiOkuyucu(env), adlar = async (u) => (await kisi(u))?.full_name;
  // 2FA tamamlanmamış ya da demo hesap: kendi üyelik verisine erişemez (Supabase'teki kısıtlayıcı politikalar).
  if (ad !== "akademik_paylasim_getir" && (!v.ikiAdim || v.demo)) throw new Ret("Bu işlem için yetkin yok.", "42501", 403);
  switch (ad) {
    case "yedek_satirlar": return yedekSatirlari(db, v, String(a.p_tablo), a.p_uyeler, a.p_ofset, a.p_adet);
    case "yedek_geri_yukle": return yedekGeriYukle(db, v, String(a.p_tablo), a.p_satirlar, a.p_mod);
    case "akademik_dosya_esle": return dosyaEsle(db, v, a.p_dosyalar, a.p_tumu === true);
    case "akademik_paylasim_getir": return paylasimGetir(db, v, String(a.p_token || ""), adlar);
    case "akademik_paylasimi_kutuphaneme_ekle": return kutuphaneyeEkle(db, v, String(a.p_token || ""));
    case "akademik_aciklamalari_esitle": return aciklamalariEsitle(db, v, a.p_kaynak_id, a.p_aciklamalar);
    case "akademik_aciklamalari_r2ye_islendi": return aciklamalarIslendi(db, v, a.p_kaynak_id, a.p_adet);
    case "akademik_uye_paylasimlari": return uyePaylasimlari(db, v, String(a.p_uye || ""));
    case "akademik_paylasilan_uyeler": return paylasilanUyeler(db, v, adlar);
    case "akademik_acik_kutuphaneler": return acikKutuphaneler(db, v, adlar);
    case "owner_akademik_uyeleri_getir": return sahipUyeleri(db, v, kisi);
    case "owner_akademik_kaynaklari_getir": return sahipKaynaklari(db, v, a.p_user_id, kisi);
    default: throw new Ret("Bilinmeyen işlev.", "42883", 404);
  }
}

async function veriUcu(env, istek, cors) {
  const yol = new URL(istek.url).pathname;
  if (istek.method !== "POST") return json({ error: "Desteklenmeyen yöntem." }, 405, cors);
  const ad = yol.startsWith("/rpc/") ? yol.slice(5) : null;
  const kim = await kimlikDogrula(env, istek);
  if (!kim && !ZIYARETCI_ISLEVLERI.has(ad)) return json({ error: "Giriş gerekli ya da oturum doğrulanamadı.", code: "PGRST301" }, 401, cors);
  if (Number(istek.headers.get("Content-Length") || 0) > 8 * 1024 * 1024) return json({ error: "İstek çok büyük.", code: "54000" }, 413, cors);
  let g;
  try { g = await istek.json(); } catch { return json({ error: "Geçersiz istek.", code: "22023" }, 400, cors); }
  try {
    await hazirla(env);
    const v = await izleyici(env, kim);
    const data = ad ? await akademikIslev(env, v, ad, g?.args || {}) : await sorgu(env.ICERIK_DB, v, g?.istek);
    return json({ data: data ?? null }, 200, cors);
  } catch (e) {
    if (e instanceof Ret) return json({ error: e.message, code: e.code }, e.durum, cors);
    console.error("akademik veri", e?.message || e);
    return json({ error: "Kütüphane verisine ulaşılamadı. Lütfen tekrar dene.", code: "XX000" }, 502, cors);
  }
}

/* ------------------------------ işleyiciler ------------------------------- */

async function pdfOku(env, istek, kim, kaynak, cors) {
  if (!kaynak.pdf_r2_yolu || !anahtarGecerliMi(kaynak.pdf_r2_yolu, kaynak.user_id)) {
    return json({ error: "Bu kaynağın PDF'i yok." }, 404, cors);
  }
  const url = new URL(istek.url);
  const aralikIstendi = istek.headers.has("Range");
  const nesne = await env.AKADEMIK_BUCKET.get(kaynak.pdf_r2_yolu, aralikIstendi ? { range: istek.headers } : undefined);
  if (!nesne) return json({ error: "PDF R2'de bulunamadı." }, 404, cors);

  const indir = url.searchParams.get("indir") === "1";
  const ad = `${dosyaAdiTemizle(kaynak.pdf_dosya_adi || kaynak.pdf_r2_yolu.split("/").pop())}.pdf`;
  const basliklar = {
    ...cors,
    "Content-Type": "application/pdf",
    "Accept-Ranges": "bytes",
    ETag: nesne.httpEtag,
    "Cache-Control": "private, no-cache",
    "X-Content-Type-Options": "nosniff",
    "X-Pdf-Rev": String(kaynak.pdf_rev ?? 0),
    "Content-Disposition": `${indir ? "attachment" : "inline"}; filename*=UTF-8''${rfc3986(ad)}`,
  };

  const aralik = aralikIstendi ? aralikHesapla(nesne.range, nesne.size) : null;
  if (aralik) {
    basliklar["Content-Range"] = `bytes ${aralik[0]}-${aralik[1]}/${nesne.size}`;
    basliklar["Content-Length"] = String(aralik[1] - aralik[0] + 1);
    return new Response(nesne.body, { status: 206, headers: basliklar });
  }
  basliklar["Content-Length"] = String(nesne.size);
  return new Response(nesne.body, { status: 200, headers: basliklar });
}

/** İlk yüklemede yeni anahtar üretir; mevcutsa onu korur (üzerine yazma). */
async function anahtarBelirle(env, kaynak, kim, dosyaAdiHam) {
  if (kaynak.pdf_r2_yolu && anahtarGecerliMi(kaynak.pdf_r2_yolu, kim.uid)) return kaynak.pdf_r2_yolu;
  const taban = `${ANAHTAR_ONEKI}${kim.uid}/${dosyaAdiTemizle(dosyaAdiHam)}`;
  let anahtar = `${taban}.pdf`;
  if (await env.AKADEMIK_BUCKET.head(anahtar)) anahtar = `${taban}-${kaynak.id.slice(0, 8)}.pdf`;
  return anahtar;
}

async function pdfYaz(env, istek, kim, kaynak, cors) {
  const beklenen = istek.headers.get("X-Beklenen-Rev");
  if (beklenen !== null && Number(beklenen) !== Number(kaynak.pdf_rev ?? 0)) {
    return json(
      { error: "PDF başka bir sekmede/cihazda güncellenmiş. Sayfayı yenileyip tekrar dene.", rev: kaynak.pdf_rev },
      409,
      cors
    );
  }

  const uzunluk = parseInt(istek.headers.get("Content-Length") || "0", 10);
  if (!istek.body || !uzunluk || uzunluk < 8) return json({ error: "Boş ya da geçersiz gövde." }, 400, cors);

  // PDF imzası: "%PDF-" ilk 1024 baytın içinde olmalı (PDF belirtimi). Ön tampon akışa geri verilir.
  const okuyucu = istek.body.getReader();
  const onTampon = [];
  let toplam = 0;
  let baslikOk = false;
  while (toplam < 1024) {
    const { done, value } = await okuyucu.read();
    if (done) break;
    onTampon.push(value);
    toplam += value.byteLength;
    const bakilan = new Uint8Array(await new Blob(onTampon).arrayBuffer()).subarray(0, 1024);
    if (new TextDecoder("latin1").decode(bakilan).includes("%PDF-")) { baslikOk = true; break; }
  }
  if (!baslikOk) {
    await okuyucu.cancel().catch(() => {});
    return json({ error: "Bu dosya geçerli bir PDF değil." }, 415, cors);
  }

  const anahtar = await anahtarBelirle(env, kaynak, kim, istek.headers.get("X-Dosya-Adi"));
  const yeniMi = anahtar !== kaynak.pdf_r2_yolu;

  // Üzerine yazmadan önce bir önceki sürümü sakla (en iyi gayret; başarısız olursa kayıt engellenmez).
  if (!yeniMi) {
    try {
      const eski = await env.AKADEMIK_BUCKET.get(anahtar);
      if (eski) {
        await env.AKADEMIK_BUCKET.put(oncekiAnahtar(kim.uid, kaynak.id), eski.body, {
          httpMetadata: { contentType: "application/pdf" },
        });
      }
    } catch (_e) { /* yedek alınamadı; devam */ }
  }

  const { readable, writable } = new FixedLengthStream(uzunluk);
  const yazici = writable.getWriter();
  const koyma = env.AKADEMIK_BUCKET.put(anahtar, readable, { httpMetadata: { contentType: "application/pdf" } });
  const pompa = (async () => {
    try {
      for (const parca of onTampon) await yazici.write(parca);
      for (;;) {
        const { done, value } = await okuyucu.read();
        if (done) break;
        await yazici.write(value);
      }
      await yazici.close();
    } catch (hata) {
      await yazici.abort(hata).catch(() => {});
      throw hata;
    }
  })();
  const [nesne] = await Promise.all([koyma, pompa]);

  const adHam = istek.headers.get("X-Dosya-Adi");
  const guncel = await kaynakGuncelle(env, kim, kaynak.id, {
    pdf_r2_yolu: anahtar,
    ...(yeniMi || adHam ? { pdf_dosya_adi: `${dosyaAdiTemizle(adHam || kaynak.pdf_dosya_adi)}.pdf` } : {}),
    pdf_boyut_bayt: nesne.size,
    pdf_rev: Number(kaynak.pdf_rev ?? 0) + 1,
    pdf_guncelleme_tarihi: new Date().toISOString(),
  });
  if (!guncel) {
    return json({ error: "PDF R2'ye yazıldı ama kayıt güncellenemedi. Tekrar kaydetmeyi dene." }, 502, cors);
  }
  return json({ ok: true, boyut: nesne.size, rev: guncel.pdf_rev, yol: anahtar }, 200, cors);
}

async function pdfSil(env, kim, kaynak, cors) {
  if (kaynak.pdf_r2_yolu && anahtarGecerliMi(kaynak.pdf_r2_yolu, kim.uid)) {
    await env.AKADEMIK_BUCKET.delete(kaynak.pdf_r2_yolu);
  }
  await env.AKADEMIK_BUCKET.delete(oncekiAnahtar(kim.uid, kaynak.id)).catch(() => {});
  const guncel = await kaynakGuncelle(env, kim, kaynak.id, {
    pdf_r2_yolu: null,
    pdf_dosya_adi: null,
    pdf_boyut_bayt: null,
    pdf_guncelleme_tarihi: null,
    pdf_rev: Number(kaynak.pdf_rev ?? 0) + 1,
  });
  if (!guncel) return json({ error: "PDF silindi ama kayıt güncellenemedi." }, 502, cors);
  return json({ ok: true }, 200, cors);
}

async function oncekiSurumuGeriYukle(env, kim, kaynak, cors) {
  if (!kaynak.pdf_r2_yolu || !anahtarGecerliMi(kaynak.pdf_r2_yolu, kim.uid)) {
    return json({ error: "Bu kaynağın PDF'i yok." }, 404, cors);
  }
  const onceki = await env.AKADEMIK_BUCKET.get(oncekiAnahtar(kim.uid, kaynak.id));
  if (!onceki) return json({ error: "Geri yüklenecek önceki sürüm yok." }, 404, cors);
  const boyut = onceki.size;
  await env.AKADEMIK_BUCKET.put(kaynak.pdf_r2_yolu, onceki.body, { httpMetadata: { contentType: "application/pdf" } });
  const guncel = await kaynakGuncelle(env, kim, kaynak.id, {
    pdf_boyut_bayt: boyut,
    pdf_rev: Number(kaynak.pdf_rev ?? 0) + 1,
    pdf_guncelleme_tarihi: new Date().toISOString(),
  });
  if (!guncel) return json({ error: "Geri yüklendi ama kayıt güncellenemedi." }, 502, cors);
  return json({ ok: true, boyut, rev: guncel.pdf_rev }, 200, cors);
}

async function yuklemeImzasi(env, istek, kim, kaynak, cors) {
  if (!imzaYapilandirildiMi(env)) {
    return json({ error: "Çok büyük dosya imzası bu Worker'da yapılandırılmamış (ACCOUNT_ID, BUCKET_NAME, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY)." }, 501, cors);
  }
  let g = {};
  try { g = await istek.json(); } catch { /* boş */ }
  const anahtar = await anahtarBelirle(env, kaynak, kim, g.dosya_adi);
  const url = await presignPut(env, anahtar);
  return json({ ok: true, url, anahtar, rev: kaynak.pdf_rev ?? 0, sure_sn: IMZA_SURESI_SN }, 200, cors);
}

async function yuklemeTamam(env, istek, kim, kaynak, cors) {
  let g = {};
  try { g = await istek.json(); } catch { /* boş */ }
  if (!anahtarGecerliMi(g.anahtar, kim.uid)) return json({ error: "Geçersiz anahtar." }, 400, cors);
  const nesne = await env.AKADEMIK_BUCKET.head(g.anahtar);
  if (!nesne || !nesne.size) return json({ error: "R2'de yüklenmiş dosya bulunamadı." }, 404, cors);

  // İlk 1 KB'ta %PDF- doğrulaması (imzalı yüklemede gövdeyi Worker görmediği için burada yapılır).
  const bas = await env.AKADEMIK_BUCKET.get(g.anahtar, { range: { offset: 0, length: Math.min(1024, nesne.size) } });
  const metin = bas ? new TextDecoder("latin1").decode(await bas.arrayBuffer()) : "";
  if (!metin.includes("%PDF-")) {
    await env.AKADEMIK_BUCKET.delete(g.anahtar);
    return json({ error: "Yüklenen dosya geçerli bir PDF değil; silindi." }, 415, cors);
  }

  const yeniMi = g.anahtar !== kaynak.pdf_r2_yolu;
  const guncel = await kaynakGuncelle(env, kim, kaynak.id, {
    pdf_r2_yolu: g.anahtar,
    ...(yeniMi || g.dosya_adi ? { pdf_dosya_adi: `${dosyaAdiTemizle(g.dosya_adi || g.anahtar.split("/").pop())}.pdf` } : {}),
    pdf_boyut_bayt: nesne.size,
    pdf_rev: Number(kaynak.pdf_rev ?? 0) + 1,
    pdf_guncelleme_tarihi: new Date().toISOString(),
  });
  if (!guncel) return json({ error: "Kayıt güncellenemedi." }, 502, cors);
  return json({ ok: true, boyut: nesne.size, rev: guncel.pdf_rev, yol: g.anahtar }, 200, cors);
}

/* --------------------------------- giriş --------------------------------- */

const ASIL_ISLEYICI = {
  async fetch(istek, env) {
    const origin = istek.headers.get("Origin") || "";
    const izinli = IZINLI_ORIGINLER.includes(origin);
    const cors = {
      "Access-Control-Allow-Origin": izinli ? origin : IZINLI_ORIGINLER[0],
      "Access-Control-Allow-Methods": "GET, PUT, POST, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization, Range, X-Dosya-Adi, X-Beklenen-Rev",
      "Access-Control-Expose-Headers": "Content-Length, Content-Range, Accept-Ranges, ETag, X-Pdf-Rev, Content-Disposition",
      "Access-Control-Max-Age": "86400",
      Vary: "Origin",
    };

    if (istek.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    const url = new URL(istek.url);
    // /saglik gizli bilgi içermez; tarayıcı adres çubuğundan ya da Cloudflare'in test aracından (Origin başlığı olmadan) açılabilsin.
    if (istek.method === "GET" && url.pathname === "/saglik") {
      return json({ ok: true, buyuk_dosya_imzasi: imzaYapilandirildiMi(env) }, 200, cors);
    }
    if (!izinli) return json({ error: "Erişim reddedildi: yetkisiz Origin." }, 403, cors);

    if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY || !env.AKADEMIK_BUCKET || !env.ICERIK_DB || !env.SUPABASE_SERVICE_ROLE_KEY) {
      return json({ error: "Worker yapılandırması eksik (SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, AKADEMIK_BUCKET, ICERIK_DB)." }, 500, cors);
    }

    if (url.pathname === "/db" || url.pathname.startsWith("/rpc/")) return veriUcu(env, istek, cors);

    if (url.pathname === "/meta") {
      if (istek.method !== "GET") return json({ error: "Desteklenmeyen yöntem." }, 405, cors);
      const kimMeta = await kimlikDogrula(env, istek);
      if (!kimMeta) return json({ error: "Giriş gerekli ya da oturum doğrulanamadı." }, 401, cors);
      try {
        if (!(await kutuphaneYetkiliMi(env, kimMeta))) {
          return json({ error: "Akademik Kütüphane hesabın için kapalı ya da yetkin yok." }, 403, cors);
        }
      } catch {
        return json({ error: "Yetki doğrulanamadı." }, 502, cors);
      }
      return urlKunyesi(env, istek, cors);
    }

    // PAYLAŞILAN KÜTÜPHANE: /paylasim/pdf/<kaynak-id>?t=<paylasim-tokeni> — giriş gerekmez ('uyeler' paylaşımında Authorization başlığı gerekir).
    // İzin tamamen veritabanındaki akademik_paylasim_pdf_yolu() işlevinde karara bağlanır (token geçerli + PDF okuma açık + kaynak kapsamda).
    const paylasimEsl = /^\/paylasim\/pdf\/([0-9a-f-]{36})$/i.exec(url.pathname);
    if (paylasimEsl) {
      if (istek.method !== "GET") return json({ error: "Desteklenmeyen yöntem." }, 405, cors);
      const token = url.searchParams.get("t") || "";
      if (!UUID_DESENI.test(paylasimEsl[1]) || !/^[0-9a-f]{40}$/.test(token)) return json({ error: "Bulunamadı." }, 404, cors);
      let satir = null;
      try {
        await hazirla(env);
        const uye = istek.headers.get("Authorization") ? await kimlikDogrula(env, istek) : null;
        satir = await paylasimPdfYolu(env.ICERIK_DB, await izleyici(env, uye), token, paylasimEsl[1].toLowerCase());
      } catch { return json({ error: "Yetki doğrulanamadı." }, 502, cors); }
      if (!satir) return json({ error: "Bu paylaşımda bu PDF'e erişim yok." }, 404, cors);
      try { return await pdfOku(env, istek, null, { ...satir, id: paylasimEsl[1].toLowerCase() }, cors); }
      catch (hata) { return json({ error: "Depolama hatası: " + (hata?.message || "bilinmiyor") }, 500, cors); }
    }

    const eslesme = /^\/pdf\/([0-9a-f-]{36})(?:\/(onceki-surum|yukleme-imzasi|yukleme-tamam))?$/i.exec(url.pathname);
    if (!eslesme || !UUID_DESENI.test(eslesme[1])) return json({ error: "Bulunamadı." }, 404, cors);
    const kaynakId = eslesme[1].toLowerCase();
    const eylem = eslesme[2] || null;

    const izinliYontemler = eylem ? ["POST"] : ["GET", "PUT", "DELETE"];
    if (!izinliYontemler.includes(istek.method)) return json({ error: "Desteklenmeyen yöntem." }, 405, cors);

    const kim = await kimlikDogrula(env, istek);
    if (!kim) return json({ error: "Giriş gerekli ya da oturum doğrulanamadı." }, 401, cors);

    let kaynak;
    try {
      await hazirla(env);
      kim.v = await izleyici(env, kim);
      if (!kim.v.yetkili || !kim.v.ikiAdim || kim.v.demo) {
        return json({ error: "Akademik Kütüphane hesabın için kapalı ya da yetkin yok." }, 403, cors);
      }
      kaynak = await kaynakGetir(env, kim.v, kaynakId);
    } catch {
      return json({ error: "Kaynak okunamadı." }, 502, cors);
    }
    // Görünmüyorsa 404 (varlığı bile sızdırılmaz).
    if (!kaynak) return json({ error: "Kaynak bulunamadı." }, 404, cors);

    try {
      if (istek.method === "GET") return await pdfOku(env, istek, kim, kaynak, cors);

      // Buradan sonrası yazma işlemi: yalnızca sahibi.
      if (String(kaynak.user_id).toLowerCase() !== kim.uid) {
        return json({ error: "Bu kaynağı yalnızca sahibi değiştirebilir." }, 403, cors);
      }
      if (eylem === "onceki-surum") return await oncekiSurumuGeriYukle(env, kim, kaynak, cors);
      if (eylem === "yukleme-imzasi") return await yuklemeImzasi(env, istek, kim, kaynak, cors);
      if (eylem === "yukleme-tamam") return await yuklemeTamam(env, istek, kim, kaynak, cors);
      if (istek.method === "PUT") return await pdfYaz(env, istek, kim, kaynak, cors);
      if (istek.method === "DELETE") return await pdfSil(env, kim, kaynak, cors);
      return json({ error: "Desteklenmeyen yöntem." }, 405, cors);
    } catch (hata) {
      return json({ error: "Depolama hatası: " + (hata?.message || "bilinmiyor") }, 500, cors);
    }
  },
};

/* ============================================================================
 * KOTA KORUMASI (migration 0088 · public.worker_anahtarlari) — Site Sahibi/yetkili yönetici bu servisi panelden
 * (Yedekleme & Verilerim › Worker anahtarları) KAPATTIYSA istek, asıl kod çalışmadan 503 ile reddedilir.
 * Durum Worker örneğinde 30 sn bellekte tutulur (en çok 30 sn'de bir 1 Supabase isteği). Okunamazsa servis AÇIK kabul
 * edilir (fail-open): bu koruma kendi başına bir kesinti sebebi olmamalı. Değerler herkese açıktır (Publishable/anon anahtar gizli değildir).
 * DÜRÜST NOT: reddedilen istek de Cloudflare'de 1 istek sayılır; kazanç CPU/alt-istektir. İstekleri kaynağında kesen
 * katman istemci kapısıdır (assets/js/core/worker-kapi.js); workers.dev'i tamamen kapatmak isteğe bağlı "sert kapatma"dır.
 * ========================================================================== */
const WK_AD = "akademik-kutuphane-worker";
const WK_SB_URL = "https://eahvcirspmvntffzphye.supabase.co";
const WK_SB_ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImVhaHZjaXJzcG12bnRmZnpwaHllIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODYxOTgxODMsImV4cCI6MjEwMTc3NDE4M30._f-GKSsffxFo66w3g0NJfmOWEhlsjU4Y6mlcTlcPJ2E";
const WK_TTL_MS = 30000;
let wkDurum = { t: 0, kapali: false };
async function wkKapaliMi(env) {
  if (Date.now() - wkDurum.t < WK_TTL_MS) return wkDurum.kapali;
  try {
    const kontrol = new AbortController();
    const zamanAsimi = setTimeout(() => kontrol.abort(), 1500);
    const r = await fetch(`${WK_SB_URL}/rest/v1/worker_anahtarlari?ad=eq.${WK_AD}&select=acik`, {
      headers: { apikey: env?.SUPABASE_ANON_KEY || WK_SB_ANON, ...sbYetki(env?.SUPABASE_ANON_KEY || WK_SB_ANON) },
      signal: kontrol.signal,
    });
    clearTimeout(zamanAsimi);
    if (r.ok) {
      const satirlar = await r.json();
      wkDurum = { t: Date.now(), kapali: Array.isArray(satirlar) && satirlar.length === 1 && satirlar[0].acik === false };
    } else {
      wkDurum = { t: Date.now() - WK_TTL_MS + 5000, kapali: wkDurum.kapali }; // hata: bilinen son durumla 5 sn daha dayan
    }
  } catch {
    wkDurum = { t: Date.now() - WK_TTL_MS + 5000, kapali: wkDurum.kapali };
  }
  return wkDurum.kapali;
}
const WK_IZINLI_ORIGIN = /^(https:\/\/(abdullah-eymen-asru\.(github\.io|pages\.dev))|http:\/\/localhost(:\d+)?)$/;
// GÜVENLİK: IP başına hız sınırı (en iyi çaba). Aynı IP'den dakikada WK_HIZ_LIMIT'ten
// fazla istek gelirse 429 döner; bot ve kota tüketme saldırılarının ilk savunması.
// Bellek içi tutulur (her Worker örneği için ayrı) — kalıcı/küresel sınır için
// Cloudflare "Rate Limiting Rules" kuralını panelden ayrıca açman önerilir.
const WK_HIZ_LIMIT = 900;   // içe aktarmada her not ayrı istek
const WK_HIZ_PENCERE_MS = 60000;
const wkHizKayit = new Map();
function wkHizAsildiMi(istek) {
  if (istek.method === "OPTIONS") return false;
  const ip = istek.headers.get("CF-Connecting-IP") || "bilinmiyor";
  const simdi = Date.now();
  if (wkHizKayit.size > 5000) {
    for (const [k, v] of wkHizKayit) if (simdi - v.t > WK_HIZ_PENCERE_MS) wkHizKayit.delete(k);
    if (wkHizKayit.size > 5000) wkHizKayit.clear();
  }
  const k = wkHizKayit.get(ip);
  if (!k || simdi - k.t > WK_HIZ_PENCERE_MS) { wkHizKayit.set(ip, { t: simdi, n: 1 }); return false; }
  k.n += 1;
  return k.n > WK_HIZ_LIMIT;
}
const kmYol = (istek) => new URL(istek.url).pathname.replace(/\/+$/, "");
async function kmAlan(istek) {
  const yol = kmYol(istek);
  if (yol === "/db" || yol.startsWith("/rpc/")) return null;          // okuma da POST: yazma kilidi d1.js › yazmaKapisi'nda
  return ["GET", "HEAD", "OPTIONS"].includes(istek.method) ? null : "kutuphane";
}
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
  async fetch(istek, env, ctx) {
    if (wkHizAsildiMi(istek)) {
      const origin = istek.headers.get("Origin") || "";
      return new Response(JSON.stringify({ error: "Çok fazla istek gönderdin. Bir dakika bekleyip tekrar dene." }), {
        status: 429,
        headers: {
          "Content-Type": "application/json",
          "Retry-After": "60",
          "Cache-Control": "no-store",
          ...(WK_IZINLI_ORIGIN.test(origin) ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" } : {}),
        },
      });
    }
    if (istek.method !== "OPTIONS" && (await wkKapaliMi(env))) {
      const origin = istek.headers.get("Origin") || "";
      return new Response(JSON.stringify({ error: "Bu servis geçici olarak kapatıldı.", kapali: true }), {
        status: 503,
        headers: {
          "Content-Type": "application/json",
          "Retry-After": "300",
          "Cache-Control": "no-store",
          ...(WK_IZINLI_ORIGIN.test(origin) ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" } : {}),
        },
      });
    }
    if (await kmEngelli(istek, env)) {
      const o = istek.headers.get("Origin") || "";
      return new Response(JSON.stringify({ error: "Kilit modu açık: bu işlem şu an yalnızca Site Sahibi tarafından yapılabilir.", message: "Kilit modu açık: bu işlem şu an yalnızca Site Sahibi tarafından yapılabilir.", code: "42501", kilit: true }), {
        status: 503,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...(/^(https:\/\/abdullah-eymen-asru\.(github\.io|pages\.dev)|http:\/\/localhost(:\d+)?)$/.test(o) ? { "Access-Control-Allow-Origin": o, Vary: "Origin" } : {}) },
      });
    }
    return ASIL_ISLEYICI.fetch(istek, env, ctx);
  },
};
