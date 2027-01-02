/*
 * assets/js/silme-makbuzu/makbuz-paneli.js — "Silme Makbuzları & Resmi İmha Tutanakları" (Sistem & Güvenlik; migration 0164).
 * Yalnızca owner + admin (gerçek yetki RPC'lerde: public.is_admin()). Makbuzlarda açık kişisel veri yoktur.
 * Canlı arama, filtre, sıralama, iç kaydırmalı liste, tekil/toplu silme (onay penceresi), tekil/toplu dışa aktarma (PDF/TXT/CSV/JSON),
 * detay penceresi ve güvenlik logu saklama ayarı. CSP: innerHTML YOK, inline stil/betik YOK — olaylar addEventListener ile.
 */
import { supabase } from "../core/supabase-client.js";
import { hata as trHata } from "../core/hata-metni.js";
import { ETIKETLER, belgeAlanlari, makbuzDisaAktar } from "./makbuz-belge.js";

const SAYFA = 200;
const TOPLU_EXPORT_TAVAN = 5000;

function el(etiket, oz = {}, ...cocuklar) {
  const d = document.createElement(etiket);
  for (const [k, v] of Object.entries(oz)) {
    if (v == null || v === false) continue;
    if (k === "class") d.className = v;
    else if (k === "text") d.textContent = (v === "null" || v === "undefined" || v === "NaN" ? "—" : v);
    else d.setAttribute(k, v === true ? "" : v);
  }
  for (const c of cocuklar.flat()) if (c != null && c !== false) d.append(c);
  return d;
}
const sayi = (n) => Number(n || 0).toLocaleString("tr-TR");
const KVKK_ARAMA_NOTU = "Makbuzunu kaybeden kullanıcılar kayıtlı e-posta adreslerini bildirdiğinde, adresi buraya yazarak KVKK'ya aykırı şekilde açık veri saklamadan anlık kriptografik hash eşleştirmesiyle kayıtlarını bulup resmi silme kanıtı verebilirsiniz.";

const durum = { satirlar: [], toplam: 0, secili: new Set(), yukleniyor: false, sira: 0, saklama: { deger: 10, birim: "yil" }, dolanModu: false };
const BIRIM = { gun: "gün", ay: "ay", yil: "yıl" };
const saklamaMetni = () => `${durum.saklama.deger} ${BIRIM[durum.saklama.birim] || "yıl"}`;
/** Güncel saklama ayarına göre bitiş (takvim hesabı). Eski kayıtların kayıtlı saklama_bitis değeri ayar değişince bayatlayabilir; ekranda/belgede bu kullanılır. */
function bitisHesapla(m) {
  const b = new Date(m.islem_zamani_utc || m.islem_zamani);
  if (Number.isNaN(b.getTime())) return m.saklama_bitis;
  const { deger, birim } = durum.saklama;
  if (birim === "gun") b.setUTCDate(b.getUTCDate() + deger);
  else if (birim === "ay") b.setUTCMonth(b.getUTCMonth() + deger);
  else b.setUTCFullYear(b.getUTCFullYear() + deger);
  return b.toISOString();
}
const guncelle = (m) => ({ ...m, saklama_bitis: bitisHesapla(m) });

function tarihAraligi(secim, ozelBas, ozelBit) {
  const simdi = new Date();
  const gunBasi = new Date(simdi.getFullYear(), simdi.getMonth(), simdi.getDate());
  const gun = (n) => new Date(gunBasi.getTime() - n * 86400000).toISOString();
  if (secim === "bugun") return { bas: gunBasi.toISOString(), bit: null };
  if (secim === "7") return { bas: gun(7), bit: null };
  if (secim === "30") return { bas: gun(30), bit: null };
  if (secim === "365") return { bas: gun(365), bit: null };
  if (secim === "ozel") {
    const b = ozelBas ? new Date(`${ozelBas}T00:00:00`) : null;
    const e = ozelBit ? new Date(new Date(`${ozelBit}T00:00:00`).getTime() + 86400000) : null;
    return { bas: b && !Number.isNaN(b.getTime()) ? b.toISOString() : null, bit: e && !Number.isNaN(e.getTime()) ? e.toISOString() : null };
  }
  return { bas: null, bit: null };
}

export function makbuzPaneliKur(kok) {
  if (!kok) return;
  const mesaj = el("div", { class: "auth-message", role: "status", hidden: true });
  const bildir = (t, tip = "info") => { mesaj.textContent = t; mesaj.className = `auth-message auth-message--${tip} ${tip}`; mesaj.hidden = !t; };

  // ── Filtre çubuğu ─────────────────────────────────────────────
  const arama = el("input", { type: "search", class: "mk-girdi mk-arama", placeholder: "E-posta adresi, KVKK-IMHA-… makbuz no, kimlik özeti (kimlik_hash) veya belge mührü (belge_sha256_hash) ara…", "aria-label": "Silme makbuzlarında ara", autocomplete: "off" });
  const sec = (id, etiket, secenekler) => {
    const s = el("select", { class: "mk-girdi", id, "aria-label": etiket }, secenekler.map(([v, t]) => el("option", { value: v, text: t })));
    return el("label", { class: "mk-alan" }, el("span", { text: etiket }), s);
  };
  const kaynakL = sec("mk-kaynak", "Silme kaynağı", [["tumu", "Tümü"], ["kullanici_paneli", ETIKETLER.kaynak.kullanici_paneli], ["google_play_web", ETIKETLER.kaynak.google_play_web], ["google_oauth", "Google OAuth Doğrulama"], ["yonetici", "Yönetici İşlemi"]]);
  const turL = sec("mk-tur", "Silme türü", [["tumu", "Tümü"], ["tam_hesap", "Tam Hesap Silme"], ["kismi_veri", "Kısmi Veri Temizliği"]]);
  const tarihL = sec("mk-tarih", "Tarih aralığı", [["tumu", "Tümü"], ["bugun", "Bugün"], ["7", "Son 7 Gün"], ["30", "Son 30 Gün"], ["365", "Son 1 Yıl"], ["ozel", "Özel aralık"]]);
  const siraL = sec("mk-sira", "Sıralama", [["yeni", "En Yeni"], ["eski", "En Eski"]]);
  const ozelBas = el("input", { type: "date", class: "mk-girdi", "aria-label": "Başlangıç tarihi" });
  const ozelBit = el("input", { type: "date", class: "mk-girdi", "aria-label": "Bitiş tarihi" });
  const ozelKab = el("div", { class: "mk-ozel", hidden: true }, ozelBas, el("span", { text: "–" }), ozelBit);
  const [kaynak, tur, tarih, sira] = [kaynakL, turL, tarihL, siraL].map((l) => l.querySelector("select"));

  // ── Toplu işlem çubuğu ───────────────────────────────────────
  const hepsi = el("input", { type: "checkbox", id: "mk-hepsi" });
  const hepsiL = el("label", { class: "mk-hepsi" }, hepsi, el("span", { text: "Tümünü Seç" }));
  const sayac = el("span", { class: "muted mk-sayac", role: "status", "aria-live": "polite" });
  const topluSil = el("button", { type: "button", class: "so-btn so-btn-tehlike", text: "Seçilenleri Toplu Sil" });
  const dolanKutu = el("input", { type: "checkbox", id: "mk-dolan" });
  const dolanL = el("label", { class: "mk-hepsi", title: "Saklama süresini aşan makbuzları listeler; silme kararı sende" }, dolanKutu, el("span", { text: "Yalnızca süresi aşanlar (silinmesi önerilir)" }));
  const dolanNot = el("p", { class: "muted mk-not", role: "status", hidden: true, text: "Bu görünümde arama/filtreler uygulanmaz: yalnızca ayarlı saklama süresini aşan makbuzlar, en eskiden başlayarak listelenir. Silmek için seç ve “Seçilenleri Toplu Sil” de; hiçbir makbuz otomatik silinmez." });
  // Seçili kayıt varsa seçilenleri, yoksa filtrelenmiş tüm listeyi indirir.
  const topluMenu = menuYap("Toplu tutanak indir", (bicim) => topluIndir(bicim, durum.secili.size > 0 ? "secili" : "filtre"), true);

  const aramaIpucu = el("p", { class: "muted mk-not", role: "status", text: KVKK_ARAMA_NOTU });
  const liste = el("div", { class: "mk-liste", role: "list", tabindex: "0", "aria-label": "Silme makbuzları listesi" });
  const dahaFazla = el("button", { type: "button", class: "so-btn", text: "Daha fazla yükle", hidden: true });

  // ── Saklama ayarı ────────────────────────────────────────────
  const gunGirdi = el("input", { type: "number", class: "mk-girdi mk-gun", min: "30", max: "730", step: "1", value: "180", "aria-label": "Güvenlik/trafik logu saklama süresi (gün)" });
  const gunKaydet = el("button", { type: "button", class: "so-btn so-btn-birincil", text: "Kaydet" });
  const simdiTemizle = el("button", { type: "button", class: "so-btn", text: "Süresi dolanları şimdi temizle" });
  const ayarNot = el("p", { class: "muted mk-not" });

  const sakDeger = el("input", { type: "number", class: "mk-girdi mk-gun", min: "1", max: "36500", step: "1", value: "10", "aria-label": "Silme makbuzu saklama süresi değeri" });
  const sakBirim = el("select", { class: "mk-girdi", "aria-label": "Silme makbuzu saklama süresi birimi" }, Object.entries(BIRIM).map(([v, t]) => el("option", { value: v, text: t })));
  sakBirim.value = "yil";
  const sakKaydet = el("button", { type: "button", class: "so-btn so-btn-birincil", text: "Saklama süresini kaydet" });
  const sakNot = el("p", { class: "muted mk-not", role: "status" });
  const sakDurum = el("span", { class: "mk-kayit-durum", role: "status", "aria-live": "polite" });
  let sakKayitli = "";
  const sakDegisti = () => { if (!sakKayitli) return; const k = `${sakDeger.value}|${sakBirim.value}` !== sakKayitli; sakDurum.textContent = k ? "● Kaydedilmemiş değişiklik var" : (sakDurum.dataset.son || ""); sakDurum.className = "mk-kayit-durum" + (k ? " mk-kayit-durum--kirli" : sakDurum.dataset.son ? " mk-kayit-durum--ok" : ""); sakKaydet.classList.toggle("mk-kirli", k); };
  sakDeger.addEventListener("input", sakDegisti); sakBirim.addEventListener("change", sakDegisti);
  const sakKutu = el("details", { class: "mk-ayar" },
    el("summary", { text: "Silme makbuzu saklama süresi (gün / ay / yıl)" }),
    el("p", { class: "muted", text: "Varsayılan 10 yıldır. Bu bir tavsiyedir; yasal süre için hukuk danışmanına başvur. Süreyi değiştirince süresi aşan makbuzlar “Yalnızca süresi aşanlar” görünümünde listelenir ve silinmesi önerilir; hiçbir makbuz kendiliğinden silinmez, son karar yetkilindedir." }),
    el("div", { class: "mk-ayar-satir" }, sakDeger, sakBirim, sakKaydet, sakDurum), sakNot);
  const ayarKutu = el("details", { class: "mk-ayar" },
    el("summary", { text: "Veri saklama ayarları (güvenlik/trafik logları)" }),
    el("p", { class: "muted", text: "Güvenlik ve trafik logları varsayılan 180 gün saklanır (30–730 arası), süresi dolanlar her gece otomatik silinir. Silme makbuzları ise anonimdir; saklama süresi aşağıdaki “Silme makbuzu saklama süresi” bölümünden gün/ay/yıl olarak ayarlanır." }),
    el("div", { class: "mk-ayar-satir" }, el("label", { text: "Saklama süresi (gün): " }, gunGirdi), gunKaydet, simdiTemizle), ayarNot);

  // ── Makbuz yedeği (yalnızca Site Sahibi): indir + yedekten içe aktar (Sistem Yedeği › "Silme Makbuzları (KVKK)" bileşeniyle AYNI biçim) ──
  const yedekIndir = el("button", { type: "button", class: "so-btn so-btn-birincil", text: "Makbuz Yedeğini İndir (JSON)" });
  const yedekAktar = el("button", { type: "button", class: "so-btn", text: "Yedekten İçe Aktar" });
  const yedekDosya = el("input", { type: "file", accept: ".json,application/json", hidden: true, "aria-label": "Makbuz yedeği dosyası seç" });
  const yedekNot = el("p", { class: "muted mk-not", role: "status" });
  const yedekKutu = el("details", { class: "mk-ayar", hidden: true },
    el("summary", { text: "Makbuz yedeği ve geri yükleme (Site Sahibi)" }),
    el("p", { class: "muted", text: "Silme makbuzları, makbuz silme günlüğü, saklama ayarı ve kimlik özeti tuzu tek JSON dosyasına yedeklenir. İçe aktarmada mevcut makbuzlar ezilmez (yalnızca eksikler eklenir) ve mühürler korunur. Aynı veriler Sistem Yedekleme › \"Silme Makbuzları (KVKK)\" bileşeniyle ve tam sistem yedeğiyle de alınır; tam yedek ZIP'ini Sistem Yedekleme › İçe Aktar bölümünden yüklersin. Dosya gizli veri (tuz) içerir: güvenli sakla." }),
    el("div", { class: "mk-ayar-satir" }, yedekIndir, yedekAktar, yedekDosya), yedekNot);
  yedekIndir.addEventListener("click", async () => {
    yedekIndir.disabled = true; yedekNot.textContent = "Makbuzlar okunuyor…";
    try {
      const { makbuzYedegiOku } = await import("../sistem-yedek/disa-aktar.js");
      const mk = await makbuzYedegiOku(null, (m) => { yedekNot.textContent = m; });
      const tablolar = {};
      for (const d of mk.dosyalar) tablolar[d.ad.split("/").pop().replace(/\.json$/, "")] = JSON.parse(d.icerik);
      const blob = new Blob([JSON.stringify({ tur: "silme-makbuzlari-yedegi", surum: 1, olusturma: new Date().toISOString(), tablolar }, null, 1)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = el("a", { href: url, download: `silme-makbuzlari-yedek-${new Date().toISOString().slice(0, 10)}.json` });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      yedekNot.textContent = `Yedek indirildi: ${sayi(mk.makbuz)} makbuz.`;
    } catch (h) { yedekNot.textContent = "Yedek alınamadı: " + trHata(h); }
    finally { yedekIndir.disabled = false; }
  });
  yedekAktar.addEventListener("click", () => yedekDosya.click());
  yedekDosya.addEventListener("change", async () => {
    const f = yedekDosya.files?.[0]; yedekDosya.value = "";
    if (!f) return;
    yedekAktar.disabled = true;
    try {
      let v; try { v = JSON.parse(await f.text()); } catch { throw new Error("Dosya geçerli bir JSON değil."); }
      const tablolar = v?.tablolar && typeof v.tablolar === "object" ? v.tablolar : Array.isArray(v) && v[0]?.makbuz_no ? { silme_makbuzlari: v } : null;
      if (!tablolar) throw new Error("Bu dosya bir silme makbuzu yedeği değil.");
      const SIRA = ["silme_makbuzlari", "silme_makbuzu_silme_gunlugu", "veri_saklama_ayarlari", "silme_makbuzu_tuzu"];
      const adet = SIRA.reduce((t, k) => t + (Array.isArray(tablolar[k]) ? tablolar[k].length : 0), 0);
      if (!adet) throw new Error("Dosyada geri yüklenecek satır yok.");
      if (!window.confirm(`${sayi(adet)} satır geri yüklenecek. Mevcut makbuzlar ezilmez; yalnızca eksikler eklenir. Devam edilsin mi?`)) { yedekNot.textContent = "İptal edildi."; return; }
      let eklenen = 0, hatali = 0; const ilkHata = [];
      for (const tablo of SIRA) {
        const satirlar = Array.isArray(tablolar[tablo]) ? tablolar[tablo] : [];
        for (let i = 0; i < satirlar.length; i += 200) {
          yedekNot.textContent = `${tablo}: ${Math.min(i + 200, satirlar.length)} / ${satirlar.length}`;
          const { data, error } = await supabase.rpc("sistem_geri_yukle_tablo", { p_tablo: tablo, p_satirlar: satirlar.slice(i, i + 200), p_mod: "eksikleri" });
          if (error) throw new Error(`${tablo}: ${trHata(error)}`);
          eklenen += data.eklenen || 0; hatali += data.hatali || 0;
          for (const h of data.hatalar || []) if (ilkHata.length < 3) ilkHata.push(h);
        }
      }
      yedekNot.textContent = `Geri yükleme bitti: ${sayi(eklenen)} satır eklendi, ${sayi(adet - eklenen - hatali)} satır zaten vardı${hatali ? `, ${sayi(hatali)} satır hatalı (${ilkHata.join("; ")})` : ""}.`;
      durum.secili.clear(); yukle(false);
    } catch (h) { yedekNot.textContent = "İçe aktarılamadı: " + trHata(h); }
    finally { yedekAktar.disabled = false; }
  });
  // Yalnızca Site Sahibi görür (gerçek yetki sunucuda: sistem_makbuz_yedegi_oku / sistem_geri_yukle_tablo is_owner()).
  supabase.auth.getUser().then(async ({ data }) => {
    const uid = data?.user?.id; if (!uid) return;
    const { data: p } = await supabase.from("profiles").select("role").eq("id", uid).maybeSingle();
    yedekKutu.hidden = p?.role !== "owner";
  }).catch(() => {});

  kok.replaceChildren(
    el("h2", { class: "mk-baslik", text: "Silme Makbuzları & Resmi İmha Tutanakları" }),
    el("p", { class: "muted", text: "Hesap/veri silme işlemlerinin anonim, değiştirilemez kayıtları. Makbuzlarda isim, e-posta veya ham IP bulunmaz; yalnızca tuzlu SHA-256 kimlik özeti vardır. Saklama süresi ayarlanabilir (varsayılan 10 yıl); süresi aşan makbuzlar silinmesi önerilerek işaretlenir, son silme kararı sende kalır." }),
    arama, aramaIpucu,
    el("div", { class: "mk-filtre" }, kaynakL, turL, tarihL, siraL), ozelKab,
    el("div", { class: "mk-arac" }, hepsiL, topluSil, topluMenu.kok, dolanL, sayac), dolanNot,
    liste, dahaFazla, mesaj, sakKutu, ayarKutu, yedekKutu);

  // ── Kompakt dışa aktarma: biçim listesi (<select>) + TEK "İndir" düğmesi ──
  function menuYap(etiket, tetikle, uzunEtiket = false) {
    const secenekler = uzunEtiket
      ? [["pdf", "PDF / Resmi Tutanak"], ["txt", "TXT (Metin Tutanağı)"], ["csv", "CSV (Excel)"], ["json", "JSON (Denetim Verisi)"]]
      : [["pdf", "PDF"], ["txt", "TXT"], ["csv", "CSV"], ["json", "JSON"]];
    const liste = el("select", { class: "mk-format", "aria-label": etiket });
    for (const [b, t] of secenekler) liste.append(el("option", { value: b, text: t }));
    const indir = el("button", { type: "button", class: "so-btn mk-indir", text: "İndir" });
    indir.addEventListener("click", () => tetikle(liste.value));
    return { kok: el("div", { class: "mk-indir-grup", role: "group", "aria-label": etiket }, liste, indir) };
  }

  // ── Veri ─────────────────────────────────────────────────────
  function parametreler(ofset, limit) {
    const { bas, bit } = tarihAraligi(tarih.value, ozelBas.value, ozelBit.value);
    return { p_arama: arama.value.trim() || null, p_kaynak: kaynak.value, p_tur: tur.value, p_baslangic: bas, p_bitis: bit, p_sira: sira.value, p_limit: limit, p_ofset: ofset };
  }
  async function yukle(ekle = false) {
    const no = ++durum.sira;
    durum.yukleniyor = true;
    if (!ekle) { durum.satirlar = []; liste.replaceChildren(el("p", { class: "muted", text: "Yükleniyor..." })); }
    durum.dolanModu = dolanKutu.checked; dolanNot.hidden = !durum.dolanModu;
    const { data, error } = durum.dolanModu
      ? await supabase.rpc("silme_makbuzlari_suresi_dolan", { p_limit: SAYFA, p_ofset: ekle ? durum.satirlar.length : 0 })
      : await supabase.rpc("silme_makbuzlari_listele", parametreler(ekle ? durum.satirlar.length : 0, SAYFA));
    if (no !== durum.sira) return; // daha yeni bir istek var
    durum.yukleniyor = false;
    if (error) {
      const eksik = /does not exist|PGRST202|schema cache/i.test(error.message || "");
      const yetkisiz = error.code === "42501" || /Yetkisiz|yetki/i.test(error.message || "");
      liste.replaceChildren(el("p", { class: "auth-message error", text: eksik ? durum.dolanModu ? "Gerekli migration (0187) henüz çalıştırılmamış." : "Gerekli migration (0164) henüz çalıştırılmamış." : yetkisiz ? "Silme makbuzlarına erişim bu hesap için kapalı (Yetki Ayarları › Özellikler › Silme Makbuzları Sekmesi). Site Sahibi açabilir." : trHata(error) }));
      return;
    }
    durum.toplam = Number(data?.toplam || 0);
    const at = data?.arama_turu;
    const ipucuTur = at === "eposta" ? "E-posta sunucuda tuzlu özete çevrilerek arandı (adres saklanmadı)." : at === "hash_tam" ? "Özet/mühür (hash) ile arandı." : at === "makbuz_no" ? "Makbuz numarası ile arandı." : "";
    aramaIpucu.textContent = KVKK_ARAMA_NOTU + (arama.value.trim() && ipucuTur ? " — " + ipucuTur : "");
    durum.satirlar = ekle ? durum.satirlar.concat(data?.satirlar || []) : (data?.satirlar || []);
    for (const id of [...durum.secili]) if (!durum.satirlar.some((s) => s.id === id)) durum.secili.delete(id);
    ciz();
  }

  function ciz() {
    sayac.textContent = durum.toplam ? `${sayi(durum.satirlar.length)} / ${sayi(durum.toplam)} kayıt gösteriliyor · ${sayi(durum.secili.size)} seçili` : "";
    hepsi.checked = durum.satirlar.length > 0 && durum.satirlar.every((s) => durum.secili.has(s.id));
    topluSil.disabled = durum.secili.size === 0;
    dahaFazla.hidden = durum.satirlar.length >= durum.toplam;
    liste.replaceChildren(...(durum.satirlar.length ? durum.satirlar.map(satirCiz) : [el("p", { class: "muted", text: durum.dolanModu ? "Saklama süresini aşan silme makbuzu yok." : "Bu filtreyle eşleşen silme makbuzu yok." })]));
  }

  function satirCiz(m) {
    const z = new Date(m.islem_zamani_utc || m.islem_zamani);
    const zt = Number.isNaN(z.getTime()) ? "—" : new Intl.DateTimeFormat("tr-TR", { timeZone: "Europe/Istanbul", dateStyle: "medium", timeStyle: "medium" }).format(z);
    const kutu = el("input", { type: "checkbox", "aria-label": `${m.makbuz_no} seç` });
    kutu.checked = durum.secili.has(m.id);
    kutu.addEventListener("change", () => { if (kutu.checked) durum.secili.add(m.id); else durum.secili.delete(m.id); ciz(); });
    const detay = el("button", { type: "button", class: "so-btn", text: "Detay" });
    detay.addEventListener("click", () => detayAc(m));
    const sil = el("button", { type: "button", class: "so-btn so-btn-tehlike", text: "Sil" });
    sil.addEventListener("click", () => silOnay([m]));
    const menu = menuYap("Tutanak indir", (b) => disaAktar([m], b));
    const bitis = new Intl.DateTimeFormat("tr-TR", { timeZone: "Europe/Istanbul", day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(bitisHesapla(m)));
    const asim = typeof m.asim_gun === "number" ? m.asim_gun : (new Date(bitisHesapla(m)) < new Date() ? 0 : null);
    const satir = el("div", { class: "mk-satir" + (durum.secili.has(m.id) ? " secili" : ""), role: "listitem", title: "Seçmek için kartın herhangi bir yerine dokunun" },
      el("label", { class: "mk-sec" }, kutu),
      el("div", { class: "mk-bilgi" },
        el("strong", { class: "mk-no", text: m.makbuz_no }),
        el("span", { class: "mk-rozet", text: ETIKETLER.tur[m.silme_turu] || m.silme_turu }),
        el("span", { class: "mk-rozet mk-rozet-2", text: ETIKETLER.kaynak[m.silme_kaynagi] || m.silme_kaynagi }),
        asim != null ? el("span", { class: "mk-rozet mk-rozet--uyari", text: `Süresi aşıldı${asim ? ` (+${sayi(asim)} gün)` : ""} · silinmesi önerilir` }) : null,
        el("span", { class: "muted", text: `${zt} (Europe/Istanbul, UTC+3) · ${sayi(m.kac_gun_once)} gün önce` }),
        el("span", { class: "muted", text: `Saklama bitişi: ${bitis}${m.butunluk_ok === false ? " · ⚠ MÜHÜR UYUMSUZ" : ""}` })),
      el("div", { class: "mk-eylem" }, detay, menu.kok, sil));
    // Kartın HERHANGİ bir yerine bir kez tıklayınca seç/bırak (düğme, liste, bağlantı ve metin seçimi hariç)
    satir.addEventListener("click", (e) => {
      if (e.target.closest("button, select, a, input, label, option, textarea")) return;
      if (String(window.getSelection?.() || "").length > 0) return;
      kutu.checked = !kutu.checked;
      kutu.dispatchEvent(new Event("change"));
    });
    return satir;
  }

  // ── Modal ────────────────────────────────────────────────────
  function modalAc(baslik, ...icerik) {
    const onceki = document.activeElement;
    const kapat = () => { arka.remove(); document.removeEventListener("keydown", tus); if (onceki?.focus) onceki.focus(); };
    const tus = (e) => { if (e.key === "Escape") kapat(); };
    const x = el("button", { type: "button", class: "so-btn", text: "Kapat" });
    x.addEventListener("click", kapat);
    const govde = el("div", { class: "mk-modal", role: "dialog", "aria-modal": "true", "aria-label": baslik }, el("h3", { text: baslik }), el("div", { class: "mk-modal-govde" }, ...icerik), el("div", { class: "mk-modal-alt" }, x));
    const arka = el("div", { class: "mk-modal-arka" }, govde);
    arka.addEventListener("click", (e) => { if (e.target === arka) kapat(); });
    document.addEventListener("keydown", tus);
    document.body.append(arka);
    x.focus();
    return { kapat, alt: govde.querySelector(".mk-modal-alt") };
  }

  function detayAc(m) {
    const dl = el("dl", { class: "mk-detay" });
    for (const [e, v] of belgeAlanlari(guncelle(m))) dl.append(el("div", {}, el("dt", { text: e }), el("dd", { text: String(v ?? "—") })));
    const md = modalAc(`Silme Makbuzu ${m.makbuz_no}`, dl);
    const menu = menuYap("Tutanak indir", (b) => disaAktar([m], b), true);
    md.alt.prepend(menu.kok);
  }

  function silOnay(kayitlar) {
    if (!kayitlar.length) return;
    const ok = el("button", { type: "button", class: "so-btn so-btn-tehlike", text: `${sayi(kayitlar.length)} makbuzu kalıcı sil` });
    const md = modalAc("Silmeyi onayla", el("p", { text: `${sayi(kayitlar.length)} silme makbuzu kalıcı olarak silinecek. Ayarlı saklama süresi (${saklamaMetni()}) dolmadan silmek hukuki sorumluluk doğurabilir; işlem geri alınamaz (silinen makbuz numaraları denetim günlüğüne yazılır).` }));
    md.alt.prepend(ok);
    ok.addEventListener("click", async () => {
      ok.disabled = true;
      const { data, error } = await supabase.rpc("silme_makbuzlari_sil", { p_ids: kayitlar.map((k) => k.id) });
      md.kapat();
      if (error) return bildir(trHata(error), "error");
      kayitlar.forEach((k) => durum.secili.delete(k.id));
      bildir(`${sayi(data)} makbuz silindi.`, "success");
      yukle();
    });
  }

  async function disaAktar(kayitlar, bicim) {
    if (!kayitlar.length) return bildir("Dışa aktarılacak kayıt yok.", "error");
    try { await makbuzDisaAktar(kayitlar.map(guncelle), bicim); bildir(`${sayi(kayitlar.length)} kayıt ${bicim.toUpperCase()} olarak hazırlandı.`, "success"); }
    catch (h) { bildir(trHata(h), "error"); }
  }
  async function topluIndir(bicim, kapsam) {
    if (kapsam === "secili") return disaAktar(durum.satirlar.filter((s) => durum.secili.has(s.id)), bicim);
    bildir("Filtrelenen kayıtlar hazırlanıyor…", "info");
    const hepsiSatir = [];
    while (hepsiSatir.length < Math.min(durum.toplam, TOPLU_EXPORT_TAVAN)) {
      const { data, error } = durum.dolanModu
        ? await supabase.rpc("silme_makbuzlari_suresi_dolan", { p_limit: 500, p_ofset: hepsiSatir.length })
        : await supabase.rpc("silme_makbuzlari_listele", parametreler(hepsiSatir.length, 1000));
      if (error) return bildir(trHata(error), "error");
      const s = data?.satirlar || [];
      if (!s.length) break;
      hepsiSatir.push(...s);
    }
    await disaAktar(hepsiSatir, bicim);
  }

  // ── Olaylar ──────────────────────────────────────────────────
  let zamanlayici = null;
  arama.addEventListener("input", () => { clearTimeout(zamanlayici); zamanlayici = setTimeout(() => yukle(), 250); });
  for (const s of [kaynak, tur, sira, ozelBas, ozelBit]) s.addEventListener("change", () => yukle());
  tarih.addEventListener("change", () => { ozelKab.hidden = tarih.value !== "ozel"; yukle(); });
  hepsi.addEventListener("change", () => { durum.satirlar.forEach((s) => (hepsi.checked ? durum.secili.add(s.id) : durum.secili.delete(s.id))); ciz(); });
  topluSil.addEventListener("click", () => silOnay(durum.satirlar.filter((s) => durum.secili.has(s.id))));
  dahaFazla.addEventListener("click", () => yukle(true));
  dolanKutu.addEventListener("change", () => { durum.secili.clear(); yukle(); });
  async function saklamaYukle() {
    const { data, error } = await supabase.rpc("silme_makbuzu_saklama_oku");
    if (error) { sakNot.textContent = /does not exist|PGRST202|schema cache/i.test(error.message || "") ? "Saklama süresi ayarı için 0187 migration'ı çalıştırılmalı (şimdilik varsayılan 10 yıl)." : ""; return; }
    if (!data) return;
    durum.saklama = { deger: Number(data.deger) || 10, birim: data.birim || "yil" };
    sakDeger.value = String(durum.saklama.deger); sakBirim.value = durum.saklama.birim; sakKayitli = `${sakDeger.value}|${sakBirim.value}`; sakDegisti();
    sakNot.textContent = `Şu an: ${saklamaMetni()} · toplam ${sayi(data.toplam)} makbuz, ${sayi(data.suresi_dolan)} tanesi süresini aşmış${data.suresi_dolan ? " — “Yalnızca süresi aşanlar” ile görüp silebilirsin." : "."}`;
    if (durum.satirlar.length) ciz();
  }
  sakKaydet.addEventListener("click", async () => {
    const d = Number(sakDeger.value);
    if (!Number.isInteger(d) || d < 1 || d > 36500) return bildir("Saklama süresi 1 ile 36500 arasında tam sayı olmalı.", "error");
    if (!window.confirm(`Silme makbuzu saklama süresi ${d} ${BIRIM[sakBirim.value]} olarak ayarlansın mı? Süreyi aşan mevcut makbuzlar silinmez; yalnızca “silinmesi önerilir” olarak işaretlenir.`)) return;
    sakKaydet.disabled = true; sakKaydet.textContent = "Kaydediliyor…";
    const { error } = await supabase.rpc("silme_makbuzu_saklama_kaydet", { p_deger: d, p_birim: sakBirim.value });
    sakKaydet.disabled = false; sakKaydet.textContent = "Saklama süresini kaydet";
    if (error) { sakDurum.dataset.son = ""; sakDurum.textContent = "✕ Kaydedilemedi"; sakDurum.className = "mk-kayit-durum mk-kayit-durum--hata"; return bildir(trHata(error), "error"); }
    sakDurum.dataset.son = `✓ Kaydedildi · ${new Intl.DateTimeFormat("tr-TR", { timeStyle: "medium" }).format(new Date())}`;
    bildir("Saklama süresi kaydedildi.", "success"); await saklamaYukle(); yukle();
  });

  async function ayarYukle() {
    const { data, error } = await supabase.rpc("veri_saklama_ayar_getir");
    if (error || !data) { ayarNot.textContent = ""; return; }
    gunGirdi.value = String(data.guvenlik_log_gun);
    ayarNot.textContent = `Şu an: güvenlik/trafik logları ${data.guvenlik_log_gun} gün · silme makbuzları ${data.makbuz_saklama_yili} yıl · kayıtlı makbuz: ${sayi(data.makbuz_sayisi)}`;
  }
  gunKaydet.addEventListener("click", async () => {
    const g = Number(gunGirdi.value);
    if (!Number.isInteger(g) || g < 30 || g > 730) return bildir("Saklama süresi 30 ile 730 gün arasında olmalı.", "error");
    const { error } = await supabase.rpc("veri_saklama_ayar_kaydet", { p_guvenlik_log_gun: g });
    if (error) return bildir(trHata(error), "error");
    bildir("Saklama süresi kaydedildi.", "success"); ayarYukle();
  });
  simdiTemizle.addEventListener("click", async () => {
    simdiTemizle.disabled = true;
    const { data, error } = await supabase.rpc("guvenlik_loglari_simdi_temizle");
    simdiTemizle.disabled = false;
    if (error) return bildir(trHata(error), "error");
    bildir(`Süresi dolan loglar temizlendi (güvenlik/trafik: ${sayi(data?.turnstile)}, oturum riski: ${sayi(data?.oturum_risk)} kayıt).`, "success");
  });

  saklamaYukle().finally(() => yukle());
  ayarYukle();
}
