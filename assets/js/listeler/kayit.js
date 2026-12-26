/*
 * Liste kaydının kendi sayfası: /icerik/<izlediklerim|okuduklarim>/<kayit-adi>/
 * Eski biçim (/kayit/<izleme|okuma>/<no>/) ve adı değişmiş kayıtların eski adresleri güncel adrese yönlendirilir.
 * Derlemede üretilen sayfada içerik zaten HTML'dir (arama motorları görür); bu modül güncel veriyi D1'den alıp tazeler.
 * Henüz derlenmemiş yeni kayıtlar 404 sayfası üzerinden aynı modülle gösterilir. innerHTML yok.
 */
import { bicimle } from "../core/metin-bicimi.js";

const NO_YOLU = location.pathname.match(/\/kayit\/(izleme|okuma)\/(\d+)\/?$/);
const AD_YOLU = location.pathname.match(/\/icerik\/(izlediklerim|okuduklarim)\/([a-z0-9-]+)\/?$/);
const AD = { izleme: "İzlediklerim", okuma: "Okuduklarım" };
const el = (t, c, m) => { const e = document.createElement(t); if (c) e.className = c; if (m != null) e.textContent = m; return e; };
const tarih = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v.split("-").reverse().join(".") : v);
const HARIC = new Set(["id", "title", "url", "state", "_not", "_adres"]);

function govdeKur(kok, konu, k, sira) {
  const geri = el("a", "kayit-geri", `← ${AD[konu]}`); geri.href = `/icerik/${konu === "izleme" ? "izlediklerim" : "okuduklarim"}.html`;
  const bilgi = el("dl", "kayit-bilgi");
  for (const ad of sira) {
    if (HARIC.has(ad)) continue;
    const bos = k[ad] === undefined || k[ad] === null || String(k[ad]).trim() === "";   // boş sütun da görünür
    const d = el("div"); d.append(el("dt", null, ad), el("dd", bos ? "bos-deger" : null, bos ? "—" : tarih(String(k[ad])))); bilgi.append(d);
  }
  const not = el("div", "kayit-aciklama");
  if (k._not) not.append(bicimle(k._not)); else not.append(el("p", "muted", "Bu kayıt için henüz bir açıklama yazılmadı."));
  const paylas = el("button", "kayit-paylas", "🔗 Bağlantıyı kopyala"); paylas.type = "button";
  paylas.addEventListener("click", async () => {
    try {
      if (navigator.share) await navigator.share({ title: k.title, url: location.href });
      else { await navigator.clipboard.writeText(location.href); paylas.textContent = "✔ Kopyalandı"; }
    } catch { /* kullanıcı vazgeçti */ }
  });
  kok.replaceChildren(geri, el("h1", null, k.title), bilgi, not, paylas);
}

function iskeletKur() {   // 404 sayfası (henüz derlenmemiş adres): iskeleti kur
  const ana = document.querySelector("main") || document.body;
  const kok = el("article", "kayit-sayfa"); kok.id = "kayit-kok"; kok.append(el("p", "muted", "Yükleniyor…"));
  for (const h of ["/assets/css/listeler-kayit.css", "/assets/css/yorumlar.css"]) { const l = el("link"); l.rel = "stylesheet"; l.href = h; document.head.append(l); }
  ana.replaceChildren(kok);
  return kok;
}
function yorumAlani(kok, konu, no) {
  if (document.getElementById("yorumlar-kok")) return;
  const y = el("div", "comments-section"); y.id = "yorumlar-kok"; y.dataset.anahtar = `/kayit/${konu}/${no}/`;
  kok.after(y);
}

async function kur() {
  let kok = document.getElementById("kayit-kok");
  const konu = kok?.dataset.konu || NO_YOLU?.[1] || (AD_YOLU && (AD_YOLU[1] === "izlediklerim" ? "izleme" : "okuma"));
  if (!konu) return;
  let no = kok?.dataset.no || NO_YOLU?.[2] || null;
  kok ||= iskeletKur();
  const api = document.querySelector('meta[name="aea-liste-api"]')?.content;
  try {
    const r = await fetch(`${api}?project=${konu}`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const veri = await r.json();
    let k = no && veri.items.find((x) => String(x.id) === String(no));
    if (!k && !no && AD_YOLU) {
      const eskiNo = veri.eskiAdresler?.[AD_YOLU[2]];
      k = veri.items.find((x) => x._adres?.endsWith(`/${AD_YOLU[2]}/`)) || veri.items.find((x) => x.id === eskiNo);
    }
    if (!k) {
      const m = el("meta"); m.name = "robots"; m.content = "noindex"; document.head.append(m);
      kok.replaceChildren(el("h1", null, "Kayıt bulunamadı"), el("p", null, "Bu kayıt silinmiş ya da hiç var olmamış."));
      document.getElementById("yorumlar-kok")?.remove();
      return;
    }
    // Ad değişmişse ya da eski biçimli adresle gelindiyse güncel adrese geç (yalnızca beklenen biçimdeki yol kabul edilir).
    const hedef = /^\/icerik\/(izlediklerim|okuduklarim)\/[a-z0-9-]+\/$/.test(k._adres || "") ? k._adres : null;
    if (hedef && location.pathname.replace(/\/?$/, "/") !== hedef) { location.replace(hedef + location.search + location.hash); return; }
    no = k.id;
    govdeKur(kok, konu, k, veri.fieldOrder);
    document.title = `${k.title} · ${AD[konu]}`;
  } catch {
    if (!kok.querySelector("h1")) kok.replaceChildren(el("p", "muted", "Kayıt şu anda yüklenemedi. Sayfayı yenilemeyi dene."));
    if (!no) return;
  }
  yorumAlani(kok, konu, no);
  await import("../yorumlar/yorumlar.js");
}
kur();
