/*
 * assets/js/sistem-yedek/ice-aktar.js — Akıllı Geri Yükleme / İçe Aktarma (yalnızca Site Sahibi).  Migration 0081.
 * -----------------------------------------------------------------------
 *  Girdi: sistemin indirdiği TAM .zip yedeği (ZIP64 dahil) ve/veya tekil/birkaç dosya.
 *   • .zip      → veritabani/json/*.json (+ notlar/json/*.json, akademik/json/*.json), r2/MANIFEST.json + r2 dosyaları otomatik ayrıştırılır.
 *                 Yedek olmayan ZIP'ler "tekil dosya yığını" gibi işlenir.
 *   • .json     → dosya adı tablo adıysa o tablo; değilse KOLON İMZASI (anahtarların tablo kolonlarıyla örtüşmesi).
 *   • PDF/görsel/.sifreli → ad+boyut ve anahtar adıyla veritabanındaki kayıtlarla eşleştirilir (sistem_r2_dosya_esle).
 *   Eşleşmeyen dosya ASLA tahmin edilerek yazılmaz: "eşleşme yok — atlanacak" denir.
 *  ÇAKIŞMA: "Yalnızca eksikleri tamamla" (varsayılan) | "Üzerine yaz". Korumalı tablolarda üzerine yazma YOKTUR
 *   (veritabanı bunu zorlar). SQL dökümleri tarayıcıdan çalıştırılmaz (güvenlik): JSON kullanılır.
 *  SIRA: önce tablolar (bağımlılık sırası; FK hatası alanlar sonraki turda yeniden denenir), sonra R2 dosyaları.
 *  Denetim: (Site Sahibi) işlem başlamadan günlüğe yazılır. innerHTML yok, inline stil yok (CSP).
 *  ÜYE MODU (opts.uye = true; migration 0084): her üye YALNIZCA KENDİ yedeğini kendi hesabına geri yükler — hesabı silinip yeniden
 *   açılmış olsa bile. Beyaz listeli tablolar (notlar, not_kasasi, not_ek_kayitlari, akademik_*, r2_arsiv); kullanıcı kimliği sunucuda
 *   oturumdan ZORLANIR; R2 anahtarlarındaki eski üye kimliği yenisiyle değiştirilir; dosya yalnızca kendi kaydının işaret ettiği anahtara yazılır.
 * -----------------------------------------------------------------------
 */
import { supabase } from "../core/supabase-client.js";
import { d1Istek } from "../core/d1-veri.js";
import { akDb } from "../akademik/ak-db.js";
import { istek as izlemeIstek } from "./d1-yedek.js";
import { dosyadanPaket, csvAyristir, xlsxTablolari } from "../listeler/tablo-oku.js";
import { zipAc as tabloZipAc } from "../listeler/zip-ac.js";
import { onizlemeKur } from "../listeler/ice-aktar-onizleme.js";
import { isDemoMode } from "../demo/demo-durum.js";
import { zipAc } from "./zip-oku.js";
import { MESAJ_YEDEK_YOLU, mesajYedegiMi, mesajYedegiKodluMu, mesajYedeginiIceAktar } from "./mesaj-yedek.js";
import { kodSor } from "../kurtarma-kiti/kit-arayuz.js";
import * as Rewrap from "../kurtarma-kiti/yeniden-zarfla.js"; // farklı hesap/altyapı: Yedek Kurtarma Kodu + yeniden zarflama (2026-10)
import { el, bayt, hataMetni, workerFetch, dugme, ikon, onayIste, r2AnahtarGecerli, R2_KAYNAK_ADLARI } from "./ortak.js";
import { hata as trHata } from "../core/hata-metni.js";

const MAKBUZ_TABLOLARI = new Set(["silme_makbuzlari", "silme_makbuzu_silme_gunlugu", "veri_saklama_ayarlari", "silme_makbuzu_tuzu"]); // Sistem Yedeği › "Silme Makbuzları (KVKK)" bileşeni (0168)

// FK BAĞIMLILIK SIRASI (ebeveyn → çocuk). Sunucu RPC'si her satırı UPSERT eder (INSERT … ON CONFLICT (pk) DO UPDATE | DO NOTHING):
// yeniden çalıştırma / kısmi yedek çakışmada patlamaz. Listede olmayan tablolar en sona (999) gider; FK hatası alanlar sonraki turda yeniden denenir.
const SIRA = ["profiles", "e2ee_kullanici_anahtarlari", "conversations", "konusma_uyeleri", "konusma_zarflari", "messages", "mesaj_sabitleri", "mesaj_yildizlari", "konusma_gizlemeleri", "mesaj_gizlemeleri", "konusma_durumlari", "not_kasasi", "notlar", "not_ek_kayitlari", "akademik_kaynaklar", "akademik_koleksiyonlar", "akademik_koleksiyon_ogeleri", "akademik_notlar", "akademik_eklenti_ayarlari", "akademik_paylasimlari", "r2_arsiv", "ozel_icerik_anahtarlar", "taslak_icerikler", "special_content", "content_access", "yorumlar"];
const SAYFA = 200;
/** Not ve Gündem 360 tabloları D1'e yüklenir; dönüş biçimi Supabase geri yükleme RPC'leriyle aynıdır. `kendiKimligi` verilirse satırlar o hesaba bağlanır. */
async function d1Yukle(tablo, satirlar, mod, kendiKimligi) {
  try {
    const liste = kendiKimligi ? satirlar.map((s) => ({ ...s, user_id: kendiKimligi })) : satirlar;
    const r = (await d1Istek("/geri-yukle", { tur: "d1-notlar", mod, tablolar: { [tablo]: liste } })).sayilar[tablo];
    return { data: { ...r, hatali: 0, hatalar: [] }, error: null };
  } catch (h) { return { data: null, error: h }; }
}

/** Akademik tablolar akademik-kutuphane-worker'a yüklenir (üyenin satırları sunucuda kendi hesabına bağlanır). */
const AKADEMIK_D1 = new Set(["akademik_kaynaklar", "akademik_notlar", "akademik_koleksiyonlar", "akademik_koleksiyon_ogeleri", "akademik_paylasimlari", "akademik_eklenti_ayarlari"]);
const akademikYukle = (tablo, satirlar, mod) => akDb.rpc("yedek_geri_yukle", { p_tablo: tablo, p_satirlar: satirlar, p_mod: mod === "uzerine" ? "uzerine" : "eksikleri" });

/** replaceChildren(null) ekrana "null" yazıyordu (ekran görüntüsündeki "null"/"nullnull"): boş çocukları ayıklar. */
const doldur = (kap, ...c) => kap.replaceChildren(...c.flat(Infinity).filter((x) => x != null && x !== false));
const MESAJ_TABLOLARI = new Set(["conversations", "messages", "mesaj_sabitleri", "mesaj_yildizlari", "konusma_zarflari", "konusma_gizlemeleri", "mesaj_gizlemeleri", "konusma_durumlari", "konusma_uyeleri"]);
const MAKS_JSON = 150 * 1024 * 1024;
const siraNo = (t) => { const i = SIRA.indexOf(t); return i < 0 ? 999 : i; };

/* ------------------------------ tablo tespiti ------------------------------ */

/** Üye modunda R2 anahtarındaki ESKİ üye kimliğini mevcut kimlikle değiştirir (hesap silinip yeniden açıldıysa kimlik değişir). */
function yeniAnahtar(kaynak, k, ctx) {
  if (!ctx?.uye) return k;
  if (kaynak === "notek") return k.replace(/^notlar\/[0-9a-f-]{36}\//i, `notlar/${ctx.uid}/`);
  if (kaynak === "akademik") return k.replace(/^akademik-kutuphane\/users\/[0-9a-f-]{36}\//i, `akademik-kutuphane/users/${ctx.uid}/`);
  return k;
}

function tabloTespit(ad, satirlar, sema) {
  const kok = ad.split("/").pop().replace(/\.json$/i, "");
  const adayAd = sema.find((t) => t.tablo === kok);
  const anahtarlar = new Set();
  for (const s of satirlar.slice(0, 25)) if (s && typeof s === "object") for (const k of Object.keys(s)) anahtarlar.add(k);
  if (!anahtarlar.size) return null;
  const imza = (t) => {
    const kol = new Set(t.kolonlar);
    let ort = 0;
    for (const k of anahtarlar) if (kol.has(k)) ort += 1;
    return { oran: ort / anahtarlar.size, kapsam: ort / Math.max(1, kol.size), ort };
  };
  if (adayAd) { const i = imza(adayAd); if (i.oran >= 0.8) return { tablo: adayAd.tablo, yontem: "dosya adı", guven: i.oran }; }
  let en = null;
  for (const t of sema) {
    const i = imza(t);
    if (i.oran >= 0.95 && i.ort >= 3 && (!en || i.kapsam > en.i.kapsam)) en = { t, i };
  }
  return en ? { tablo: en.t.tablo, yontem: "kolon imzası", guven: en.i.oran } : null;
}

async function jsonSatirlari(blob) {
  if (blob.size > MAKS_JSON) throw new Error(`JSON çok büyük (${bayt(blob.size)} > ${bayt(MAKS_JSON)}).`);
  const v = JSON.parse(await blob.text());
  if (!Array.isArray(v)) throw new Error("JSON bir satır dizisi değil (tek tablo yedeği değil).");
  return v;
}

/** CSV / TSV / Excel tablosu → satır nesneleri (boş hücre null; { ya da [ ile başlayan hücre JSON sayılır). */
async function tabloSatirlari(f) {
  if (f.size > MAKS_JSON) throw new Error(`Dosya çok büyük (${bayt(f.size)}).`);
  const [baslik, ...govde] = /\.xlsx$/i.test(f.name) ? (await xlsxTablolari((await tabloZipAc(f)).oku))[0]?.satirlar || [[]] : csvAyristir(await f.text());
  const coz = (v) => { const m = String(v ?? "").replace(/^'(?=[=+\-@\t\r])/, ""); if (m === "") return null; if (/^[[{]/.test(m)) { try { return JSON.parse(m); } catch { return m; } } return m; };
  return govde.map((r) => Object.fromEntries((baslik || []).map((a, i) => [String(a).trim(), coz(r[i])]).filter(([a]) => a)));
}

const IZLEME_ADI = /(^|[^a-zçğıöşü])(izleme|okuma|izlediklerim|okuduklarim|okuduklarım)([^a-zçğıöşü]|$)/i;
/** İzleme/Okuma verisi içeren dosyaları ayırır: tekil dosyalar normal akıştan çıkar, tam yedek ZIP'i iki akışta da kullanılır. */
async function izlemeDosyalariniAyir(liste) {
  const kalan = [], izleme = [];
  for (const f of liste) {
    try {
      if (/\.zip$/i.test(f.name)) {
        const z = await tabloZipAc(f);
        const ic = z.girisler.some((g) => /(^|\/)izleme-okuma\//.test(g.ad) || IZLEME_ADI.test(g.ad.split("/").pop()));
        if (ic) izleme.push(f);
        if (!ic || z.girisler.some((g) => !/(^|\/)izleme-okuma\/|\.(csv|md)$/i.test(g.ad))) kalan.push(f);
        continue;
      }
      if (/\.(json|csv|tsv|md|markdown|xlsx)$/i.test(f.name) && f.size < MAKS_JSON) {
        const adUyuyor = IZLEME_ADI.test(f.name);
        const paketMi = /\.json$/i.test(f.name) && (await f.slice(0, 200).text()).includes("izleme-okuma-yedek");
        if (paketMi || adUyuyor) { izleme.push(f); continue; }
      }
    } catch { /* ayrıştırılamadı: normal dosya gibi davran */ }
    kalan.push(f);
  }
  return { kalan, izleme };
}

/* ------------------------------ analiz ------------------------------ */

/** Üst yorumlar önce gelsin (derinlik sırası): geri yüklemede yanıt zinciri bozulmaz. */
function yorumSirala(satirlar) {
  if (satirlar.__sirali) return satirlar;
  const harita = new Map(satirlar.map((x) => [x.id, x])), derinlik = (x) => { let d = 0, k = x, n = 0; while (k?.ust_id && harita.has(k.ust_id) && n++ < 30) { d += 1; k = harita.get(k.ust_id); } return d; };
  const l = satirlar.map((x) => [derinlik(x), x]).sort((a, b) => a[0] - b[0] || String(a[1].created_at).localeCompare(String(b[1].created_at))).map((q) => q[1]);
  l.__sirali = true; satirlar.length = 0; satirlar.push(...l); satirlar.__sirali = true; return satirlar;
}

async function analizEt(dosyalar, sema, ilerleme, ctx = {}) {
  const tablolar = new Map(); // tablo -> {tablo, parcalar:[satirlar], kaynaklar:[], yontem, korumali}
  const r2 = [];              // {kaynak, anahtar, ad, boyut, al: ()=>Promise<Blob>, secenekler?}
  const notlar = [];
  const bosTablolar = []; // tek satırda özetlenir
  const kapsamDisi = [];  // üye modunda yazılamayan hesap/sistem tabloları
  const gevsek = [];          // eşleştirilecek tekil dosyalar {ad, boyut, al}
  const ozel = {};            // yeniden zarflama için ham satırlar (üye kipinde "kapsam dışı" olsalar bile): tablo -> satırlar

  const tabloEkle = (tablo, satirlar, kaynak, yontem) => {
    const t = sema.find((x) => x.tablo === tablo);
    if (!tablolar.has(tablo)) tablolar.set(tablo, { tablo, satirlar: [], kaynaklar: [], yontem, korumali: !!t?.korumali });
    const k = tablolar.get(tablo);
    k.satirlar.push(...satirlar);
    k.kaynaklar.push(kaynak);
  };

  async function jsonIsle(ad, blob, etiket) {
    let satirlar;
    try { satirlar = await jsonSatirlari(blob); } catch (h) { notlar.push(`${etiket}: atlandı — ${trHata(h)}`); return; }
    const kokAd = ad.split("/").pop().replace(/\.json$/i, "");
    if (Rewrap.OZEL_TABLOLAR.includes(kokAd) && /(^|\/)(veritabani|akademik)\/json\//.test(ad)) (ozel[kokAd] ||= []).push(...satirlar);
    if (!satirlar.length) { bosTablolar.push(kokAd); return; }
    const t = tabloTespit(ad, satirlar, sema);
    if (!t) {
      // ÜYE geri yüklemesi yalnızca kendi notlarını/kaynaklarını/dosyalarını yazar; hesap, rol, yetki, anahtar, onay ve
      // mesajlaşma kayıtları kasıtlı olarak yazılmaz. Bunlar "belirlenemedi" DEĞİL, bilinçli kapsam dışıdır.
      if (ctx.uye && /(^|\/)veritabani\/json\//.test(ad)) { kapsamDisi.push(kokAd); return; }   // üye: akademik/json ve notlar/json izinlidir
      notlar.push(`${etiket}: hangi tabloya ait olduğu belirlenemedi — atlanacak.`); return;
    }
    tabloEkle(t.tablo, satirlar, etiket, t.yontem);
  }

  for (const f of dosyalar) {
    ilerleme(`Çözümleniyor: ${f.name}`);
    const ad = f.name;
    if (/\.zip$/i.test(ad)) {
      let z;
      try { z = await zipAc(f); } catch (h) { notlar.push(`${ad}: ${trHata(h)}`); continue; }
      const manifestG = z.bul("r2/MANIFEST.json");
      const anaYorumVar = !!z.bul("veritabani/json/yorumlar.json");   // yazı/sayfa bazlı yorum dosyaları yalnızca ana dosya yoksa okunur (çift yazım olmasın)
      const yedekMi = !!z.bul("manifest.json") || !!manifestG || z.girisler.some((g) => /^(veritabani|notlar|akademik)\/json\//.test(g.ad));
      const manifestYollari = new Set();
      if (manifestG) {
        try {
          const m = JSON.parse(await z.metin(manifestG));
          for (const e of Array.isArray(m) ? m : []) {
            if (e.hata || !e.yol) continue;
            const g = z.bul(e.yol);
            manifestYollari.add(e.yol);
            if (!g) { notlar.push(`MANIFEST: ${e.yol} pakette yok.`); continue; }
            if (!r2AnahtarGecerli(e.kaynak, e.anahtar)) { notlar.push(`MANIFEST: ${e.anahtar} bilinen anahtar biçimi değil (korumalı) — atlanacak.`); continue; }
            r2.push({ kaynak: e.kaynak, anahtar: yeniAnahtar(e.kaynak, e.anahtar, ctx), eskiAnahtar: e.anahtar, ad: e.anahtar.split("/").pop(), boyut: g.usize, al: () => z.oku(g) });
          }
        } catch (h) { notlar.push(`r2/MANIFEST.json okunamadı: ${trHata(h)}`); }
      }
      let sqlVar = false;
      for (const g of z.girisler) {
        if (g.dizin || manifestYollari.has(g.ad) || g.ad === "r2/MANIFEST.json") continue;
        if (/^(icerik-md|github)\//.test(g.ad)) continue;
        if (/\.sql$/i.test(g.ad)) { sqlVar = true; continue; }
        if (/^(manifest\.json|OKUBENI\.txt)$/.test(g.ad)) continue;
        if (/^yorumlar\/.+\.json$/i.test(g.ad)) {
          if (anaYorumVar || /INDEKS\.json$/i.test(g.ad)) continue;
          try { const o = JSON.parse(await z.metin(g)); if (Array.isArray(o?.yorumlar) && o.yorumlar.length && sema.some((x) => x.tablo === "yorumlar")) tabloEkle("yorumlar", o.yorumlar, `${ad} › ${g.ad}`, "dosya adı"); }
          catch (h) { notlar.push(`${ad} › ${g.ad}: okunamadı — ${trHata(h)}`); }
          continue;
        }
        if (/\.json$/i.test(g.ad)) {
          if (/^notlar\/ekler\//.test(g.ad)) continue;
          if (yedekMi && !/^(veritabani|notlar|akademik)\/json\//.test(g.ad)) continue;
          await jsonIsle(g.ad, await z.oku(g), `${ad} › ${g.ad}`);
        } else if (!yedekMi) {
          gevsek.push({ ad: g.ad.split("/").pop(), boyut: g.usize, al: () => z.oku(g), etiket: `${ad} › ${g.ad}` });
        }
      }
      if (sqlVar) notlar.push(`${ad}: SQL dökümü tarayıcıdan çalıştırılmaz (güvenlik). Bu paketteki JSON dosyaları kullanıldı; SQL için Supabase SQL Editor'ü kullan.`);
      if (!yedekMi && !gevsek.length) notlar.push(`${ad}: tanınan bir içerik bulunamadı.`);
    } else if (/^manifest\.json$/i.test(ad)) {
      notlar.push("manifest.json yedeğin içindekiler listesidir; tek başına geri yüklenecek veri içermez. Tüm yedek ZIP'ini yükle.");
    } else if (/\.json$/i.test(ad)) {
      await jsonIsle(ad, f, ad);
    } else {
      // CSV/TSV/Excel: sütunları bir tabloyla eşleşiyorsa tablo olarak, değilse tekil dosya (R2 eki) olarak ele alınır.
      let eslesti = false;
      if (/\.(csv|tsv|xlsx)$/i.test(ad)) {
        try {
          const satirlar = await tabloSatirlari(f);
          const t = satirlar.length ? tabloTespit(ad.replace(/\.\w+$/, ".json"), satirlar, sema) : null;
          if (t) { tabloEkle(t.tablo, satirlar, ad, t.yontem); eslesti = true; }
        } catch (h) { notlar.push(`${ad}: tablo olarak okunamadı — ${trHata(h)}`); }
      }
      if (!eslesti) gevsek.push({ ad, boyut: f.size, al: async () => f, etiket: ad });
    }
  }

  if (kapsamDisi.length) {
    const msj = kapsamDisi.filter((k) => MESAJ_TABLOLARI.has(k));
    const diger = kapsamDisi.filter((k) => !MESAJ_TABLOLARI.has(k));
    if (diger.length) notlar.push(`Kapsam dışı (hesap/rol/yetki/anahtar/onay verisi — üye geri yüklemesinde bilerek yazılmaz): ${diger.join(", ")}.`);
    if (msj.length) notlar.push("Mesajlaşma kayıtları (uçtan uca şifreli) ham hâliyle üye geri yüklemesinde yazılmaz. Yedek başka bir hesaba aitse ve Yedek Kurtarma Kodun varsa sohbetlerin kod girilince yeni anahtarlarına yeniden zarflanıp arşiv sohbeti olarak aktarılır; aynı hesap/altyapıda ham geri yükleme yalnızca Site Sahibi'nin Tam Sistem Kurtarması içindir.");
  }
  if (bosTablolar.length) notlar.push(`${bosTablolar.length} boş tablo atlandı: ${bosTablolar.join(", ")}.`);

  // tekil dosyaları veritabanı kayıtlarıyla eşleştir
  if (gevsek.length) {
    ilerleme("Tekil dosyalar kayıtlarla eşleştiriliyor…");
    for (let i = 0; i < gevsek.length; i += 100) {
      const parca = gevsek.slice(i, i + 100);
      const { data, error } = await supabase.rpc(ctx.uye ? "uye_r2_dosya_esle" : "sistem_r2_dosya_esle", { p_dosyalar: parca.map((g) => ({ ad: g.ad, boyut: g.boyut })) });
      if (error) throw new Error(hataMetni(error));
      // Akademik PDF kayıtları D1'de: o adaylar oradan alınır.
      if (!isDemoMode) {
        const ak = await akDb.rpc("akademik_dosya_esle", { p_dosyalar: parca.map((g) => ({ ad: g.ad, boyut: g.boyut })), p_tumu: !ctx.uye });
        if (ak.error) throw new Error(hataMetni(ak.error));
        parca.forEach((g, j) => { if (data?.[j]) data[j].adaylar = [...(data[j].adaylar || []).filter((a) => a.kaynak !== "akademik"), ...(ak.data?.[j]?.adaylar || [])]; });
      }
      parca.forEach((g, j) => {
        const adaylar = (data?.[j]?.adaylar || []).filter((a) => r2AnahtarGecerli(a.kaynak, a.anahtar));
        if (adaylar.length === 1) r2.push({ kaynak: adaylar[0].kaynak, anahtar: adaylar[0].anahtar, ad: g.ad, boyut: g.boyut, al: g.al, etiket: adaylar[0].etiket });
        else if (adaylar.length > 1) r2.push({ kaynak: null, adaylar, ad: g.ad, boyut: g.boyut, al: g.al });
        else notlar.push(`${g.etiket}: veritabanında eşleşen kayıt yok — atlanacak (hangi üyeye/klasöre ait olduğu bilinmeden R2'ye yazılmaz).`);
      });
    }
  }
  return { tablolar: [...tablolar.values()].sort((a, b) => siraNo(a.tablo) - siraNo(b.tablo) || a.tablo.localeCompare(b.tablo)), r2, notlar, ozel };
}

/* ------------------------------ arayüz ------------------------------ */


/* ------------------------------ mesaj yedeği (TEK yükleme alanı) ------------------------------ */
/** Eski (parolalı) mesaj yedekleri için küçük parola penceresi. Yeni yedekler YALNIZCA 16 haneli Kurtarma Kodu ister. */
function eskiParolaSor(dogrula) {
  return new Promise((coz) => {
    const d = el("dialog", { class: "sy-dialog" });
    const girdi = el("input", { type: "password", class: "sy-girdi", autocomplete: "off", "aria-label": "Eski yedekleme parolası" });
    const hata = el("p", { class: "auth-message error", hidden: true, role: "alert" });
    const tamam = dugme({ metin: "İçe aktar", tur: "birincil" });
    const vazgec = dugme({ metin: "Vazgeç", tur: "ikincil" });
    let sonuc = null;
    vazgec.addEventListener("click", () => d.close());
    tamam.addEventListener("click", async () => {
      hata.hidden = true; if (!girdi.value) { hata.textContent = "Parolayı gir."; hata.hidden = false; return; }
      tamam.disabled = true;
      try { sonuc = await dogrula(girdi.value); d.close(); } catch (h) { hata.textContent = hataMetni(h); hata.hidden = false; tamam.disabled = false; }
    });
    d.append(el("div", { class: "sy-dialog-govde" }, el("h3", { class: "sy-dialog-baslik", text: "Eski biçimli mesaj yedeği" }),
      el("p", { class: "muted", text: "Bu yedek eski sürümde bir yedekleme parolasıyla şifrelenmiş. Parolayı gir; bundan sonraki yedekler yalnızca Yedek Kurtarma Kodu ister." }), girdi, hata, el("div", { class: "sy-dialog-eylem" }, vazgec, tamam)));
    d.addEventListener("close", () => { girdi.value = ""; d.remove(); coz(sonuc); });
    document.body.append(d); d.showModal(); girdi.focus();
  });
}

/** Seçilen dosyalardan mesaj yedeklerini ayırır (tekil .json ya da ZIP içindeki mesajlar/mesajlarim.parolali.json). Dönüş: { kalan, yedekler } */
async function mesajYedekleriniAyir(liste) {
  const kalan = [], yedekler = [];
  for (const f of liste) {
    try {
      if (/\.zip$/i.test(f.name)) {
        const z = await zipAc(f); const g = z.bul(MESAJ_YEDEK_YOLU);
        if (g) { const n = JSON.parse(await z.metin(g)); if (mesajYedegiMi(n)) yedekler.push({ ad: f.name, nesne: n }); }
        kalan.push(f); continue;
      }
      if (/\.json$/i.test(f.name) && f.size < 256 * 1024 * 1024) {
        const bas = await f.slice(0, 400).text();
        if (bas.includes("aea-mesaj-yedegi")) { const n = JSON.parse(await f.text()); if (mesajYedegiMi(n)) { yedekler.push({ ad: f.name, nesne: n }); continue; } }
      }
    } catch { /* ayrıştırılamadı: normal dosya gibi davran */ }
    kalan.push(f);
  }
  return { kalan, yedekler };
}

export async function icAktarCiz(kok, mesaj, { uye = false } = {}) {
  let uid = null;
  if (uye) {
    const { data: o } = await supabase.auth.getUser();
    uid = o?.user?.id || null;
    if (!uid) { kok.replaceChildren(el("p", { class: "auth-message error", text: "Oturum bulunamadı." })); return; }
  }
  const ctx = { uye, uid };
  const { data: sema, error: se } = await supabase.rpc(uye ? "uye_geri_yukleme_tablolari" : "sistem_geri_yukleme_tablolari");
  if (se) { kok.replaceChildren(el("p", { class: "auth-message error", text: hataMetni(se) })); return; }

  let plan = null;
  let denetci = null;
  const girdi = el("input", { type: "file", multiple: true, hidden: true, "aria-label": "Yedek veya dosya seç" });
  const surukle = el("div", { class: "sy-ia-birak", role: "button", tabindex: "0", "aria-label": "Yedek dosyalarını seç ya da buraya bırak" },
    ikon("yukle"), el("strong", { text: "Tam yedek (.zip), mesaj yedeği (.json) ya da tekil dosyalar seç / buraya bırak" }),
    el("span", { class: "muted", text: "Tek yükleme alanı: ZIP yedeği, mesaj yedeği JSON'ı, tablo JSON'ları, PDF/görsel/.sifreli dosyalar. Şifreli mesaj varsa yalnızca 16 haneli Yedek Kurtarma Kodu istenir. Dosyalar tarayıcında okunur; yalnızca onayladığın kayıtlar yazılır." }));
  const durum = el("p", { class: "muted sy-not", role: "status", "aria-live": "polite" });
  const planKutu = el("div", { class: "sy-ia-plan" });
  const sonucKutu = el("div", { class: "sy-ia-sonuc" });
  const profilKutu = el("div", { class: "sy-ia-profil" });
  let mod = "eksikleri";

  const modSec = (deger, baslik, acik) => {
    const r = el("input", { type: "radio", name: "sy-ia-mod", value: deger, checked: deger === mod });
    r.addEventListener("change", () => { mod = deger; });
    return el("label", { class: "sy-secenek sy-secenek--kucuk" }, r, el("span", { class: "sy-secenek-metin" }, el("strong", { text: baslik }), el("small", { text: acik })));
  };

  /** Mesaj yedeği: yeni biçim YALNIZCA 16 haneli Yedek Kurtarma Kodu ister; eski (parolalı) biçim küçük bir parola penceresi açar. */
  async function mesajYedegiAkisi({ ad, nesne }) {
    const bitti = (r) => mesaj(`${ad}: ${r.sohbet} sohbet (${r.mesaj} mesaj) bu hesabın anahtarıyla yeniden şifrelenip içe aktarıldı${r.atlanan ? `; ${r.atlanan} sohbet zaten içe aktarılmıştı` : ""}. Sohbet / Mesajlar'da arşiv sohbeti olarak görünür.`, "success");
    const ilerle = (m) => { durum.textContent = m; };
    try {
      const r = mesajYedegiKodluMu(nesne)
        ? await kodSor({ baslik: "Mesaj yedeği — Yedek Kurtarma Kodu", aciklama: `${ad} dosyasındaki ${nesne.sohbetler.length} sohbet şifreli. Yedeği alırken kullandığın 16 haneli Yedek Kurtarma Kodunu gir.`, tamamMetin: "Mesajları içe aktar", dogrula: (kod) => mesajYedeginiIceAktar(nesne, kod, ilerle) })
        : await eskiParolaSor((parola) => mesajYedeginiIceAktar(nesne, parola, ilerle));
      if (r) bitti(r);
    } catch (h) { mesaj(hataMetni(h)); } finally { durum.textContent = ""; }
  }

  /** ZIP içinde profil/_yedek/profil.json varsa (Profil bileşeni) ayrı bir "Profili geri yükle" kartı gösterir. Tablolar tahmin edilmez: profil kendi içe aktarıcısıyla (R2 dosyaları dahil) yüklenir. */
  async function profilTara(liste0) {
    for (const f of liste0) {
      if (!/\.zip$/i.test(f.name || "")) continue;
      try {
        const Y = await import("../profil/yedek-paketi.js"), depo = await import("../profil/depo.js"), A = await import("../profil/belge-araclari.js");
        let paket; try { paket = await Y.paketiAc(f); } catch { continue; }
        const dr = await depo.yukle(), oz = Y.iceAktarOzeti(paket, dr);
        const b = dugme({ metin: "Profili geri yükle…", ikonAdi: "geri", tur: "birincil", kucuk: true });
        b.addEventListener("click", () => A.iceAktarDialogu(dr, (m) => mesaj(m), null, f));
        profilKutu.append(el("div", { class: "sy-bilgi" }, ikon("kalkan"), el("span", { text: `Bu ZIP'te Profil bulundu: ${oz.belge} belge, ${oz.baglanti} bağlantı, ${oz.klasor} klasör (${oz.yeniBelge + oz.yeniBaglanti + oz.yeniKlasor} yeni). Belgeler ve R2 dosyaları ayrı, güvenli bir akışla geri yüklenir.` }), b));
      } catch (h) { profilKutu.append(el("p", { class: "muted sy-not", text: `Profil denetlenemedi: ${hataMetni(h)}` })); }
    }
  }

  /** İzlediklerim/Okuduklarım D1'de durur: kendi karşılaştırmalı önizlemesiyle aktarılır (tablo geri yüklemesinden ayrı). */
  function izlemeKarti(f) {
    const alan = el("div", { class: "sy-ia-profil" });
    const b = dugme({ metin: "Karşılaştır…", ikonAdi: "geri", tur: "birincil", kucuk: true });
    b.addEventListener("click", async () => {
      b.disabled = true;
      try {
        const paket = await dosyadanPaket(f, /okuma|okudu/i.test(f.name) ? "okuma" : "izleme", tabloZipAc);
        await onizlemeKur(alan, paket, { istek: (yol, govde) => izlemeIstek(yol, JSON.stringify(govde)), bitti: (m) => mesaj(m, "success") });
      } catch (h) { mesaj(`${f.name}: ${hataMetni(h)}`); b.disabled = false; }
    });
    profilKutu.append(el("div", { class: "sy-bilgi" }, ikon("kalkan"), el("span", { text: `${f.name}: İzlediklerim/Okuduklarım verisi bulundu. Onaylamadan hiçbir şey yazılmaz.` }), b), alan);
  }

  async function dosyaAl(liste0) {
    doldur(sonucKutu, );
    doldur(profilKutu, );
    plan = null;
    doldur(planKutu, );
    if (!liste0.length) return;
    if (!uye) await profilTara(liste0);
    let kaynak = liste0;
    if (!uye) {
      const a = await izlemeDosyalariniAyir(liste0);
      kaynak = a.kalan;
      for (const f of a.izleme) izlemeKarti(f);
    }
    const { kalan: liste, yedekler } = await mesajYedekleriniAyir(kaynak);
    for (const y of yedekler) await mesajYedegiAkisi(y);
    if (!liste.length) return;
    try {
      plan = await analizEt(liste, sema, (m) => { durum.textContent = m; }, ctx);
      try { plan.rewrap = await Rewrap.tespit(plan, uid || (await supabase.auth.getUser()).data?.user?.id); } catch { plan.rewrap = null; } // başka hesaba/altyapıya ait şifreli veri mi?
      durum.textContent = "";
      planCiz();
    } catch (h) { durum.textContent = ""; mesaj(`Analiz başarısız: ${hataMetni(h)}`); }
  }

  function planCiz() {
    const tSatir = plan.tablolar.map((t) => {
      const k = el("input", { type: "checkbox", checked: true, "aria-label": `${t.tablo} tablosunu geri yükle` });
      k.addEventListener("change", () => { t.secili = k.checked; });
      t.secili = true;
      return el("li", { class: "sy-ia-satir" }, k,
        el("code", { text: t.tablo }),
        MAKBUZ_TABLOLARI.has(t.tablo) ? el("span", { class: "sy-rozet", title: "KVKK silme makbuzu yedeği: mevcut makbuzlar ezilmez; mühür (belge_sha256_hash) aynı alanlardan yeniden hesaplanıp korunur." }, "🧾 silme makbuzu") : null,
        el("span", { class: "muted", text: `${t.satirlar.length.toLocaleString("tr-TR")} satır · ${t.yontem}` }),
        t.korumali ? el("span", { class: "sy-rozet sy-rozet--uyari", title: "Korumalı tablo: yalnızca eksik satırlar eklenir, mevcutlar ezilmez." }, "🔒 yalnızca eksikler") : null);
    });
    const rSatir = plan.r2.map((r) => {
      const k = el("input", { type: "checkbox", checked: !!r.kaynak, disabled: !r.kaynak && !r.adaylar, "aria-label": `${r.ad} dosyasını geri yükle` });
      r.secili = !!r.kaynak;
      k.addEventListener("change", () => { r.secili = k.checked; });
      let hedef;
      if (r.kaynak) hedef = el("span", { class: "muted", text: `${R2_KAYNAK_ADLARI[r.kaynak]} · ${r.etiket || r.anahtar}` });
      else {
        const s = el("select", { "aria-label": `${r.ad} için hedef` }, el("option", { value: "", text: "— hedef seç —" }),
          ...r.adaylar.map((a, i) => el("option", { value: String(i), text: `${R2_KAYNAK_ADLARI[a.kaynak]} · ${a.etiket || a.anahtar}` })));
        s.addEventListener("change", () => { const a = r.adaylar[Number(s.value)]; r.kaynak = a ? a.kaynak : null; r.anahtar = a?.anahtar; r.secili = !!a; k.checked = !!a; });
        hedef = s;
      }
      return el("li", { class: "sy-ia-satir" }, k, el("span", { class: "sy-ia-ad", text: r.ad }), el("span", { class: "muted", text: bayt(r.boyut) }), hedef);
    });
    const basla = dugme({ metin: "Geri yüklemeyi başlat", ikonAdi: "geri", tur: "birincil", disabled: !plan.tablolar.length && !plan.r2.length });
    basla.addEventListener("click", () => calistir(basla));
    doldur(planKutu, 
      el("h3", { text: "Analiz sonucu" }),
      Rewrap.seritCiz(plan.rewrap),
      plan.tablolar.length ? el("div", {}, el("strong", { text: "Veritabanı tabloları" }), el("ul", { class: "sy-ia-liste" }, tSatir)) : null,
      plan.r2.length ? el("div", {}, el("strong", { text: "R2 dosyaları" }), el("ul", { class: "sy-ia-liste" }, rSatir)) : null,
      plan.notlar.length ? el("div", { class: "sy-bilgi sy-bilgi--uyari" }, ikon("uyari"), el("ul", { class: "sy-ia-notlar" }, plan.notlar.slice(0, 30).map((n) => el("li", { text: n })))) : null,
      !plan.tablolar.length && !plan.r2.length ? el("p", { class: "auth-message error", text: "Geri yüklenebilecek bir şey bulunamadı." }) : null,
      el("div", { class: "sy-secenekler" }, el("strong", { text: "Çakışma yönetimi" }),
        modSec("eksikleri", "Yalnızca eksikleri tamamla", "Mevcut kayıt/dosya olduğu gibi kalır; yalnızca olmayanlar eklenir. (Önerilen)"),
        modSec("uzerine", "Üzerine yaz", "Aynı kimlikli kayıtlar ve aynı yoldaki dosyalar yedektekiyle DEĞİŞTİRİLİR. Korumalı tablolarda uygulanmaz.")),
      el("div", { class: "sy-eylemler" }, basla)
    );
  }

  async function calistir(basla) {
    let tSec = plan.tablolar.filter((t) => t.secili);
    let rSec = plan.r2.filter((r) => r.secili && r.kaynak);
    if (!tSec.length && !rSec.length) return mesaj("Geri yüklenecek bir öğe seç.");
    const tamam = await onayIste({
      baslik: mod === "uzerine" ? "Mevcut veriler yedektekiyle EZİLSİN mi?" : "Eksik veriler geri yüklensin mi?",
      metin: [`${tSec.length} tablo (${tSec.reduce((n, t) => n + t.satirlar.length, 0).toLocaleString("tr-TR")} satır) ve ${rSec.length} R2 dosyası işlenecek.`,
        mod === "uzerine" ? "Üzerine yazma geri alınamaz; önce güncel bir yedek almanı öneririz." : "Mevcut kayıtlara dokunulmaz.", "İşlem denetim günlüğüne kaydedilir."],
      tamam: "Başlat", tehlike: mod === "uzerine",
    });
    if (!tamam) return;

    basla.disabled = true;
    denetci = new AbortController();
    const iptal = dugme({ metin: "İptal", ikonAdi: "durdur", tur: "ikincil", kucuk: true });
    iptal.addEventListener("click", () => denetci?.abort());
    const asama = el("p", { class: "sy-asama", text: "Başlıyor…" });
    // ADIM ADIM DURUM: belirli ilerleme çubuğu + biten adımların canlı günlüğü (tablolar sırayla, sonra R2 dosyaları).
    const toplamIs = Math.max(1, tSec.reduce((n, t) => n + t.satirlar.length, 0) + rSec.length);
    let bitenIs = 0;
    const cubuk = el("progress", { class: "sy-cubuk", max: String(toplamIs), value: "0", "aria-label": "Geri yükleme ilerlemesi" });
    const gunluk = el("ul", { class: "sy-ia-notlar sy-ia-log", "aria-live": "polite" });
    const logla = (m) => { gunluk.append(el("li", { text: m })); gunluk.scrollTop = gunluk.scrollHeight; };
    doldur(sonucKutu, cubuk, asama, gunluk, iptal);

    const rapor = { tablolar: {}, dosyalar: { yazildi: 0, atlandi: 0, hata: [] }, mod };
    let islem = null;
    let rwSonuc = null; // yeniden zarflama (farklı hesap/altyapı): ham anahtar baytları R2 yazımları bitene dek tutulur
    try {
      if (!uye) { // denetim günlüğü yalnızca Site Sahibi işlemleri için (üyenin kendi geri yüklemesi kendi verisidir)
        const b = await supabase.rpc("sistem_islem_baslat", { p_tur: "geri_yukleme", p_ayrinti: { mod, tablolar: tSec.map((t) => t.tablo), dosya: rSec.length } });
        if (b.error) throw b.error;
        islem = b.data;
      }
      const iptalKontrol = () => { if (denetci.signal.aborted) throw new DOMException("İptal edildi", "AbortError"); };

      // 0) FARKLI HESAP / ALTYAPI: Yedek Kurtarma Kodu → eski notlar/sohbetler/ekler bu hesabın anahtarlarına YENİDEN ZARFLANIR (tarayıcıda).
      if (plan.rewrap?.yabanci) {
        asama.textContent = "Yedek Kurtarma Kodu bekleniyor…";
        const kimlik = uid || (await supabase.auth.getUser()).data?.user?.id;
        rwSonuc = await Rewrap.calistir(plan, { uid: kimlik }, { logla, asama: (m) => { asama.textContent = m; } });
        rapor.yenidenZarflama = rwSonuc.rapor;
        tSec = plan.tablolar.filter((t) => t.secili);
        rSec = plan.r2.filter((r) => r.secili && r.kaynak);
        cubuk.max = String(Math.max(1, tSec.reduce((n, t) => n + t.satirlar.length, 0) + rSec.length));
      }

      // 1) tablolar — en çok 3 tur; FK hatası alan tablolar sonraki turda "eksikleri" kipiyle tekrar denenir
      let bekleyen = tSec;
      for (let tur = 1; tur <= 4 && bekleyen.length; tur++) {
        const sonraki = [];
        for (const t of bekleyen) {
          const m = tur === 1 ? mod : "eksikleri";
          const top = rapor.tablolar[t.tablo] || { eklenen: 0, guncellenen: 0, atlanan: 0, hatali: 0, hatalar: [] };
          let hataliBu = 0;
          const d1Tablo = !isDemoMode && ["notlar", "not_kasasi", "not_ek_kayitlari", "gundem_kullanici"].includes(t.tablo);   // bunlar D1'de
          const akTablo = !isDemoMode && AKADEMIK_D1.has(t.tablo);
          const adim = t.tablo === "gundem_kullanici" && d1Tablo ? 3 : d1Tablo ? 10 : SAYFA;   // Gündem: üye başına çok sorgu (Worker sınırı)
          for (let i = 0; i < t.satirlar.length; i += adim) {
            iptalKontrol();
            asama.textContent = `Tablo ${t.tablo} (tur ${tur}) — ${Math.min(i + adim, t.satirlar.length)}/${t.satirlar.length}`;
            const yorumOwner = !uye && t.tablo === "yorumlar";   // 0140: başka veritabanına da dönebilir (olmayan kullanıcı → sahipsiz; imzayla eşleşme; yanıt zinciri)
            const { data, error } = akTablo
              ? await akademikYukle(t.tablo, t.satirlar.slice(i, i + adim), m)
              : d1Tablo
              ? await d1Yukle(t.tablo, t.satirlar.slice(i, i + adim), m, uye ? uid : null)
              : yorumOwner
              ? await supabase.rpc("yorum_geri_yukle", { p_satirlar: yorumSirala(t.satirlar).slice(i, i + SAYFA), p_mod: m === "uzerine" ? "uzerine" : "eksikleri" })
              : await supabase.rpc(uye ? "uye_geri_yukle_tablo" : "sistem_geri_yukle_tablo", { p_tablo: t.tablo, p_satirlar: t.satirlar.slice(i, i + SAYFA), p_mod: m });
            if (error) throw new Error(`${t.tablo}: ${hataMetni(error)}`);
            top.eklenen += data.eklenen; top.guncellenen += data.guncellenen; hataliBu += data.hatali;
            if (tur === 1) { bitenIs += Math.min(adim, t.satirlar.length - i); cubuk.value = bitenIs; }
            if (tur === 1) top.atlanan += data.atlanan;
            for (const h of data.hatalar || []) if (top.hatalar.length < 5 && !top.hatalar.includes(h)) top.hatalar.push(h);
          }
          top.hatali = hataliBu; // son turdaki kalan hata
          logla(`${hataliBu ? "⚠️" : "✓"} ${t.tablo} (tur ${tur}): +${top.eklenen} eklendi · ${top.guncellenen} güncellendi${hataliBu ? ` · ${hataliBu} hatalı → ${tur < 4 ? "sonraki turda yeniden denenecek" : "raporlandı"}` : ""}`);
          rapor.tablolar[t.tablo] = top;
          if (hataliBu && tur < 4) sonraki.push(t);
        }
        bekleyen = sonraki;
      }

      // 1b) yorumlar: üst yorumu sonradan gelen yanıtları bağla (sayfa sırası fark etse bile zincir eksiksiz kalır)
      const yt = !uye && tSec.find((t) => t.tablo === "yorumlar");
      if (yt) {
        const esl = yt.satirlar.filter((x) => x?.ust_id).map((x) => ({ id: x.id, ust_id: x.ust_id }));
        for (let i = 0; i < esl.length; i += 1000) { const { error } = await supabase.rpc("yorum_yanit_bagla", { p_eslemeler: esl.slice(i, i + 1000) }); if (error) logla(`⚠️ yorum yanıt bağlama: ${hataMetni(error)}`); }
        if (esl.length) logla(`✓ yorumlar: ${esl.length} yanıt bağlantısı denetlendi`);
      }

      // 2) R2 dosyaları (tek tek; Worker gövde sınırı aşılırsa o dosya "hata" olarak raporlanır, diğerleri sürer)
      let n = 0;
      for (const r of rSec) {
        iptalKontrol();
        n += 1;
        asama.textContent = `R2 dosyası ${n}/${rSec.length}: ${r.ad}`;
        cubuk.value = ++bitenIs;
        try {
          const blob = await r.al();
          const res = await workerFetch(`${uye ? "/uye/yukle" : "/r2/yukle"}?b=${r.kaynak}&k=${encodeURIComponent(r.anahtar)}&m=${mod}`, { yontem: "PUT", govde: blob, sinyal: denetci.signal });
          const g = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(g.error || `HTTP ${res.status}`);
          if (g.durum === "atlandi") rapor.dosyalar.atlandi += 1; else rapor.dosyalar.yazildi += 1;
        } catch (h) {
          if (h?.name === "AbortError") throw h;
          rapor.dosyalar.hata.push(`${r.ad}: ${trHata(h)}`);
        }
      }
      if (rSec.length) logla(`✓ R2: ${rapor.dosyalar.yazildi} yazıldı · ${rapor.dosyalar.atlandi} zaten vardı · ${rapor.dosyalar.hata.length} hata`);
      const hatali = Object.values(rapor.tablolar).reduce((x, t) => x + t.hatali, 0) + rapor.dosyalar.hata.length;
      if (islem) await supabase.rpc("sistem_islem_bitir", { p_id: islem, p_basarili: true, p_ozet: { tablolar: rapor.tablolar, dosyalar: { yazildi: rapor.dosyalar.yazildi, atlandi: rapor.dosyalar.atlandi, hata: rapor.dosyalar.hata.length } } });
      raporCiz(rapor);
      mesaj(hatali ? `Geri yükleme bitti; ${hatali} kayıt/dosya aktarılamadı (raporda).` : "Geri yükleme tamamlandı.", hatali ? "error" : "success");
    } catch (h) {
      if (islem) { try { await supabase.rpc("sistem_islem_bitir", { p_id: islem, p_basarili: false, p_ozet: { hata: String(trHata(h)).slice(0, 300) } }); } catch { /* best-effort */ } }
      raporCiz(rapor);
      mesaj(h?.name === "AbortError" ? "Geri yükleme iptal edildi (o ana dek yazılanlar kalır; işlem tekrarlanabilir)." : `Geri yükleme durdu: ${hataMetni(h)}`);
    } finally {
      denetci = null;
      basla.disabled = false;
      rwSonuc?.temizle?.(); // eski DEK / RSA özel anahtar baytlarını sıfırla
      // gizlilik/bellek: yedek içeriğini bellekten bırak
      for (const t of plan?.tablolar || []) t.satirlar = [];
      for (const r of plan?.r2 || []) r.al = null;
      plan = null;
    }
  }

  function raporCiz(r) {
    const tab = Object.entries(r.tablolar);
    const indir = dugme({ metin: "Raporu indir (JSON)", ikonAdi: "indir", tur: "ikincil", kucuk: true });
    indir.addEventListener("click", () => {
      const u = URL.createObjectURL(new Blob([JSON.stringify(r, null, 2)], { type: "application/json" }));
      const a = el("a", { href: u, download: `geri-yukleme-raporu-${new Date().toISOString().slice(0, 10)}.json` });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(u), 30000);
    });
    doldur(sonucKutu, 
      el("h3", { text: "Geri yükleme raporu" }),
      tab.length ? el("ul", { class: "sy-ia-liste" }, tab.map(([ad, t]) => el("li", { class: "sy-ia-satir" }, el("code", { text: ad }),
        el("span", { class: "muted", text: `+${t.eklenen} eklendi · ${t.guncellenen} güncellendi · ${t.atlanan} zaten vardı${t.hatali ? ` · ${t.hatali} HATALI` : ""}` }),
        t.hatalar.length ? el("small", { class: "muted", text: t.hatalar[0] }) : null))) : null,
      el("p", { text: `R2: ${r.dosyalar.yazildi} yazıldı · ${r.dosyalar.atlandi} zaten vardı · ${r.dosyalar.hata.length} hata` }),
      r.dosyalar.hata.length ? el("ul", { class: "sy-ia-notlar" }, r.dosyalar.hata.slice(0, 20).map((h) => el("li", { text: h }))) : null,
      indir
    );
    doldur(planKutu, );
  }

  surukle.addEventListener("click", () => girdi.click());
  surukle.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); girdi.click(); } });
  for (const o of ["dragenter", "dragover"]) surukle.addEventListener(o, (e) => { e.preventDefault(); surukle.classList.add("sy-ia-birak--ustte"); });
  for (const o of ["dragleave", "drop"]) surukle.addEventListener(o, (e) => { e.preventDefault(); surukle.classList.remove("sy-ia-birak--ustte"); });
  surukle.addEventListener("drop", (e) => { if (e.dataTransfer?.files?.length) dosyaAl([...e.dataTransfer.files]); });
  girdi.addEventListener("change", () => { const l = [...girdi.files]; girdi.value = ""; dosyaAl(l); });

  kok.replaceChildren(
    el("p", { class: "sy-bilgi" }, ikon("kalkan"), el("span", { text: uye ? "Kendi yedeğini (indirdiğin ZIP ya da tek tek dosyalar) kendi hesabına geri yükle. Hesabını silip yeniden açtıysan da çalışır: kayıtlar yeni hesabına bağlanır. Yalnızca notlar, kaynaklar ve dosyalar geri yüklenir; hesap/rol/yetki bilgileri yüklenmez." : "Yalnızca Site Sahibi. Tablolar veritabanında, dosyalar Worker üzerinden R2'ye yazılır; her işlem günlüğe kaydedilir. Auth hesapları (giriş bilgileri) yedekten geri yüklenemez." })),
    surukle, girdi, durum, profilKutu, planKutu, sonucKutu
  );
}
