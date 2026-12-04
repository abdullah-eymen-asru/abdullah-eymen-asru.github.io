/*
 * assets/js/izleme-okuma-yonetim/izleme-okuma-yonetim.js — /panel/izleme-okuma-yonetim.html
 *
 * İzlediklerim/Okuduklarım GitHub Projects panolarına panelin içinden yeni
 * kayıt (issue) eklemeyi VE mevcut kayıtları arayıp güncellemeyi sağlar.
 * `github-yonetim.js`'in izlediği AYNI güvenlik mimarisini kullanır:
 * GitHub'a DOĞRUDAN değil, bir Cloudflare Worker üzerinden (bkz.
 * cloudflare worker/izleme_okuma_yonetim_worker/worker.js) konuşur; kimlik
 * kanıtı olarak kullanıcının Supabase oturum token'ını gönderir, PAT
 * tarayıcıya hiç girmez.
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
 * İKİ MOD: "ekle" (yeni kayıt) ve "mevcut" (ara + düzenle) — bkz.
 * #iy-mod-nav. İkisi de aynı aktif koleksiyona (izleme/okuma) göre çalışır.
 */
import { requireAuthOrShowError } from "../auth/auth-guard.js";
import { showMessage, supabase } from "../core/supabase-client.js";
import { normallestir, enBenzerKayitlariBul, TUR_ETIKET, TUR_ACIKLAMA, vurguParcalari } from "./benzerlik.js";
import { hata as trHata } from "../core/hata-metni.js";
import { workerUrl } from "../core/worker-envanteri.js";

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
    e.kullaniciMesaji = [body?.message || `İstek başarısız (HTTP ${res.status}).`, body?.durum ? `[GitHub HTTP ${body.durum}]` : "", body?.detay && !String(body.message || "").includes(String(body.detay).slice(0, 40)) ? `Ayrıntı: ${body.detay}` : "", body?.issue?.number ? `(Oluşan issue: #${body.issue.number})` : ""].filter(Boolean).join(" ");
    console.error("İzleme/Okuma Worker hatası:", res.status, body);
    throw e;
  }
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
    wrap.appendChild(input);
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
    const h = document.createElement("h3"); h.textContent = "Bağlantı ve Token Teşhisi"; kart.append(h);
    teshisSatiri(kart, "GitHub token", tani.token?.gecerli ? `Geçerli (kullanıcı: ${tani.token.kullanici || "?"})` : `GEÇERSİZ (HTTP ${tani.token?.durum ?? "?"}) ${tani.token?.hata || ""}`, !!tani.token?.gecerli);
    teshisSatiri(kart, "Token scope'ları", tani.token?.scopes || "—");
    teshisSatiri(kart, "Repo erişimi", tani.repo?.erisilebilir ? `${tani.repo.ad} · yazma izni: ${tani.repo.yazmaIzni === null ? "bilinmiyor" : tani.repo.yazmaIzni ? "var" : "YOK"} · Issues: ${tani.repo.issuesAcik ? "açık" : "KAPALI"}` : `Erişilemiyor — ${tani.repo?.hata || ""}`, !!tani.repo?.erisilebilir && tani.repo.yazmaIzni !== false);
    const i = tani.issues || {};
    teshisSatiri(kart, "Issue listesi", i.okunabilir ? `${i.toplam} issue · izleme: ${i.izleme} · okuma: ${i.okuma} · etiketsiz: ${i.etiketsiz}${i.etiketler?.length ? " · etiketler: " + i.etiketler.join(", ") : ""}` : `Okunamadı — ${i.message || ""} ${i.durum ? `[HTTP ${i.durum}]` : ""}`, !!i.okunabilir);
    for (const [anahtar, pr] of Object.entries(tani.projeler || {})) {
      const ad = anahtar === "izleme" ? "İzlediklerim panosu" : "Okuduklarım panosu";
      teshisSatiri(kart, `${ad} (#${pr.numara})`, pr.okunabilir ? `Okunabiliyor${pr.kayitSayisi !== undefined ? ` · ${pr.kayitSayisi} kayıt` : ""}${pr.kayitHatasi ? ` · kayıt hatası: ${pr.kayitHatasi}` : ""}` : `OKUNAMIYOR — ${pr.message || ""}${pr.durum ? ` [HTTP ${pr.durum}]` : ""}${pr.detay ? ` — ${pr.detay}` : ""}`, !!pr.okunabilir);
    }
    const not = document.createElement("p"); not.className = "muted";
    not.textContent = "Not: Issue listesi/ekleme Projects panosundan bağımsız çalışır; pano okunamıyorsa kayıtlar yine listelenir, yalnızca alan değerleri (puan, tarih vb.) eksik kalır.";
    kart.append(not);
  } catch (err) {
    const p = document.createElement("p"); p.className = "iy-tani-hata";
    p.textContent = "Teşhis çalıştırılamadı: " + (err?.kullaniciMesaji || err?.message || err);
    kart.append(p);
  } finally {
    btn.disabled = false; btn.textContent = "🩺 Bağlantı ve Token Teşhisi Çalıştır";
  }
}

async function alanlariGetir() {
  const { fields } = await workerRequest(`/alanlar?project=${aktifKoleksiyon}`);
  aktifAlanlar = fields || [];
  return aktifAlanlar;
}

function formdanAlanlariTopla(containerId) {
  const container = document.getElementById(containerId);
  const alanlar = {};
  container.querySelectorAll("[data-alan-adi]").forEach((el) => {
    const deger = el.value;
    if (deger !== "" && deger !== null && deger !== undefined) {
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
  b1.textContent = guclu ? "Bu kayıt panoda zaten var gibi görünüyor" : onayli ? "Panoda buna çok benzeyen kayıt var" : "Panoda ilgili kayıtlar var";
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
    li.dataset.ara = normallestir(`${kayit.title} ${kayit.number}`);
    const a = document.createElement("a");
    a.href = kayit.url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    const no = document.createElement("span");
    no.className = "iy-benzer-no";
    no.textContent = `#${kayit.number}`;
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
      p.textContent = "Panoda özel bir alan bulunamadı — sadece başlık/açıklamayla kayıt eklenecek.";
      container.appendChild(p);
      return;
    }
    fields.forEach((alan) => container.appendChild(alanGirdiElemaniOlustur(alan, "iy-alan")));
  } catch (err) {
    container.innerHTML = "";
    // Projects V2 alanları okunamasa da kayıt (Issue) eklenebilir → hata değil bilgi mesajı.
    projeUyarisiGoster({ message: "Pano alanları okunamadı; kayıt yalnızca başlık/açıklamayla Issue olarak eklenecek. " + hataMetni(err) }, "iy-proje-uyari-ekle");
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
      ekleIcinKayitlar.push({ number: sonuc.issue.number, title, body: aciklama, url: sonuc.issue.url, alanlar });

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
        `"${title}" başlığıyla #${sonuc.issue.number} numaralı kayıt ${KOLEKSIYONLAR[aktifKoleksiyon].baslikEtiketi} panosuna eklendi.`;
      const issueLink = document.getElementById("iy-basari-issue-link");
      issueLink.href = sonuc.issue.url;
      basariKutu.hidden = false;
      // Yeni eklenen kayıt hemen benzerlik kontrolüne katılsın (aynı başlığı arka arkaya tekrar eklemeyi önler).
      ekleIcinKayitlar = [...ekleIcinKayitlar, { title, number: sonuc.issue.number }];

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
    baslik.textContent = `#${item.number} — ${item.title}`;
    bilgi.appendChild(baslik);

    const meta = document.createElement("div");
    meta.className = "gy-icerik-kart-meta";
    const metaBits = Object.entries(item.alanlar || {})
      .slice(0, 4)
      .map(([k, v]) => `${k}: ${v}`);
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
    kart.appendChild(aksiyonlar);

    container.appendChild(kart);
  });
}

function listeyiFiltreleVeCiz() {
  const ham = document.getElementById("iy-liste-arama").value.trim();
  if (!ham) {
    listeyiCiz(sonListe);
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
    listeyiCiz(filtreli);
    return;
  }

  // Tam alt-dize eşleşmesi de yok — son çare olarak SADECE başlık üzerinde
  // bulanık benzerlik dene (açıklama/alanlar üzerinde değil, gürültü çok
  // artar). Yazım hatalı eski kayıtları bulmayı kolaylaştırır.
  const yakinlar = enBenzerKayitlariBul(ham, sonListe, 0.45, 5).map((x) => x.kayit);
  listeyiCiz(yakinlar, { yakinMod: yakinlar.length > 0 });
}

async function listeyiYukle() {
  const container = document.getElementById("iy-liste");
  container.innerHTML = '<p class="muted">Yükleniyor…</p>';
  document.getElementById("iy-liste-sonuc-yok").hidden = true;
  try {
    const yanit = await workerRequest(`/liste?project=${aktifKoleksiyon}`);
    const { items } = yanit;
    sonListe = items || [];
    // Projects V2 okunamadıysa kayıtlar yine de issue olarak listelenir; sorun ayrı bilgi mesajıdır.
    const ek = yanit.kategorisiz > 0 ? { message: `${yanit.kategorisiz} issue ne izleme/okuma etiketi taşıyor ne de bu panoda; listeye alınmadı.`, detay: "" } : null;
    projeUyarisiGoster(yanit.projeUyarisi || ek, "iy-proje-uyari-liste");
    listeyiFiltreleVeCiz();
  } catch (err) {
    container.innerHTML = "";
    showMessage(document.getElementById("iy-duzenle-message"), "Liste yüklenemedi: " + hataMetni(err), "error");
    document.getElementById("iy-duzenle-message").hidden = false;
  }
}

async function duzenlemeFormunuAc(item) {
  duzenlenenKayit = item;
  const kutu = document.getElementById("iy-duzenle-kutu");
  const messageEl = document.getElementById("iy-duzenle-message");
  messageEl.hidden = true;

  document.getElementById("iy-duzenle-baslik").textContent = `Kaydı Düzenle — #${item.number}`;
  document.getElementById("iy-duzenle-title").value = item.title || "";
  document.getElementById("iy-duzenle-aciklama").value = item.body || "";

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
  } catch (err) {
    alanlarContainer.innerHTML = "";
    projeUyarisiGoster({ message: "Pano alanları okunamadı; yalnızca başlık/açıklama düzenlenebilir. " + hataMetni(err) }, "iy-proje-uyari-liste");
  }
}

function duzenlemeFormunuKapat() {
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

      // Listeyi ve düzenlenen kaydı taze veriyle güncelle.
      await listeyiYukle();
      duzenlemeFormunuKapat();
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

      if (aktifMod === "ekle") {
        await ekleFormunuKoleksiyonaGoreKur();
      } else {
        mevcutModunuKoleksiyonaGoreKur();
      }
    });
  });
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

      if (mod === "ekle") {
        ekleBolum.hidden = false;
        mevcutBolum.hidden = true;
        await ekleFormunuKoleksiyonaGoreKur();
      } else {
        ekleBolum.hidden = true;
        mevcutBolum.hidden = false;
        mevcutModunuKoleksiyonaGoreKur();
      }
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

  await ekleFormunuKoleksiyonaGoreKur();
}

init();
