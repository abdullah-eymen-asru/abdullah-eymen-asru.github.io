/**
 * assets/js/sistem-durumu/worker-bolumu.js — Sistem Durumu › "Cloudflare Worker'lar" (ızgara kartlar)
 * Liste, adresler ve sağlık uçları MERKEZİ envanterden (assets/js/core/worker-envanteri.js) gelir; veritabanındaki worker_anahtarlari yalnızca aç/kapa + günlük sınırdır.
 * Her kart: durum rozeti, mikro rozetler (ölçüm · ort. ms · en yavaş ms · bugünkü istek), tekil "↻ Sına" düğmesi ve açılır çözüm rehberi.
 * Kapalı (acik=false) bir Worker'a İSTEK GİTMEZ (0 istek). Üstte canlı arama, durum filtresi (Tümü/Sağlıklı/Hatalı), Türkçe A→Z sıralama.
 * CSP: inline stil/olay yok, innerHTML yok.
 */
import { sinanabilirWorkerlar, workerUrl } from "../core/worker-envanteri.js";
import { workerSina } from "./sinama-motoru.js";
import { rehberAkordeon } from "./rehber-akordeon.js";
import { izgaraKutusu, elOlustur as el } from "./kart-izgara.js";
import { gecmisEkle, olcumRozetleri } from "./sinama-gecmisi.js";

export function workerBolumu({ supabase, workerJson, yonetici }) {
  let dbSatirlari = new Map(), kullanim = null, dbZaman = 0, kullanimZaman = 0;   // 20 sn önbellek: "Worker'ları sına" N kart için N okuma yapmaz
  const sutunlar = async () => {
    let { data, error } = await supabase.from("worker_anahtarlari").select("ad, etiket, acik, tur, gunluk_limit");
    if (error) ({ data } = await supabase.from("worker_anahtarlari").select("ad, etiket, acik, tur"));
    dbSatirlari = new Map((data || []).map((x) => [x.ad, x])); dbZaman = Date.now();
  };
  const kullanimOku = async () => { kullanim = await workerJson("/worker-limit/kullanim").then((k) => k?.kullanim || null).catch(() => null); kullanimZaman = Date.now(); };

  const sinaTek = async (w) => {
    const db = dbSatirlari.get(w.ad) || {};
    const bugun = kullanim ? (kullanim[w.ad] || 0) : null, limit = db.gunluk_limit || null;
    const rehber = (kod) => rehberAkordeon(`worker:${kod}`, { ad: w.ad, klasor: w.klasor });
    if (db.acik === false) return { seviye: "uyari", grup: "sorunlu", durumMetni: "Kapalı", metin: "panelden KAPATILMIŞ — sınanmadı, istemciden 0 istek gider.", rozetler: olcumRozetleri(`worker:${w.ad}`, { bugun, limit }), rehber: rehber("kapali") };
    if (limit && bugun != null && bugun >= limit) return { seviye: "uyari", grup: "sorunlu", durumMetni: "Sınır doldu", metin: `günlük sınır doldu (${bugun.toLocaleString("tr-TR")} / ${limit.toLocaleString("tr-TR")}); workers.dev adresi bilerek kesilmiş olabilir (UTC 00:00'da ya da sınır yükselince açılır).`, rozetler: olcumRozetleri(`worker:${w.ad}`, { bugun, limit }), rehber: rehber("http_429") };
    const jeton = (await supabase.auth.getSession()).data?.session?.access_token || "";
    const s = await workerSina(w, { jeton, yonetici: true });
    gecmisEkle(`worker:${w.ad}`, s.seviye !== "hata", s.ms);
    return { seviye: s.seviye, grup: s.seviye === "ok" ? "saglikli" : "sorunlu", durumMetni: s.seviye === "ok" ? "Yanıt veriyor" : s.seviye === "uyari" ? "Uyarı" : "Hatalı", metin: s.metin, rozetler: olcumRozetleri(`worker:${w.ad}`, { bugun, limit }), rehber: rehber(s.kod === "ok" ? "varsayilan" : s.kod) };
  };

  const ogeler = sinanabilirWorkerlar().map((w) => ({
    kimlik: w.ad, baslik: w.etiket, altBaslik: `${w.ad} · ${workerUrl(w).replace(/^https:\/\//, "")}`, seviye: "bekliyor", grup: "sorunlu", durumMetni: "Sınanmadı", metin: "Henüz sınanmadı.",
    aranan: `${w.ad} ${w.klasor}`, rehber: rehberAkordeon("worker:varsayilan", { ad: w.ad, klasor: w.klasor }),
    dugme: { metin: "↻ Sına", calistir: async () => { if (!yonetici) return { seviye: "uyari", metin: "Bu sınama yalnızca Admin ve Site Sahibi içindir." }; if (Date.now() - dbZaman > 20000) await sutunlar().catch(() => {}); if (Date.now() - kullanimZaman > 20000) await kullanimOku(); return sinaTek(w); } },
  }));

  const hepsi = el("button", { type: "button", class: "sd-btn", text: "Worker'ları sına" });
  const izgara = izgaraKutusu({
    id: "sd-worker-kutu", baslik: "Cloudflare Worker'lar",
    aciklama: "Sınama her Worker için 1 istek harcar (günlük 100.000 kotanın binde biri). Yalnızca ihtiyaç olunca çalıştır. Bugünkü kullanım Cloudflare Analytics'ten gelir (1–3 dk gecikmeli). Sınama sırayla /saglik → /health → kök uçlarını dener ve takıldığı aşamayı (CSP / DNS / CORS / HTTP kodu / zaman aşımı) yazar.",
    durumlar: [{ kimlik: "tumu", etiket: "Tümü" }, { kimlik: "saglikli", etiket: "Sağlıklı" }, { kimlik: "sorunlu", etiket: "Hatalı" }],
    aramaYer: "Worker adı ara...", ogeler, ustEylem: el("div", { class: "sd-eylemler" }, hepsi),
  });
  hepsi.addEventListener("click", async () => {
    if (!yonetici) return;
    hepsi.disabled = true; hepsi.textContent = "Sınanıyor…";
    try { await sutunlar().catch(() => {}); await kullanimOku(); await izgara.hepsiniCalistir({ ilerleme: (biten, toplam, kalan) => { hepsi.textContent = `Sınanıyor… ${biten}/${toplam}${kalan.length && kalan.length <= 2 ? ` · bekleniyor: ${kalan.join(", ")} (uyuyan sunucu 60 sn sürebilir)` : ""}`; } }); }
    finally { hepsi.disabled = false; hepsi.textContent = "Worker'ları sına"; }
  });
  return izgara.kok;
}
