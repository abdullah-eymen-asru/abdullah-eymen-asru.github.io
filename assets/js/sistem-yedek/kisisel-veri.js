/*
 * assets/js/sistem-yedek/kisisel-veri.js — "👤 Kişisel Verilerim (Bireysel İçe/Dışa Aktarma)" sekmesi.   [2026-10 nihai mimari]
 * Tüm üyeler (demo dahil) VE Site Sahibi için TAMAMEN AYNI çalışır. Yalnızca oturum açan kişinin kendi notları, belgeleri ve mesajları.
 * Buradan yapılan içe aktarma ASLA sistem yapılandırmasını bozmaz: sunucu tarafında uye_geri_yukle_tablo (beyaz listeli tablolar, kullanıcı
 * kimliği oturumdan ZORLANIR) ve mesaj_yedek_ice_aktar (yalnızca kendi arşiv sohbeti) kullanılır. Tüm sistem / felaket kurtarma AYRI sekmededir.
 * Mesajlar: 16 haneli Yedek Kurtarma Koduyla (Notlar ile TEK kod) yeniden şifrelenir (mesaj-yedek.js); ayrı parola yok → başka hesaba/altyapıya taşınabilir.
 */
import { supabase } from "../core/supabase-client.js";
import { el, bayt, hataMetni, dugme, ikon, onayIste, BILESENLER } from "./ortak.js";
import { yedekTahmini } from "./tahmin.js";
import { yedekAl, dosyaAdi } from "./disa-aktar.js";
import { aliciOlustur } from "./zip-yazici.js";
import { zipAc } from "./zip-oku.js";
import { icAktarCiz } from "./ice-aktar.js";
import { mesajYedegiOlustur, mesajKodunuDogrula, MESAJ_YEDEK_YOLU } from "./mesaj-yedek.js";
import { kodBicimle } from "../kurtarma-kiti/kit.js";

const kart = (id, baslik, aciklama, secili = true) => {
  const girdi = el("input", { type: "checkbox", id, checked: secili, class: "ui-surgu", role: "switch", "data-ui-sessiz": "" });
  return { girdi, etiket: el("label", { class: "sy-secenek sy-secenek--kucuk", for: id }, girdi, el("span", { class: "sy-secenek-metin" }, el("strong", { text: baslik }), el("small", { text: aciklama }))) };
};
const parolaAlani = (id, etiket) => { const g = el("input", { type: "password", id, class: "sy-girdi", autocomplete: "new-password", "aria-label": etiket, placeholder: etiket }); return g; };

export function kisiselVeriCiz(kok, mesaj) {
  const uyari = el("p", { class: "sy-bilgi" }, ikon("kalkan"), el("span", { text: "Bu bölüm yalnızca SENİN verilerin içindir: notların, yüklediğin belgeler, yorumların ve mesajların. Buradan yapılan içe aktarma site ayarlarını, rolleri ve yetkileri ASLA değiştirmez." }));

  /* ---------------- dışa aktar ---------------- */
  const notlarK = kart("kv-notlar", "📝 Notlarım", "Notların, alıntıların, kaynakların ve şifreli ekleri + Yedek Kurtarma Kodu bilgisi (kod olmadan açılamaz). Başka hesapta içe aktarırken AYNI kodla açılır.");
  const akademikK = kart("kv-akademik", "📚 Akademik Kütüphanem", "Kaynak künyeleri, vurgu ve notların + PDF dosyaların (klasör yapısıyla).");
  const belgeK = kart("kv-belge", "📄 Yüklediğim belgeler", "Dosya yöneticisi ve kütüphanedeki kendi dosyaların.");
  const yorumK = kart("kv-yorum", "💬 Yorumlarım", "Blog/proje yazılarına yazdığın yorumlar (JSON). Geri yüklemede yalnızca kendi imzanı taşıyan, zaten var olmayan yorumlar eklenir; gizleme kararları geri gelmez.");
  const gundemK = kart("kv-gundem", "🧭 Gündem 360 verilerim", "Seçili ve özel kaynakların, okundu işaretlerin, okuma listen ve tercihlerin (haber içeriği DEĞİL). Başka hesapta/veritabanında geri yükleyince kaldığın yerden devam edersin.");
  const mesajK = kart("kv-mesaj", "💬 Mesajlarım (Yedek Kurtarma Koduyla şifreli)", "Sohbetlerin tarayıcıda çözülür ve 16 haneli Yedek Kurtarma Kodunla yeniden şifrelenir; başka hesaba taşınabilir.");
  const kodGirdi = el("input", { type: "text", id: "kv-kod", class: "sy-girdi", autocomplete: "off", autocapitalize: "characters", spellcheck: "false", maxlength: "19", inputmode: "text", "aria-label": "Yedek Kurtarma Kodu", placeholder: "XXXX-XXXX-XXXX-XXXX" });
  kodGirdi.addEventListener("input", () => { kodGirdi.value = kodBicimle(kodGirdi.value); });
  const parolaKutu = el("div", { class: "sy-alt" }, el("p", { class: "muted", text: "Notlar ve Mesajlar için TEK Yedek Kurtarma Kodun: mesaj dosyası bununla şifrelenir, notların kod bilgisi de pakete girer; ayrı parola YOK. Kodu gir; hesabındaki kayıtla doğrulanır, böylece kimsenin açamayacağı bir yedek almazsın. Kod yedeğin içinde değildir; içe aktarırken yalnızca bu kod istenir." }), kodGirdi);
  const guncelle = () => { parolaKutu.hidden = !(mesajK.girdi.checked || notlarK.girdi.checked); };
  mesajK.girdi.addEventListener("change", guncelle); notlarK.girdi.addEventListener("change", guncelle); guncelle();
  const ilerleme = el("p", { class: "muted sy-not", role: "status", "aria-live": "polite" });
  const indir = dugme({ metin: "Kişisel yedeği oluştur ve indir", ikonAdi: "indir", tur: "birincil" });
  indir.addEventListener("click", async () => {
    const bilesenler = []; if (notlarK.girdi.checked) bilesenler.push("notlar"); if (belgeK.girdi.checked) bilesenler.push("r2"); if (akademikK.girdi.checked) bilesenler.push("akademik"); if (yorumK.girdi.checked) bilesenler.push("yorumlar"); if (gundemK.girdi.checked) bilesenler.push("gundem");
    const mesajlar = mesajK.girdi.checked;
    if (!bilesenler.length && !mesajlar) return mesaj("En az bir öğe seç.");
    const kodGerekli = mesajlar || notlarK.girdi.checked;          // Notlar da Mesajlar da AYNI kodla açılır → tek doğrulama kutusu
    if (kodGerekli) {
      if (kodGirdi.value.replace(/-/g, "").length !== 16) return mesaj("Yedek Kurtarma Kodu 16 karakter olmalı (XXXX-XXXX-XXXX-XXXX).");
    }
    indir.disabled = true;
    const ogeler = BILESENLER.filter((b) => bilesenler.includes(b.id) || (b.id === "mesajlar" && mesajlar));
    const satirlar = await yedekTahmini(ogeler);
    indir.disabled = false;
    if (!await onayIste({ baslik: "Şunlar indirilecek, onaylıyor musun?", metin: satirlar, tamam: "Onayla ve indir" })) return;
    indir.disabled = true; let alici = null;
    try {
      const kod = kodGerekli ? await mesajKodunuDogrula(kodGirdi.value) : null;
      alici = await aliciOlustur(dosyaAdi());
      const ek = [];
      if (notlarK.girdi.checked) {
        ek.push({ ad: "notlar/KOD-BILGISI.txt", icerik: [
          "NOTLARIM YEDEĞİ — Yedek Kurtarma Kodu ile açılır",
          "",
          "Bu pakettaki notlar uçtan uca ŞİFRELİDİR. Notlarını ve Mesajlarını birlikte açan TEK anahtar, 16 haneli Yedek Kurtarma Kodundur (XXXX-XXXX-XXXX-XXXX).",
          "Kodun kendisi pakette YOKTUR; paket yalnızca kodla açılabilen sarılı anahtar bilgisini (e2ee_kullanici_anahtarlari) içerir.",
          "",
          "Geri yükleme: Sistem Yedekleme › Kişisel verilerim › İçe aktar bölümüne bu ZIP'i bırak; Yedek Kurtarma Kodu istenir. Kodu girince notların,",
          "şifreli ekleri ve (varsa) mesajların yeni hesabın anahtarlarıyla yeniden şifrelenip eklenir. Başka e-posta/hesap ya da sıfırlanmış veritabanı olabilir.",
          "Kodu kaybettiysen bu yedeği KİMSE açamaz (Site Sahibi dahil).",
        ].join("\n") });
      }
      if (mesajlar) { ilerleme.textContent = "Mesajlar çözülüyor ve kodunla şifreleniyor…"; ek.push({ ad: MESAJ_YEDEK_YOLU, icerik: await mesajYedegiOlustur(kod, (m) => { ilerleme.textContent = m; }, { kodlu: true }) }); }
      const sonuc = bilesenler.length
        ? await yedekAl({ bilesenler, kapsam: "kendi", hassas: false, bicimler: { json: true, sql: false }, alici, sinyal: undefined, ekDosyalar: ek, ilerleme: ({ asama, yuzde }) => { ilerleme.textContent = `%${yuzde} · ${asama || ""}`; } })
        : await yedekAl({ bilesenler: ["notlar"], kapsam: "kendi", hassas: false, bicimler: { json: true, sql: false }, alici, ekDosyalar: ek, sadeceEk: true, ilerleme: ({ asama, yuzde }) => { ilerleme.textContent = `%${yuzde} · ${asama || ""}`; } });
      if (sonuc.blob) { const u = URL.createObjectURL(sonuc.blob); const a = el("a", { href: u, download: dosyaAdi() }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000); }
      kodGirdi.value = "";
      mesaj(`Kişisel yedek hazır (${bayt(sonuc.boyut)}).`, "success");
    } catch (h) { try { await alici?.iptal?.(); } catch { /* yok say */ } mesaj(`Yedek alınamadı: ${hataMetni(h)}`); }
    finally { indir.disabled = false; ilerleme.textContent = ""; }
  });
  const disaPanel = el("div", { class: "sy-sekme-panel" }, el("h2", { text: "Kişisel verilerimi dışa aktar" }), notlarK.etiket, akademikK.etiket, belgeK.etiket, yorumK.etiket, gundemK.etiket, mesajK.etiket, parolaKutu, el("div", { class: "sy-eylemler" }, indir), ilerleme);

  /* ---------------- içe aktar ---------------- */
  const icKok = el("div", { class: "sy-alt" });
  const digerIc = el("section", { class: "sy-bolum" });
  const icPanel = el("div", { class: "sy-sekme-panel", hidden: true }, el("h2", { text: "Kişisel verilerimi içe aktar" }), digerIc);
  let icKuruldu = false;

  /* ---------------- alt sekmeler ---------------- */
  const serit = el("div", { class: "sy-altsekmeler", role: "tablist", "aria-label": "Kişisel veri işlemleri" });
  const sek = [{ id: "disa", ad: "📤 Dışa aktar", panel: disaPanel }, { id: "ice", ad: "📥 İçe aktar (geri yükle)", panel: icPanel }];
  const sec = (id) => {
    for (const t of sek) { t.panel.hidden = t.id !== id; t.dugme.setAttribute("aria-selected", String(t.id === id)); t.dugme.tabIndex = t.id === id ? 0 : -1; }
    if (id === "ice" && !icKuruldu) { icKuruldu = true; icAktarCiz(digerIc, mesaj, { uye: true }).catch((h) => mesaj(hataMetni(h))); }
  };
  for (const t of sek) { t.dugme = el("button", { type: "button", role: "tab", class: "sy-altsekme", "data-rota": t.id, text: t.ad, "aria-selected": "false" }); t.dugme.addEventListener("click", () => sec(t.id)); serit.append(t.dugme); }
  kok.replaceChildren(uyari, serit, ...sek.map((t) => t.panel));
  sec("disa");
  void icKok; void supabase;
}
