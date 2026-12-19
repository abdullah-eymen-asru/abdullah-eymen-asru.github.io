/*
 * assets/js/silme-makbuzu/makbuz-belge.js — Silme Makbuzu / Resmi İmha Tutanağı BELGE ÜRETİCİSİ (migration 0164).
 *
 * Tek kaynak: hem kullanıcıya (silme sonrası anında indirme) hem Yönetim Paneli'ne (tekil + toplu export) aynı belge biçimlerini üretir:
 *   • TXT  — Resmi İmha Tutanağı        • JSON — Doğrulanabilir Denetim Paketi (paket SHA-256 özetiyle)
 *   • CSV  — Excel uyumlu (UTF-8 BOM)   • PDF  — Yazdırılabilir tutanak (tarayıcı "Yazdır → PDF olarak kaydet")
 * Makbuzda AÇIK kişisel veri yoktur (isim, e-posta, ham IP YOK) — yalnızca tuzlanmış SHA-256 kimlik özeti.
 * CSP: innerHTML / inline stil / inline betik YOK. Yazdırma, sayfaya geçici bir DOM alanı ekleyip (stiller hesap-silme.css @media print) window.print() çağırır.
 */

export const BELGE_BASLIK = "6698 SAYILI KVKK VE İLGİLİ YÖNETMELİK KAPSAMINDA KİŞİSEL VERİ SİLME VE İMHA TUTANAĞI";
export const VERI_SORUMLUSU = "Abdullah Eymen Asru — Site Yönetimi";
export const HUKUKI_DAYANAK =
  "6698 sayılı KVKK Madde 7 ve Madde 11; Kişisel Verilerin Silinmesi, Yok Edilmesi veya Anonim Hale Getirilmesi Hakkında Yönetmelik; 5651 sayılı Kanun (güvenlik/trafik kayıtlarının saklanması).";
export const HASH_ACIKLAMA =
  "Kimlik özeti, ilgili kişinin e-posta adresinin sunucuya özel gizli tuzla tek yönlü SHA-256 ile özetlenmesiyle üretilmiştir; e-posta adresi bu belgede veya sistemde makbuz olarak SAKLANMAZ. " +
  "İlgili kişi kendi e-posta adresini ibraz ettiğinde sistem yöneticisi, aynı tuzla yeniden hesaplanan özeti bu değerle karşılaştırarak kaydın o kişiye ait olduğunu doğrulayabilir.";
export const TALIMAT_BASLIK = "RESMİ BAŞVURU VE DOĞRULAMA TALİMATI";
/** Makbuzun ilgili kişiye ait olduğunu doğrulatmak için resmi başvuruda sunulacak 3 öğe. */
export function talimatMaddeleri(m) {
  return [
    `1. Makbuz numarası: ${m.makbuz_no}`,
    "2. Kayıtlı e-posta adresiniz (sistem, adresi gizli tuzla özetleyip kimlik_hash ile eşleştirir; adres saklanmaz).",
    `3. Anonim kimlik özeti (kimlik_hash): ${m.kimlik_hash || "—"}  —  veya belge bütünlük mührü (belge_sha256_hash): ${m.belge_sha256_hash || "—"}`,
  ];
}
export const TALIMAT_GIRIS = "Bu makbuza ilişkin resmi başvuruda (KVKK Madde 11 / Google Play veri silme doğrulaması) aşağıdaki üç bilgiyi Site Yönetimi'ne iletiniz:";
export const ETIKETLER = {
  kaynak: { kullanici_paneli: "Kullanıcı Paneli", google_play_web: "Google Play Web Sayfası", google_oauth: "Google OAuth Doğrulamalı Silme", yonetici: "Yönetici İşlemi" },
  tur: { tam_hesap: "Tam Hesap Silme", kismi_veri: "Kısmi Veri Temizliği" },
  yontem: { parola: "Parola ile yeniden giriş", eposta_otp: "E-posta doğrulama kodu/bağlantısı", google_oauth: "Google ile yeniden doğrulama", onay_metni: "Onay metni (HESABIMI SİL)", yonetici: "Yönetici yetkisi", bilinmiyor: "Oturum doğrulaması" },
  rol: { uye: "Üye (ilgili kişi)", owner: "Site Sahibi (owner)", admin: "Yönetici (admin)", sistem: "Sistem" },
};
const et = (grup, k) => ETIKETLER[grup][k] || String(k ?? "—");

/** Özet (hex). alg: "SHA-256" | "SHA-384" | "SHA-512". crypto.subtle yoksa (çok eski tarayıcı) null döner. */
export async function ozetHex(metin, alg = "SHA-384") {
  try {
    const buf = await crypto.subtle.digest(alg, new TextEncoder().encode(String(metin)));
    return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
  } catch { return null; }
}
/** Geriye dönük uyumluluk: eski belgelerdeki SHA-256 özetlerini doğrulamak için. */
export const sha256Hex = (metin) => ozetHex(metin, "SHA-256");
/** Kaydın mühür türü: sunucu 'belge_hash_alg' verir; yoksa (eski kayıt) SHA-256. */
const muhurEtiketi = (m) => (m && m.belge_hash_alg === "sha384" ? "SHA-384" : "SHA-256");

/** İşlem zamanını (UTC ISO) Gün.Ay.Yıl / Saat:Dk:Sn / dilim olarak ayırır. */
export function zamanParcalari(m) {
  const d = new Date(m.islem_zamani_utc || m.islem_zamani);
  if (Number.isNaN(d.getTime())) return { tarih: "—", saat: "—", dilim: "—", tr: m.islem_zamani_tr || "—", utc: m.islem_zamani_utc || "—" };
  const p = new Intl.DateTimeFormat("tr-TR", { timeZone: "Europe/Istanbul", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(d);
  const g = (t) => p.find((x) => x.type === t)?.value || "";
  const ms = String(d.getUTCMilliseconds()).padStart(3, "0");
  return { tarih: `${g("day")}.${g("month")}.${g("year")}`, saat: `${g("hour")}:${g("minute")}:${g("second")}.${ms}`, dilim: "UTC+3 (Europe/Istanbul)", tr: m.islem_zamani_tr, utc: m.islem_zamani_utc || d.toISOString() };
}
export function kacGunOnce(m, simdi = Date.now()) {
  if (typeof m.kac_gun_once === "number") return m.kac_gun_once;
  const t = new Date(m.islem_zamani_utc || m.islem_zamani).getTime();
  return Number.isNaN(t) ? null : Math.max(0, Math.floor((simdi - t) / 86400000));
}
export function saklamaBitisTr(m) {
  const d = new Date(m.saklama_bitis);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("tr-TR", { timeZone: "Europe/Istanbul", day: "2-digit", month: "2-digit", year: "numeric" }).format(d);
}
const liste = (a) => (Array.isArray(a) && a.length ? a.join("; ") : "—");

/** Tüm biçimlerin ortak alan listesi: [etiket, değer]. */
export function belgeAlanlari(m) {
  const z = zamanParcalari(m);
  const g = kacGunOnce(m);
  return [
    ["Tutanak / Makbuz No", m.makbuz_no],
    ["İşlem Tarihi (Gün.Ay.Yıl)", z.tarih],
    ["İşlem Saati (Saat:Dakika:Saniye.ms)", z.saat],
    ["Zaman Dilimi", z.dilim],
    ["İşlem Zamanı (UTC+3)", z.tr],
    ["İşlem Zamanı (ISO-8601 UTC)", z.utc],
    ["Kaç Gün Önce", g == null ? "—" : `${g} gün önce`],
    ["Silme Kaynağı", et("kaynak", m.silme_kaynagi)],
    ["Silme Türü", et("tur", m.silme_turu)],
    ["Kimlik Doğrulama Yöntemi", et("yontem", m.dogrulama_yontemi)],
    ["İşlemi Yapan Rol", et("rol", m.islem_rolu)],
    ["Anonim Kimlik Özeti (kimlik_hash, tuzlu SHA-256)", m.kimlik_hash],
    ["İmha Edilen Veri Kategorileri", liste(m.silinen_kategoriler)],
    ["Sistem Katmanları", liste(m.sistem_katmanlari)],
    ["Saklama Süresi Bitişi (ayarlı saklama süresine göre)", saklamaBitisTr(m)],
    [`Kayıt Bütünlük Mührü (belge_sha256_hash alanı, tür: ${muhurEtiketi(m)})`, m.belge_sha256_hash],
  ];
}

/** TXT — Resmi İmha Tutanağı (bir ya da birden çok kayıt). Sonuna belge özeti (SHA-256) + oluşturulma damgası eklenir. */
export async function makbuzMetni(kayitlar) {
  const dizi = Array.isArray(kayitlar) ? kayitlar : [kayitlar];
  const cizgi = "=".repeat(78), ince = "-".repeat(78);
  const satirlar = [cizgi, BELGE_BASLIK, cizgi, "", `Veri Sorumlusu : ${VERI_SORUMLUSU}`, `Hukuki Dayanak : ${HUKUKI_DAYANAK}`, `Belge Sayısı   : ${dizi.length}`, ""];
  dizi.forEach((m, i) => {
    satirlar.push(ince, `KAYIT ${i + 1} / ${dizi.length}`, ince);
    for (const [e, d] of belgeAlanlari(m)) satirlar.push(`${e}: ${d ?? "—"}`);
    satirlar.push("", "Hash Doğrulama Açıklaması:", HASH_ACIKLAMA, "", TALIMAT_BASLIK, TALIMAT_GIRIS, ...talimatMaddeleri(m), "");
  });
  const olusturma = new Date().toISOString();
  const govde = satirlar.join("\n");
  const metin = govde + "\n" + olusturma;
  const ozet = await sha256Hex(metin);
  const ozet384 = await ozetHex(metin, "SHA-384");   // kriptografik çeviklik: eski doğrulayıcılar için SHA-256, yeni için SHA-384
  return `${govde}\n${ince}\nBELGE BÜTÜNLÜK MÜHRÜ\nSHA-256 Digest : ${ozet || "(hesaplanamadı)"}\nSHA-384 Digest : ${ozet384 || "(hesaplanamadı)"}\nOluşturulma    : ${olusturma} (UTC)\n(Özet, bu satırdan önceki metin + oluşturulma zaman damgası üzerinden hesaplanmıştır.)\n${ince}\n\nResmi İmza / Kaşe: ______________________________\n`;
}

/** JSON — Doğrulanabilir Denetim Paketi. paket_sha256 = "kayitlar" dizisinin kanonik JSON'unun SHA-256 özeti. */
export async function makbuzJson(kayitlar) {
  const dizi = (Array.isArray(kayitlar) ? kayitlar : [kayitlar]).map((m) => {
    const { kac_gun_once, ...temiz } = m; // kac_gun_once anlık değerdir, kanıt paketine girmez
    return temiz;
  });
  const talimat = { baslik: TALIMAT_BASLIK, aciklama: TALIMAT_GIRIS, kayitlar: dizi.map((m) => ({ makbuz_no: m.makbuz_no, kayitli_eposta_adresi: "(ilgili kişi ibraz eder; sistem tuzla özetleyip kimlik_hash ile eşleştirir)", kimlik_hash: m.kimlik_hash || null, belge_sha256_hash: m.belge_sha256_hash || null })) };
  const kayitMetni = JSON.stringify(dizi);
  const olusturma = new Date().toISOString();
  return JSON.stringify({
    paket_turu: "kvkk_silme_imha_denetim_paketi",
    baslik: BELGE_BASLIK,
    veri_sorumlusu: VERI_SORUMLUSU,
    hukuki_dayanak: HUKUKI_DAYANAK,
    hash_dogrulama_aciklamasi: HASH_ACIKLAMA,
    resmi_basvuru_ve_dogrulama_talimati: talimat,
    olusturulma_utc: olusturma,
    belge_sayisi: dizi.length,
    paket_sha256: await sha256Hex(kayitMetni),
    paket_sha384: await ozetHex(kayitMetni, "SHA-384"),
    paket_sha256_aciklama: "SHA-256 (paket_sha256) ve SHA-384 (paket_sha384) = özet( JSON.stringify(kayitlar) ) — kayitlar dizisi bu dosyadaki haliyle yeniden serileştirilip özetlenerek doğrulanır.",
    kayitlar: dizi,
  }, null, 2);
}

/** CSV — Excel için UTF-8 BOM + noktalı virgül ayracı (TR yerel ayarı). Formül enjeksiyonuna karşı = + - @ ile başlayanlar kaçırılır. */
export function makbuzCsv(kayitlar) {
  const dizi = Array.isArray(kayitlar) ? kayitlar : [kayitlar];
  const kacir = (v) => {
    let s = String(v ?? "");
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return `"${s.replace(/"/g, '""')}"`;
  };
  const baslik = ["Tutanak No", "İşlem Tarihi", "İşlem Saati", "Zaman Dilimi", "ISO-8601 UTC", "Kaynak", "Tür", "Doğrulama Yöntemi", "İşlemi Yapan Rol", "Kimlik Özeti (kimlik_hash)", "Kategoriler", "Sistem Katmanları", "Saklama Bitişi", "Kayıt Mührü (belge_sha256_hash)"];
  const satir = dizi.map((m) => {
    const z = zamanParcalari(m);
    return [m.makbuz_no, z.tarih, z.saat, z.dilim, z.utc, et("kaynak", m.silme_kaynagi), et("tur", m.silme_turu), et("yontem", m.dogrulama_yontemi), et("rol", m.islem_rolu), m.kimlik_hash, liste(m.silinen_kategoriler), liste(m.sistem_katmanlari), saklamaBitisTr(m), m.belge_sha256_hash].map(kacir).join(";");
  });
  return "﻿" + [`"${BELGE_BASLIK}"`, `"Veri Sorumlusu: ${VERI_SORUMLUSU}"`, `"${TALIMAT_BASLIK}: makbuz no + kayıtlı e-posta adresi + kimlik_hash veya belge_sha256_hash"`, baslik.map(kacir).join(";"), ...satir].join("\r\n") + "\r\n";
}

export function indir(dosyaAdi, icerik, mime) {
  const url = URL.createObjectURL(new Blob([icerik], { type: mime }));
  const a = document.createElement("a");
  a.href = url; a.download = dosyaAdi; a.rel = "noopener"; a.hidden = true;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
export function dosyaAdi(kayitlar, uzanti) {
  const dizi = Array.isArray(kayitlar) ? kayitlar : [kayitlar];
  const govde = dizi.length === 1 ? dizi[0].makbuz_no : `KVKK-IMHA-TOPLU-${dizi.length}-kayit-${new Date().toISOString().slice(0, 10)}`;
  return `${govde}.${uzanti}`;
}

/** Biçime göre indir. bicim: txt | json | csv | pdf (pdf → yazdır penceresi). */
export async function makbuzDisaAktar(kayitlar, bicim) {
  if (bicim === "txt") return indir(dosyaAdi(kayitlar, "txt"), await makbuzMetni(kayitlar), "text/plain;charset=utf-8");
  if (bicim === "json") return indir(dosyaAdi(kayitlar, "json"), await makbuzJson(kayitlar), "application/json;charset=utf-8");
  if (bicim === "csv") return indir(dosyaAdi(kayitlar, "csv"), makbuzCsv(kayitlar), "text/csv;charset=utf-8");
  if (bicim === "pdf") return makbuzYazdir(kayitlar);
  throw new Error("Bilinmeyen biçim: " + bicim);
}

/** PDF / Yazdır: geçici DOM alanı + @media print (hesap-silme.css). innerHTML/inline stil/yeni pencere (popup engelleyici) YOK. */
export async function makbuzYazdir(kayitlar) {
  const dizi = Array.isArray(kayitlar) ? kayitlar : [kayitlar];
  document.getElementById("makbuz-yazdir-alani")?.remove();
  const kok = document.createElement("div");
  kok.id = "makbuz-yazdir-alani";
  const olusturma = new Date().toISOString();
  const ekle = (ata, etiket, sinif, metin) => { const e = document.createElement(etiket); if (sinif) e.className = sinif; e.textContent = metin; ata.appendChild(e); return e; };
  dizi.forEach((m, i) => {
    const sayfa = document.createElement("section");
    sayfa.className = "makbuz-belge";
    ekle(sayfa, "h1", "makbuz-belge-baslik", BELGE_BASLIK);
    ekle(sayfa, "p", "makbuz-belge-alt", `Veri Sorumlusu: ${VERI_SORUMLUSU}`);
    ekle(sayfa, "p", "makbuz-belge-alt", `Hukuki Dayanak: ${HUKUKI_DAYANAK}`);
    const tablo = document.createElement("table");
    tablo.className = "makbuz-belge-tablo";
    for (const [e, d] of belgeAlanlari(m)) {
      const tr = document.createElement("tr");
      ekle(tr, "th", "", e); ekle(tr, "td", "", String(d ?? "—"));
      tablo.appendChild(tr);
    }
    sayfa.appendChild(tablo);
    ekle(sayfa, "p", "makbuz-belge-not", HASH_ACIKLAMA);
    ekle(sayfa, "h2", "makbuz-belge-talimat-baslik", TALIMAT_BASLIK);
    ekle(sayfa, "p", "makbuz-belge-not", TALIMAT_GIRIS);
    for (const madde of talimatMaddeleri(m)) ekle(sayfa, "p", "makbuz-belge-not makbuz-belge-madde", madde);
    ekle(sayfa, "p", "makbuz-belge-not", `Belge Bütünlük Mührü — Oluşturulma: ${olusturma} (UTC) · Kayıt ${i + 1}/${dizi.length}`);
    ekle(sayfa, "div", "makbuz-belge-imza", "Resmi İmza / Kaşe");
    kok.appendChild(sayfa);
  });
  const ozetMetni = dizi.map((m) => m.belge_sha256_hash).join("|") + olusturma;
  const ozet = await sha256Hex(ozetMetni);
  const ozet384 = await ozetHex(ozetMetni, "SHA-384");
  const son = document.createElement("p");
  son.className = "makbuz-belge-not makbuz-belge-ozet";
  son.textContent = `SHA-256 Digest (kayıt mühürleri + oluşturulma damgası): ${ozet || "(hesaplanamadı)"} · SHA-384: ${ozet384 || "(hesaplanamadı)"}`;
  kok.appendChild(son);
  document.body.appendChild(kok);
  document.body.classList.add("makbuz-yazdiriliyor");
  const temizle = () => { document.body.classList.remove("makbuz-yazdiriliyor"); kok.remove(); window.removeEventListener("afterprint", temizle); };
  window.addEventListener("afterprint", temizle);
  window.print();
}
