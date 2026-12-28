/* Panel › Otomatik Bakım: haftalık bakım işinin sonucunu gösterir (assets/data/bakim-durumu.json).
   İşi GitHub Actions çalıştırır: .github/workflows/otomatik-bakim.yml · kurallar: scripts/bakim/guncelle.mjs */
const DEPO = "https://github.com/abdullah-eymen-asru/abdullah-eymen-asru.github.io";
const kok = document.getElementById("bakim-kok");

const el = (etiket, ozellikler = {}, ...cocuklar) => {
  const n = Object.assign(document.createElement(etiket), ozellikler);
  n.append(...cocuklar.filter((c) => c !== null && c !== undefined));
  return n;
};
const baglanti = (metin, yol) => el("a", { className: "bk-baglanti", href: `${DEPO}${yol}`, target: "_blank", rel: "noopener noreferrer", textContent: metin });
const liste = (...ogeler) => el("ul", {}, ...ogeler.map((o) => el("li", { textContent: o })));

async function ciz() {
  if (!kok) return;
  let d;
  try {
    const r = await fetch("/assets/data/bakim-durumu.json", { cache: "no-store" });
    if (!r.ok) throw new Error(String(r.status));
    d = await r.json();
  } catch {
    kok.replaceChildren(el("p", { className: "muted", textContent: "Bakım durumu okunamadı. Sayfayı yenileyip tekrar dene." }));
    return;
  }
  const gun = d.denetim ? Math.floor((Date.now() - Date.parse(d.denetim)) / 86400000) : null;
  const iyi = d.saglik === "iyi" && gun !== null && gun <= 10;
  const ozet = gun === null ? "Henüz hiç çalışmadı. Aşağıdaki “Şimdi çalıştır” bağlantısından ilk denetimi başlat."
    : d.saglik !== "iyi" ? "Dikkat: en az bir kütüphane yüklenemiyor. Ayrıntı tabloda."
    : gun > 10 ? `Bakım ${gun} gündür çalışmamış. GitHub'da iş akışının açık olduğunu kontrol et.`
    : "Her şey yolunda.";

  const satirlar = (d.kutuphaneler || []).map((k) => el("tr", {},
    el("td", { textContent: k.ad }),
    el("td", { textContent: k.surum || "–" }),
    el("td", { textContent: k.en_yeni ? `${k.en_yeni}${k.ana_surum_bekliyor ? " (büyük sürüm: elle)" : ""}` : "–" }),
    el("td", { textContent: k.sonuc || "–" })));

  kok.replaceChildren(
    el("p", { className: `bk-ozet ${iyi ? "bk-iyi" : "bk-uyari"}`, textContent: ozet }),
    el("p", { className: "muted", textContent: d.denetim ? `Son denetim: ${new Date(d.denetim).toLocaleString("tr-TR")}` : "" }),
    el("div", { className: "bk-dugmeler" },
      baglanti("▶ Şimdi çalıştır / geri al", "/actions/workflows/otomatik-bakim.yml"),
      baglanti("Bekleyen öneriler (Pull request)", "/pulls"),
      baglanti("Yayın durumu", "/actions/workflows/github-pages-deploy.yml")),
    satirlar.length ? el("div", { className: "bk-tablo" }, el("table", {},
      el("thead", {}, el("tr", {}, ...["Bileşen", "Kullanılan", "En yeni", "Son sonuç"].map((t) => el("th", { textContent: t })))),
      el("tbody", {}, ...satirlar))) : null,
    d.zotero_son_surum ? el("p", { textContent: `Zotero'nun yayımlanan son sürümü: ${d.zotero_son_surum}. (Yalnızca bilgi; Zotero özellikleri siteye kendiliğinden eklenmez.)` }) : null,
    el("h2", { textContent: "Kendiliğinden yapılanlar" }),
    liste("Her pazartesi, yukarıdaki kütüphanelerin hata düzeltme ve küçük sürümleri denetlenir (en az 14 gündür yayında olanlar).",
      "Her yeni sürüm gerçek bir tarayıcıda denenir; geçemezse uygulanmaz.",
      "Site derlenemezse hiçbir şey yayınlanmaz.",
      "Bir kütüphane yüklenemez olursa iş başarısız görünür ve GitHub sana e-posta gönderir."),
    el("h2", { textContent: "Kendiliğinden YAPILAMAYANLAR" }),
    liste("Büyük (ana) sürüm geçişleri: kodun da değişmesi gerekebilir.",
      "Supabase şeması (SQL) ve Cloudflare Worker yayımlama.",
      "Supabase istemci dosyası (assets/js/vendor/supabase.js).",
      "Yeni özellik eklemek, Zotero'ya yeni gelen özellikleri taklit etmek.",
      "GitHub, Cloudflare ya da Supabase'in kendi kurallarını değiştirmesi; süresi dolan anahtar ve token'lar.",
      "Sitenin tüm işlevlerinin sınanması: denemeler yalnızca güncellenen kütüphaneyi kapsar."),
    el("p", { className: "muted", textContent: "Geri almak için “Şimdi çalıştır” sayfasında Run workflow → “Son güncellemeyi geri al” kutusunu işaretle. Tamamen durdurmak için aynı sayfada ··· → Disable workflow. (Bu bağlantılar GitHub deposunda yetkisi olan hesapla çalışır.)" }));
}
ciz();
