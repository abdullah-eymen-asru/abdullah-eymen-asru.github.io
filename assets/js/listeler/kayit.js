/*
 * Liste kaydının kendi sayfası: /kayit/<izleme|okuma>/<no>/
 * Derlemede üretilen sayfada içerik zaten HTML'dir (arama motorları görür); bu modül güncel veriyi D1'den alıp tazeler.
 * Henüz derlenmemiş yeni kayıtlar 404 sayfası üzerinden aynı modülle gösterilir. innerHTML yok.
 */
import { bicimle } from "../core/metin-bicimi.js";

const YOL = location.pathname.match(/\/kayit\/(izleme|okuma)\/(\d+)\/?$/);
const AD = { izleme: "İzlediklerim", okuma: "Okuduklarım" };
const el = (t, c, m) => { const e = document.createElement(t); if (c) e.className = c; if (m != null) e.textContent = m; return e; };
const tarih = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v.split("-").reverse().join(".") : v);
const HARIC = new Set(["id", "title", "url", "state", "_not"]);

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

async function kur() {
  if (!YOL) return;
  const [, konu, no] = YOL;
  let kok = document.getElementById("kayit-kok");
  if (!kok) {   // 404 sayfası: iskeleti kur
    const ana = document.querySelector("main") || document.body;
    kok = el("article", "kayit-sayfa"); kok.id = "kayit-kok"; kok.append(el("p", "muted", "Yükleniyor…"));
    const y = el("div", "comments-section"); y.id = "yorumlar-kok"; y.dataset.anahtar = `/kayit/${konu}/${no}/`;
    for (const h of ["/assets/css/listeler-kayit.css", "/assets/css/yorumlar.css"]) { const l = el("link"); l.rel = "stylesheet"; l.href = h; document.head.append(l); }
    ana.replaceChildren(kok, y);
  }
  const api = document.querySelector('meta[name="aea-liste-api"]')?.content;
  try {
    const r = await fetch(`${api}?project=${konu}`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const veri = await r.json();
    const k = veri.items.find((x) => String(x.id) === no);
    if (!k) {
      const m = el("meta"); m.name = "robots"; m.content = "noindex"; document.head.append(m);
      kok.replaceChildren(el("h1", null, "Kayıt bulunamadı"), el("p", null, "Bu kayıt silinmiş ya da hiç var olmamış."));
      document.getElementById("yorumlar-kok")?.remove();
      return;
    }
    govdeKur(kok, konu, k, veri.fieldOrder);
    document.title = `${k.title} · ${AD[konu]}`;
  } catch {
    if (!kok.querySelector("h1")) kok.replaceChildren(el("p", "muted", "Kayıt şu anda yüklenemedi. Sayfayı yenilemeyi dene."));
  }
  await import("../yorumlar/yorumlar.js");
}
kur();
