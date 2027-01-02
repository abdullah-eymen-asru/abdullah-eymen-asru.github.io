/*
 * assets/js/sistem-yedek/sistem-yedek.js — "Sistem Yedekleme & Depolama Yönetimi" sekmesi (sys-yedek).
 * -----------------------------------------------------------------------
 * Görünürlük: owner her zaman; diğer roller yalnızca owner can_export_system'i açtıysa
 * (sistem_export_yetkisi_var_mi). Bu dosya yalnızca arayüzdür: butonu göstermek/gizlemek güvenlik DEĞİL,
 * kolaylıktır — gerçek sınır migration 0074/0075 RPC'lerinde ve sistem-yedek-worker'dadır.
 *
 * KAPSAM (migration 0075) artık zorunlu bir radyo seçimi değil, bileşenlerle aynı dilde isteğe bağlı kartlardır:
 *   • Benim verilerim   (varsayılan işaretli)
 *   • Seçili üyeler     (yalnızca Site Sahibi; açılır arama panelinden üye seçilir)
 *   • Tüm sistem        (yalnızca Site Sahibi; felaket yedeği — diğerlerini kapsar)
 * Birleştirilebilir: "Benim + seçili üyeler" tek pakette indirilebilir. Kişisel Notlar yalnızca kendi notlarındır.
 * innerHTML YOK, inline stil YOK (CSP).
 * -----------------------------------------------------------------------
 */
import { uyeKodu } from "../core/uye-kimlik.js";
import { supabase, showMessage } from "../core/supabase-client.js";
import { el, bayt, hataMetni, BILESENLER, dugme, ikon, onayIste } from "./ortak.js";
import { mesajKodunuDogrula, mesajYedegiOlustur, MESAJ_YEDEK_YOLU } from "./mesaj-yedek.js";
import { kodBicimle } from "../kurtarma-kiti/kit.js";
import { kitKartiAc, cssYukle as kitCssYukle } from "../kurtarma-kiti/kit-arayuz.js";
import { depolamaCiz } from "./depolama.js";
import { gunlukCiz } from "./gunluk.js";
import { yedekAl, dosyaAdi, makbuzYedegiOku } from "./disa-aktar.js";
import { aliciOlustur } from "./zip-yazici.js";
import { gezginCiz } from "./gezgin.js";
import { icAktarCiz } from "./ice-aktar.js";
import { kisiselVeriCiz } from "./kisisel-veri.js";
import { r2CopCiz, kilitliKasalariCiz } from "./r2-cop.js";
import { d1YedekDosyalari, veriYedekDosyalari } from "./d1-yedek.js";
import { yedekTahmini } from "./tahmin.js";
import { hata as trHata } from "../core/hata-metni.js";

const ROLLER = { owner: "Site Sahibi", admin: "Yönetici", manager: "İçerik Sorumlusu", editor: "Yazar", special_user: "Özel Üye", user: "Üye" };

/** Onay kutusu kartı (kapsam ve bileşenler AYNI görünüm). */
function secenekKarti({ id, baslik, aciklama, kucuk = false, secili = false, radyo = null }) {
  const girdi = el("input", radyo ? { type: "radio", id, name: radyo, checked: secili } : { type: "checkbox", id, checked: secili, class: "ui-surgu", role: "switch", "data-ui-sessiz": "" });
  const etiket = el("label", { class: `sy-secenek${kucuk ? " sy-secenek--kucuk" : ""}`, for: id }, girdi,
    el("span", { class: "sy-secenek-metin" }, el("strong", { text: baslik }), aciklama ? el("small", { text: aciklama }) : null));
  return { girdi, etiket };
}

function adim(no, baslik, aciklama, ...icerik) {
  return el("section", { class: "sy-adim" },
    el("h3", { class: "sy-adim-baslik" }, el("span", { class: "sy-adim-no", text: String(no) }), baslik),
    aciklama ? el("p", { class: "sy-adim-aciklama", text: aciklama }) : null,
    ...icerik
  );
}

/** Açılır üye seçici: arama kutusu + işaretlenebilir sonuçlar + seçilenler çip olarak. */
function uyeSecici(secilenler, degisti) {
  const arama = el("input", { type: "search", class: "sy-girdi", placeholder: "Ad ya da e-posta ile ara…", "aria-label": "Üye ara", autocomplete: "off", spellcheck: "false" });
  const liste = el("ul", { class: "sy-uye-liste", "aria-live": "polite" });
  const cipler = el("div", { class: "sy-yapi-secili" });
  const temizle = dugme({ metin: "Seçimi temizle", ikonAdi: "kapat", tur: "hayalet", kucuk: true, hidden: true });
  const durum = el("p", { class: "muted sy-not" });
  let zamanlayici = null;
  let sonSorgu = 0;

  const cipleriCiz = () => {
    cipler.replaceChildren(...[...secilenler.entries()].map(([id, ad]) => {
      const kaldir = el("button", { type: "button", "aria-label": `${ad} seçimini kaldır` }, ikon("kapat"));
      kaldir.addEventListener("click", () => { secilenler.delete(id); cipleriCiz(); sonuclariIsaretle(); degisti(); });
      return el("span", { class: "sy-cip" }, el("span", { text: ad, title: ad }), kaldir);
    }));
    temizle.hidden = secilenler.size === 0;
  };
  temizle.addEventListener("click", () => { secilenler.clear(); cipleriCiz(); sonuclariIsaretle(); degisti(); });

  let sonSatirlar = [];
  const sonuclariIsaretle = () => {
    for (const k of liste.querySelectorAll("input[data-id]")) k.checked = secilenler.has(k.dataset.id);
  };
  const sonuclariCiz = (satirlar) => {
    sonSatirlar = satirlar;
    if (!satirlar.length) {
      liste.replaceChildren(el("li", { class: "muted", text: "Eşleşen üye bulunamadı." }));
      return;
    }
    liste.replaceChildren(...satirlar.map((u) => {
      const k = el("input", { type: "checkbox", "data-id": u.id, "aria-label": `${u.ad} seç` });
      k.checked = secilenler.has(u.id);
      k.addEventListener("change", () => {
        if (k.checked) secilenler.set(u.id, u.ad);
        else secilenler.delete(u.id);
        cipleriCiz();
        degisti();
      });
      return el("li", {}, el("label", { class: "sy-uye" }, k,
        el("span", { class: "sy-uye-ad" }, el("strong", { text: u.ad }), el("small", { text: uyeKodu(u.id || u.user_id) })),
        el("span", { class: "sy-rozet", text: ROLLER[u.rol] || u.rol })));
    }));
  };

  const ara = async () => {
    const no = ++sonSorgu;
    durum.textContent = "Aranıyor…";
    const { data, error } = await supabase.rpc("sistem_export_kullanici_ara", { p_q: arama.value, p_limit: 20 });
    if (no !== sonSorgu) return; // daha yeni bir arama başladı
    if (error) {
      durum.textContent = "";
      liste.replaceChildren(el("li", { class: "auth-message error", text: hataMetni(error) }));
      return;
    }
    durum.textContent = (data || []).length >= 20 ? "İlk 20 sonuç gösteriliyor; aramayı daraltabilirsin." : "";
    sonuclariCiz(data || []);
  };
  arama.addEventListener("input", () => { clearTimeout(zamanlayici); zamanlayici = setTimeout(ara, 250); });

  const kok = el("div", { class: "sy-secici" },
    el("div", { class: "sy-arama" }, ikon("ara"), arama),
    cipler,
    temizle,
    liste,
    durum
  );
  cipleriCiz();
  return { kok, yukle: ara, cipleriCiz };
}

async function kur() {
  const kok = document.getElementById("sy-kok");
  const mesajKutu = document.getElementById("sy-mesaj");
  if (!kok) return;
  kok.classList.add("sy-kok");
  const mesaj = (m, tur = "error") => {
    if (!mesajKutu) return;
    showMessage(mesajKutu, m, tur);
    // Mesaj sayfanın altından/ortasından tetiklense bile görünür olsun (aksi hâlde kullanıcı sonucu hiç görmüyordu)
    try { mesajKutu.scrollIntoView({ block: "nearest", behavior: "smooth" }); } catch { /* eski tarayıcı */ }
  };

  const { data: yetkili, error: ye } = await supabase.rpc("sistem_export_uye_yetkisi_var_mi");
  if (ye) { kok.replaceChildren(el("p", { class: "auth-message error", text: hataMetni(ye) })); return; }
  if (!yetkili) {
    kok.replaceChildren(el("p", { class: "auth-message error", text: "Bu bölüm için oturumun geçerli değil ya da hesabın askıda." }));
    return;
  }
  const { data: owner } = await supabase.rpc("is_owner");
  const ownerMi = owner === true;
  // "İzinli rol" (site içeriği + GitHub bileşenleri + depolama durumu): Site Sahibi ya da Yetki Ayarları'nda açılmış roller.
  const { data: tamYetki } = await supabase.rpc("sistem_export_yetkisi_var_mi");
  const tamMi = tamYetki === true;
  const { data: oturum } = await supabase.auth.getSession();
  const benimId = oturum?.session?.user?.id || null;

  // ÜST DÜZEY AYRIM: "👤 Kişisel Verilerim" (herkes, demo dahil) ve "🛟 Tüm Sistem & Felaket Kurtarma" (yalnızca owner / yetkilendirilmiş admin).
  // Yetkisiz rol sistem sekmesini HİÇ görmez (güvenlik yine RPC + worker'dadır).
  const kisiselKok = el("div", { class: "sy-ust-panel" });
  kisiselVeriCiz(kisiselKok, mesaj);
  if (!tamMi && !ownerMi) { kok.replaceChildren(kisiselKok); return; }
  const sistemKok = el("div", { class: "sy-ust-panel", hidden: true });
  const ustSerit = el("div", { class: "sy-ustsekmeler", role: "tablist", "aria-label": "Yedekleme alanları" });
  const ustTanim = [{ id: "kisisel", ad: "👤 Kişisel Verilerim", panel: kisiselKok }, { id: "sistem", ad: "🛟 Tüm Sistem & Felaket Kurtarma", panel: sistemKok }];
  const ustSec = (id) => { for (const t of ustTanim) { t.panel.hidden = t.id !== id; t.dugme.setAttribute("aria-selected", String(t.id === id)); } };
  for (const t of ustTanim) { t.dugme = el("button", { type: "button", role: "tab", class: "sy-ustsekme", "data-rota": t.id, text: t.ad, "aria-selected": "false" }); t.dugme.addEventListener("click", () => ustSec(t.id)); ustSerit.append(t.dugme); }

  /* ---------------- 1) Depolama durumu ---------------- */
  const depolamaKok = el("div", { class: "sy-depolama" });
  const yenile = dugme({ metin: "Yenile", ikonAdi: "yenile", tur: "ikincil", kucuk: true, onclick: () => depolamaCiz(depolamaKok) });

  /* ---------------- 2) Dışa aktarma formu ---------------- */
  // Kapsam kartları (yalnızca owner'da seçenek vardır; diğer roller yalnızca kendi verisini alır)
  const benim = secenekKarti({ id: "sy-kapsam-benim", radyo: "sy-kapsam", baslik: "Sadece Kendi Verilerimi İndir (Kişisel Yedek)", aciklama: "Yalnızca senin oluşturduğun notlar, yüklediğin dosyalar ve profil verilerin — hafif paket.", kucuk: true, secili: true });
  const seciliK = secenekKarti({ id: "sy-kapsam-secili", radyo: "sy-kapsam", baslik: "Seçili üyeler", aciklama: "Üyeleri arayıp işaretle; yalnızca onların kayıtları ve dosyaları pakete girer (notlar hariç).", kucuk: true });
  const tumK = secenekKarti({ id: "sy-kapsam-tum", radyo: "sy-kapsam", baslik: "Tam Sistem & Felaket Kurtarma Yedeği", aciklama: "Tüm veritabanı (şema + veri), yapılandırmalar ve bütün kullanıcıların dosyaları. Mesajlar uçtan uca ŞİFRELİ taşınır. Yukarıdaki iki seçeneği kapsar.", kucuk: true });
  const secilenler = new Map();
  const secici = ownerMi ? uyeSecici(secilenler, () => durumGuncelle()) : null;
  const seciciKutu = el("div", { class: "sy-alt", hidden: true }, secici?.kok, null);
  let seciciYuklendi = false;

  const hassasK = secenekKarti({ id: "sy-hassas", baslik: "Eski DÜZ METİN mesajları da dahil et", aciklama: "Şifreli mesajlar zaten pakete girer (okunamaz haldedir). Bu seçenek yalnızca şifreleme öncesi kalmış açık metin mesajları ekler — KVKK açısından hassastır; gerçekten gerekliyse işaretle.", kucuk: true });
  const hassasKutu = el("div", { class: "sy-alt", hidden: true }, hassasK.etiket);

  // TEK SEÇİM: kapsam artık üç net moddan biridir (radyo). Mod seçilince bileşenler moda göre otomatik işaretlenir; istersen sonra değiştirirsin.
  const kendiEkle = secenekKarti({ id: "sy-kendi-ekle", baslik: "Kendi verilerimi de pakete ekle", aciklama: "Seçili üyelerin yanında senin notların, mesajların ve kayıtların da pakete girer.", kucuk: true });
  const modOzet = el("p", { class: "sy-bilgi", "aria-live": "polite" });
  const modUygula = () => {
    const tam = tumK.girdi.checked, secili = seciliK.girdi.checked;
    const set = tam ? null : secili ? ["veritabani", "r2", "akademik", "yorumlar", "gundem"] : ["veritabani", "r2", "notlar", "mesajlar", "akademik", "yorumlar", "gundem"];
    for (const [id, k] of kutular) { if (k.girdi.disabled) continue; k.girdi.checked = tam ? (id !== "github" || tamMi) : set.includes(id); }
    durumGuncelle();
  };
  for (const k of [benim, seciliK, tumK]) k.girdi.addEventListener("change", () => { if (k.girdi.checked) modUygula(); });

  const kapsamIcerik = ownerMi
    ? [
        el("div", { class: "sy-secenekler", role: "radiogroup", "aria-label": "Yedek kapsamı" }, benim.etiket, seciliK.etiket, seciciKutu, tumK.etiket),
        modOzet,
        hassasKutu,
      ]
    : [el("p", { class: "sy-bilgi" }, ikon("kisi"), el("span", { text: "Pakete yalnızca SENİN kendi verilerin girer. Başka üyelerin verisini yalnızca Site Sahibi alabilir." }))];

  // Bileşenler
  const kutular = new Map();
  const bilesenKartlari = BILESENLER.filter((b) => (!["profil", "d1_izleme", "d1_okuma", "d1_icerik", "d1_notlar"].includes(b.id) || ownerMi) && (tamMi || !["icerik_md", "github", "makbuzlar"].includes(b.id))).map((b) => {
    const k = secenekKarti({ id: `sy-b-${b.id}`, baslik: `${b.ikon} ${b.ad}`, aciklama: b.aciklama });
    kutular.set(b.id, k);
    return k.etiket;
  });
  const tumuDugme = dugme({ metin: "Tümünü seç", ikonAdi: "tik", tur: "ikincil", kucuk: true });
  tumuDugme.addEventListener("click", () => {
    const hepsi = [...kutular.values()].every((k) => k.girdi.checked || k.girdi.disabled);
    for (const k of kutular.values()) if (!k.girdi.disabled) k.girdi.checked = !hepsi;
    durumGuncelle();
  });

  // Veritabanı biçimi
  const jsonK = secenekKarti({ id: "sy-json", baslik: "JSON (tablo başına)", kucuk: true, secili: true });
  const sqlK = secenekKarti({ id: "sy-sql", baslik: "SQL dump (INSERT)", kucuk: true, secili: true });
  const bicimKutu = el("div", { class: "sy-alt", hidden: true }, el("strong", { text: "Veritabanı biçimi" }), jsonK.etiket, sqlK.etiket);

  const notlarK = kutular.get("notlar");
  const mesajlarK = kutular.get("mesajlar");          // v8: Notlarım ile aynı mantık, ayrı bileşen (kendi sohbetlerin; yalnızca "benim" kapsamıyla)

  // TEK KOD: Notlar (kendi notların) yedeğe giriyorsa Yedek Kurtarma Kodu doğrulanır — Notlar ve Mesajlar aynı kodla açıldığı için tek kutu yeter.
  // Kod pakette YOKTUR; yalnızca "kodu bilen biri bu yedeği açabilsin" garantisi için hesabındaki kayıtla doğrulanır.
  const kodGirdi = el("input", { type: "text", id: "sy-kod", class: "sy-girdi", autocomplete: "off", autocapitalize: "characters", spellcheck: "false", maxlength: "19", "aria-label": "Yedek Kurtarma Kodu", placeholder: "XXXX-XXXX-XXXX-XXXX" });
  kodGirdi.addEventListener("input", () => { kodGirdi.value = kodBicimle(kodGirdi.value); });
  const kodUret = dugme({ metin: "Kod yok mu? Şimdi üret", ikonAdi: "anahtar", tur: "ikincil", kucuk: true });
  kodUret.addEventListener("click", async () => { kitCssYukle(); try { await kitKartiAc((m, hata) => mesaj(m, hata ? "error" : "success")); } catch (h) { mesaj(hataMetni(h)); } });
  const kodKutu = el("div", { class: "sy-alt", hidden: true },
    el("strong", { text: "Yedek Kurtarma Kodu (Notlar + Mesajlar için tek kod)" }),
    el("p", { class: "muted", text: "Notların yedeğe girdiği için kodunu gir: hesabındaki kayıtla doğrulanır; böylece kimsenin açamayacağı bir yedek almazsın. Yedek, başka hesapta/altyapıda AYNI kodla açılır (Sistem Yedekleme › İçe aktar). Kod pakete YAZILMAZ." }),
    kodGirdi, kodUret);

  function durumGuncelle() {
    if (ownerMi) {
      const tum = tumK.girdi.checked;
      seciciKutu.hidden = !seciliK.girdi.checked;
      if (!seciciKutu.querySelector("#sy-kendi-ekle")) seciciKutu.append(kendiEkle.etiket);
      if (!seciciKutu.hidden && !seciciYuklendi) { seciciYuklendi = true; secici.yukle(); }
      hassasKutu.hidden = !(tum && kutular.get("veritabani").girdi.checked);
      if (hassasKutu.hidden) hassasK.girdi.checked = false;
      // Kişisel notlar yalnızca çağıranın kendi notlarıdır: "benim" kapsamı yoksa seçilemez.
      const notlarMumkun = tum || benim.girdi.checked || (seciliK.girdi.checked && kendiEkle.girdi.checked);
      notlarK.girdi.disabled = !notlarMumkun;
      if (!notlarMumkun) notlarK.girdi.checked = false;
      mesajlarK.girdi.disabled = !notlarMumkun;
      if (!notlarMumkun) mesajlarK.girdi.checked = false;
      modOzet.textContent = tum
        ? "Felaket kurtarma paketi: tüm veritabanı tabloları (herkesin yorumları, yazı/sayfa kategorili klasörlerde de), tüm kullanıcıların dosyaları, içerik (.md) ve kaynak kod. Başka bir Supabase veritabanına içe aktarılabilir. Parolalar ve servis anahtarları pakete girmez — Cloudflare secret'larını rehber/04'e göre ayrıca sakla."
        : seciliK.girdi.checked ? `${secilenler.size} üyenin kayıtları ve dosyaları (+ isteğe bağlı kendi verilerin). İşlem denetim günlüğüne yazılır.`
          : "Hafif kişisel paket: yalnızca SENİN hesabına ait kayıtlar, dosyalar, notlar, mesajlar ve yorumların.";
      seciliK.etiket.querySelector("small").textContent = secilenler.size
        ? `${secilenler.size} üye seçili. Yalnızca onların kayıtları ve dosyaları pakete girer (notlar hariç).`
        : "Üyeleri arayıp işaretle; yalnızca onların kayıtları ve dosyaları pakete girer (notlar hariç).";
    }
    bicimKutu.hidden = !kutular.get("veritabani").girdi.checked;
    kodKutu.hidden = !(notlarK.girdi.checked || mesajlarK.girdi.checked || (ownerMi && tumK.girdi.checked && kutular.get("veritabani").girdi.checked));
    tumuDugme.querySelector("span").textContent = [...kutular.values()].every((k) => k.girdi.checked || k.girdi.disabled) ? "Seçimi kaldır" : "Tümünü seç";
  }
  for (const k of kutular.values()) k.girdi.addEventListener("change", durumGuncelle);
  for (const k of [benim, seciliK, tumK, kendiEkle]) k.girdi.addEventListener("change", durumGuncelle);

  const ilerleme = el("div", { class: "sy-ilerleme", "aria-live": "polite", hidden: true });
  const indir = dugme({ metin: "Yedeği oluştur ve indir", ikonAdi: "indir", tur: "birincil" });
  const iptalDugme = dugme({ metin: "İptal", ikonAdi: "durdur", tur: "ikincil", hidden: true });
  let denetci = null;
  iptalDugme.addEventListener("click", () => denetci?.abort());

  indir.addEventListener("click", async () => {
    const secili = [...kutular.entries()].filter(([, k]) => k.girdi.checked).map(([id]) => id);
    if (!secili.length) return mesaj("En az bir bileşen seç.");
    const mesajlarSecili = secili.includes("mesajlar");                       // sunucu RPC'sine gitmez: tarayıcıda çözülüp kodla şifrelenir (kisisel-veri.js ile aynı yol)
    const makbuzSecili = secili.includes("makbuzlar");                         // sunucu bileşen listesine GİTMEZ: sistem_makbuz_yedegi_oku ile (yalnızca Site Sahibi) pakete eklenir
    const profilSecili = secili.includes("profil");                           // sunucu RPC'sine gitmez: tarayıcıda PDF + R2 dosyalarıyla paketlenir (profil/…)
    const sunucuBilesenleri = secili.filter((x) => x !== "mesajlar" && x !== "makbuzlar" && x !== "profil" && !x.startsWith("d1_"));
    const bicimler = { json: jsonK.girdi.checked, sql: sqlK.girdi.checked };
    if (secili.includes("veritabani") && !bicimler.json && !bicimler.sql) return mesaj("Veritabanı için JSON ve/veya SQL seç.");

    // Notlar yedeğe giriyorsa (ya da tüm sistem + veritabanı: kendi notların da dahil) ortak kodu doğrula.
    const kodGerekli = !kodKutu.hidden;
    let kodDogru = null;
    if (kodGerekli) {
      if (kodGirdi.value.replace(/-/g, "").length !== 16) return mesaj("Notlar/Mesajlar yedeğe girdiği için 16 haneli Yedek Kurtarma Kodunu gir (XXXX-XXXX-XXXX-XXXX).");
      try { kodDogru = await mesajKodunuDogrula(kodGirdi.value); } catch (h) { return mesaj(hataMetni(h)); }
    }

    // Kapsamı çöz
    let kapsam = "kendi";
    let hedefler = [];
    let hedefAdlari = [];
    if (ownerMi) {
      if (tumK.girdi.checked) kapsam = "tum";
      else if (seciliK.girdi.checked) {
        if (!secilenler.size) return mesaj('"Seçili üyeler" işaretli ama listeden kimse seçilmedi: üye seç ya da kutuyu kaldır.');
        kapsam = "secili";
        hedefler = [...secilenler.keys()];
        hedefAdlari = [...secilenler.values()];
        if (kendiEkle.girdi.checked && benimId && !hedefler.includes(benimId)) { hedefler.push(benimId); hedefAdlari.push("Ben"); }
      }
      if (kapsam === "secili" && (secili.includes("notlar") || mesajlarSecili) && !hedefler.includes(benimId)) {
        return mesaj("Kişisel Notlar ve Mesajlar yalnızca kendi verilerini içerir: 'Benim verilerim'i işaretle ya da bu bileşeni kaldır.");
      }
    }

    // Hiçbir indirme onaysız başlamaz: ne ineceği, yaklaşık boyutu ve süresi gösterilir.
    indir.disabled = true;
    const satirlar = await yedekTahmini(BILESENLER.filter((b) => secili.includes(b.id)));
    indir.disabled = false;
    const uyarilar = kapsam === "tum" ? ["TÜM kullanıcıların verileri pakete girer. Paket gizli veriler içerir; güvenli bir yerde sakla."]
      : kapsam === "secili" ? [`Seçili üyeler: ${hedefAdlari.slice(0, 8).join(", ")}${hedefAdlari.length > 8 ? ` ve ${hedefAdlari.length - 8} kişi daha` : ""}. İşlem denetim günlüğüne kaydedilir.`] : [];
    if (!await onayIste({ baslik: "Şunlar indirilecek, onaylıyor musun?", metin: [...uyarilar, ...satirlar], tamam: "Onayla ve indir", tehlike: kapsam === "tum" })) return;

    indir.disabled = true;
    iptalDugme.hidden = false;
    ilerleme.hidden = false;
    mesajKutu && (mesajKutu.hidden = true);
    denetci = new AbortController();
    const asama = el("p", { class: "sy-asama", text: "Hazırlanıyor…" });
    const ayrinti = el("p", { class: "muted sy-ayrinti" });
    const cubuk = el("progress", { class: "sy-cubuk", max: "100", "aria-label": "Yedek ilerlemesi" });
    ilerleme.replaceChildren(cubuk, asama, ayrinti);

    let alici = null;
    try {
      // Dosya seçici, tıklama hareketinin hemen ardından açılmalı (kullanıcı hareketi geçerliliği).
      alici = await aliciOlustur(dosyaAdi());
      const ek = [];
      if (mesajlarSecili) { asama.textContent = "Mesajlar çözülüyor ve kodunla şifreleniyor…"; ek.push({ ad: MESAJ_YEDEK_YOLU, icerik: await mesajYedegiOlustur(kodDogru, (m) => { ayrinti.textContent = m || ""; }, { kodlu: true }) }); }
      let makbuzSayisi = 0;
      // Tam sistem + veritabanı: makbuz tabloları zaten kendi planında (0167) gelir; çift dosya olmasın.
      if (makbuzSecili && !(kapsam === "tum" && secili.includes("veritabani"))) {
        asama.textContent = "Silme makbuzları okunuyor…";
        const mk = await makbuzYedegiOku(denetci.signal, (m) => { ayrinti.textContent = m || ""; });
        ek.push(...mk.dosyalar); makbuzSayisi = mk.makbuz;
      }
      if (profilSecili) {
        asama.textContent = "Profil paketleniyor (PDF'ler ve dosyalar)…";
        const { sistemYedegiDosyalari } = await import("../profil/yedek-paketi.js");
        ek.push(...await sistemYedegiDosyalari((m) => { ayrinti.textContent = m || ""; }, denetci.signal));
      }
      let d1Uyarisi = "";
      const d1Secili = secili.filter((x) => x.startsWith("d1_"));
      if (ownerMi && d1Secili.length) {
        asama.textContent = "D1 verileri okunuyor…";
        try {
          const liste = d1Secili.filter((x) => x === "d1_izleme" || x === "d1_okuma");
          if (liste.length) ek.push(...await d1YedekDosyalari(liste.length === 2 ? "hepsi" : liste[0].slice(3)));
          for (const vt of ["icerik", "notlar"]) if (d1Secili.includes(`d1_${vt}`)) ek.push(...await veriYedekDosyalari(vt));
        } catch (h) {
          d1Uyarisi = ` DİKKAT: D1 verileri pakete GİREMEDİ (${h.message || h}).`;
          ek.push({ ad: "d1/HATA.txt", icerik: d1Uyarisi.trim() + "\n" });
        }
      }
      const sonuc = await yedekAl({
        bilesenler: sunucuBilesenleri.length ? sunucuBilesenleri : ["notlar"], kapsam: sunucuBilesenleri.length ? kapsam : "kendi", hassas: hassasK.girdi.checked, bicimler, alici, sinyal: denetci.signal, hedefler, hedefAdlari,
        ekDosyalar: ek, sadeceEk: !sunucuBilesenleri.length,
        ilerleme: ({ asama: a, ayrinti: d, yuzde }) => {
          if (yuzde != null) cubuk.value = yuzde; else cubuk.removeAttribute("value");
          asama.textContent = `${yuzde != null ? `%${yuzde} · ` : ""}${a || ""}`; ayrinti.textContent = d || "";
        },
      });
      if (sonuc.blob) {
        const url = URL.createObjectURL(sonuc.blob);
        const a = el("a", { href: url, download: dosyaAdi() });
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      }
      const mkOzet = sonuc.ozet.silmeMakbuzlari ? ` ${sonuc.ozet.silmeMakbuzlari.makbuz} silme makbuzu yedeklendi.` : makbuzSayisi ? ` ${makbuzSayisi} silme makbuzu yedeklendi.` : "";
      const uyari = d1Uyarisi + mkOzet + (sonuc.ozet.hatalar.length ? ` ${sonuc.ozet.hatalar.length} dosya alınamadı (ayrıntı pakettedeki OKUBENI.txt'de).` : "");
      mesaj(`Yedek hazır: ${dosyaAdi()} (${bayt(sonuc.boyut)}).${uyari}`, sonuc.ozet.hatalar.length || d1Uyarisi ? "error" : "success");
      if (tamMi) depolamaCiz(depolamaKok);
      if (ownerMi) gunlukYukle();
    } catch (h) {
      if (h?.name === "AbortError") mesaj("Dışa aktarma iptal edildi.");
      else mesaj(`Dışa aktarma başarısız: ${hataMetni(h)}`);
      if (ownerMi) gunlukYukle();
    } finally {
      kodGirdi.value = "";
      indir.disabled = false;
      iptalDugme.hidden = true;
      ilerleme.hidden = true;
      denetci = null;
    }
  });

  const bellekUyarisi = typeof window.showSaveFilePicker === "function" ? null
    : el("p", { class: "sy-bilgi sy-bilgi--uyari" }, ikon("uyari"), el("span", { text: "Bu tarayıcı diske doğrudan yazmayı desteklemiyor; paket bellekte hazırlanır. Büyük arşivler için Chrome veya Edge önerilir." }));

  /* ---------------- 3) Günlük (owner) ---------------- */
  const gunlukKok = el("div", { class: "sy-gunluk" });
  const gunlukYukle = () => gunlukCiz(gunlukKok, mesaj);

  let no = 0;
  const disaAktarBolumleri = [
    tamMi ? el("section", { class: "sy-bolum" },
      el("div", { class: "sy-bolum-ust" }, el("h2", { text: "Depolama Durumu" }), yenile),
      depolamaKok
    ) : null,
    !ownerMi ? el("p", { class: "sy-bilgi" }, ikon("kalkan"), el("span", { text: "Bu bölümde yalnızca KENDİ verilerini (veritabanı kayıtların, dosyaların, notların) indirip yedekleyebilirsin. Hesabını silsen bile bu yedeği “İçe aktar” sekmesiyle yeni hesabına geri yükleyebilirsin; tek bir dosyayı ya da tüm ZIP'i yükleyebilirsin." })) : null,
    el("section", { class: "sy-bolum" },
      el("h2", { text: "Dışa Aktar" }),
      el("p", { class: "muted", text: "Seçtiğin bileşenler tek, tarih damgalı bir ZIP paketinde indirilir. Her işlem denetim günlüğüne kaydedilir." }),
      adim(++no, "Hangi yedek?", ownerMi ? "Üç moddan birini seç. Altındaki bileşenler moda göre otomatik işaretlenir; istersen değiştirebilirsin." : null, ...kapsamIcerik),
      adim(++no, "Neler pakete girsin?", null,
        el("div", { class: "sy-ustarac" }, el("span", { class: "muted", text: "İstediklerini işaretle." }), tumuDugme),
        el("div", { class: "sy-secenekler" }, bilesenKartlari),
        bicimKutu,
        kodKutu
      ),
      bellekUyarisi,
      el("div", { class: "sy-eylemler" }, indir, iptalDugme),
      ilerleme
    ),
    ownerMi ? el("section", { class: "sy-bolum" }, el("h2", { text: "Dışa Aktarma Denetim Günlüğü" }), gunlukKok) : null,
  ];

  // "Sayfa içinde sayfa": yalnızca owner'da İçe Aktar ve Depolama Gezgini sekmeleri vardır.
  // Paneller DOM'dan sökülmez (hidden), böylece devam eden bir dışa aktarma/geri yükleme sekme değişince bozulmaz.
  const sekmeTanimlari = [{ id: "disa", ad: "📤 Dışa aktar & durum", panel: el("div", { class: "sy-sekme-panel" }, ...disaAktarBolumleri) }];
  {
    const icKok = el("div", { class: "sy-sekme-panel", hidden: true });
    sekmeTanimlari.push({ id: "ice", ad: ownerMi ? "📥 İçe aktar (geri yükle)" : "📥 Yedeğimi geri yükle", panel: icKok, kur: () => icAktarCiz(icKok, mesaj, { uye: !ownerMi }) });
  }
  if (ownerMi) {
    const gzKok = el("div", { class: "sy-sekme-panel", hidden: true });
    sekmeTanimlari.push({ id: "gezgin", ad: "🗂️ Depolama gezgini", panel: gzKok, kur: () => gezginCiz(gzKok, mesaj) });
  }
  if (ownerMi) {
    const copKok = el("div", { class: "sy-sekme-panel", hidden: true });
    sekmeTanimlari.push({ id: "cop", ad: "🧹 R2 artık dosyalar", panel: copKok, kur: () => r2CopCiz(copKok, mesaj) });
  }
  {
    // Kilitli Not Kasalarını Temizleme (0108): Site Sahibi her zaman; Yönetici yalnızca Yetki Ayarları'nda açıldıysa. Karar veritabanında.
    const { data: kasaYetkili } = await supabase.rpc("kilitli_kasa_temizleme_yetkili");
    if (kasaYetkili === true) {
      const kasaKok = el("div", { class: "sy-sekme-panel", hidden: true });
      sekmeTanimlari.push({ id: "kasa", ad: "🔒 Kilitli not kasaları", panel: kasaKok, kur: () => kilitliKasalariCiz(kasaKok, mesaj) });
    }
  }
  const serit = el("div", { class: "sy-altsekmeler", role: "tablist", "aria-label": "Sistem yedekleme bölümleri" });
  const kuruldu = new Set(["disa"]);
  const sekmeSec = (id) => {
    for (const t of sekmeTanimlari) {
      t.panel.hidden = t.id !== id;
      t.dugme.setAttribute("aria-selected", String(t.id === id));
      t.dugme.tabIndex = t.id === id ? 0 : -1;
    }
    const t = sekmeTanimlari.find((x) => x.id === id);
    if (t.kur && !kuruldu.has(id)) { kuruldu.add(id); Promise.resolve(t.kur()).catch((h) => mesaj(hataMetni(h))); }
  };
  for (const t of sekmeTanimlari) {
    t.dugme = el("button", { type: "button", role: "tab", class: "sy-altsekme", "data-rota": t.id, text: t.ad, "aria-selected": "false" });
    t.dugme.addEventListener("click", () => sekmeSec(t.id));
    serit.append(t.dugme);
  }
  const sistemUyari = el("p", { class: "sy-bilgi sy-bilgi--uyari" }, ikon("uyari"), el("span", { text: "DİKKAT: Bu alan TÜM sistemi (veritabanı, tüm üyelerin dosyaları, yapılandırma) kapsar. Kişisel notların/mesajların için soldaki “Kişisel Verilerim” sekmesini kullan; buradaki geri yükleme sistem verisini DEĞİŞTİRİR." }));
  sistemKok.replaceChildren(sistemUyari, ...(sekmeTanimlari.length > 1 ? [serit] : []), ...sekmeTanimlari.map((t) => t.panel));
  kok.replaceChildren(ustSerit, kisiselKok, sistemKok);
  ustSec("kisisel");
  sekmeSec("disa");

  durumGuncelle();
  if (tamMi) await depolamaCiz(depolamaKok);
  if (ownerMi) await gunlukYukle();
}

kur().catch((h) => {
  console.error("sistem-yedek.js:", h?.stack || h);
  const m = document.getElementById("sy-mesaj");
  if (m) showMessage(m, `Modül yüklenemedi: ${trHata(h)}`, "error");
});
