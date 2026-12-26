/*
 * assets/js/sistem-yedek/depolama.js — Depolama Durumu kartları (Supabase DB + Cloudflare R2) + TÜM tablolar.
 * Veri: sistem_depolama_durumu() (toplamlar; yetkili herkes) ve sistem_depolama_tablolari() (tüm tablolar; YALNIZCA owner).
 * Owner ayrıca Worker'dan R2'yi GERÇEKTEN tarayabilir (DB'de izi olmayan artık dosyalar dahil). %80 → uyarı, %90 → kritik.
 * innerHTML YOK, inline stil YOK (CSP): çubuklar <progress> ile çizilir.
 * -----------------------------------------------------------------------
 */
import { workerAnahtarKarti } from "./worker-anahtarlari.js";
import { gundemAyarKarti } from "./gundem-ayar.js";
import { gundemYonetimKarti } from "./gundem-yonetim.js";
import { supabase } from "../core/supabase-client.js";
import { el, bayt, hataMetni, workerFetch, workerJson, dugme, aramaliListe, ikon, VARSAYILAN_DB_KOTA, VARSAYILAN_R2_KOTA } from "./ortak.js";
import { kotaAnaliziKarti } from "./kota-analitigi.js";
import { d1KotaKutusu } from "../sistem-durumu/d1-kota.js";
import { hata as trHata } from "../core/hata-metni.js";

const KAYNAK_ADLARI = { arsiv: "Dosya Yöneticisi", akademik: "Akademik Kütüphane", notek: "Not ekleri" };

export function durumSeviyesi(oran) {
  if (oran >= 0.9) return { sinif: "kritik", etiket: "Kritik · %90+" };
  if (oran >= 0.8) return { sinif: "uyari", etiket: "Uyarı · %80+" };
  return { sinif: "iyi", etiket: "Normal" };
}

/* -------- tablo açıklamaları + kategoriler (bilinmeyen tablo için şema/ad tabanlı genel açıklama) -------- */

export const KATEGORILER = [
  { id: "hepsi", ad: "Hepsi" },
  { id: "uye", ad: "Üyeler & onaylar" },
  { id: "icerik", ad: "İçerik & dosyalar" },
  { id: "notlar", ad: "Notlar & kütüphane" },
  { id: "mesaj", ad: "Mesajlaşma" },
  { id: "guvenlik", ad: "Güvenlik & denetim" },
  { id: "ayar", ad: "Ayarlar & yetkiler" },
  { id: "supabase", ad: "Supabase dahili" },
];

const TABLO_BILGI = {
  profiles: ["uye", "Üye profilleri: ad, e-posta, rol ve KVKK / açık rıza durumu."],
  onay_gecmisi: ["uye", "Üyelerin aydınlatma ve açık rıza onay / geri çekme geçmişi (sürüm + zaman damgası)."],
  e2ee_kullanici_anahtarlari: ["uye", "Uçtan uca şifreleme için üyelerin açık anahtarları."],
  uye_aktarim_yetkileri: ["uye", "Hangi yöneticinin üye bilgilerini indirebileceği."],
  uye_aktarim_kayitlari: ["uye", "Üye verisi indirme geçmişi."],
  taslak_icerikler: ["icerik", "Gizli yayınlanan / taslak yazı ve proje içerikleri."],
  special_content: ["icerik", "Özel / gizli makaleler."],
  content_access: ["icerik", "Özel içeriklere kimin erişebildiği ve okuduğu."],
  gundem_kullanici: ["icerik", "Gündem 360: kaynak seçimleri, özel kaynaklar, okundu işaretleri, okuma listesi (kullanıcı başına tek satır; haber içeriği değil)."],
  gundem_ayarlari: ["icerik", "Gündem 360 Worker ayarları (önbellek süresi, hız sınırı, Google yedeği)."],
  yorumlar: ["icerik", "Blog/proje yorumları (yazar imzası, takma ad, gizleme durumu). Kişisel yedekte yalnızca üyenin kendi yorumları."],
  r2_arsiv: ["icerik", "Dosya Yöneticisi dizini: klasörler, dosya adları, boyutlar (dosyaların kendisi R2'de)."],
  r2_arsiv_izinleri: ["icerik", "Dosya Yöneticisi paylaşım ve erişim izinleri."],
  r2_islem_sayaci: ["icerik", "R2 işlem kotası sayacı."],
  indirme_loglari: ["icerik", "Dosya indirme günlüğü."],
  ozel_icerik_anahtarlar: ["icerik", "Özel içerik ve dosya paylaşımı için sarılı şifre anahtarları."],
  notlar: ["notlar", "ESKİ kopya: notlar artık Cloudflare D1'de (Notlarım)."],
  not_kasasi: ["notlar", "ESKİ kopya: not kasası artık Cloudflare D1'de."],
  not_ek_kayitlari: ["notlar", "ESKİ kopya: ek kayıtları artık Cloudflare D1'de (dosyalar R2'de, şifreli)."],
  akademik_kaynaklar: ["notlar", "Akademik Kütüphane kaynakları (PDF'lerin R2 yolu dahil)."],
  akademik_notlar: ["notlar", "Kaynaklara bağlı akademik notlar."],
  akademik_koleksiyonlar: ["notlar", "Akademik Kütüphane klasör ağacı (iç içe klasörler)."],
  akademik_koleksiyon_ogeleri: ["notlar", "Hangi kaynak hangi klasörde."],
  akademik_eklenti_ayarlari: ["notlar", "PDF okuyucu eklenti tercihleri."],
  akademik_paylasimlari: ["notlar", "Kütüphane paylaşım bağlantıları ve ayarları."],
  akademik_okuyucu_ayarlari: ["notlar", "PDF okuyucu tercihleri."],
  havastil_konumlari: ["notlar", "ESKİ kopya: HavaStil konumları artık Cloudflare D1'de."],
  havastil_tercihleri: ["notlar", "ESKİ kopya: HavaStil tercihleri artık Cloudflare D1'de."],
  havastil_ai_kasasi: ["notlar", "ESKİ kopya: şifreli API anahtar kasası artık Cloudflare D1'de."],
  conversations: ["mesaj", "Mesajlaşma konuşmaları."],
  messages: ["mesaj", "Mesaj içerikleri (KVKK açısından hassas)."],
  konusma_gizlemeleri: ["mesaj", "Üyelerin kendi tarafında gizlediği konuşmalar."],
  mesaj_gizlemeleri: ["mesaj", "Üyelerin kendi tarafında sildiği mesajlar."],
  denetim_kayitlari: ["guvenlik", "Yönetici ve sistem işlemlerinin denetim günlüğü."],
  admin_denetim: ["guvenlik", "Yöneticilerin karşılıklı denetim / onay talepleri."],
  admin_denetim_log: ["guvenlik", "Yönetici denetim talepleri için işlem günlüğü."],
  admin_denetim_oylari: ["guvenlik", "Yönetici denetim talepleri için verilen oylar."],
  sahip_onay_oylari: ["guvenlik", "Site sahibi onayı gerektiren işlemlerin oyları."],
  mfa_yedek_kodlar: ["guvenlik", "İki aşamalı doğrulama yedek kodları."],
  guvenlik_bildirim_ayarlari: ["guvenlik", "Güvenlik bildirimi (webhook) ayarları."],
  sistem_export_loglari: ["guvenlik", "Sistem dışa aktarma denetim günlüğü."],
  _tek_seferlik_islemler: ["guvenlik", "Tek seferlik işlem işaretleri (tekrar saldırısı koruması)."],
  site_settings: ["ayar", "Site genel ayarları (ör. üyelik kayıtlarının açık/kapalı olması)."],
  site_ayarlari: ["ayar", "Erişim kalkanı, KVKK / açık rıza sürümleri ve diğer site ayarları."],
  site_ayarlari_loglari: ["ayar", "Site ayarlarındaki değişikliklerin kaydı."],
  site_onizleme_izinleri: ["ayar", "Önizleme erişimi verilen üyeler."],
  ozellik_erisimleri: ["ayar", "Yetki Ayarları: rol bazlı özellik izinleri."],
  ozellik_kullanici_kisitlari: ["ayar", "Yetki Ayarları: kullanıcıya özel kısıtlar."],
  ozellik_kullanici_izinleri: ["ayar", "Yetki Ayarları: kullanıcıya özel izinler."],
  sistem_export_yetkileri: ["ayar", "Hangi rolün sistem dışa aktarma yapabileceği."],
};

const SEMA_BILGI = {
  auth: "Supabase Auth: hesaplar, oturumlar ve kimlik kayıtları.",
  storage: "Supabase Storage: kova ve nesne kayıtları (dosyaların meta verisi).",
  realtime: "Supabase Realtime dahili tabloları.",
  vault: "Supabase Vault (gizli anahtar deposu).",
  extensions: "Eklenti tabloları.",
  supabase_functions: "Edge Function / webhook dahili kayıtları.",
  net: "HTTP istekleri kuyruğu (pg_net).",
  cron: "Zamanlanmış görevler (pg_cron).",
  graphql: "GraphQL dahili tabloları.",
  pgsodium: "Şifreleme eklentisi dahili tabloları.",
  _realtime: "Supabase Realtime dahili tabloları.",
  supabase_migrations: "Uygulanan migration kayıtları (Supabase CLI).",
};

export function tabloBilgisi(t) {
  if (t.sema === "public") {
    const b = TABLO_BILGI[t.tablo];
    return b ? { kategori: b[0], aciklama: b[1] } : { kategori: "ayar", aciklama: "Açıklama tanımlı değil (yeni eklenmiş tablo olabilir)." };
  }
  return { kategori: "supabase", aciklama: SEMA_BILGI[t.sema] || "Supabase dahili şema." };
}

const SIRALAMA = {
  boyut: { ad: "Boyut (büyükten küçüğe)", fn: (a, b) => b.toplam - a.toplam },
  ad: { ad: "Ad (A → Z)", fn: (a, b) => `${a.sema}.${a.tablo}`.localeCompare(`${b.sema}.${b.tablo}`, "tr") },
  satir: { ad: "Satır sayısı", fn: (a, b) => b.satir - a.satir },
  indeks: { ad: "İndeks boyutu", fn: (a, b) => b.indeks - a.indeks },
};

function tabloDetayi(kokDb) {
  let yuklendi = false;
  const govde = el("div", { class: "sy-detay-govde" }, el("p", { class: "muted", text: "Tablolar yükleniyor…" }));
  const detay = el("details", { class: "sy-detay" },
    el("summary", {}, ikon("ara"), "Tüm tablolar ve boyutları"),
    govde
  );

  async function yukle() {
    const { data, error } = await supabase.rpc("sistem_depolama_tablolari");
    if (error) {
      govde.replaceChildren(el("p", { class: "auth-message error", text: hataMetni(error) }));
      yuklendi = false;
      return;
    }
    const tumu = (data?.tablolar || []).map((t) => ({ ...t, ...tabloBilgisi(t) }));
    const dbBayt = Number(data?.db_bayt) || 0;
    const tabloToplam = tumu.reduce((n, t) => n + Number(t.toplam), 0);
    const kovalar = data?.storage_kovalari || [];

    let arama = "";
    let kategori = "hepsi";
    let sira = "boyut";
    const liste = el("ul", { class: "sy-tablo-satirlari" });
    const ozet = el("p", { class: "muted sy-not" });
    const girdi = el("input", { type: "search", class: "sy-girdi", placeholder: "Tablo adı veya açıklamada ara…", "aria-label": "Tabloları ara", autocomplete: "off" });
    const siraSec = el("select", { "aria-label": "Sıralama" }, Object.entries(SIRALAMA).map(([k, v]) => el("option", { value: k, text: v.ad })));
    const cipler = el("div", { class: "sy-cipler", role: "group", "aria-label": "Kategori filtresi" });

    const cipleriCiz = () => {
      cipler.replaceChildren(...KATEGORILER.map((k) => {
        const n = k.id === "hepsi" ? tumu.length : tumu.filter((t) => t.kategori === k.id).length;
        const b = el("button", { type: "button", class: "sy-sec", "aria-pressed": String(kategori === k.id), text: `${k.ad} (${n})` });
        b.addEventListener("click", () => { kategori = k.id; cipleriCiz(); ciz(); });
        return b;
      }));
    };

    const ciz = () => {
      const q = arama.trim().toLocaleLowerCase("tr");
      const gorunen = tumu
        .filter((t) => kategori === "hepsi" || t.kategori === kategori)
        .filter((t) => !q || `${t.sema}.${t.tablo} ${t.aciklama}`.toLocaleLowerCase("tr").includes(q))
        .sort(SIRALAMA[sira].fn);
      const enBuyuk = Math.max(1, ...gorunen.map((t) => Number(t.toplam)));
      const gToplam = gorunen.reduce((n, t) => n + Number(t.toplam), 0);
      ozet.textContent = `${gorunen.length} / ${tumu.length} tablo gösteriliyor · bu listenin toplamı ${bayt(gToplam)}`;
      if (!gorunen.length) {
        liste.replaceChildren(el("li", { class: "muted", text: "Bu filtreyle eşleşen tablo yok." }));
        return;
      }
      liste.replaceChildren(...gorunen.map((t) =>
        el("li", { class: "sy-tablo-satir" },
          el("div", { class: "sy-tablo-ust" },
            el("div", { class: "sy-tablo-ad" },
              el("code", { text: t.sema === "public" ? t.tablo : `${t.sema}.${t.tablo}` }),
              el("span", { class: "sy-etiket", text: KATEGORILER.find((k) => k.id === t.kategori)?.ad || "" }),
              t.sema === "public" && !t.rls ? el("span", { class: "sy-rozet sy-rozet--kritik", text: "RLS kapalı" }) : null
            ),
            el("span", { class: "sy-tablo-boyut", text: bayt(t.toplam) })
          ),
          el("progress", { class: "sy-cubuk sy-cubuk--ince", max: "100", value: String(Math.max(1, Math.round((Number(t.toplam) / enBuyuk) * 100))), "aria-label": `${t.tablo} göreli boyut` }),
          el("p", { class: "sy-tablo-acik", text: t.aciklama }),
          el("p", { class: "sy-tablo-meta" },
            el("span", { text: `Veri ${bayt(t.veri)}` }),
            el("span", { text: `İndeks ${bayt(t.indeks)}` }),
            el("span", { text: `≈ ${Number(t.satir).toLocaleString("tr-TR")} satır` })
          )
        )
      ));
    };

    girdi.addEventListener("input", () => { arama = girdi.value; ciz(); });
    siraSec.addEventListener("change", () => { sira = siraSec.value; ciz(); });
    cipleriCiz();
    ciz();

    const fark = Math.max(0, dbBayt - tabloToplam);
    const kovaListesi = kovalar.length
      ? el("div", {},
          el("strong", { text: "Supabase Storage kovaları" }),
          el("ul", { class: "sy-liste" }, kovalar.map((k) => el("li", {}, el("code", { text: k.kova }), el("span", { class: "muted", text: `${Number(k.adet).toLocaleString("tr-TR")} nesne · ${bayt(k.bayt)}` })))),
          el("p", { class: "muted sy-not", text: "Storage dosyaları veritabanı kotasına değil, ayrı bir depolama kotasına sayılır." })
        )
      : null;

    govde.replaceChildren(
      el("p", { class: "sy-bilgi" }, ikon("kalkan"), el("span", { text: `Her satır tablo + indeks + TOAST (büyük alanlar) toplamıdır. Tablolar toplamı ${bayt(tabloToplam)}; veritabanının geri kalanı (${bayt(fark)}) WAL, sistem kataloğu ve boş alandır.` })),
      el("div", { class: "sy-filtre" }, el("div", { class: "sy-arama" }, ikon("ara"), girdi), siraSec),
      cipler,
      ozet,
      liste,
      kovaListesi
    );
  }

  detay.addEventListener("toggle", () => {
    if (detay.open && !yuklendi) { yuklendi = true; yukle(); }
  });
  kokDb.append(detay);
}

function kota(baslik, ikonMetni, kullanilan, toplam, altSatirlar) {
  const oran = toplam > 0 ? Math.min(kullanilan / toplam, 1) : 0;
  const s = durumSeviyesi(oran);
  const cubuk = el("progress", { class: `sy-cubuk sy-cubuk--${s.sinif}`, max: "100", value: String(Math.round(oran * 1000) / 10), "aria-label": `${baslik} doluluk` });
  return el("article", { class: `sy-kart sy-kota sy-kota--${s.sinif}` },
    el("div", { class: "sy-kota-ust" },
      el("h3", { text: `${ikonMetni} ${baslik}` }),
      el("span", { class: `sy-rozet sy-rozet--${s.sinif}`, text: s.etiket })
    ),
    el("p", { class: "sy-kota-deger" }, el("strong", { text: bayt(kullanilan) }), ` / ${bayt(toplam)}`, el("span", { class: "muted", text: `  (%${(oran * 100).toLocaleString("tr-TR", { maximumFractionDigits: 1 })})` })),
    cubuk,
    ...altSatirlar
  );
}

/**
 * Canlı kota: bugünkü (UTC) gerçek Worker istek sayısı — Cloudflare ücretsiz GraphQL Analytics API, Worker'ın /kota ucundan
 * (60 sn edge cache). CF_ACCOUNT_ID / CF_API_TOKEN tanımlı değilse kart nasıl yapılandırılacağını söyler; diğer hiçbir şey bozulmaz.
 */
function workerKotaKarti() {
  /** ISO anı → "14:35 UTC (TR 17:35)" — kota verisi UTC'dir, Türkiye saati yalnızca yardımcı bilgi. */
function utcSaatMetni(iso) {
  const d = new Date(iso);
  const utc = `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")} UTC`;
  const tr = d.toLocaleTimeString("tr-TR", { timeZone: "Europe/Istanbul", hour: "2-digit", minute: "2-digit" });
  return `${utc} (TR ${tr})`;
}

const sayiMetni = (n) => Number(n || 0).toLocaleString("tr-TR");
  const govde = el("div", {}, el("p", { class: "muted", text: "Cloudflare'den bugünkü kullanım okunuyor…" }));
  const yenile = dugme({ metin: "Yenile", ikonAdi: "yenile", tur: "ikincil", kucuk: true });
  const kart = el("article", { class: "sy-kart sy-kota" }, el("div", { class: "sy-kota-ust" }, el("h3", { text: "⚡ Worker İstekleri (bugün · UTC)" })), govde, el("div", { class: "sy-eylemler" }, yenile));
  async function yukle() {
    yenile.disabled = true;
    try {
      const g = await workerJson("/kota");
      if (g.yapilandirilmadi) {
        govde.replaceChildren(el("p", { class: "muted sy-not", text: "Canlı sayaç için sistem-yedek-worker'a CF_ACCOUNT_ID ve CF_API_TOKEN (izin: Account Analytics › Read) ekle. Adımlar: rehber/04-cloudflare-secretlar.md § 4.10b." }));
        return;
      }
      const oran = g.limit > 0 ? Math.min(g.istek / g.limit, 1) : 0;
      const sev = durumSeviyesi(oran);
      govde.replaceChildren(
        el("p", { class: "sy-kota-deger" }, el("strong", { text: sayiMetni(g.istek) }), ` / ${sayiMetni(g.limit)}`, el("span", { class: "muted", text: `  (%${(oran * 100).toLocaleString("tr-TR", { maximumFractionDigits: 1 })})` }), el("span", { class: `sy-rozet sy-rozet--${sev.sinif}`, text: sev.etiket })),
        el("progress", { class: `sy-cubuk sy-cubuk--${sev.sinif}`, max: "100", value: String(Math.round(oran * 1000) / 10), "aria-label": "Günlük Worker isteği doluluk" }),
        el("p", { class: "muted sy-not", text: `Workers: ${sayiMetni(g.workers ?? g.istek)} · Pages Functions: ${g.pages == null ? "okunamadı (dahil değil)" : sayiMetni(g.pages)} — Cloudflare'in günlük kotası ikisini birlikte sayar.` }),
        el("p", { class: "muted sy-not", text: `Gün: ${g.gun} (UTC) · hata: ${sayiMetni(g.hata)} · alt-istek: ${sayiMetni(g.subistek)}${g.veri_zamani ? ` · veri: ${utcSaatMetni(g.veri_zamani)}` : ""}` }),
        el("details", { class: "sy-kota-detay" }, el("summary", { class: "muted sy-not", text: "Bu sayılar nasıl hesaplanır?" }),
          el("p", { class: "muted sy-not", text: "UTC günü Türkiye saatiyle 03:00'te sıfırlanır. Üstteki toplam “Worker Kota Analitiği”ndeki bugünün (UTC) toplamıyla aynı kaynaktan gelir; betik dağılımı ayrı sorgudur ve örnekleme nedeniyle yaklaşık olabilir. Cloudflare panelindeki Worker kartları son 24 saati gösterir; burası UTC gününü." })),
        g.scriptler?.length ? aramaliListe(g.scriptler.map((x) => ({ ad: x.ad, deger: x.istek, metin: `${sayiMetni(x.istek)} istek` })), "Worker ara…") : null);
    } catch (h) {
      govde.replaceChildren(el("p", { class: "auth-message error", text: `Kota okunamadı: ${trHata(h)}` }));
    } finally { yenile.disabled = false; }
  }
  yenile.addEventListener("click", yukle);
  yukle();
  return kart;
}

function d1Karti() {
  // Uzun bölüm ızgaranın İÇİNDE durursa yanındaki kartları da uzatıp sayfayı taşırır: tam genişlikte, kapalı başlayan
  // ve açılınca kendi içinde kayan ayrı bir bölüm. İçerik ilk açılışta yüklenir (boşuna istek atılmaz).
  const d1Kutu = d1KotaKutusu({ supabase });
  const detay = el("details", { class: "sy-kart sy-d1" },
    el("summary", { text: "🧱 Cloudflare D1 veritabanları (taşıma, boyut, günlük kullanım, sınırlar)" }),
    el("div", { class: "sy-d1-govde" }, d1Kutu.kok));
  detay.addEventListener("toggle", () => { if (detay.open) d1Kutu.ac(); });
  return detay;
}

export async function depolamaCiz(kok) {
  kok.replaceChildren(el("p", { class: "muted", text: "Depolama durumu yükleniyor…" }));
  const { data: d, error } = await supabase.rpc("sistem_depolama_durumu");
  if (error) {
    kok.replaceChildren(el("p", { class: "auth-message error", text: hataMetni(error) }));
    return;
  }

  const dbKota = Number(d.db_kota_bayt) || VARSAYILAN_DB_KOTA;
  const r2Kota = Number(d.r2_kota_bayt) || VARSAYILAN_R2_KOTA;
  let r2Adet = 0;
  let r2Bayt = 0;
  for (const [k, v] of Object.entries(d.r2 || {})) {
    r2Adet += Number(v.adet) || 0;
    r2Bayt += Number(v.bayt) || 0;
  }

  const dbAlt = [el("p", { class: "muted sy-not", text: "Boyut, PostgreSQL veritabanının anlık toplam boyutudur (Supabase ücretsiz plan kotası: 500 MB)." })];
  if (d.owner) tabloDetayi({ append: (n) => dbAlt.push(n) });

  const tarananKutu = el("div", { class: "sy-taranan", "aria-live": "polite" });
  const r2Alt = [
    aramaliListe(Object.entries(d.r2 || {}).map(([k, v]) => ({ ad: KAYNAK_ADLARI[k] || k, deger: Number(v.bayt) || 0, metin: `${Number(v.adet).toLocaleString("tr-TR")} dosya · ${bayt(v.bayt)}` })), "Depolama alanı ara…"),
    el("p", { class: "muted sy-not", text: `Toplam ${r2Adet.toLocaleString("tr-TR")} dosya (veritabanı kayıtlarından hesaplanır; ücretsiz katman referansı: 10 GB).` }),
  ];
  if (d.owner) {
    const tara = dugme({ metin: "R2'yi gerçekten tara", ikonAdi: "ara", tur: "ikincil", kucuk: true });
    tara.addEventListener("click", async () => {
      tara.disabled = true;
      tarananKutu.replaceChildren(el("p", { class: "muted", text: "R2 kovaları taranıyor…" }));
      try {
        const r = await workerFetch("/depolama");
        const g = await r.json();
        if (!r.ok) throw new Error(g.error || `HTTP ${r.status}`);
        tarananKutu.replaceChildren(
          aramaliListe(Object.entries(g.kaynaklar).map(([k, v]) => ({ ad: KAYNAK_ADLARI[k] || k, deger: v.bayt || 0, metin: v.bagli ? `${v.adet.toLocaleString("tr-TR")} nesne · ${bayt(v.bayt)}${v.kismi ? " (kısmi)" : ""}` : "binding bağlı değil" })), "Taranan alanlarda ara…"),
          el("p", { class: "muted sy-not", text: "Bu sayılar R2'nin kendisinden gelir; veritabanında kaydı olmayan artık dosyaları da içerir." })
        );
      } catch (h) {
        tarananKutu.replaceChildren(el("p", { class: "auth-message error", text: `Tarama başarısız: ${trHata(h)}` }));
      } finally {
        tara.disabled = false;
      }
    });
    r2Alt.push(el("div", { class: "sy-eylemler" }, tara), tarananKutu);
  }

  kok.replaceChildren(
    el("div", { class: "sy-izgara" },
      kota("Supabase Veritabanı", "🗄️", Number(d.db_bayt) || 0, dbKota, dbAlt),
      kota("Cloudflare R2 Depolama", "☁️", r2Bayt, r2Kota, r2Alt),
      workerKotaKarti(),
      kotaAnaliziKarti(),
      workerAnahtarKarti(),
      gundemAyarKarti(),
      d.owner ? gundemYonetimKarti() : null
    ),
    ...(d.owner ? [d1Karti()] : [])
  );
}
