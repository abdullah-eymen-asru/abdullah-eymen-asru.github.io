/*
 * assets/js/sistem-durumu/d1-kota.js — "D1 Veritabanı" bölümü (Sistem Durumu ve Sistem Yedeği › Depolama). Her D1 ayrı seçilir.
 *   • Sağlık: Worker D1'e gerçekten yazar ve geri okur.
 *   • Kullanım: günlük okunan/yazılan satır ve depolama (Cloudflare Analytics, birkaç dakika gecikmeli).
 *   • Sınırlar: varsayılan Workers Free; panelden "1 GB 400 MB" gibi değiştirilip veritabanına kaydedilir.
 * CSP: innerHTML yok, inline stil yok (çubuk genişliği CSSOM ile).
 */
import { workerUrl } from "../core/worker-envanteri.js";
import { D1_LISTESI } from "../core/d1-listesi.js";
import { d1TasimaKutusu, eskiKopyaKutusu } from "./d1-tasima.js";

const el = (t, c, m) => { const e = document.createElement(t); if (c) e.className = c; if (m != null) e.textContent = m; return e; };
const BIRIM = { b: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3, tb: 1024 ** 4 };

/** "1 GB 400 MB", "1,5gb", "500 MB" → bayt. Anlaşılmazsa null. */
export function boyutCoz(metin) {
  const s = String(metin ?? "").trim().toLowerCase().replace(/,/g, ".");
  const desen = /(\d+(?:\.\d+)?)\s*(tb|gb|mb|kb|b)\s*/g;
  let toplam = 0, tuketilen = 0, m;
  while ((m = desen.exec(s))) { toplam += Number(m[1]) * BIRIM[m[2]]; tuketilen += m[0].length; }
  return tuketilen === s.length && toplam > 0 ? Math.round(toplam) : null;
}
/** Adet: "5 milyon", "100.000", "100000" */
export function adetCoz(metin) {
  const s = String(metin ?? "").trim().toLocaleLowerCase("tr");
  const m = /^(\d+(?:[.,]\d+)?)\s*(milyon|bin)$/.exec(s);
  if (m) return Math.round(Number(m[1].replace(",", ".")) * (m[2] === "milyon" ? 1e6 : 1e3));
  const duz = s.replace(/[.\s]/g, "");
  return /^\d+$/.test(duz) && Number(duz) > 0 ? Number(duz) : null;
}
export function boyutYaz(b) {
  if (b == null) return "—";
  const n = Number(b);
  if (n >= BIRIM.gb) { const gb = Math.floor(n / BIRIM.gb), mb = Math.round((n - gb * BIRIM.gb) / BIRIM.mb); return mb ? `${gb} GB ${mb} MB` : `${gb} GB`; }
  if (n >= BIRIM.mb) return `${(n / BIRIM.mb).toLocaleString("tr-TR", { maximumFractionDigits: 1 })} MB`;
  return `${(n / 1024).toLocaleString("tr-TR", { maximumFractionDigits: 1 })} KB`;
}
const sayi = (n) => (n == null ? "—" : Number(n).toLocaleString("tr-TR"));

const SINIRLAR = [
  ["okuma_gun", "Günlük okunan satır", false], ["yazma_gun", "Günlük yazılan satır", false],
  ["depo_toplam_bayt", "Toplam depolama (hesap)", true], ["vt_bayt", "Tek veritabanı boyutu", true],
];

function cubuk(baslik, deger, sinir, yaz) {
  const oran = deger == null || !sinir ? null : Math.min(100, (deger / sinir) * 100);
  const ic = el("div", `kt-cubuk-ic kt-${oran == null ? "yok" : oran >= 90 ? "kirmizi" : oran >= 70 ? "sari" : "yesil"}`);
  ic.style.width = `${oran ?? 0}%`;
  const kap = el("div", "kt-cubuk"); kap.append(ic);
  const ust = el("div", "kt-ust");
  ust.append(el("strong", null, baslik), el("span", null, `${deger == null ? "ölçülemedi" : yaz(deger)} / ${yaz(sinir)}${oran != null ? ` · %${oran.toFixed(oran < 10 ? 2 : 0)}` : ""}`));
  const s = el("div", "kt-satir"); s.append(ust, kap); return s;
}

export function d1KotaKutusu({ supabase }) {
  const kok = el("section", "kt-kutu");
  const govde = el("div", "kt-govde");
  const yenile = el("button", "sd-btn", "⟳ D1'i sına ve yenile"); yenile.type = "button";
  const secim = el("div", "sd-eylemler"); secim.setAttribute("role", "group"); secim.setAttribute("aria-label", "Veritabanı seç");
  let secili = D1_LISTESI[0], okundu = false, sira = 0;
  const secBtn = D1_LISTESI.map((d) => {
    const b = el("button", "sd-btn", d.ad); b.type = "button";
    b.addEventListener("click", () => { secili = d; ciz(); });
    return [d, b];
  });
  secim.append(...secBtn.map(([, b]) => b));
  const eylem = el("div", "sd-eylemler"); eylem.append(yenile);
  kok.append(el("h3", "sd-bolum-baslik", "Cloudflare D1"), secim, eylem, govde);

  async function istek(worker, yol, govdeNesnesi) {
    const jeton = (await supabase.auth.getSession()).data?.session?.access_token || "";
    const r = await fetch(`${workerUrl(worker)}${yol}`, { method: govdeNesnesi ? "POST" : "GET", cache: "no-store", headers: { Authorization: `Bearer ${jeton}`, ...(govdeNesnesi ? { "Content-Type": "application/json" } : {}) }, ...(govdeNesnesi ? { body: JSON.stringify(govdeNesnesi) } : {}) });
    const j = await r.json().catch(() => null);
    if (!r.ok) throw new Error(j?.message || j?.error || `HTTP ${r.status}`);
    return j;
  }

  async function ciz() {
    const bu = ++sira, vt = secili;
    for (const [d, b] of secBtn) { b.setAttribute("aria-pressed", String(d === vt)); b.textContent = d === vt ? `✓ ${d.ad}` : d.ad; }
    yenile.disabled = true; govde.replaceChildren(el("p", "muted", `${vt.ad} sınanıyor…`));
    // Sınırlar hesap genelidir ve tek yerde (izleme veritabanında) saklanır.
    const [d, k, s] = await Promise.allSettled([
      istek(vt.worker, `/d1-durum${vt.sorgu ? `?${vt.sorgu}` : ""}`), istek("sistem-yedek-worker", "/d1-kota"),
      vt.id === "izleme" ? Promise.resolve(null) : istek(D1_LISTESI[0].worker, "/d1-durum"),
    ]);
    if (bu !== sira) return;                       // bu arada başka veritabanı seçildi
    yenile.disabled = false;
    if (d.status === "rejected") {
      govde.replaceChildren(el("p", "auth-message error", `❌ ${vt.ad} veritabanına ulaşılamadı: ${d.reason.message}`),
        el("p", "muted", `${vt.worker} yayında mı ve ${vt.baglanti} (D1) bağlantısı ekli mi, kontrol et.`));
      return;
    }
    okundu = true;
    const v = d.value, ana = vt.id === "izleme" ? v : s.value || null, parcalar = [];
    if (!v?.saglik?.okuma || !v.saglik.yazma) {      // eski Worker sürümü ya da beklenmeyen yanıt
      govde.replaceChildren(el("p", "auth-message error", `❌ ${vt.worker} beklenen yanıtı vermedi. Worker'ın güncel kodunu yayımla.`));
      return;
    }
    const saglam = v.saglik.okuma.ok && v.saglik.yazma.ok;
    parcalar.push(el("p", `auth-message ${saglam ? "success" : "error"}`, saglam
      ? `✅ D1 çalışıyor · yazma ${v.saglik.yazma.ms} ms · okuma ${v.saglik.okuma.ms} ms`
      : `❌ D1 sorunlu · ${["yazma", "okuma"].filter((x) => !v.saglik[x].ok).map((x) => `${x}: ${v.saglik[x].hata}`).join(" · ")}`));

    const kota = k.status === "fulfilled" ? k.value : null;
    const vtler = kota?.veritabanlari || [];
    const olculdu = !!kota && !kota.yapilandirilmadi;
    const bunun = olculdu && v.vt_id ? vtler.find((x) => x.id === v.vt_id) || { okuma: 0, yazma: 0 } : null;
    const topla = (a) => (olculdu ? vtler.reduce((t, x) => t + (x[a] || 0), 0) : null);
    const sinir = ana?.sinirlar;
    if (sinir) {
      parcalar.push(cubuk(`Bu veritabanının boyutu`, v.boyut_bayt, sinir.vt_bayt, boyutYaz));
      if (bunun) parcalar.push(cubuk("Bu veritabanı: bugün okunan satır (UTC)", bunun.okuma, sinir.okuma_gun, sayi), cubuk("Bu veritabanı: bugün yazılan satır (UTC)", bunun.yazma, sinir.yazma_gun, sayi));
      parcalar.push(el("h4", null, "Hesap toplamı (tüm D1'ler aynı kotayı paylaşır)"),
        cubuk("Bugün okunan satır (UTC)", topla("okuma"), sinir.okuma_gun, sayi),
        cubuk("Bugün yazılan satır (UTC)", topla("yazma"), sinir.yazma_gun, sayi),
        cubuk("Toplam depolama", olculdu && vtler.length ? topla("boyut") : null, sinir.depo_toplam_bayt, boyutYaz));
    } else parcalar.push(el("p", "muted", `Boyut: ${boyutYaz(v.boyut_bayt)} · Sınırlar okunamadı (izleme-okuma-yonetim-worker yanıt vermiyor).`));
    if (!olculdu) parcalar.push(el("p", "muted", `Günlük okuma/yazma ölçülemiyor: ${k.status === "rejected" ? k.reason.message : "sistem-yedek-worker'da CF_ACCOUNT_ID ve CF_API_TOKEN (Account Analytics: Read) tanımlı değil."}`));
    else {
      parcalar.push(el("p", "muted", `Kaynak: Cloudflare Analytics (${kota.gun}, birkaç dakika gecikmeli). Sayaçlar Türkiye saatiyle 03:00'te sıfırlanır.`));
      if (!v.vt_id) parcalar.push(el("p", "muted", `Yalnız bu veritabanının günlük okuma/yazmasını görmek için: Cloudflare › Storage & Databases › D1 › ilgili veritabanı › "Database ID" değerini kopyala; sonra Workers › ${vt.worker} › Settings › Variables and Secrets'a ${vt.id === "notlar" ? "D1_KIMLIK_NOTLAR" : "D1_KIMLIK"} adıyla (Text) ekle.`));
    }

    const tablo = el("details", "kt-satir");
    tablo.append(el("summary", null, `Tablolar (${v.tablolar.length}) · ${boyutYaz(v.boyut_bayt)}`));
    const liste = el("ul");
    for (const t of v.tablolar) liste.append(el("li", null, `${t.ad}: ${sayi(t.satir)} satır`));
    tablo.append(liste); parcalar.push(tablo);
    if (ana) parcalar.push(sinirFormu(ana));
    if (vt.sorgu) parcalar.push(yedekKutusu(vt), d1TasimaKutusu(vt));
    if (vt.id === "icerik") parcalar.push(eskiKopyaKutusu());
    govde.replaceChildren(...parcalar);
  }

  function yedekKutusu(vt) {
    const kutu = el("div", "kt-satir"), durum = el("p", "muted"); durum.setAttribute("role", "status");
    const indir = el("button", "sd-btn", "⬇ Yedeğini indir (JSON)"); indir.type = "button";
    const dosya = el("input"); dosya.type = "file"; dosya.accept = ".json,application/json"; dosya.setAttribute("aria-label", "Geri yüklenecek D1 yedeği (JSON)");
    indir.addEventListener("click", async () => {
      if (!window.confirm(`${vt.ad}: tüm üyelerin kayıtları (şifreli alanlar şifreli hâliyle) indirilsin mi?`)) return;
      try {
        const [json] = await (await import("../sistem-yedek/d1-yedek.js")).veriYedekDosyalari(vt.id);
        const u = URL.createObjectURL(new Blob([json.icerik], { type: "application/json" })), a = el("a");
        a.href = u; a.download = `d1-${vt.id}-${new Date().toISOString().slice(0, 10)}.json`; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000);
        durum.textContent = "Yedek indirildi.";
      } catch (h) { durum.textContent = `İndirilemedi: ${h.message}`; }
    });
    dosya.addEventListener("change", async () => {
      const f = dosya.files?.[0]; dosya.value = "";
      if (!f || !window.confirm(`${f.name}: yalnızca eksik kayıtlar eklenecek, var olanlar değişmeyecek. Devam edilsin mi?`)) return;
      try {
        const sayilar = await (await import("../sistem-yedek/d1-yedek.js")).veriGeriYukle(await f.text());
        durum.textContent = Object.entries(sayilar).map(([t, s]) => `${t}: ${s.eklenen} eklendi, ${s.atlanan} atlandı`).join(" · ");
      } catch (h) { durum.textContent = `Geri yüklenemedi: ${h.message}`; }
    });
    kutu.append(el("strong", null, "Yedek ve geri yükleme"), indir, el("label", "muted", "Geri yükle (yalnızca eksikler eklenir):"), dosya, durum);
    return kutu;
  }

  function sinirFormu(v) {
    const form = el("form", "kt-satir kt-manuel");
    form.append(el("strong", null, "Sınırlar"), el("p", "muted", "Varsayılan: Cloudflare ücretsiz planı. Depolama için \"1 GB 400 MB\" gibi yazabilirsin. Boş bırakırsan varsayılana döner."));
    const girdiler = {};
    for (const [anahtar, ad, boyutMu] of SINIRLAR) {
      const l = el("label", "form-field", ad), g = el("input", "sd-girdi"); g.type = "text"; g.autocomplete = "off";
      const yaz = boyutMu ? boyutYaz : sayi;
      g.value = yaz(v.sinirlar[anahtar]); g.placeholder = `varsayılan: ${yaz(v.varsayilan[anahtar])}`;
      g.dataset.ilk = g.value; girdiler[anahtar] = [g, boyutMu, ad]; l.append(g); form.append(l);
    }
    const durum = el("p", "muted"); durum.setAttribute("role", "status");
    const kaydet = el("button", "sd-btn", "💾 Sınırları kaydet");
    form.append(kaydet, durum);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const degisen = {};
      for (const [anahtar, [g, boyutMu, ad]] of Object.entries(girdiler)) {
        if (g.value === g.dataset.ilk) continue;
        if (!g.value.trim()) { degisen[anahtar] = null; continue; }
        const n = boyutMu ? boyutCoz(g.value) : adetCoz(g.value);
        if (n == null) { durum.textContent = `"${ad}" anlaşılamadı. Örnek: ${boyutMu ? "1 GB 400 MB" : "5 milyon ya da 100.000"}`; g.focus(); return; }
        degisen[anahtar] = n;
      }
      if (!Object.keys(degisen).length) { durum.textContent = "Değişiklik yok."; return; }
      kaydet.disabled = true; durum.textContent = "Kaydediliyor…";
      try { await istek("izleme-okuma-yonetim-worker", "/d1-limit", degisen); await ciz(); }
      catch (h) { durum.textContent = `Kaydedilemedi: ${h.message}`; kaydet.disabled = false; }
    });
    return form;
  }

  yenile.addEventListener("click", () => ciz());
  return { kok, ac: () => { if (!okundu) ciz(); } };
}
