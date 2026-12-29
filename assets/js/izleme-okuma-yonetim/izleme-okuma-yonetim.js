/*
 * assets/js/izleme-okuma-yonetim/izleme-okuma-yonetim.js — /panel/izleme-okuma-yonetim.html
 *
 * İzlediklerim/Okuduklarım listelerine (Cloudflare D1) panelin içinden yeni
 * kayıt eklemeyi VE mevcut kayıtları arayıp güncellemeyi sağlar.
 * `github-yonetim.js`'in izlediği AYNI güvenlik mimarisini kullanır:
 * D1'e bir Cloudflare Worker üzerinden (bkz.
 * cloudflare worker/izleme-okuma-yonetim-worker/worker.js) konuşur; kimlik
 * kanıtı olarak kullanıcının Supabase oturum token'ını gönderir.
 *
 * ÖNEMLİ — BU SAYFA SADECE 'owner' (Site Sahibi) İÇİNDİR: hem bu dosya
 * requireAuth({role:'owner'}) ile (bkz. auth-guard.js — 'owner' zaten
 * "her zaman geçer" kuralına sahip, ayrıca hiçbir alt-rol onun yerine
 * geçmez), HEM DE Worker kendi tarafında Supabase'ten taze rolü okuyup
 * AYNI kısıtlamayı sunucu tarafında ZORUNLU kılıyor (bkz. Worker dosyası).
 * Bu ikisi birbirinden bağımsız iki kontrol — biri sadece "sayfayı
 * gösterme/gizleme" (kullanıcı deneyimi), diğeri GERÇEK güvenlik sınırı.
 *
 * Form alanları SABİT KODLANMAZ: sayfa açıldığında Worker'ın /alanlar
 * uç noktasından ilgili projenin (izleme=2, okuma=3) o anki custom
 * field'ları (isim + tip + varsa single-select seçenekleri) çekilir ve
 * hem "Yeni Kayıt Ekle" hem "Mevcut Kayıtlar > Düzenle" formu buna göre
 * dinamik olarak kurulur — panoya yeni bir sütun eklendiğinde bu dosyaya
 * hiç dokunmaya gerek kalmaz (koleksiyon-tablo.js'nin okuma tarafında
 * izlediği AYNI "dinamik şema" felsefesi, burada yazma tarafında).
 *
 * ÜÇ MOD: "ekle" (yeni kayıt), "mevcut" (ara + düzenle) ve "sutun" (sütun ekle/sil) — bkz.
 * #iy-mod-nav. İkisi de aynı aktif koleksiyona (izleme/okuma) göre çalışır.
 */
import { requireAuthOrShowError } from "../auth/auth-guard.js";
import { showMessage, supabase } from "../core/supabase-client.js";
import { editorKur } from "../listeler/metin-editoru.js";
import { onizlemeKur } from "../listeler/ice-aktar-onizleme.js";
import { normallestir, enBenzerKayitlariBul, TUR_ETIKET, TUR_ACIKLAMA, vurguParcalari } from "./benzerlik.js";
import { hata as trHata } from "../core/hata-metni.js";
import { workerUrl } from "../core/worker-envanteri.js";
import { rotaKimligiAl, rotaKimligiYaz } from "../core/alt-rota.js";
import { onayIste, bayt } from "../sistem-yedek/ortak.js";
import { d1SecmeliDosyalar, YEDEK_SECENEKLERI, d1Sayilar } from "../sistem-yedek/d1-yedek.js";
import { dosyadanPaket, KABUL } from "../listeler/tablo-oku.js";
import { zipAc } from "../listeler/zip-ac.js";
import { AkisliZip, aliciOlustur } from "../sistem-yedek/zip-yazici.js";

// ---- BURAYI DOLDUR: Worker deploy edildikten sonra aldığın URL ----
const IZLEME_OKUMA_WORKER_URL = workerUrl("izleme-okuma-yonetim-worker");   // adres MERKEZİ envanterden (core/worker-envanteri.js)
// ---------------------------------------------------------------------

const KOLEKSIYONLAR = {
  izleme: { baslikEtiketi: "İzlediklerim", placeholderBaslik: "örn. Dune: Part Two" },
  okuma: { baslikEtiketi: "Okuduklarım", placeholderBaslik: "örn. Suç ve Ceza" },
};

let aktifKoleksiyon = "izleme";
let aktifMod = "ekle"; // "ekle" | "mevcut"
let aktifAlanlar = []; // Worker'ın /alanlar uç noktasından gelen [{name, dataType, options?}]
let sonListe = []; // /liste'den gelen son sonuç kümesi (arama filtresi client-side)
let duzenlenenKayit = null; // { number, title, body, alanlar } — şu an düzenleme formunda açık olan kayıt

// ---- Yakın-kayıt (bulanık kopya) uyarısı için durum — bkz. benzerlik.js ----
let ekleIcinKayitlar = []; // "ekle" formu açıkken arka planda çekilen mevcut kayıtlar (sadece bu kontrol için)
let ekleBenzerKayitlar = []; // Şu an ekranda gösterilen, girilen başlığa benzeyen kayıtlar
let ekleOnayBekleniyor = false; // true ise: kullanıcı benzer kayıt uyarısını görüp "Yine de ekle"ye BİR KEZ daha basmalı
let benzerlikZamanlayici = null; // input debounce için setTimeout kimliği

// Worker'dan gelen GERÇEK neden (HTTP durum kodu + GitHub mesajı) varsa olduğu gibi, yoksa Türkçeleştirilmiş genel metin.
function hataMetni(err, varsayilan) { return err?.kullaniciMesaji || trHata(err, varsayilan); }

async function workerRequest(path, options = {}) {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session?.access_token) throw new Error("Oturum bulunamadı, tekrar giriş yapmayı dene.");

  const res = await fetch(`${IZLEME_OKUMA_WORKER_URL}${path}`, {
    ...options,
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      Authorization: `Bearer ${session.access_token}`,
      ...(options.headers || {}),
    },
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    // Worker artık GitHub'dan gelen gerçek nedeni (message/ipucu/detay) döndürür; Site Sahibi'nin teşhis edebilmesi için olduğu gibi gösterilir.
    const e = new Error(body?.message || `İstek başarısız (${res.status}).`);
    e.kullaniciMesaji = [body?.message || `İstek başarısız (HTTP ${res.status}).`, ""].filter(Boolean).join(" ");
    console.error("İzleme/Okuma Worker hatası:", res.status, body);
    throw e;
  }
  if (options.method === "POST") { try { sessionStorage.removeItem("aea_listeler_v1"); } catch { /* depo kapalı */ } }
  return body;
}

function alanGirdiElemaniOlustur(alan, idOneki, mevcutDeger) {
  const wrap = document.createElement("div");
  wrap.className = "form-field";

  const label = document.createElement("label");
  const inputId = `${idOneki}-${alan.name.replace(/[^a-zA-Z0-9]/g, "-")}`;
  label.setAttribute("for", inputId);
  label.textContent = alan.name;
  wrap.appendChild(label);

  if (alan.dataType === "SINGLE_SELECT") {
    const select = document.createElement("select");
    select.id = inputId;
    select.dataset.alanAdi = alan.name;

    const bosOption = document.createElement("option");
    bosOption.value = "";
    bosOption.textContent = "— Seçilmedi —";
    select.appendChild(bosOption);

    // "Tür" alanı (Film/Dizi ve Kitap): Türkçe alfabeye göre A→Z; diğer alanların (Status vb.) panodaki sırası korunur.
    const secenekler = /^t[üu]r$/i.test(String(alan.name || "").trim()) ? [...(alan.options || [])].sort((a, b) => String(a).localeCompare(String(b), "tr", { sensitivity: "base" })) : (alan.options || []);
    secenekler.forEach((secenek) => {
      const opt = document.createElement("option");
      opt.value = secenek;
      opt.textContent = secenek;
      if (mevcutDeger !== undefined && String(mevcutDeger) === secenek) opt.selected = true;
      select.appendChild(opt);
    });

    // "+ Yeni seçenek ekle…" — her single-select alanın sonuna eklenir.
    // Seçildiğinde altında bir metin kutusu açılır; oraya yazılan değer
    // gönderim anında "__yeni__:<isim>" olarak işaretlenip Worker'a
    // gidiyor, Worker da o seçeneği PANOYA kalıcı olarak ekleyip kayda
    // uyguluyor (bkz. worker.js — tekSecimAlaninaYeniSecenekEkle).
    const yeniOpt = document.createElement("option");
    yeniOpt.value = "__yeni_secenek_ac__";
    yeniOpt.textContent = "+ Yeni seçenek ekle…";
    select.appendChild(yeniOpt);
    wrap.appendChild(select);

    const yeniSecenekInput = document.createElement("input");
    yeniSecenekInput.type = "text";
    yeniSecenekInput.placeholder = "Yeni seçenek adı…";
    yeniSecenekInput.hidden = true;
    yeniSecenekInput.style.marginTop = "8px";
    wrap.appendChild(yeniSecenekInput);

    select.addEventListener("change", () => {
      if (select.value === "__yeni_secenek_ac__") {
        yeniSecenekInput.hidden = false;
        yeniSecenekInput.focus();
        // select'in KENDİSİ artık "gerçek" bir değer taşımıyor — asıl
        // değeri formdanAlanlariTopla() bu input'tan (data-alan-adi burada
        // da var, aşağıda ayarlanıyor) okuyacak. select'in kendi
        // data-alan-adi'nı GEÇİCİ olarak kaldırıyoruz ki iki eleman aynı
        // anda toplanıp birbirini ezmesin.
        delete select.dataset.alanAdi;
        yeniSecenekInput.dataset.alanAdi = alan.name;
        yeniSecenekInput.dataset.yeniSecenek = "true";
      } else {
        yeniSecenekInput.hidden = true;
        yeniSecenekInput.value = "";
        delete yeniSecenekInput.dataset.alanAdi;
        select.dataset.alanAdi = alan.name;
      }
    });
  } else {
    const input = document.createElement("input");
    input.id = inputId;
    input.dataset.alanAdi = alan.name;
    if (alan.dataType === "NUMBER") input.type = "number";
    else if (alan.dataType === "DATE") input.type = "date";
    else input.type = "text";
    if (mevcutDeger !== undefined) input.value = mevcutDeger;
    if (alan.dataType === "DATE") {
      // Safari boş tarih kutusunda bugünü soluk gösterir ve silme düğmesi sunmaz: açık bir "temizle" düğmesi.
      const satir = document.createElement("div");
      satir.className = "iy-tarih";
      const sil = document.createElement("button");
      sil.type = "button";
      sil.className = "me-btn";
      sil.textContent = "✕ Temizle";
      const bosMu = () => { input.dataset.bos = input.value ? "0" : "1"; };
      sil.addEventListener("click", () => { input.value = ""; bosMu(); });
      input.addEventListener("input", bosMu);
      bosMu();
      satir.append(input, sil);
      wrap.appendChild(satir);
    } else wrap.appendChild(input);
  }

  return wrap;
}

// Projects V2 gibi ikincil adımların uyarısı: ana işlem (issue) başarılıdır, bu yüzden hata değil BİLGİ mesajı olarak gösterilir.
function projeUyarisiGoster(uyari, hedefId) {
  const kutu = document.getElementById(hedefId);
  if (!kutu) return;
  kutu.replaceChildren();
  if (!uyari) { kutu.hidden = true; return; }
  const p = document.createElement("p");
  p.className = "iy-bilgi";
  p.textContent = `ℹ️ ${uyari.message}${uyari.durum ? ` [GitHub HTTP ${uyari.durum}]` : ""}${uyari.detay ? ` — Ayrıntı: ${uyari.detay}` : ""}`;
  kutu.append(p);
  kutu.hidden = false;
}

function teshisSatiri(kart, etiket, deger, durum) {
  const satir = document.createElement("div");
  satir.className = "iy-tani-satir";
  const b = document.createElement("b"); b.textContent = etiket;
  const v = document.createElement("span");
  v.textContent = deger;
  if (durum === true) v.classList.add("iy-tani-ok");
  if (durum === false) v.classList.add("iy-tani-hata");
  satir.append(b, v);
  kart.append(satir);
}

async function teshisiCalistir() {
  const btn = document.getElementById("iy-tani-btn");
  const kart = document.getElementById("iy-tani-sonuc");
  btn.disabled = true; btn.textContent = "Teşhis çalışıyor…";
  kart.replaceChildren(); kart.hidden = false;
  try {
    // Aktif oturumun Supabase JWT'siyle (Authorization: Bearer …) izleme-okuma-yonetim-worker/tani
    const { tani } = await workerRequest("/tani");
    const h = document.createElement("h3"); h.textContent = "D1 Veritabanı Teşhisi"; kart.append(h);
    for (const [anahtar, t] of Object.entries(tani)) teshisSatiri(kart, KOLEKSIYONLAR[anahtar].baslikEtiketi, `${t.kayit} kayıt · ${t.alan} alan · sürüm ${t.surum}`, t.alan > 0);
  } catch (err) {
    const p = document.createElement("p"); p.className = "iy-tani-hata";
    p.textContent = "Teşhis çalıştırılamadı: " + (err?.kullaniciMesaji || err?.message || err);
    kart.append(p);
  } finally {
    btn.disabled = false; btn.textContent = "🩺 Veritabanı Teşhisi Çalıştır";
  }
}

/** Sütunlar her yerde (liste, ekleme ve düzenleme formu) Türkçe/İngilizce uyumlu alfabetik sırada. */
const ALFABE = new Intl.Collator("tr", { sensitivity: "base", numeric: true });
async function alanlariGetir() {
  const { fields } = await workerRequest(`/alanlar?project=${aktifKoleksiyon}`);
  aktifAlanlar = [...(fields || [])].sort((a, b) => ALFABE.compare(a.name, b.name));
  return aktifAlanlar;
}

function formdanAlanlariTopla(containerId) {
  const container = document.getElementById(containerId);
  const alanlar = {};
  container.querySelectorAll("[data-alan-adi]").forEach((el) => {
    const deger = el.value;
    // Düzenlemede (data-ilk var) yalnızca DEĞİŞEN alanlar gider; boşaltılan alan "" olarak gider ve gerçekten silinir.
    const gonder = el.dataset.ilk !== undefined ? deger !== el.dataset.ilk : deger !== "" && deger !== null && deger !== undefined;
    if (gonder) {
      // "+ Yeni seçenek ekle…" seçilip yanına yazılan değer — Worker'a
      // "__yeni__:<isim>" olarak gönderiyoruz, Worker bunu görünce önce
      // panoya kalıcı bir seçenek olarak ekleyip sonra kayda uyguluyor
      // (bkz. alanGirdiElemaniOlustur + worker.js).
      alanlar[el.dataset.alanAdi] = el.dataset.yeniSecenek === "true" ? `__yeni__:${deger}` : deger;
    }
  });
  return alanlar;
}

// ---------------- MOD: YENİ KAYIT EKLE ----------------

// Panoda ZATEN var olan kayıtları arka planda çeker (benzerlik kontrolü
// İÇİN — panel arayüzünde başka hiçbir yerde gösterilmez). Çekilemezse
// (ağ hatası, vb.) sessizce boş bırakılır: bu sadece bir KOLAYLIK, yeni
// kayıt eklemeyi ASLA engellememeli.
async function ekleIcinKayitlariYukle() {
  try {
    const { items } = await workerRequest(`/liste?project=${aktifKoleksiyon}`);
    ekleIcinKayitlar = items || [];
  } catch (_err) {
    ekleIcinKayitlar = [];
  }
  // Liste, kullanıcı yazmaya başladıktan SONRA gelmiş olabilir: uyarıyı yeniden hesapla.
  try { benzerlikKontrolEtVeGoster(); } catch (_e) { /* uyarı yalnızca kolaylık */ }
}

function ekleOnayGeriAl() {
  ekleOnayBekleniyor = false;
  const submitBtn = document.getElementById("iy-submit-btn");
  if (submitBtn) submitBtn.textContent = "➕ Kaydı Ekle";
}

function ekleBenzerUyarisiniGizle() {
  ekleBenzerKayitlar = [];
  ekleOnayGeriAl();
  const kutu = document.getElementById("iy-benzer-uyari");
  if (!kutu) return;
  kutu.hidden = true;
  kutu.innerHTML = "";
}

// Girilen başlığa bulanık olarak benzeyen mevcut kayıtları bulup
// #iy-benzer-uyari kutusunda listeler. Kayıt EKLEMEZ, sadece UYARIR —
// asıl engelleme submit anında (ekleFormGonderimiBagla) yapılıyor, çünkü
// kullanıcı uyarıyı görüp bilerek devam edebilmeli (bazen gerçekten aynı
// isimli AMA farklı bir kayıt olabilir — ör. aynı adı taşıyan iki kitap).
function benzerlikKontrolEtVeGoster() {
  const kutu = document.getElementById("iy-benzer-uyari");
  if (!kutu) return;
  const baslik = document.getElementById("iy-title").value.trim();

  if (!baslik || normallestir(baslik).length < 2 || ekleIcinKayitlar.length === 0) {
    ekleBenzerKayitlar = [];
    kutu.hidden = true;
    kutu.innerHTML = "";
    return;
  }

  const bulunan = enBenzerKayitlariBul(baslik, ekleIcinKayitlar, 0.55, 60);
  // Yalnızca "kopya olabilir" türleri (aynı kayıt / aynı ad farklı yıl / yazım benzerliği) eklemeyi ikinci tıklamaya bağlar;
  // "aynı serinin başka bölümü" gibi bilgi amaçlı eşleşmeler eklemeyi ENGELLEMEZ.
  ekleBenzerKayitlar = bulunan.filter((x) => x.onay).map((x) => x.kayit);
  if (bulunan.length === 0) {
    kutu.hidden = true;
    kutu.innerHTML = "";
    return;
  }

  const guclu = bulunan.some((x) => x.guclu);
  const onayli = bulunan.some((x) => x.onay);
  kutu.innerHTML = "";
  kutu.className = "iy-benzer " + (guclu ? "iy-benzer--guclu" : onayli ? "iy-benzer--olasi" : "iy-benzer--bilgi");
  const baslikEl = document.createElement("div");
  baslikEl.className = "iy-benzer-baslik";
  const ikon = document.createElement("span");
  ikon.className = "iy-benzer-ikon";
  ikon.textContent = guclu ? "⛔" : onayli ? "⚠️" : "ℹ️";
  const metin = document.createElement("div");
  const b1 = document.createElement("strong");
  b1.textContent = guclu ? "Bu kayıt listede zaten var gibi görünüyor" : onayli ? "Listede buna çok benzeyen kayıt var" : "Listede ilgili kayıtlar var";
  const b2 = document.createElement("small");
  const aynilar = bulunan.filter((x) => x.guclu).length;
  b2.textContent = guclu
    ? `${aynilar} kayıt ad, yıl ve bölüm numarasıyla birebir uyuşuyor. Toplam ${bulunan.length} ilgili kayıt aşağıda; aynısıysa yeniden ekleme.`
    : onayli
      ? `${bulunan.length} ilgili kayıt bulundu. Aynı yapımsa yeniden ekleme; farklıysa "Yine de ekle" ile devam edebilirsin.`
      : `${bulunan.length} ilgili kayıt bulundu (aynı seri ya da benzer ad). Bunlar kopya sayılmaz; eklemeyi engellemez.`;
  metin.append(b1, b2);
  baslikEl.append(ikon, metin);
  kutu.appendChild(baslikEl);

  // Kutunun KENDİ içinde arama + kaydırma: çok sayıda sonuç sayfayı uzatmaz.
  const araSatir = document.createElement("div");
  araSatir.className = "iy-benzer-ara";
  const araInput = document.createElement("input");
  araInput.type = "search";
  araInput.placeholder = "Bu sonuçların içinde ara…";
  araInput.autocomplete = "off";
  araInput.setAttribute("aria-label", "Benzer kayıtlar içinde ara");
  const sayac = document.createElement("span");
  sayac.className = "iy-benzer-sayac";
  araSatir.append(araInput, sayac);
  if (bulunan.length > 4) kutu.appendChild(araSatir);

  const ul = document.createElement("ul");
  ul.className = "iy-benzer-liste";
  ul.tabIndex = 0;
  ul.setAttribute("aria-label", "Benzer kayıtlar listesi");
  const ogeler = bulunan.map(({ kayit, tur, oran, guclu: g, onay, kayitYil }) => {
    const li = document.createElement("li");
    li.className = "iy-benzer-oge" + (g ? " iy-benzer-oge--guclu" : onay ? " iy-benzer-oge--onay" : "");
    li.dataset.ara = normallestir(`${kayit.title} ${kayit.no ?? kayit.number}`);
    const a = document.createElement("span");
    const no = document.createElement("span");
    no.className = "iy-benzer-no";
    no.textContent = `#${kayit.no ?? kayit.number}`;
    const ad = document.createElement("span");
    ad.className = "iy-benzer-ad";
    vurguParcalari(kayit.title, baslik).forEach((p) => {
      if (p.vurgu) { const m = document.createElement("mark"); m.textContent = p.metin; ad.appendChild(m); }
      else ad.appendChild(document.createTextNode(p.metin));
    });
    a.append(no, ad);
    const rozet = document.createElement("span");
    rozet.className = "iy-benzer-rozet iy-benzer-rozet--" + tur;
    rozet.textContent = TUR_ETIKET[tur] || "Benzer";
    rozet.title = `${TUR_ACIKLAMA[tur] || ""} (benzerlik %${Math.round(oran * 100)}${kayitYil ? `, kayıt yılı ${kayitYil}` : ""})`.trim();
    li.append(a, rozet);
    ul.appendChild(li);
    return li;
  });
  kutu.appendChild(ul);
  const bos = document.createElement("p");
  bos.className = "iy-benzer-bos muted";
  bos.textContent = "Aramanla eşleşen kayıt yok.";
  bos.hidden = true;
  kutu.appendChild(bos);
  const sayaciGuncelle = (n) => { sayac.textContent = n === ogeler.length ? `${n} kayıt` : `${n} / ${ogeler.length} kayıt`; };
  sayaciGuncelle(ogeler.length);
  araInput.addEventListener("input", () => {
    const q = normallestir(araInput.value);
    let gorunen = 0;
    ogeler.forEach((li) => { const goster = !q || li.dataset.ara.includes(q); li.hidden = !goster; if (goster) gorunen++; });
    bos.hidden = gorunen > 0;
    sayaciGuncelle(gorunen);
  });
  // Enter, formu göndermesin (arama kutusu formun içinde).
  araInput.addEventListener("keydown", (e) => { if (e.key === "Enter") e.preventDefault(); });
  kutu.hidden = false;
}

function benzerlikKontroluBagla() {
  const baslikInput = document.getElementById("iy-title");
  baslikInput.addEventListener("input", () => {
    // Başlık değişti: önceki "Yine de ekle" onayı artık geçersiz —
    // kullanıcı yeni metni görmeden eski onayla kayıt gitmemeli.
    ekleOnayGeriAl();
    clearTimeout(benzerlikZamanlayici);
    benzerlikZamanlayici = setTimeout(benzerlikKontrolEtVeGoster, 300);
  });
}

async function ekleFormunuKoleksiyonaGoreKur() {
  const container = document.getElementById("iy-alanlar-container");
  const baslikInput = document.getElementById("iy-title");
  const formBaslik = document.getElementById("iy-form-baslik");
  const { baslikEtiketi, placeholderBaslik } = KOLEKSIYONLAR[aktifKoleksiyon];

  formBaslik.textContent = `Yeni Kayıt Ekle — ${baslikEtiketi}`;
  baslikInput.placeholder = placeholderBaslik;

  ekleBenzerUyarisiniGizle();
  // Beklemeden başlat: alan (/alanlar) yüklenmesini YAVAŞLATMASIN, hazır
  // olduğunda benzerlik kontrolü kendiliğinden çalışır hale gelir.
  ekleIcinKayitlariYukle();

  container.innerHTML = "";
  const yukleniyor = document.createElement("p");
  yukleniyor.className = "muted";
  yukleniyor.textContent = "Alanlar yükleniyor…";
  container.appendChild(yukleniyor);

  document.getElementById("iy-basari-kutu").hidden = true;
  const messageEl = document.getElementById("iy-message");
  messageEl.hidden = true;

  try {
    const fields = await alanlariGetir();
    container.innerHTML = "";
    if (fields.length === 0) {
      const p = document.createElement("p");
      p.className = "muted";
      p.textContent = "Listede özel bir alan bulunamadı — sadece başlık/açıklamayla kayıt eklenecek.";
      container.appendChild(p);
      return;
    }
    fields.forEach((alan) => container.appendChild(alanGirdiElemaniOlustur(alan, "iy-alan")));
  } catch (err) {
    container.innerHTML = "";
    // Projects V2 alanları okunamasa da kayıt (Issue) eklenebilir → hata değil bilgi mesajı.
    projeUyarisiGoster({ message: "Alanlar okunamadı; kayıt yalnızca başlık/açıklamayla eklenecek. " + hataMetni(err) }, "iy-proje-uyari-ekle");
  }
}

function ekleFormGonderimiBagla() {
  const form = document.getElementById("iy-form");
  const submitBtn = document.getElementById("iy-submit-btn");
  const messageEl = document.getElementById("iy-message");
  const basariKutu = document.getElementById("iy-basari-kutu");

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    messageEl.hidden = true;
    basariKutu.hidden = true;

    const title = document.getElementById("iy-title").value.trim();
    if (!title) {
      showMessage(messageEl, "Başlık zorunludur.", "error");
      return;
    }

    // Benzer kayıt uyarısı ekranda AMA henüz onaylanmadıysa: kaydı GÖNDERME,
    // sadece butonu "Yine de ekle"ye çevirip kullanıcının bilerek ikinci
    // kez basmasını bekle. Böylece tek tıkla yanlışlıkla kopya eklenmesi
    // engellenmiş olur (bkz. benzerlikKontrolEtVeGoster).
    if (ekleBenzerKayitlar.length > 0 && !ekleOnayBekleniyor) {
      ekleOnayBekleniyor = true;
      submitBtn.textContent = "⚠️ Yine de ekle";
      showMessage(
        messageEl,
        "Yukarıdaki benzer kayıtları kontrol et — bu gerçekten farklı bir kayıtsa 'Yine de ekle'ye tekrar bas.",
        "warning"
      );
      return;
    }

    const aciklama = document.getElementById("iy-aciklama").value;
    const alanlar = formdanAlanlariTopla("iy-alanlar-container");

    submitBtn.disabled = true;
    submitBtn.textContent = "Ekleniyor…";
    try {
      const sonuc = await workerRequest("/kayit-ekle", {
        method: "POST",
        body: JSON.stringify({ project: aktifKoleksiyon, title, aciklama, alanlar }),
      });

      // Yeni eklenen kaydı, aynı oturumda hemen başka bir benzer başlık
      // girilirse de yakalanabilsin diye yerel önbelleğe ekle (tekrar
      // /liste çağırmaya gerek kalmadan).
      const ekleMedya = document.getElementById("ym-panel-iy-aciklama");
      if (ekleMedya) ekleMedya.open = false;
      ekleIcinKayitlar.push({ number: sonuc.issue.number, no: sonuc.issue.no, title, body: aciklama, url: sonuc.issue.url, alanlar });

      projeUyarisiGoster(sonuc.projeUyarisi, "iy-proje-uyari-ekle");
      const basarisizAlanlar = (sonuc.alanSonuclari || []).filter((a) => !a.basarili);
      if (basarisizAlanlar.length > 0) {
        showMessage(
          messageEl,
          "Kayıt eklendi ama bazı alanlar yazılamadı: " +
            basarisizAlanlar.map((a) => `${a.alan} (${a.hata})`).join(", "),
          "error"
        );
      } else {
        messageEl.hidden = true;
      }

      document.getElementById("iy-basari-metin").textContent =
        `"${title}" başlığıyla #${sonuc.issue.no ?? sonuc.issue.number} numaralı kayıt ${KOLEKSIYONLAR[aktifKoleksiyon].baslikEtiketi} listesine eklendi.`;
      basariKutu.hidden = false;
      // Yeni eklenen kayıt hemen benzerlik kontrolüne katılsın (aynı başlığı arka arkaya tekrar eklemeyi önler).

      form.reset();
      ekleBenzerUyarisiniGizle();
    } catch (err) {
      showMessage(messageEl, "Kayıt eklenemedi: " + hataMetni(err), "error");
    } finally {
      submitBtn.disabled = false;
      // Hata durumunda "Yine de ekle" onayı hâlâ geçerli olmalı (kullanıcı
      // tekrar denediğinde ikinci kez uyarıyla karşılaşmasın) — bu yüzden
      // burada metni SIFIRLAMIYORUZ; sadece başarı/uyarı-gizleme yollarında
      // (yukarıda ve ekleBenzerUyarisiniGizle içinde) sıfırlanıyor.
      if (!ekleOnayBekleniyor) submitBtn.textContent = "➕ Kaydı Ekle";
    }
  });
}

// ---------------- MOD: MEVCUT KAYITLAR (ARA + DÜZENLE) ----------------

function listeyiCiz(items, { yakinMod = false } = {}) {
  const container = document.getElementById("iy-liste");
  const sonucYokEl = document.getElementById("iy-liste-sonuc-yok");
  container.innerHTML = "";

  if (items.length === 0) {
    sonucYokEl.hidden = false;
    return;
  }
  sonucYokEl.hidden = true;

  if (yakinMod) {
    // Tam/alt-dize eşleşmesi bulunamadı ama başlık bazında bulanık
    // benzerlik yakaladı — muhtemelen aranan kayıt eski/hatalı yazılmış.
    const not = document.createElement("p");
    not.className = "muted";
    not.textContent = "Tam eşleşme yok — yazım farkı olabilir, bunlar benziyor:";
    container.appendChild(not);
  }

  items.forEach((item) => {
    const kart = document.createElement("div");
    kart.className = "gy-icerik-kart";

    const bilgi = document.createElement("div");
    bilgi.className = "gy-icerik-kart-bilgi";

    const baslik = document.createElement("div");
    baslik.className = "gy-icerik-kart-baslik";
    baslik.textContent = `#${item.no ?? item.number} — ${item.title}`;
    bilgi.appendChild(baslik);

    const meta = document.createElement("div");
    meta.className = "gy-icerik-kart-meta";
    // Tüm sütunlar (alfabetik) görünür; girilmemiş olan "—" ile gösterilir.
    const metaBits = [...new Set([...listeSutunlari, ...Object.keys(item.alanlar || {})])].sort(ALFABE.compare)
      .map((k) => `${k}: ${String(item.alanlar?.[k] ?? "").trim() || "—"}`);
    meta.textContent = metaBits.join(" · ");
    bilgi.appendChild(meta);

    if (item.body) {
      const ozet = document.createElement("div");
      ozet.className = "gy-icerik-kart-ozet";
      ozet.textContent = item.body.length > 140 ? item.body.slice(0, 140) + "…" : item.body;
      bilgi.appendChild(ozet);
    }

    kart.appendChild(bilgi);

    const aksiyonlar = document.createElement("div");
    aksiyonlar.className = "gy-icerik-kart-aksiyonlar";
    const duzenleBtn = document.createElement("button");
    duzenleBtn.type = "button";
    duzenleBtn.textContent = "✏️ Düzenle";
    duzenleBtn.addEventListener("click", () => duzenlemeFormunuAc(item));
    aksiyonlar.appendChild(duzenleBtn);
    const silBtn = document.createElement("button");
    silBtn.type = "button";
    silBtn.textContent = "🗑️ Sil";
    silBtn.addEventListener("click", async () => {
      if (!window.confirm(`"${item.title}" kalıcı olarak silinsin mi?`)) return;
      silBtn.disabled = true;
      try {
        await workerRequest("/kayit-sil", { method: "POST", body: JSON.stringify({ project: aktifKoleksiyon, number: item.number }) });
        if (duzenlenenKayit?.number === item.number) duzenlemeFormunuKapat();
        await listeyiYukle();
      } catch (err) {
        silBtn.disabled = false;
        window.alert("Silinemedi: " + hataMetni(err));
      }
    });
    aksiyonlar.appendChild(silBtn);
    kart.appendChild(aksiyonlar);

    container.appendChild(kart);
  });
}

// Herkese açık listeyle aynı sıra: Türkçe + İngilizce uyumlu alfabetik (büyük/küçük harf ve aksan duyarsız, sayılar sayı değeriyle).
// Anahtar ve karşılaştırma assets/js/koleksiyon-tablo.js ile AYNIDIR (eşliği scripts/test/liste-siralama-testi.js denetler).
const alfaAnahtar = (m) => String(m ?? "").replace(/[İI]/g, "i").toLowerCase().replace(/ı/g, "i").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/^[^a-z0-9]+/, "");
const alfaKatla = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const alfaYedek = new Intl.Collator("tr", { numeric: true, sensitivity: "variant" });
const alfaKarsilastir = (a, b) => alfaKatla.compare(alfaAnahtar(a), alfaAnahtar(b)) || alfaYedek.compare(String(a ?? ""), String(b ?? ""));
const alfabetik = (liste) => [...liste].sort((a, b) => alfaKarsilastir(a.title, b.title));

function listeyiFiltreleVeCiz() {
  const ham = document.getElementById("iy-liste-arama").value.trim();
  if (!ham) {
    listeyiCiz(alfabetik(sonListe));
    return;
  }

  // normallestir() burada da (benzerlik.js — "ekle" formundaki kopya
  // uyarısıyla AYNI fonksiyon) kullanılıyor ki noktalama/parantez farkı
  // yüzünden ("Dune (2021)" vs "Dune 2021") arama sonuçsuz dönmesin.
  const q = normallestir(ham);
  const filtreli = sonListe.filter((item) => {
    const metin = normallestir(
      [item.title, item.body, ...Object.values(item.alanlar || {})].filter(Boolean).join(" ")
    );
    return metin.includes(q);
  });

  if (filtreli.length > 0) {
    listeyiCiz(alfabetik(filtreli));
    return;
  }

  // Tam alt-dize eşleşmesi de yok — son çare olarak SADECE başlık üzerinde
  // bulanık benzerlik dene (açıklama/alanlar üzerinde değil, gürültü çok
  // artar). Yazım hatalı eski kayıtları bulmayı kolaylaştırır.
  const yakinlar = enBenzerKayitlariBul(ham, sonListe, 0.45, 5).map((x) => x.kayit);
  listeyiCiz(yakinlar, { yakinMod: yakinlar.length > 0 });
}

/* Herkese açık okuma Worker'ı ile yönetim Worker'ı AYNI D1'e bağlı olmalı; değilse kaydedilenler ziyaretçiye hiç görünmez.
 * İkisinin sürüm numarasını karşılaştırır (oturumda koleksiyon başına bir kez). */
const d1Denetlenen = new Set();
async function ayniD1Denetle(koleksiyon, surum) {
  const api = document.querySelector('meta[name="aea-liste-api"]')?.content;
  if (!api || surum === undefined || d1Denetlenen.has(koleksiyon)) return;
  d1Denetlenen.add(koleksiyon);
  try {
    const acik = await (await fetch(`${api.replace(/\/+$/, "")}/saglik`, { cache: "no-store" })).json();
    if (acik?.surum && acik.surum[koleksiyon] !== surum) {
      d1Denetlenen.delete(koleksiyon);
      projeUyarisiGoster({ message: "izleme-okuma-api ile izleme-okuma-yonetim Worker'ları farklı D1 veritabanına bağlı görünüyor: burada kaydettiklerin herkese açık sayfada çıkmaz. Cloudflare'de iki Worker'ın IZLEME_DB bağlantısı aynı veritabanını göstermeli." }, "iy-proje-uyari-liste");
    }
  } catch { /* denetim yapılamadı: sessiz */ }
}

let listeSutunlari = [];
async function listeyiYukle() {
  const container = document.getElementById("iy-liste");
  container.innerHTML = '<p class="muted">Yükleniyor…</p>';
  document.getElementById("iy-liste-sonuc-yok").hidden = true;
  try {
    const koleksiyon = aktifKoleksiyon;
    const yanit = await workerRequest(`/liste?project=${koleksiyon}`);
    if (koleksiyon !== aktifKoleksiyon) return;
    const { items } = yanit;
    sonListe = items || [];
    // Projects V2 okunamadıysa kayıtlar yine de issue olarak listelenir; sorun ayrı bilgi mesajıdır.
    const ek = yanit.kategorisiz > 0 ? { message: `${yanit.kategorisiz} issue ne izleme/okuma etiketi taşıyor ne de bu panoda; listeye alınmadı.`, detay: "" } : null;
    projeUyarisiGoster(yanit.projeUyarisi || ek, "iy-proje-uyari-liste");
    listeSutunlari = yanit.sutunlar || [];
    listeyiFiltreleVeCiz();
    ayniD1Denetle(koleksiyon, yanit.surum);
    const istenen = sonListe.find((x) => String(x.number) === rotaKimligiAl());
    if (istenen) duzenlemeFormunuAc(istenen);
  } catch (err) {
    container.innerHTML = "";
    showMessage(document.getElementById("iy-duzenle-message"), "Liste yüklenemedi: " + hataMetni(err), "error");
    document.getElementById("iy-duzenle-message").hidden = false;
  }
}

async function duzenlemeFormunuAc(item) {
  duzenlenenKayit = item;
  rotaKimligiYaz(item.number);
  const kutu = document.getElementById("iy-duzenle-kutu");
  const messageEl = document.getElementById("iy-duzenle-message");
  messageEl.hidden = true;

  document.getElementById("iy-duzenle-baslik").textContent = `Kaydı Düzenle — #${item.no ?? item.number}`;
  document.getElementById("iy-duzenle-title").value = item.title || "";
  const aciklamaAlani = document.getElementById("iy-duzenle-aciklama");
  if (aciklamaAlani.hidden) aciklamaAlani.parentElement.querySelector(".me-gor")?.click();   // önizleme açık kaldıysa yazmaya dön
  aciklamaAlani.value = item.body || "";
  const medyaPaneli = document.getElementById("ym-panel-iy-duzenle-aciklama");
  if (medyaPaneli) medyaPaneli.open = false;
  document.getElementById("iy-duzenle-sayfa").href = `/kayit/${aktifKoleksiyon}/${item.number}/`;

  const alanlarContainer = document.getElementById("iy-duzenle-alanlar-container");
  alanlarContainer.innerHTML = '<p class="muted">Alanlar yükleniyor…</p>';
  kutu.hidden = false;
  kutu.scrollIntoView({ behavior: "smooth", block: "start" });

  try {
    // Alanlar zaten "ekle" modunda çekilmiş olabilir ama koleksiyon
    // değişmiş olabileceğinden (ör. kullanıcı sekme değiştirip geri
    // döndüyse) burada da güvenli olması için tekrar çekiyoruz — Worker
    // tarafında ayrıca bir maliyeti yok, tek bir GraphQL sorgusu.
    const fields = await alanlariGetir();
    alanlarContainer.innerHTML = "";
    fields.forEach((alan) => {
      const mevcutDeger = item.alanlar ? item.alanlar[alan.name] : undefined;
      alanlarContainer.appendChild(alanGirdiElemaniOlustur(alan, "iy-duzenle-alan", mevcutDeger));
    });
    alanlarContainer.querySelectorAll("[data-alan-adi]").forEach((g) => { g.dataset.ilk = g.value; });
  } catch (err) {
    alanlarContainer.innerHTML = "";
    projeUyarisiGoster({ message: "Alanlar okunamadı; yalnızca başlık/açıklama düzenlenebilir. " + hataMetni(err) }, "iy-proje-uyari-liste");
  }
}

function duzenlemeFormunuKapat() {
  if (duzenlenenKayit) rotaKimligiYaz(null);
  duzenlenenKayit = null;
  document.getElementById("iy-duzenle-kutu").hidden = true;
}

function duzenlemeFormGonderimiBagla() {
  const form = document.getElementById("iy-duzenle-form");
  const submitBtn = document.getElementById("iy-duzenle-submit-btn");
  const messageEl = document.getElementById("iy-duzenle-message");

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!duzenlenenKayit) return;
    messageEl.hidden = true;

    const title = document.getElementById("iy-duzenle-title").value.trim();
    if (!title) {
      showMessage(messageEl, "Başlık zorunludur.", "error");
      return;
    }
    const aciklama = document.getElementById("iy-duzenle-aciklama").value;
    const alanlar = formdanAlanlariTopla("iy-duzenle-alanlar-container");

    submitBtn.disabled = true;
    submitBtn.textContent = "Güncelleniyor…";
    try {
      const sonuc = await workerRequest("/kayit-guncelle", {
        method: "POST",
        body: JSON.stringify({
          project: aktifKoleksiyon,
          number: duzenlenenKayit.number,
          title,
          aciklama,
          alanlar,
        }),
      });

      projeUyarisiGoster(sonuc.projeUyarisi, "iy-proje-uyari-liste");
      const basarisizAlanlar = (sonuc.alanSonuclari || []).filter((a) => !a.basarili);
      if (basarisizAlanlar.length > 0) {
        showMessage(
          messageEl,
          "Kayıt güncellendi ama bazı alanlar yazılamadı: " +
            basarisizAlanlar.map((a) => `${a.alan} (${a.hata})`).join(", "),
          "error"
        );
      } else {
        showMessage(messageEl, "Kayıt güncellendi.", "success");
      }

      // Mesaj formun DIŞINDA: form kapanınca da görünür.
      duzenlemeFormunuKapat();
      await listeyiYukle();
      messageEl.scrollIntoView({ block: "nearest" });
    } catch (err) {
      showMessage(messageEl, hataMetni(err, "Kayıt güncellenemedi."), "error");
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = "💾 Güncelle";
    }
  });

  document.getElementById("iy-duzenle-iptal-btn").addEventListener("click", duzenlemeFormunuKapat);
}

function mevcutModunuKoleksiyonaGoreKur() {
  const { baslikEtiketi } = KOLEKSIYONLAR[aktifKoleksiyon];
  document.getElementById("iy-liste-baslik").textContent = `Mevcut Kayıtlar — ${baslikEtiketi}`;
  document.getElementById("iy-liste").innerHTML = '<p class="muted">Henüz yüklenmedi.</p>';
  document.getElementById("iy-liste-sonuc-yok").hidden = true;
  document.getElementById("iy-liste-arama").value = "";
  sonListe = [];
  duzenlemeFormunuKapat();
}

function aramaKutusunuBagla() {
  const aramaInput = document.getElementById("iy-liste-arama");
  const temizleBtn = document.getElementById("iy-liste-arama-temizle");

  aramaInput.addEventListener("input", () => {
    temizleBtn.hidden = aramaInput.value === "";
    listeyiFiltreleVeCiz();
  });
  temizleBtn.addEventListener("click", () => {
    aramaInput.value = "";
    temizleBtn.hidden = true;
    listeyiFiltreleVeCiz();
    aramaInput.focus();
  });
  document.getElementById("iy-liste-yenile-btn").addEventListener("click", listeyiYukle);
}

// ---------------- MOD: SÜTUNLAR ----------------

const TIP_ETIKETI = { TEXT: "Metin", NUMBER: "Sayı", DATE: "Tarih", SINGLE_SELECT: "Seçim listesi" };

async function sutunlariCiz() {
  const koleksiyon = aktifKoleksiyon;
  const liste = document.getElementById("iy-sutun-liste");
  document.getElementById("iy-sutun-baslik").textContent = `Sütunlar — ${KOLEKSIYONLAR[koleksiyon].baslikEtiketi}`;
  liste.textContent = "Yükleniyor…";
  try {
    const alanlar = await alanlariGetir();
    if (koleksiyon !== aktifKoleksiyon) return;
    liste.replaceChildren(...alanlar.map((alan) => {
      const kart = document.createElement("div");
      kart.className = "gy-icerik-kart";
      const bilgi = document.createElement("div");
      bilgi.className = "gy-icerik-kart-bilgi";
      const ad = document.createElement("div");
      ad.className = "gy-icerik-kart-baslik";
      ad.textContent = alan.name;
      const meta = document.createElement("div");
      meta.className = "gy-icerik-kart-meta";
      meta.textContent = [TIP_ETIKETI[alan.dataType], (alan.options || []).join(", ")].filter(Boolean).join(" · ");
      bilgi.append(ad, meta);
      const sil = document.createElement("button");
      sil.type = "button";
      sil.textContent = "🗑️ Sil";
      sil.addEventListener("click", () => sutunIstegi("/alan-sil", { project: koleksiyon, ad: alan.name }, `"${alan.name}" sütunu silindi.`, `"${alan.name}" sütunu silinsin mi? (Yalnızca boş sütun silinebilir.)`));
      const aksiyonlar = document.createElement("div");
      aksiyonlar.className = "gy-icerik-kart-aksiyonlar";
      aksiyonlar.appendChild(sil);
      kart.append(bilgi, aksiyonlar);
      return kart;
    }));
    if (!alanlar.length) liste.textContent = "Henüz sütun yok.";
  } catch (err) {
    liste.textContent = "Sütunlar yüklenemedi: " + hataMetni(err);
  }
}

async function sutunIstegi(yol, govde, basariMetni, onay) {
  if (onay && !window.confirm(onay)) return false;
  const mesaj = document.getElementById("iy-sutun-message");
  try {
    await workerRequest(yol, { method: "POST", body: JSON.stringify(govde) });
    showMessage(mesaj, basariMetni, "success");
    await sutunlariCiz();
    return true;
  } catch (err) {
    showMessage(mesaj, hataMetni(err), "error");
    return false;
  }
}

function sutunFormunuBagla() {
  const form = document.getElementById("iy-sutun-form");
  const tip = document.getElementById("iy-sutun-tip");
  const secenekAlani = document.getElementById("iy-sutun-secenek-alani");
  tip.addEventListener("change", () => { secenekAlani.hidden = tip.value !== "SINGLE_SELECT"; });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const ad = document.getElementById("iy-sutun-ad").value.trim();
    const btn = document.getElementById("iy-sutun-ekle-btn");
    btn.disabled = true;
    // Kayıt sürerken yeni sütun EN ÜSTTE "kaydediliyor" diye bekler; kaydedilince liste yeniden çizilir ve alfabetik yerine geçer.
    const bekleyen = document.createElement("div");
    bekleyen.className = "gy-icerik-kart";
    bekleyen.setAttribute("role", "status");
    bekleyen.textContent = `⏳ ${ad} — kaydediliyor…`;
    document.getElementById("iy-sutun-liste").prepend(bekleyen);
    const oldu = await sutunIstegi("/alan-ekle", {
      project: aktifKoleksiyon, ad, tip: tip.value,
      secenekler: document.getElementById("iy-sutun-secenekler").value.split(",").map((x) => x.trim()).filter(Boolean),
    }, `"${ad}" sütunu eklendi.`);
    btn.disabled = false;
    if (oldu) { form.reset(); secenekAlani.hidden = true; } else bekleyen.remove();
  });
}

// ---------------- MOD: YEDEK (dışa aktar / geri yükle) ----------------

function dosyaIndir(ad, icerik) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([icerik], { type: "application/octet-stream" }));
  a.download = ad.split("/").pop();
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

function yedekModunuBagla() {
  const mesaj = document.getElementById("iy-yedek-message");
  const kok = document.getElementById("iy-yedek-secim");
  const el = (t, o = {}, ...c) => { const e = Object.assign(document.createElement(t), o); e.append(...c); return e; };
  const kutular = [];
  // Yetki Ayarları'ndaki sürgülü anahtarın aynısı.
  const surgu = (g, etiket) => el("label", { className: "iy-surgu" }, el("span", { className: "ya-mini-toggle" }, g, el("span", { className: "ya-mini-track" }, el("span", { className: "ya-mini-thumb" }))), el("span", { textContent: etiket }));
  const tumu = el("input", { type: "checkbox" });
  const guncelle = () => {
    const n = kutular.filter((k) => k.checked).length;
    tumu.checked = n === kutular.length; tumu.indeterminate = n > 0 && n < kutular.length;
    indir.disabled = !n; indir.textContent = n ? `⬇ Seçilen ${n} dosyayı indir` : "Dosya seç";
  };
  const gruplar = new Map();
  for (const x of YEDEK_SECENEKLERI) {
    if (!gruplar.has(x.grup)) gruplar.set(x.grup, el("fieldset", { className: "iy-yedek-grup" }, el("legend", { textContent: x.grup })));
    const k = el("input", { type: "checkbox", value: x.anahtar, checked: true });
    k.addEventListener("change", guncelle); kutular.push(k);
    gruplar.get(x.grup).append(surgu(k, x.etiket));
  }
  tumu.addEventListener("change", () => { for (const k of kutular) k.checked = tumu.checked; guncelle(); });
  const zipKutu = el("input", { type: "checkbox", checked: true });
  const indir = el("button", { type: "button", className: "btn-primary csp-w-auto" });
  kok.replaceChildren(surgu(tumu, "Tümünü seç"), el("div", { className: "iy-yedek-izgara" }, ...gruplar.values()),
    surgu(zipKutu, "Tek ZIP dosyası olarak indir"), indir);
  guncelle();

  indir.addEventListener("click", async () => {
    const secim = new Set(kutular.filter((k) => k.checked).map((k) => k.value));
    indir.disabled = true;
    try {
      const sayilar = await d1Sayilar();
      const kayit = sayilar.izleme.kayit + sayilar.okuma.kayit;
      if (!await onayIste({ baslik: "Şunlar indirilecek, onaylıyor musun?", tamam: "Onayla ve indir",
        metin: [...["izleme", "okuma"].map((k) => `• ${KOLEKSIYONLAR[k].baslikEtiketi}: ${sayilar[k].kayit} kayıt`), `${secim.size} dosya${zipKutu.checked ? " · tek ZIP" : ""} · en çok ${bayt(kayit * 900)}.`] })) return;
      showMessage(mesaj, "Hazırlanıyor…", "success");
      const dosyalar = await d1SecmeliDosyalar(secim);
      if (zipKutu.checked) {
        const z = new AkisliZip(await aliciOlustur("izleme-okuma-yedek.zip", { diskeYaz: false }));
        for (const f of dosyalar) await z.dosyaEkle(f.ad.split("/").pop(), f.icerik);
        dosyaIndir(`izleme-okuma-yedek-${new Date().toISOString().slice(0, 10)}.zip`, (await z.bitir()).blob);
        showMessage(mesaj, `ZIP indirildi (${dosyalar.length} dosya).`, "success");
      } else {
        for (const f of dosyalar) { dosyaIndir(f.ad, f.icerik); await new Promise((c) => setTimeout(c, 400)); }
        showMessage(mesaj, `${dosyalar.length} dosya indirildi.`, "success");
      }
    } catch (err) { showMessage(mesaj, "Yedek alınamadı: " + hataMetni(err), "error"); } finally { guncelle(); }
  });
  dosyadanAktarmayiBagla("iy-yedek-dosya", "iy-yedek-onizleme", "iy-yedek-message");
}

/** Yedek ya da tablo dosyasını (JSON, CSV, TSV, Markdown, Excel, ZIP) karşılaştırmalı önizlemeyle içe aktarır. */
function dosyadanAktarmayiBagla(girdiId, onizlemeId, mesajId) {
  const dosya = document.getElementById(girdiId);
  const onizleme = document.getElementById(onizlemeId);
  const mesaj = document.getElementById(mesajId);
  dosya.accept = KABUL;
  dosya.addEventListener("change", async () => {
    const f = dosya.files?.[0];
    if (!f) return;
    onizleme.replaceChildren();
    try {
      const paket = await dosyadanPaket(f, aktifKoleksiyon, zipAc);   // konusu dosyadan anlaşılmayan tablo, seçili listeye aktarılır
      showMessage(mesaj, "Karşılaştırılıyor… (henüz hiçbir şey yazılmadı)", "success");
      const mevcut = {};
      for (const k of ["izleme", "okuma"]) mevcut[k] = (await workerRequest(`/liste?project=${k}`)).items || [];
      await onizlemeKur(onizleme, paket, {
        istek: (yol, govde) => workerRequest(yol, { method: "POST", body: JSON.stringify(govde) }),
        benzerBul: (baslik, konu) => enBenzerKayitlariBul(baslik, mevcut[konu], 0.55, 5).find((x) => x.onay)?.kayit || null,
        bitti: (m) => showMessage(mesaj, m, "success"),
      });
      mesaj.hidden = true;
    } catch (err) { showMessage(mesaj, "İçe aktarılamadı: " + hataMetni(err), "error"); } finally { dosya.value = ""; }
  });
}

/** Boş CSV şablonu: seçili listenin sütun adlarıyla. */
function sablonDugmesiniBagla() {
  document.getElementById("iy-sablon-btn").addEventListener("click", async () => {
    const mesaj = document.getElementById("iy-aktar-message");
    try {
      const { fields } = await workerRequest(`/alanlar?project=${aktifKoleksiyon}`);
      const q = (x) => `"${String(x).replaceAll('"', '""')}"`;
      dosyaIndir(`${aktifKoleksiyon}-sablon.csv`, "\uFEFF" + ["Başlık", ...fields.map((x) => x.name).sort(ALFABE.compare), "Açıklama"].map(q).join(",") + "\r\n");
    } catch (h) { showMessage(mesaj, "Şablon hazırlanamadı: " + hataMetni(h), "error"); }
  });
}

// ---------------- ÜST SEKMELER: İZLEME/OKUMA + EKLE/MEVCUT ----------------

function koleksiyonSekmeleriniBagla() {
  const nav = document.getElementById("iy-nav");
  nav.querySelectorAll(".gy-klasor-tur-sekme").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (btn.dataset.koleksiyon === aktifKoleksiyon) return;
      nav.querySelectorAll(".gy-klasor-tur-sekme").forEach((b) => {
        b.classList.remove("active");
        b.setAttribute("aria-selected", "false");
      });
      btn.classList.add("active");
      btn.setAttribute("aria-selected", "true");
      aktifKoleksiyon = btn.dataset.koleksiyon;
      document.getElementById("iy-title").value = "";
      for (const id of ["iy-aktar-onizleme", "iy-yedek-onizleme"]) document.getElementById(id).replaceChildren();
      for (const id of ["iy-aktar-message", "iy-yedek-message"]) document.getElementById(id).hidden = true;

      await moduKur();
    });
  });
}

async function moduKur() {
  document.getElementById("iy-sutun-message").hidden = true;
  if (aktifMod === "ekle") await ekleFormunuKoleksiyonaGoreKur();
  else if (aktifMod === "mevcut") { mevcutModunuKoleksiyonaGoreKur(); await listeyiYukle(); }   // kayıtlar kendiliğinden yüklenir
  else if (aktifMod === "sutun") await sutunlariCiz();
}

async function modSekmeleriniBagla() {
  const nav = document.getElementById("iy-mod-nav");
  const ekleBolum = document.getElementById("iy-mod-ekle");
  const mevcutBolum = document.getElementById("iy-mod-mevcut");

  nav.querySelectorAll("a[data-mod]").forEach((a) => {
    a.addEventListener("click", async (e) => {
      e.preventDefault();
      const mod = a.dataset.mod;
      if (mod === aktifMod) return;
      aktifMod = mod;

      nav.querySelectorAll("a[data-mod]").forEach((el) => el.classList.remove("active"));
      a.classList.add("active");

      ekleBolum.hidden = mod !== "ekle";
      mevcutBolum.hidden = mod !== "mevcut";
      document.getElementById("iy-mod-sutun").hidden = mod !== "sutun";
      document.getElementById("iy-mod-yedek").hidden = mod !== "yedek";
      await moduKur();
    });
  });
}

async function init() {
  // SADECE owner — bkz. dosya başındaki mimari notu. requireAuth,
  // yetkisiz kullanıcıyı zaten /panel/panel.html?hata=yetkisiz adresine
  // yönlendirir, bu satırdan sonrası owner olmayan biri için hiç çalışmaz.
  // Site Sahibi her zaman; Yönetici yalnızca Yetki Ayarları › "İzleme ve Okuma Yönetimi" anahtarı açıksa (migration 0108).
  // Gerçek sınır Worker + veritabanındadır; burası görünüm/yönlendirme kolaylığı.
  await requireAuthOrShowError({ role: "admin" });
  const { data: yetkili } = await supabase.rpc("izleme_okuma_yonetimi_yetkili");
  if (yetkili !== true) {
    document.getElementById("loading")?.remove();
    const m = document.createElement("p");
    m.className = "auth-message error";
    m.textContent = "Bu modül için yetkin yok. Site Sahibi, Yetki Ayarları › Özellikler bölümünden “İzleme ve Okuma Yönetimi” anahtarını açabilir.";
    document.body.prepend(m);
    return;
  }

  document.getElementById("loading").remove();
  document.getElementById("app").hidden = false;

  document.getElementById("iy-tani-btn")?.addEventListener("click", teshisiCalistir);
  koleksiyonSekmeleriniBagla();
  await modSekmeleriniBagla();
  ekleFormGonderimiBagla();
  benzerlikKontroluBagla();
  duzenlemeFormGonderimiBagla();
  aramaKutusunuBagla();
  sutunFormunuBagla();
  yedekModunuBagla();
  dosyadanAktarmayiBagla("iy-aktar-dosya", "iy-aktar-onizleme", "iy-aktar-message");
  sablonDugmesiniBagla();
  editorKur(document.getElementById("iy-aciklama"));
  editorKur(document.getElementById("iy-duzenle-aciklama"));

  await ekleFormunuKoleksiyonaGoreKur();
}

init();
