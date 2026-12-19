/*
 * assets/js/hesap-sorgu/sorgu-belge.js — "Hesabım ve verilerim var mı?" SORGU MAKBUZU belge üreticisi (Silme Makbuzu ile AYNI biçimler):
 *   TXT · CSV (Excel, UTF-8 BOM) · JSON (paket SHA-256 özetli) · PDF (tarayıcı "Yazdır → PDF olarak kaydet").
 * Her sorgu için TEK TEK de, seçilenler/filtrelenenler için TOPLU da üretilir; sorguyu yapan kişiye (e-postayla/mesajla) gönderilebilecek bir kanıt belgesidir.
 * Makbuzda TAM e-posta YOKTUR (yalnızca maskeli adres, ör. ab***@gmail.com), ham IP yoktur. CSP: innerHTML / inline stil / inline betik YOK.
 */
import { indir, sha256Hex } from "../silme-makbuzu/makbuz-belge.js";

export const SORGU_BASLIK = "HESAP VE VERİ VAR MI SORGUSU — SORGU MAKBUZU / ACCOUNT & DATA INQUIRY RECEIPT";
export const SORGU_SORUMLU = "Abdullah Eymen Asru — Site Yönetimi";
export const SORGU_ACIKLAMA =
  "Bu makbuz, yukarıdaki Referans No'lu sorgunun yapıldığını ve sonucunu belgeler. Sorgulanan e-posta adresi sistemde TAM olarak saklanmaz; yalnızca maskelenmiş hali yazılır. " +
  "Sorguya karşılık adrese bir bilgilendirme e-postası gönderilmiştir (aynı Referans No'yu taşır). / This receipt documents that the inquiry with the reference number above was made and its outcome. " +
  "The inquired email address is NOT stored in full; only a masked form is kept. An information email carrying the same reference number was sent to that address.";
export const SORGU_DOGRULAMA = "Doğrulama: İlgili kişi aldığı e-postadaki Referans No'yu ve kendi adresini Site Yönetimi'ne ibraz eder; Referans No, maskeli adres ve UTC zamanı bu makbuzla eşleşir. / Verification: the person presents the reference number from the email they received; it matches this receipt.";
export const SONUC_ETIKET = { bulundu: "Hesap bulundu / Account found", bulunamadi: "Kayıt bulunamadı / No record found", engellendi: "Günlük sınır aşıldı — sorgu işlenmedi, e-posta gönderilmedi / Daily limit reached" };
const MAIL_ETIKET = { gonderildi: "Gönderildi / Sent", hata: "Gönderilemedi / Failed", bekliyor: "Bilinmiyor / Unknown", gonderilmedi: "Gönderilmedi / Not sent" };

const utc = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "—" : d.toISOString(); };
const trZaman = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "—" : new Intl.DateTimeFormat("tr-TR", { timeZone: "Europe/Istanbul", dateStyle: "medium", timeStyle: "medium" }).format(d) + " (UTC+3)"; };
const gunTr = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "—" : new Intl.DateTimeFormat("tr-TR", { timeZone: "Europe/Istanbul", day: "2-digit", month: "2-digit", year: "numeric" }).format(d); };

/** Tüm biçimlerin ortak alan listesi: [etiket, değer]. */
export function sorguAlanlari(m) {
  const a = [
    ["Referans No / Reference", m.referans],
    ["Sorgulanan adres (maskeli) / Inquired address (masked)", m.eposta_maske],
    ["Sonuç / Result", SONUC_ETIKET[m.sonuc] || m.sonuc],
    ["Sorgu zamanı (UTC, ISO-8601)", utc(m.zaman)],
    ["Sorgu zamanı (Türkiye saati)", trZaman(m.zaman)],
  ];
  if (m.eposta_durum) a.push(["Bilgilendirme e-postası / Information email", MAIL_ETIKET[m.eposta_durum] || m.eposta_durum]);
  if (m.saklama_bitis) a.push(["Saklama bitişi (güncel ayara göre)", gunTr(m.saklama_bitis) + (m.suresi_doldu ? " — SÜRESİ DOLDU" : "")]);
  return a;
}

export function sorguMetni(kayitlar) {
  const dizi = Array.isArray(kayitlar) ? kayitlar : [kayitlar];
  const olus = new Date().toISOString();
  const bloklar = dizi.map((m, i) => [
    `── Makbuz ${i + 1}/${dizi.length} ${"─".repeat(40)}`,
    ...sorguAlanlari(m).map(([e, d]) => `${e}: ${d ?? "—"}`),
  ].join("\n"));
  return [SORGU_BASLIK, `Veri Sorumlusu: ${SORGU_SORUMLU}`, `Oluşturulma (UTC): ${olus}`, "", ...bloklar, "", SORGU_ACIKLAMA, "", SORGU_DOGRULAMA, ""].join("\n");
}

export async function sorguJson(kayitlar) {
  const dizi = (Array.isArray(kayitlar) ? kayitlar : [kayitlar]).map((m) => ({
    referans: m.referans, eposta_maske: m.eposta_maske, sonuc: m.sonuc, eposta_durum: m.eposta_durum || null, zaman_utc: utc(m.zaman), zaman_tr: trZaman(m.zaman),
  }));
  const kayitMetni = JSON.stringify(dizi);
  return JSON.stringify({
    paket_turu: "hesap_var_mi_sorgu_makbuzu", baslik: SORGU_BASLIK, veri_sorumlusu: SORGU_SORUMLU, aciklama: SORGU_ACIKLAMA, dogrulama: SORGU_DOGRULAMA,
    olusturulma_utc: new Date().toISOString(), belge_sayisi: dizi.length, paket_sha256: await sha256Hex(kayitMetni),
    paket_sha256_aciklama: "paket_sha256 = SHA-256( JSON.stringify(kayitlar) ) — kayitlar dizisi bu dosyadaki haliyle yeniden serileştirilip özetlenerek doğrulanır.",
    kayitlar: dizi,
  }, null, 2);
}

/** CSV: UTF-8 BOM + noktalı virgül; = + - @ ile başlayan hücreler formül enjeksiyonuna karşı kaçırılır. */
export function sorguCsv(kayitlar) {
  const dizi = Array.isArray(kayitlar) ? kayitlar : [kayitlar];
  const kacir = (v) => { let s = String(v ?? ""); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
  const satir = dizi.map((m) => [m.referans, m.eposta_maske, SONUC_ETIKET[m.sonuc] || m.sonuc, utc(m.zaman), trZaman(m.zaman)].map(kacir).join(";"));
  return "﻿" + [`"${SORGU_BASLIK}"`, `"Veri Sorumlusu: ${SORGU_SORUMLU}"`, ["Referans No", "Maskeli e-posta", "Sonuç", "Zaman (UTC)", "Zaman (TR)"].map(kacir).join(";"), ...satir].join("\r\n") + "\r\n";
}

const dosyaGovde = (dizi) => (dizi.length === 1 ? `SORGU-${dizi[0].referans}` : `SORGU-TOPLU-${dizi.length}-kayit-${new Date().toISOString().slice(0, 10)}`);

export async function sorguDisaAktar(kayitlar, bicim) {
  const dizi = Array.isArray(kayitlar) ? kayitlar : [kayitlar];
  const ad = dosyaGovde(dizi);
  if (bicim === "txt") return indir(`${ad}.txt`, sorguMetni(dizi), "text/plain;charset=utf-8");
  if (bicim === "json") return indir(`${ad}.json`, await sorguJson(dizi), "application/json;charset=utf-8");
  if (bicim === "csv") return indir(`${ad}.csv`, sorguCsv(dizi), "text/csv;charset=utf-8");
  if (bicim === "pdf") return sorguYazdir(dizi);
  throw new Error("Bilinmeyen biçim: " + bicim);
}

/** PDF: geçici DOM + @media print (hesap-silme.css'teki .makbuz-belge* sınıfları; silme makbuzuyla aynı görünüm). */
export async function sorguYazdir(dizi) {
  document.getElementById("makbuz-yazdir-alani")?.remove();
  const kok = document.createElement("div"); kok.id = "makbuz-yazdir-alani";
  const ekle = (ata, etiket, sinif, metin) => { const e = document.createElement(etiket); if (sinif) e.className = sinif; e.textContent = metin; ata.appendChild(e); return e; };
  const olus = new Date().toISOString();
  dizi.forEach((m, i) => {
    const sayfa = document.createElement("section"); sayfa.className = "makbuz-belge";
    ekle(sayfa, "h1", "makbuz-belge-baslik", SORGU_BASLIK);
    ekle(sayfa, "p", "makbuz-belge-alt", `Veri Sorumlusu: ${SORGU_SORUMLU}`);
    const tablo = document.createElement("table"); tablo.className = "makbuz-belge-tablo";
    for (const [e, d] of sorguAlanlari(m)) { const tr = document.createElement("tr"); ekle(tr, "th", "", e); ekle(tr, "td", "", String(d ?? "—")); tablo.appendChild(tr); }
    sayfa.appendChild(tablo);
    ekle(sayfa, "p", "makbuz-belge-not", SORGU_ACIKLAMA);
    ekle(sayfa, "p", "makbuz-belge-not", SORGU_DOGRULAMA);
    ekle(sayfa, "p", "makbuz-belge-not", `Oluşturulma: ${olus} (UTC) · Makbuz ${i + 1}/${dizi.length}`);
    ekle(sayfa, "div", "makbuz-belge-imza", "Resmi İmza / Kaşe");
    kok.appendChild(sayfa);
  });
  const ozet = await sha256Hex(dizi.map((m) => `${m.referans}|${m.zaman}|${m.sonuc}`).join(";") + olus);
  ekle(kok, "p", "makbuz-belge-not makbuz-belge-ozet", `SHA-256 Digest (referanslar + oluşturulma damgası): ${ozet || "(hesaplanamadı)"}`);
  document.body.appendChild(kok);
  document.body.classList.add("makbuz-yazdiriliyor");
  const temizle = () => { document.body.classList.remove("makbuz-yazdiriliyor"); kok.remove(); window.removeEventListener("afterprint", temizle); };
  window.addEventListener("afterprint", temizle);
  window.print();
}
