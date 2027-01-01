/*
 * assets/js/r2-arsiv/r2-arsiv.js — R2 Dosya Yöneticisi (dashboard modülü "arsiv")
 *
 * KOTA İLKESİ: liste / gezinme / arama / klasör işlemleri YALNIZCA Supabase `r2_arsiv`
 * tablosundan çalışır; R2'ye ListObjectsV2 atılmaz. R2'ye sadece yükleme (PUT), indirme (GET)
 * ve doğrulama (HEAD) gider; hepsi presigned URL ile tarayıcıdan, Worker yalnızca imzalar
 * ve kotayı sayar.
 *
 * CSP: inline style/handler yok; DOM yalnızca createElement/textContent ile kurulur.
 */
import { depolamaGostergesiKur, klasorSec, arkaPlandaEsitle } from "./depolama.js";
import { supabase } from "../core/supabase-client.js";
import { anahtarlariHazirla, aliciAnahtarlariniGetir, dosyaCoz, anahtariYenidenZarfla, zarflariKaydet } from "./e2ee.js";
import {
  el, btn, boyutYaz, tarihYaz, aramaKelimeleri, normalize, vurgulu, worker, adGecerli,
  kategori, KATEGORI_IKON, basHarfler, avatarSinifi, ROL_ETIKETI,
} from "./ortak.js";
import { aliciSeciciKur } from "./alici-secici.js";
import { dosyalariTopla, kuyrukKur } from "./yukleme.js";
import { paylasilanGorunumuKur, paylastiklarimGorunumuKur } from "./ozel-gorunumler.js";
import { baglantilarGorunumuKur } from "./baglantilar.js";
import { hata as trHata } from "../core/hata-metni.js";

const SAYFA = 100;
const SUTUNLAR = "id,tur,ad,klasor_yolu,boyut,mime,gercek_mime,sifreli,sahip_id,created_at";
const GUVENLI_BLOB_TURLERI = new Set([
  "application/pdf", "image/png", "image/jpeg", "image/gif", "image/webp", "image/avif",
  "text/plain", "text/csv", "application/json", "application/zip",
]);
const GORSEL_TURLERI = /^image\/(png|jpeg|gif|webp|avif)$/;
// "ad" sıralaması Türkçe alfabeye göredir (ç, ğ, ı, ö, ş, ü yerinde): sunucuda ad_sira sütunu (0063).
// 0063 henüz çalıştırılmadıysa sütun yoktur; o zaman sessizce düz "ad" sıralamasına düşülür.
const SIRA_ALANI = { ad: "ad_sira", tarih: "created_at", boyut: "boyut" };

const durum = {
  uid: null, yetki: { oku: false, yukle: false, sil: false, paylasilan_var: false },
  sekme: "arsiv", yol: "", arama: "", filtre: "hepsi", sirala: "ad-asc", gorunum: "liste",
  sayfa: 0, veri: [], dahaVar: false, secili: new Set(),
  istekNo: 0, yuklenenArama: false, adSiraYok: false,
};
let k = {};
let kuyruk = null;
let gPaylasilan = null, gPaylastiklarim = null, gBaglantilar = null;   // ayrı ekranlar (ozel-gorunumler.js)

/* ------------------------------ küçük yardımcılar ------------------------------ */
let toastZamanlayici = null;
function bildir(metin, tur = "hata") {
  clearTimeout(toastZamanlayici);
  k.mesaj.textContent = metin || "";
  k.mesaj.hidden = !metin;
  k.mesaj.className = `ra-toast ${tur === "hata" ? "ra-toast-hata" : "ra-toast-ok"}`;
  if (metin) toastZamanlayici = setTimeout(() => { k.mesaj.hidden = true; }, tur === "hata" ? 12000 : 5000);
}
function tercihOku(anahtar, varsayilan) { try { return localStorage.getItem(anahtar) || varsayilan; } catch { return varsayilan; } }
function tercihYaz(anahtar, deger) { try { localStorage.setItem(anahtar, deger); } catch { /* özel pencere vb. */ } }

const arsivSekmesi = () => durum.sekme === "arsiv";
const yukleyebilir = () => durum.yetki.yukle;
const kendimin = (s) => s.sahip_id === durum.uid;

/* --------------------------------- diyaloglar --------------------------------- */
function metinSor({ baslik, etiket, deger = "", tamam = "Tamam", dogrula }) {
  const dlg = k.dlgMetin, girdi = k.dlgMetinGirdi, hata = k.dlgMetinHata, form = k.dlgMetinForm;
  k.dlgMetinBaslik.textContent = baslik; k.dlgMetinEtiket.textContent = etiket;
  k.dlgMetinTamam.textContent = tamam; girdi.value = deger; hata.hidden = true;
  return new Promise((coz) => {
    const bitir = (v) => {
      form.removeEventListener("submit", gonder); k.dlgMetinIptal.removeEventListener("click", vazgec);
      dlg.removeEventListener("cancel", vazgec); if (dlg.open) dlg.close(); coz(v);
    };
    const vazgec = (e) => { e?.preventDefault?.(); bitir(null); };
    const gonder = (e) => {
      e.preventDefault();
      const v = girdi.value.trim();
      const h = dogrula?.(v);
      if (h) { hata.textContent = h; hata.hidden = false; girdi.focus(); return; }
      bitir(v);
    };
    form.addEventListener("submit", gonder); k.dlgMetinIptal.addEventListener("click", vazgec); dlg.addEventListener("cancel", vazgec);
    dlg.showModal(); girdi.focus(); girdi.select();
  });
}

function onayAl({ baslik, metin, tamam = "Sil" }) {
  const dlg = k.dlgOnay;
  k.dlgOnayBaslik.textContent = baslik; k.dlgOnayMetin.textContent = metin; k.dlgOnayTamam.textContent = tamam;
  return new Promise((coz) => {
    const form = dlg.querySelector("form");
    const bitir = (v) => {
      form.removeEventListener("submit", gonder); k.dlgOnayIptal.removeEventListener("click", vazgec);
      dlg.removeEventListener("cancel", vazgec); if (dlg.open) dlg.close(); coz(v);
    };
    const vazgec = (e) => { e?.preventDefault?.(); bitir(false); };
    const gonder = (e) => { e.preventDefault(); bitir(true); };
    form.addEventListener("submit", gonder); k.dlgOnayIptal.addEventListener("click", vazgec); dlg.addEventListener("cancel", vazgec);
    dlg.showModal(); k.dlgOnayIptal.focus();
  });
}

/* --------------------------------- liste çekme --------------------------------- */
async function listele(devam = false) {
  if (!arsivSekmesi()) return;                      // özel ekranların kendi yükleyicisi var
  const no = ++durum.istekNo;
  if (!devam) {
    durum.sayfa = 0; durum.veri = []; durum.secili.clear(); durum.dahaVar = false;
    k.liste.setAttribute("aria-busy", "true");
    secimGuncelle();
  }

  let veri = null, hata = null;
  const [alan, yon] = durum.sirala.split("-");

  if (durum.arama) {
    const r = await supabase.rpc("r2_arsiv_ara", { p_q: durum.arama, p_sinir: 100 });
    veri = (r.data || []).filter((s) => !s.sifreli);          // Arşiv = yalnızca şifresiz içerik
    hata = r.error; durum.dahaVar = false;
  } else {
    const bas = durum.sayfa * SAYFA;
    const sorgu = (siraAlani) => {
      let q = supabase.from("r2_arsiv").select(SUTUNLAR).eq("durum", "hazir").eq("sifreli", false).eq("klasor_yolu", durum.yol);
      q = q.order("tur", { ascending: false }).order(siraAlani, { ascending: yon === "asc" });
      if (alan !== "ad") q = q.order("ad");
      return q.range(bas, bas + SAYFA - 1);
    };
    const siraAlani = alan === "ad" && durum.adSiraYok ? "ad" : SIRA_ALANI[alan];
    let r = await sorgu(siraAlani);
    if (r.error && siraAlani === "ad_sira") { durum.adSiraYok = true; r = await sorgu("ad"); }   // 0063 yok: eski sıralama
    veri = r.data; hata = r.error;
    durum.dahaVar = (veri?.length || 0) === SAYFA;
  }
  if (no !== durum.istekNo) return;                 // daha yeni bir istek var; bunu at

  k.liste.setAttribute("aria-busy", "false");
  if (hata) {
    console.warn("liste:", hata.message);
    bildir("Liste alınamadı. 0057, 0058, 0062 ve 0063 SQL dosyalarının Supabase'te çalıştığından emin ol.");
    durum.veri = []; ciz(true); return;
  }
  durum.veri = durum.veri.concat(veri || []);
  durum.sayfa++;
  ciz();
}

/* -------------------------------- çizim -------------------------------- */
function gorunenler() {
  let v = durum.veri;
  if (!arsivSekmesi() && durum.arama) {            // diğer sekmelerde arama istemci tarafında
    const kel = aramaKelimeleri(durum.arama);
    v = v.filter((s) => { const n = normalize(s.ad); return kel.every((x) => n.includes(x)); });
  }
  if (durum.filtre === "sifreli") return v.filter((s) => s.sifreli);
  if (durum.filtre !== "hepsi") return v.filter((s) => kategori(s) === durum.filtre);
  return v;
}

function bosMesaji(hataVar) {
  if (hataVar) return "Liste yüklenemedi.";
  if (durum.arama) return `“${durum.arama}” için sonuç bulunamadı. Daha kısa ya da farklı bir kelime dene.`;
  if (durum.filtre !== "hepsi") return "Bu filtreyle eşleşen öğe yok.";
  return yukleyebilir() ? "Bu klasör boş. Dosyaları buraya sürükleyip bırakabilir ya da yukarıdan yükleyebilirsin." : "Bu klasör boş.";
}

function ciz(hataVar = false) {
  const liste = gorunenler();
  const kel = arsivSekmesi() && durum.arama ? aramaKelimeleri(durum.arama) : [];
  k.liste.replaceChildren(...liste.map((s) => satirYap(s, kel)));
  k.bos.hidden = liste.length > 0;
  if (!liste.length) k.bos.textContent = bosMesaji(hataVar);
  k.daha.hidden = !durum.dahaVar;
  k.liste.classList.toggle("ra-izgara", durum.gorunum === "izgara");
  yolCiz(liste.length);
  secimGuncelle();
}

function ikonButonu(simge, etiket, tikla, ekSinif = "") {
  return btn(simge, `ra-ikon-btn ${ekSinif}`.trim(), tikla, { "aria-label": etiket, title: etiket });
}

function satirYap(s, kelimeler) {
  const kat = kategori(s);
  const li = el("li", `ra-satir ra-k-${kat}`);
  li.dataset.id = s.id;
  if (durum.secili.has(s.id)) li.classList.add("ra-secili");

  const secilebilir = arsivSekmesi() && durum.yetki.sil;
  if (secilebilir) {
    const cb = document.createElement("input");
    cb.type = "checkbox"; cb.className = "ra-sec"; cb.checked = durum.secili.has(s.id);
    cb.setAttribute("aria-label", `${s.ad} seç`);
    cb.addEventListener("change", () => {
      if (cb.checked) durum.secili.add(s.id); else durum.secili.delete(s.id);
      li.classList.toggle("ra-secili", cb.checked); secimGuncelle();
    });
    li.appendChild(cb);
  } else li.appendChild(el("span", "ra-sec-yer"));

  li.appendChild(el("span", "ra-ikon", s.sifreli && s.tur === "dosya" ? "🔒" : KATEGORI_IKON[kat]));

  const govde = el("div", "ra-govde");
  const adBtn = el("button", `ra-ad ${s.tur === "klasor" || kat === "gorsel" || kat === "pdf" ? "ra-tiklanir" : ""}`.trim());
  adBtn.type = "button"; adBtn.title = s.ad;
  vurgulu(adBtn, s.ad, kelimeler);
  adBtn.addEventListener("click", () => {
    if (s.tur === "klasor") klasoreGit(s.klasor_yolu + s.ad + "/");
    else if (kat === "gorsel" || kat === "pdf") onizle(s);
    else indir(s);
  });
  govde.appendChild(adBtn);

  const meta = el("div", "ra-meta-satir");
  if (s.tur === "dosya") meta.appendChild(el("span", "ra-meta", boyutYaz(s.boyut)));
  meta.appendChild(el("span", "ra-meta", tarihYaz(s.created_at)));
  if (s.sifreli) meta.appendChild(el("span", "ra-rozet", "Şifreli"));
  if (arsivSekmesi() && durum.arama && s.klasor_yolu) {
    meta.appendChild(btn(`📁 /${s.klasor_yolu}`, "ra-yol-chip", () => klasoreGit(s.klasor_yolu), { title: "Klasörü aç" }));
  }
  govde.appendChild(meta);
  li.appendChild(govde);

  const islem = el("div", "ra-islemler");
  if (s.tur === "dosya") {
    if (kat === "gorsel" || kat === "pdf") islem.appendChild(ikonButonu("👁", "Önizle", () => onizle(s)));
    islem.appendChild(ikonButonu("⬇", "İndir", (e) => indir(s, e.currentTarget)));
    if (s.sifreli && kendimin(s)) islem.appendChild(ikonButonu("👥", "Paylaşımı yönet", () => paylasAc(s)));
    if (!s.sifreli && arsivSekmesi() && yukleyebilir()) islem.appendChild(ikonButonu("🔗", "Herkese açık bağlantı oluştur", () => { sekmeDegistir("baglantilar"); gBaglantilar?.olustur(s); }));
  }
  if (arsivSekmesi() && yukleyebilir() && (!s.sifreli || kendimin(s))) islem.appendChild(ikonButonu("✏️", "Yeniden adlandır", () => adlandir(s)));
  if (durum.yetki.sil && (arsivSekmesi() || durum.sekme === "paylastiklarim")) islem.appendChild(ikonButonu("🗑", "Sil", () => sil(s), "ra-btn-tehlike"));
  li.appendChild(islem);
  return li;
}

function yolCiz(sonucSayisi) {
  k.yol.replaceChildren();
  k.yol.hidden = !arsivSekmesi();
  if (!arsivSekmesi()) return;
  if (durum.arama) {
    const li = el("li", "ra-yol-bilgi");
    li.append(el("span", "", `“${durum.arama}” için ${sonucSayisi} sonuç${durum.veri.length >= 100 ? " (ilk 100)" : ""}`));
    li.appendChild(btn("Aramayı temizle", "ra-yol-chip", () => aramayiTemizle()));
    k.yol.appendChild(li); return;
  }
  const parcalar = durum.yol.split("/").filter(Boolean);
  const ekle = (etiket, hedef, son) => {
    const li = el("li"); const b = btn(etiket, "", () => { if (!son) klasoreGit(hedef); });
    if (son) b.setAttribute("aria-current", "page");
    li.appendChild(b); k.yol.appendChild(li);
  };
  ekle("🏠 Ana klasör", "", parcalar.length === 0);
  let birikim = "";
  parcalar.forEach((p, i) => { birikim += p + "/"; ekle(p, birikim, i === parcalar.length - 1); });
}

function hedefYaz() { k.hedef.textContent = `Arşiv yükleme hedefi: /${durum.yol}`; }

function klasoreGit(yol) {
  if (durum.sekme !== "arsiv") sekmeDegistir("arsiv", false);
  durum.yol = yol; durum.arama = ""; k.ara.value = ""; k.araTemizle.hidden = true; k.sirala.disabled = false;
  hedefYaz(); listele();
}

/** 0212: üyenin kendi klasörü (yoksa açılır). Site Sahibi kökte kalır; diğer yükleyiciler kendi klasöründe başlar. */
async function uyeKlasorunuHazirla() {
  try {
    const [{ data: yol, error }, { data: sahip }] = await Promise.all([supabase.rpc("r2_arsiv_klasorum"), supabase.rpc("is_owner")]);
    if (error || !yol) return;
    const yeni = document.getElementById("ra-klasor-yeni");
    if (yeni && !document.getElementById("ra-klasorum")) {
      const d = document.createElement("button");
      d.type = "button"; d.className = "ra-btn"; d.id = "ra-klasorum"; d.textContent = "📁 Klasörüm";
      d.addEventListener("click", () => klasoreGit(yol));
      yeni.after(d);
    }
    if (sahip !== true && durum.sekme === "arsiv" && !durum.yol && !durum.arama) klasoreGit(yol);
  } catch (h) { console.warn("Üye klasörü hazırlanamadı:", h?.message || h); }
}

function aramayiTemizle() {
  k.ara.value = ""; durum.arama = ""; k.araTemizle.hidden = true; k.sirala.disabled = false; listele();
}

/** Aktif ekranı yeniden yükler (Arşiv ya da özel ekranlar). */
function yenile() {
  if (arsivSekmesi()) listele();
  else if (durum.sekme === "paylastiklarim") gPaylastiklarim?.yukle();
  else if (durum.sekme === "paylasilan") gPaylasilan?.yukle();
  ozetYukle();
}

/* ------------------------------- seçim / toplu işlem ------------------------------- */
function secimGuncelle() {
  const n = durum.secili.size;
  k.secimBar.hidden = n === 0;
  k.secimSayi.textContent = `${n} öğe seçili`;
  const gorunen = gorunenler();
  k.hepsiniSec.checked = n > 0 && gorunen.length > 0 && gorunen.every((s) => durum.secili.has(s.id));
}

async function topluTasi() {
  const idler = [...durum.secili]; if (!idler.length) return;
  const klasorler = durum.veri.filter((s) => idler.includes(s.id) && s.tur === "klasor").map((s) => `${s.klasor_yolu || ""}${s.ad}/`);
  const hedef = await klasorSec({ haric: klasorler }); if (hedef === null) return;
  let ok = 0, hata = 0, son = "";
  for (const id of idler) { const { error } = await supabase.rpc("r2_arsiv_tasi", { p_id: id, p_hedef_yol: hedef }); if (error) { hata++; son = trHata(error); } else ok++; }
  bildir(hata ? `${ok} öğe taşındı, ${hata} öğe taşınamadı: ${son}` : `${ok} öğe taşındı.`, hata ? "hata" : "ok");
  listele(); ozetYukle(); arkaPlandaEsitle();   // R2 anahtarları Cloudflare'de de yeni klasöre taşınır
}

async function topluSil() {
  const idler = [...durum.secili];
  if (!idler.length) return;
  const ok = await onayAl({ baslik: `${idler.length} öğe silinsin mi?`, metin: "Seçilen dosyalar ve klasörlerin (içindekiler dahil) kalıcı olarak silinecek. Bu işlem geri alınamaz.", tamam: "Hepsini sil" });
  if (!ok) return;
  let basarili = 0, basarisiz = 0;
  for (const id of idler) {
    bildir(`Siliniyor… ${basarili + basarisiz + 1}/${idler.length}`, "ok");
    try { await worker("/sil", { id }); basarili++; }
    catch (e) { if (e.durum === 404) basarili++; else basarisiz++; }   // üst klasörle birlikte zaten gitmiş olabilir
  }
  bildir(basarisiz ? `${basarili} öğe silindi, ${basarisiz} öğe silinemedi.` : `${basarili} öğe silindi.`, basarisiz ? "hata" : "ok");
  listele(); ozetYukle();
}

/* ---------------------------- klasör / ad / silme ---------------------------- */
async function yeniKlasor() {
  const ad = await metinSor({
    baslik: "Yeni klasör", etiket: `Klasör adı (/${durum.yol})`, tamam: "Oluştur",
    dogrula: (v) => (adGecerli(v) ? "" : "Geçerli bir ad gir ('/' ve '\\' kullanılamaz)."),
  });
  if (!ad) return;
  const { error } = await supabase.rpc("r2_arsiv_klasor_olustur", { p_klasor_yolu: durum.yol, p_ad: ad });
  if (error) return bildir(trHata(error, "Klasör oluşturulamadı."));
  // Klasör yapısı Arşiv ↔ Bağlantılar'da aynıdır: aynı yol bağlantı klasörleri listesine de eklenir (yetki/RPC hatası sessiz geçilir).
  try { await (await import("./baglanti-api.js")).bg("klasor_ekle", { p_yol: `${durum.yol || ""}${ad}`.replace(/\/+$/, "") }); } catch { /* migration 0125 yoksa */ }
  bildir("Klasör oluşturuldu.", "ok"); listele();
}

async function adlandir(s) {
  const yeni = await metinSor({
    baslik: s.tur === "klasor" ? "Klasörü yeniden adlandır" : "Dosyayı yeniden adlandır",
    etiket: "Yeni ad", deger: s.ad, tamam: "Kaydet",
    dogrula: (v) => (!adGecerli(v) ? "Geçerli bir ad gir ('/' ve '\\' kullanılamaz)." : ""),
  });
  if (!yeni || yeni === s.ad) return;
  const { error } = await supabase.rpc("r2_arsiv_yeniden_adlandir", { p_id: s.id, p_yeni_ad: yeni });
  if (error) return bildir(trHata(error, "Yeniden adlandırılamadı."));
  bildir("Ad güncellendi.", "ok"); listele(); arkaPlandaEsitle();   // anahtar klasör/dosya yolunu yansıttığı için (0135) Cloudflare tarafı da kopyala-sil ile güncellenir
}

async function sil(s) {
  if (s.tur === "klasor") {
    // Varsayılan: klasör kalkar, İÇİNDEKİLER bir üst klasöre çıkar (dosyalar silinmez). İstenirse içindekilerle birlikte silinir.
    const koru = await onayAl({ baslik: "Klasör silinsin mi?", metin: `“${s.ad}” klasörü silinecek; içindeki dosya ve klasörler BİR ÜST KLASÖRE taşınır (silinmez). Dosyaları istersen ayrıca silebilirsin.`, tamam: "Klasörü sil, içindekileri koru" });
    if (koru) {
      const { data, error } = await supabase.rpc("r2_arsiv_klasor_sil_tasi", { p_id: s.id });
      if (error) return bildir(trHata(error, "Klasör silinemedi."));
      bildir(`Klasör silindi; ${data ?? 0} öğe bir üst klasöre taşındı.`, "ok"); yenile(); arkaPlandaEsitle(); return;
    }
    const hepsi = await onayAl({ baslik: "İçindekilerle birlikte silinsin mi?", metin: `“${s.ad}” klasörü ve İÇİNDEKİ HER ŞEY R2'den kalıcı olarak silinecek. Bu işlem geri alınamaz.`, tamam: "Hepsini sil" });
    if (!hepsi) return;
  } else {
    const ok = await onayAl({ baslik: "Dosya silinsin mi?", metin: `“${s.ad}” kalıcı olarak silinecek.` });
    if (!ok) return;
  }
  try { await worker("/sil", { id: s.id }); bildir("Silindi.", "ok"); yenile(); }
  catch (e) { bildir(trHata(e)); }
}

/* ---------------------------- indirme / önizleme ---------------------------- */
function blobIndir(blob, ad) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = ad; a.rel = "noopener";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

async function sifreliBlob(s) {
  const { url } = await worker("/indir", { id: s.id });
  const [{ data: zarf, error }, r] = await Promise.all([
    supabase.from("ozel_icerik_anahtarlar").select("sarili_dosya_anahtari").eq("dosya_id", s.id).eq("alici_id", durum.uid).maybeSingle(),
    fetch(url),
  ]);
  if (error || !zarf) throw new Error("Bu dosya için anahtarın yok.");
  if (!r.ok) throw new Error("Dosya R2'den alınamadı.");
  const duz = await dosyaCoz(await r.blob(), zarf.sarili_dosya_anahtari, s.id);
  const tur = GUVENLI_BLOB_TURLERI.has(s.gercek_mime) ? s.gercek_mime : "application/octet-stream";
  return new Blob([duz], { type: tur });
}

async function indir(s, dugme) {
  if (dugme) dugme.disabled = true;
  try {
    if (!s.sifreli) { const { url } = await worker("/indir", { id: s.id }); window.location.assign(url); }
    else { bildir("Çözülüyor…", "ok"); blobIndir(await sifreliBlob(s), s.ad); bildir(""); }
  } catch (e) { bildir(trHata(e)); }
  finally { if (dugme) dugme.disabled = false; }
}

let onizlemeUrl = null;
let onizlemePdf = null; // evrensel PDF okuyucu örneği (bkz. pdf-okuyucu/evrensel-pdf.js)
function onizlemeKapat() {
  if (onizlemeUrl) { URL.revokeObjectURL(onizlemeUrl); onizlemeUrl = null; }
  if (onizlemePdf) { try { onizlemePdf.yokEt(); } catch { /* yok say */ } onizlemePdf = null; }
  k.onizlemeImg.parentElement?.querySelector(".ra-onizleme-pdf")?.remove();
  k.onizlemeImg.hidden = false;
  k.onizlemeImg.removeAttribute("src");
  if (k.dlgOnizleme.open) k.dlgOnizleme.close();
}

async function onizle(s) {
  const kat = kategori(s);
  try {
    if (kat === "pdf") {
      // PDF: eskiden yeni sekmeye/<img>'e gidiyor, bazı tarayıcılarda BEYAZ sayfa veriyordu. Artık iletişim kutusunda evrensel okuyucu:
      // PDF.js (cMap + yazı tipleri + WASM) → olmazsa tarayıcının yerleşik okuyucusu. Şifreli dosyalar tarayıcıda çözülüp gösterilir.
      k.onizlemeBaslik.textContent = s.ad; k.onizlemeHata.hidden = true;
      k.onizlemeIndir.onclick = () => indir(s, k.onizlemeIndir);
      k.onizlemeImg.hidden = true; k.onizlemeImg.removeAttribute("src");
      const pdfKap = document.createElement("div"); pdfKap.className = "ra-onizleme-pdf";
      k.onizlemeImg.parentElement.append(pdfKap);
      k.dlgOnizleme.showModal();
      pdfKap.textContent = "PDF hazırlanıyor…";
      const { evrenselPdfGoster } = await import("../pdf-okuyucu/evrensel-pdf.js");
      let kaynak, indirUrl = null;
      if (s.sifreli) kaynak = { blob: await sifreliBlob(s) };
      else { const { url } = await worker("/indir", { id: s.id, satir_ici: true }); kaynak = { url }; indirUrl = url; }
      onizlemePdf = await evrenselPdfGoster(pdfKap, kaynak, { baslik: s.ad, indirUrl });
      return;
    }
    if (kat !== "gorsel") return indir(s);
    k.onizlemeBaslik.textContent = s.ad; k.onizlemeImg.alt = s.ad; k.onizlemeHata.hidden = true;
    k.onizlemeImg.removeAttribute("src");
    k.onizlemeIndir.onclick = () => indir(s, k.onizlemeIndir);
    k.dlgOnizleme.showModal();
    if (s.sifreli) {
      const blob = await sifreliBlob(s);
      if (!GORSEL_TURLERI.test(blob.type)) throw new Error("Bu dosya görsel olarak önizlenemiyor; indir.");
      onizlemeUrl = URL.createObjectURL(blob); k.onizlemeImg.src = onizlemeUrl;
    } else {
      const { url } = await worker("/indir", { id: s.id, satir_ici: true });
      k.onizlemeImg.src = url;
    }
  } catch (e) {
    if (k.dlgOnizleme.open) { k.onizlemeHata.textContent = trHata(e); k.onizlemeHata.hidden = false; }
    else bildir(trHata(e));
  }
}

/* ------------------------------ paylaşım yönetimi ------------------------------ */
let paylasDosya = null;
let paylasIdler = new Set();
function paylasHata(m) { k.paylasHata.textContent = m || ""; k.paylasHata.hidden = !m; }

async function paylasListele() {
  const { data, error } = await supabase.rpc("ozel_icerik_alicilari_getir", { p_dosya_id: paylasDosya.id });
  k.paylasListe.replaceChildren();
  if (error) { paylasHata("Alıcılar alınamadı."); return; }
  paylasIdler = new Set((data || []).map((u) => u.kullanici_id));
  if (!data.length) k.paylasListe.appendChild(el("li", "ra-bos ra-bos-kucuk", "Şu an yalnızca sen erişebiliyorsun."));
  data.forEach((u) => {
    const li = el("li", "ra-paylas-oge");
    li.appendChild(el("span", `ra-avatar ${avatarSinifi(u.ad)}`, basHarfler(u.ad)));
    const m = el("span", "ra-as-metin");
    m.append(el("span", "ra-as-ad", u.ad), el("span", "ra-meta", ROL_ETIKETI[u.rol] || u.rol));
    li.appendChild(m);
    li.appendChild(btn("Kaldır", "ra-btn ra-btn-kucuk ra-btn-tehlike", async (e) => {
      const b = e.currentTarget; b.disabled = true;
      const { error: h } = await supabase.rpc("ozel_icerik_alici_kaldir", { p_dosya_id: paylasDosya.id, p_alici_id: u.kullanici_id });
      if (h) { paylasHata(trHata(h, "Kaldırılamadı.")); b.disabled = false; return; }
      paylasHata(""); paylasListele();
    }));
    k.paylasListe.appendChild(li);
  });
}

async function paylasEkle(u) {
  paylasHata("");
  try {
    const { harita, eksik } = await aliciAnahtarlariniGetir([u.id]);
    if (eksik.length) throw new Error(`${u.ad} panele henüz giriş yapmadığı için şifreli dosya alamaz.`);
    const { data: zarf, error } = await supabase.from("ozel_icerik_anahtarlar").select("sarili_dosya_anahtari")
      .eq("dosya_id", paylasDosya.id).eq("alici_id", durum.uid).maybeSingle();
    if (error || !zarf) throw new Error("Bu dosyanın anahtarı bulunamadı.");
    const yeni = await anahtariYenidenZarfla(zarf.sarili_dosya_anahtari, harita.get(u.id));
    const eklenen = await zarflariKaydet(paylasDosya.id, [{ alici_id: u.id, sarili_dosya_anahtari: yeni }]);
    if (!eklenen) throw new Error(`${u.ad} zaten erişebiliyor.`);
  } catch (e) { paylasHata(trHata(e)); }
  await paylasListele();
}

async function paylasAc(s) {
  paylasDosya = s; paylasIdler = new Set();
  k.paylasDosyaAd.textContent = `📄 ${s.ad}`;
  paylasHata(""); k.paylasKok.replaceChildren();
  aliciSeciciKur({
    kok: k.paylasKok, yerTutucu: "Paylaşmak için isim ara…", anahtarGerekli: true,
    haric: () => new Set([durum.uid, ...paylasIdler]), sec: paylasEkle,
  });
  k.dlgPaylas.showModal();
  await paylasListele();
}

/* ------------------------------- özet / kota ------------------------------- */
async function ozetYukle() {
  try {
    const { data, error } = await supabase.rpc("r2_arsiv_ozet");
    if (error || !data?.length) { k.ozet.hidden = true; return; }
    const o = data[0];
    const parca = [`${o.dosya_sayisi} dosya`, `${o.klasor_sayisi} klasör`, boyutYaz(o.toplam_boyut)];
    // (Eskiden burada "bu ay R2: X yazma · Y okuma" da yazıyordu. Üstteki "R2 kullanımı" kartıyla çelişen/yinelenen sayılar gösterdiği
    // için kaldırıldı: tek doğru kaynak o kart.)
    k.ozet.textContent = parca.join(" · "); k.ozet.hidden = false;
  } catch { k.ozet.hidden = true; }
}

/* ------------------------------- sekmeler / kurulum ------------------------------- */
const SEKMELER = [["sekmeArsiv", "arsiv"], ["sekmePaylastiklarim", "paylastiklarim"], ["sekmeBaglantilar", "baglantilar"], ["sekmePaylasilan", "paylasilan"]];

function kontrolleriGuncelle() {
  k.gArsiv.hidden = durum.sekme !== "arsiv";
  k.gPaylastiklarim.hidden = durum.sekme !== "paylastiklarim";
  k.gPaylasilan.hidden = durum.sekme !== "paylasilan";
  k.gBaglantilar.hidden = durum.sekme !== "baglantilar";
  k.eylem.hidden = !(arsivSekmesi() && yukleyebilir());
  SEKMELER.forEach(([id, ad]) => k[id].setAttribute("aria-selected", String(durum.sekme === ad)));
}

function sekmeDegistir(sekme, yenileEkran = true) {
  durum.sekme = sekme; durum.arama = ""; k.ara.value = ""; k.araTemizle.hidden = true; k.sirala.disabled = false;
  durum.filtre = "hepsi"; k.filtreler.querySelectorAll(".ra-filtre").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.filtre === "hepsi")));
  kontrolleriGuncelle(); hedefYaz();
  if (!yenileEkran) return;
  if (sekme === "arsiv") listele();
  else if (sekme === "paylastiklarim") gPaylastiklarim.yukle();
  else if (sekme === "baglantilar") gBaglantilar.yukle();
  else { gPaylasilan.yukle().then(() => rozetGuncelle(0)); }
}

function rozetGuncelle(n) {
  k.sekmePaylasilanSayi.textContent = n ? `${n} yeni` : "";
  k.sekmePaylasilanSayi.hidden = !n;
}

function yuklemeBaslat(girdiSozu) {
  Promise.resolve(girdiSozu).then(async (girdiler) => {
    k.kuyrukKart.hidden = false;
    const r = await kuyruk.ekle(girdiler);
    if (r.kisaltildi) bildir("Tek seferde en fazla 500 dosya alınır; ilk 500 dosya kuyruğa eklendi.", "ok");
    else if (r.duzlestirildi) bildir("Özel gönderimde klasör yapısı korunmaz; dosyalar tek tek gönderiliyor.", "ok");
  }).catch((e) => bildir(trHata(e, "Yükleme başlatılamadı.")));
}

function surukleBirak() {
  let sayac = 0;
  const dosyaVar = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
  const hedefEkran = () => (arsivSekmesi() && yukleyebilir()) || (durum.sekme === "paylastiklarim" && yukleyebilir());
  const goster = (v) => { k.katman.hidden = !v; };
  k.kok.addEventListener("dragenter", (e) => {
    if (!dosyaVar(e)) return; e.preventDefault(); sayac++;
    if (!hedefEkran()) return;
    k.katmanAlt.textContent = arsivSekmesi()
      ? ` → Arşiv /${durum.yol}`
      : (gPaylastiklarim.aliciSayisi() ? ` → ${gPaylastiklarim.aliciSayisi()} kişiye şifreli gönderim` : " → yalnızca sana (şifreli)");
    goster(true);
  });
  k.kok.addEventListener("dragover", (e) => { if (dosyaVar(e)) e.preventDefault(); });
  k.kok.addEventListener("dragleave", (e) => { if (!dosyaVar(e)) return; sayac = Math.max(0, sayac - 1); if (!sayac) goster(false); });
  k.kok.addEventListener("drop", (e) => {
    if (!dosyaVar(e)) return;
    e.preventDefault(); sayac = 0; goster(false);
    if (!hedefEkran()) return bildir("Bu ekranda yükleme yapılamaz.");
    yuklemeBaslat(dosyalariTopla(e.dataTransfer));   // entry'ler senkron okunur (dosyalariTopla'nın ilk satırları)
  });
}

async function basla() {
  const slot = document.getElementById("slot-arsiv");
  const sablon = document.getElementById("tmpl-dosya-yonetici");
  if (!slot || !sablon || slot.dataset.hazir) return;
  slot.dataset.hazir = "1";
  slot.replaceChildren(sablon.content.cloneNode(true));

  const q = (id) => slot.querySelector(`#${id}`);
  k = {
    kok: q("ra-kok"), mesaj: q("ra-mesaj"), ozet: q("ra-ozet"), yol: q("ra-yol"), liste: q("ra-liste"), bos: q("ra-bos"), daha: q("ra-daha"),
    ara: q("ra-ara"), araTemizle: q("ra-ara-temizle"), sirala: q("ra-sirala"), filtreler: q("ra-filtreler"),
    gorunumListe: q("ra-gorunum-liste"), gorunumIzgara: q("ra-gorunum-izgara"),
    sekmeArsiv: q("ra-sekme-arsiv"), sekmePaylastiklarim: q("ra-sekme-paylastiklarim"), sekmePaylasilan: q("ra-sekme-paylasilan"), sekmeBaglantilar: q("ra-sekme-baglantilar"), gBaglantilar: q("ra-gorunum-baglantilar"), baglantilarKok: q("ra-baglantilar-kok"),
    eylem: q("ra-eylem"), hedef: q("ra-hedef"), girdiDosya: q("ra-girdi-dosya"), girdiKlasor: q("ra-girdi-klasor"),
    gArsiv: q("ra-gorunum-arsiv"), gPaylastiklarim: q("ra-gorunum-paylastiklarim"), gPaylasilan: q("ra-gorunum-paylasilan"),
    paylastiklarimKok: q("ra-paylastiklarim-kok"), paylasilanKok: q("ra-paylasilan-kok"), sekmePaylasilanSayi: q("ra-sekme-paylasilan-sayi"),
    kuyrukKart: q("ra-kuyruk-kart"), kuyrukListe: q("ra-kuyruk"), kuyrukOzet: q("ra-kuyruk-ozet"), kuyrukTemizle: q("ra-kuyruk-temizle"),
    secimBar: q("ra-secim-bar"), secimSayi: q("ra-secim-sayi"), hepsiniSec: q("ra-hepsini-sec"),
    katman: q("ra-katman"), katmanAlt: q("ra-katman-alt"),
    dlgMetin: q("ra-dlg-metin"), dlgMetinForm: q("ra-dlg-metin-form"), dlgMetinBaslik: q("ra-dlg-metin-baslik"), dlgMetinEtiket: q("ra-dlg-metin-etiket"),
    dlgMetinGirdi: q("ra-dlg-metin-girdi"), dlgMetinHata: q("ra-dlg-metin-hata"), dlgMetinIptal: q("ra-dlg-metin-iptal"), dlgMetinTamam: q("ra-dlg-metin-tamam"),
    dlgOnay: q("ra-dlg-onay"), dlgOnayBaslik: q("ra-dlg-onay-baslik"), dlgOnayMetin: q("ra-dlg-onay-metin"), dlgOnayIptal: q("ra-dlg-onay-iptal"), dlgOnayTamam: q("ra-dlg-onay-tamam"),
    dlgPaylas: q("ra-dlg-paylas"), paylasDosyaAd: q("ra-dlg-paylas-dosya"), paylasKok: q("ra-paylas-kok"), paylasListe: q("ra-paylas-liste"), paylasHata: q("ra-paylas-hata"),
    dlgOnizleme: q("ra-dlg-onizleme"), onizlemeBaslik: q("ra-dlg-onizleme-baslik"), onizlemeImg: q("ra-onizleme-img"), onizlemeHata: q("ra-onizleme-hata"), onizlemeIndir: q("ra-onizleme-indir"),
  };

  // R2 kota kartı (yalnızca site sahibi/yetkili yönetici görür; Akademik Kütüphane ve Sistem Durumu ile AYNI eş zamanlı kaynak)
  { const kotaYer = document.createElement("div"); kotaYer.hidden = true; k.kok.prepend(kotaYer); import("../sistem-yedek/r2-kota.js").then((m) => m.r2KotaKartiKur(kotaYer, { baslik: "R2 kullanımı — Dosya Yöneticisi (bu ay)" })).catch(() => {}); }

  const { data: oturum } = await supabase.auth.getSession();
  durum.uid = oturum.session?.user.id;
  const { data: yetki } = await supabase.rpc("r2_arsiv_yetkilerim");
  if (yetki) durum.yetki = yetki;
  try { const [a, o] = await Promise.all([supabase.rpc("is_admin"), supabase.rpc("is_owner")]); durum.yonetici = !!(a.data || o.data); } catch { durum.yonetici = false; }
  anahtarlariHazirla().catch((e) => console.warn("e2ee:", e.message));   // alıcı olabilmek için sessizce

  durum.gorunum = tercihOku("ra-gorunum", "liste") === "izgara" ? "izgara" : "liste";
  const arsivGorunur = durum.yetki.oku || durum.yetki.yukle;
  k.sekmeArsiv.hidden = !arsivGorunur;
  k.sekmePaylastiklarim.hidden = !yukleyebilir();
  k.sekmePaylasilan.hidden = !(durum.yetki.paylasilan_var || arsivGorunur);

  kuyruk = kuyrukKur({
    liste: k.kuyrukListe, ozet: k.kuyrukOzet, temizleBtn: k.kuyrukTemizle,
    // Gönderim türü SEKMEYE göre belirlenir (onay kutusu yok):
    //   Arşiv sekmesi          -> şifresiz, seçili klasöre
    //   Özel gönderimlerim     -> şifreli, klasörsüz, seçilen alıcılara (kimse seçilmediyse yalnızca gönderene)
    baglam: () => (durum.sekme === "paylastiklarim"
      ? { yukleyebilir: yukleyebilir(), klasor: "", sifreli: true, alicilar: gPaylastiklarim.alicilar(), uid: durum.uid }
      : { yukleyebilir: yukleyebilir(), klasor: durum.yol, sifreli: false, alicilar: [], uid: durum.uid }),
    bitti: () => { if ((arsivSekmesi() && !durum.arama) || durum.sekme === "paylastiklarim") yenile(); else ozetYukle(); },
  });

  const eylemler = { indir, onizle, paylasAc, sil, silebilir: () => durum.yetki.sil };
  gPaylastiklarim = paylastiklarimGorunumuKur({
    kok: k.paylastiklarimKok, eylemler, bildir, yetkili: yukleyebilir(),
    gonder: (girdi) => yuklemeBaslat(dosyalariTopla(girdi)),   // dosyalariTopla ilk satırlarda FileList'i senkron okur
  });
  gPaylasilan = paylasilanGorunumuKur({ kok: k.paylasilanKok, uid: durum.uid, eylemler, bildir });
  gBaglantilar = baglantilarGorunumuKur({ kok: k.baglantilarKok, bildir, yonetici: !!durum.yonetici });
  k.sekmeBaglantilar.hidden = !(arsivGorunur && durum.yetki.yukle);

  /* sekmeler, arama, filtre, sıralama, görünüm */
  SEKMELER.forEach(([id, ad]) => k[id].addEventListener("click", () => sekmeDegistir(ad)));
  let aramaZ = null;
  k.ara.addEventListener("input", () => {
    k.araTemizle.hidden = !k.ara.value;
    clearTimeout(aramaZ);
    aramaZ = setTimeout(() => { durum.arama = k.ara.value.trim(); k.sirala.disabled = !!durum.arama && arsivSekmesi(); listele(); }, 250);
  });
  k.ara.addEventListener("keydown", (e) => { if (e.key === "Escape" && k.ara.value) { e.preventDefault(); aramayiTemizle(); } });
  k.araTemizle.addEventListener("click", () => { aramayiTemizle(); k.ara.focus(); });
  k.filtreler.addEventListener("click", (e) => {
    const b = e.target.closest(".ra-filtre"); if (!b) return;
    durum.filtre = b.dataset.filtre;
    k.filtreler.querySelectorAll(".ra-filtre").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    ciz();
  });
  k.sirala.addEventListener("change", () => { durum.sirala = k.sirala.value; listele(); });
  const gorunumUygula = () => {
    k.gorunumListe.setAttribute("aria-pressed", String(durum.gorunum === "liste"));
    k.gorunumIzgara.setAttribute("aria-pressed", String(durum.gorunum === "izgara"));
    k.liste.classList.toggle("ra-izgara", durum.gorunum === "izgara");
  };
  k.gorunumListe.addEventListener("click", () => { durum.gorunum = "liste"; tercihYaz("ra-gorunum", "liste"); gorunumUygula(); });
  k.gorunumIzgara.addEventListener("click", () => { durum.gorunum = "izgara"; tercihYaz("ra-gorunum", "izgara"); gorunumUygula(); });
  gorunumUygula();
  k.daha.addEventListener("click", () => listele(true));

  /* seçim */
  k.hepsiniSec.addEventListener("change", () => {
    gorunenler().forEach((s) => { if (k.hepsiniSec.checked) durum.secili.add(s.id); else durum.secili.delete(s.id); });
    ciz();
  });
  q("ra-secim-iptal").addEventListener("click", () => { durum.secili.clear(); ciz(); });
  // "Taşı" düğmesi (0133 r2_arsiv_tasi): seçili dosya/klasörleri başka klasöre taşır; R2 anahtarları "eşitle" ile Cloudflare'de de güncellenir
  { const t = document.createElement("button"); t.type = "button"; t.className = "ra-btn ra-btn-kucuk"; t.id = "ra-secim-tasi"; t.textContent = "↪ Taşı"; q("ra-secim-sil").before(t); t.addEventListener("click", topluTasi); }
  q("ra-secim-sil").addEventListener("click", topluSil);
  // R2 depolama göstergesi (X GB / 10 GB, %85/%95 uyarı) + Cloudflare klasör eşitleme (admin/site sahibi)
  { const kok = document.getElementById("ra-gorunum-arsiv"); if (kok) { Promise.all([supabase.rpc("is_owner"), supabase.rpc("is_admin")]).then(([o, a]) => depolamaGostergesiKur(kok, { esitle: o.data === true || a.data === true, sahip: o.data === true })).catch(() => {}); } }

  /* yükleme */
  q("ra-yukle-dosya").addEventListener("click", () => k.girdiDosya.click());
  q("ra-yukle-klasor").addEventListener("click", () => k.girdiKlasor.click());
  q("ra-klasor-yeni").addEventListener("click", yeniKlasor);
  [k.girdiDosya, k.girdiKlasor].forEach((g) => g.addEventListener("change", () => {
    yuklemeBaslat(dosyalariTopla(g)); // FileList'i await'ten ÖNCE kopyalanır (dosyalariTopla ilk satırlarda okur)
    setTimeout(() => { g.value = ""; }, 0);
  }));
  surukleBirak();

  /* diyalog kapatma */
  q("ra-dlg-paylas-kapat").addEventListener("click", () => { k.dlgPaylas.close(); yenile(); });
  k.dlgPaylas.addEventListener("click", (e) => { if (e.target === k.dlgPaylas) k.dlgPaylas.close(); });
  q("ra-onizleme-kapat").addEventListener("click", onizlemeKapat);
  k.dlgOnizleme.addEventListener("click", (e) => { if (e.target === k.dlgOnizleme) onizlemeKapat(); });
  k.dlgOnizleme.addEventListener("close", onizlemeKapat);

  kontrolleriGuncelle(); hedefYaz();
  ozetYukle();
  sekmeDegistir(arsivGorunur ? "arsiv" : "paylasilan");
  if (arsivGorunur && yukleyebilir()) uyeKlasorunuHazirla();
  if (durum.sekme !== "paylasilan" && !k.sekmePaylasilan.hidden) gPaylasilan.yeniSayisi().then(rozetGuncelle);   // sekme rozeti: görülmemiş gönderimler
}

basla().catch((e) => console.error("r2-arsiv.js:", e));
