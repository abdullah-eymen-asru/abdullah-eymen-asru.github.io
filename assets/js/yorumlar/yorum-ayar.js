/*
 * Yorum kapatma anahtarları ve spam sınırları (migration 0199). Yalnızca Site Sahibi.
 * İki yerde görünür: Yetki Ayarları › Özellikler ve Yorumlarım › Yorum yönetimi.
 * Her değişiklikten sonra ekranda, veritabanının döndürdüğü GERÇEK durum gösterilir. innerHTML/inline stil yok.
 */
import { supabase } from "../core/supabase-client.js";
import { hata as trHata } from "../core/hata-metni.js";

const el = (t, c, m) => { const e = document.createElement(t); if (c) e.className = c; if (m != null) e.textContent = m; return e; };
// [anahtar, başlık, açıklama, ters(anahtar açıkken sütun false mu)]
const ANAHTARLAR = [
  ["blog_acik", "Blog yorumları", "Kapalıyken blog yazılarına yeni yorum yazılamaz; eskiler görünür."],
  ["proje_acik", "Akademik proje yorumları", "Kapalıyken projelere yeni yorum yazılamaz."],
  ["liste_acik", "Listelerim yorumları", "Film, dizi ve kitap kayıtlarına yeni yorum yazılamaz."],
  ["acil_kapali", "🚨 ACİL: tüm yorumları durdur", "Açıkken sitede hiçbir yorum eklenemez ve düzenlenemez. Gizleme ve silme çalışır."],
];
const SINIRLAR = [
  ["dakika10_siniri", "10 dakikada en çok yorum (üye başına, 0 = sınırsız)", 0, 100],
  ["baglanti_siniri", "Bir yorumda en çok bağlantı", 0, 20],
  ["uzunluk_siniri", "En çok karakter", 100, 20000],
  ["hesap_yasi_dakika", "Yeni hesap bekleme süresi (dakika)", 0, 43200],
];

/** hedef verilmezse Yetki Ayarları tablosunun üstüne, verilirse o kutunun içine kurulur. */
export async function kur(hedef = null, onEk = "ya-yorum") {
  const tablo = document.getElementById("ya-tablo-alani");
  if (!hedef && (!tablo || document.getElementById(`${onEk}-ayar`))) return;
  const kutu = el("section"); kutu.id = `${onEk}-ayar`;
  const durum = el("p", "muted"); durum.setAttribute("role", "status"); durum.setAttribute("aria-live", "polite");
  if (hedef) { hedef.append(kutu); kutu.append(durum); }
  else { tablo.before(kutu); kutu.append(el("h3", null, "💬 Yorum ayarları"), durum); }
  const { data, error } = await supabase.rpc("yorum_ayarlarini_getir");
  if (error) { durum.textContent = /yorum_ayarlarini_getir/.test(error.message) ? "Yorum ayarları için 0199 numaralı veritabanı güncellemesini çalıştır." : trHata(error); return; }

  const uygula = [];
  const yaz = (a) => uygula.forEach((f) => f(a));
  let ayar = data;
  // Diğer yerdeki kopya da aynı durumu göstersin.
  document.addEventListener("yorum-ayar-degisti", (o) => { if (kutu.isConnected) { ayar = o.detail; yaz(ayar); } });
  const kaydet = async (degisiklik) => {
    durum.textContent = "Kaydediliyor…";
    const r = await supabase.rpc("yorum_ayarlarini_kaydet", { p: degisiklik });
    if (r.error) { durum.textContent = "Kaydedilemedi: " + trHata(r.error); yaz(ayar); return; }
    ayar = r.data; document.dispatchEvent(new CustomEvent("yorum-ayar-degisti", { detail: ayar })); durum.textContent = "✔ Kaydedildi ve sunucuda uygulanıyor.";
  };

  for (const [ad, baslik, aciklama] of ANAHTARLAR) {
    const satir = el("div", "ya-ek-ayar"), sw = el("label", "ya-mini-toggle"), g = el("input"), iz = el("span", "ya-mini-track"), metin = el("span", "ya-ek-ayar-metin");
    g.type = "checkbox"; g.id = `${onEk}-${ad}`; g.setAttribute("aria-label", baslik); iz.append(el("span", "ya-mini-thumb")); sw.append(g, iz);
    metin.append(el("strong", null, baslik), el("span", "muted", aciklama));
    satir.append(sw, metin); kutu.append(satir);
    g.addEventListener("change", () => {
      // Acil durdurma açılırken son bir onay istenir; kapatmak onaysızdır.
      if (ad === "acil_kapali" && g.checked && !confirm("TÜM yorumlar durdurulacak: sitede kimse yorum ekleyemeyecek ya da düzenleyemeyecek. Emin misin?")) { g.checked = false; return; }
      kaydet({ [ad]: g.checked });
    });
    uygula.push((a) => { g.checked = a[ad] === true; });
  }
  const ek = el("details", "ya-detay"); ek.append(el("summary", null, "Spam koruma sınırları (Site Sahibi muaftır)"));
  const girdiler = [];
  const kaydetBtn = el("button", "btn-primary csp-w-auto", "Sınırları Kaydet");
  const sonuc = el("p", "muted"); sonuc.setAttribute("role", "status");
  kaydetBtn.type = "button"; kaydetBtn.disabled = true;
  const degisenler = () => girdiler.filter(({ g, ad }) => g.value !== String(ayar[ad] ?? ""));
  for (const [ad, baslik, min, max] of SINIRLAR) {
    const satir = el("label", "ya-ek-ayar"), g = el("input", "ya-arama-girdi"); g.type = "number"; g.min = min; g.max = max; g.step = 1;
    satir.append(el("span", "ya-ek-ayar-metin", baslik), g); ek.append(satir);
    girdiler.push({ g, ad, min, max, baslik });
    g.addEventListener("input", () => { kaydetBtn.disabled = !degisenler().length; sonuc.textContent = kaydetBtn.disabled ? "" : "Kaydedilmemiş değişiklik var."; });
    uygula.push((a) => { g.value = a[ad]; kaydetBtn.disabled = true; });
  }
  kaydetBtn.addEventListener("click", async () => {
    const hatali = girdiler.find(({ g, min, max }) => !/^\d+$/.test(g.value) || +g.value < min || +g.value > max);
    if (hatali) { sonuc.textContent = `“${hatali.baslik}” ${hatali.min} ile ${hatali.max} arasında bir tam sayı olmalı.`; return; }
    const paket = Object.fromEntries(degisenler().map(({ g, ad }) => [ad, +g.value]));
    kaydetBtn.disabled = true; sonuc.textContent = "Kaydediliyor…";
    await kaydet(paket);
    sonuc.textContent = durum.textContent; kaydetBtn.disabled = !degisenler().length;
  });
  ek.append(kaydetBtn, sonuc);
  kutu.append(ek);
  yaz(ayar);
}
