/**
 * assets/js/sistem-durumu/render-bolumu.js — Sistem Durumu › "Render.com — benim servislerim" (3 kutucuk: Cobalt · yt-dlp · LibreOffice)
 * Her kutucuğun kendi "↻ Sına" düğmesi ve açılır çözüm rehberi vardır. Üstteki "Render servislerimi sına" üçünü birlikte çalıştırır.
 * Sınama motoru (sinama-motoru.js › renderSina): (varsa <meta name="render-…-url"> ile) önce tarayıcıdan doğrudan /saglik → /health → /healthz → / dener (CSP connect-src *.onrender.com izinli),
 * olmazsa ilgili Cloudflare Worker (medya-indirici-worker, belge-donusturucu-worker) üzerinden sağlık kontrolünü yaptırır; Worker da aynı uçları sırayla dener ve her denemenin kodunu bildirir.
 * Ücretsiz Render servisi uykudaysa yeterli zaman aşımı (110 sn) tanınır ve uyku "uykudan uyanmış" diye teşhis edilir. Yalnızca düğmeyle çalışır (uyandırır, ücretsiz saat harcar).
 * Kota: medya-indirici Worker'ı Cobalt+yt-dlp için TEK istekle sınanır (15 sn önbellek). CSP: inline stil/olay yok, innerHTML yok.
 */
import { RENDER_SERVISLERI, workerBul, workerUrl } from "../core/worker-envanteri.js";
import { renderSina, tekDeneme } from "./sinama-motoru.js";
import { rehberAkordeon } from "./rehber-akordeon.js";
import { izgaraKutusu, elOlustur as el } from "./kart-izgara.js";
import { gecmisEkle, olcumRozetleri } from "./sinama-gecmisi.js";

export function renderBolumu({ supabase, rol, yonetici }) {
  const onbellek = new Map();                                   // workerAd → { t, sozu }
  const proxy = (workerAd, jeton) => {
    const o = onbellek.get(workerAd);
    if (o && Date.now() - o.t < 15000) return o.sozu;
    const sozu = tekDeneme(`${workerUrl(workerBul(workerAd))}/saglik`, { ms: 110000, baslik: jeton ? { Authorization: `Bearer ${jeton}` } : {} });
    onbellek.set(workerAd, { t: Date.now(), sozu }); return sozu;
  };
  const ayrinti = (s) => {
    if (!s.denemeler?.length) return null;
    return el("ul", { class: "sd-secret-liste" }, ...s.denemeler.map((d) => el("li", {}, el("code", { text: d.yol }), " ", el("span", { class: `sd-mikro ${d.durum >= 200 && d.durum < 300 ? "" : "sd-mikro-uyari"}`, text: d.durum ? `HTTP ${d.durum}` : ({ zaman_asimi: "zaman aşımı", csp: "CSP engeli", ag: "ağ/CORS" }[d.hata] || d.hata || "yanıt yok") }), d.ms ? ` ${d.ms} ms` : "")));
  };
  const rehber = (r, s) => rehberAkordeon("render_servis", { etiket: r.etiket, workerAd: r.workerAd, secretlar: r.secretlar, kod: s?.kod });

  const ogeler = RENDER_SERVISLERI.map((r) => ({
    kimlik: r.id, baslik: r.etiket, altBaslik: `Worker: ${r.workerAd} · ${r.secretlar.join(" / ")}`, seviye: "bekliyor", grup: "sorunlu", durumMetni: "Sınanmadı", metin: "Henüz sınanmadı. Uykudaki ücretsiz servis ilk istekte 30–60 sn'de uyanır.",
    rehber: rehber(r), aranan: `${r.id} render ${r.workerAd}`,
    dugme: { metin: "↻ Sına", calistir: async () => {
      if (!yonetici) return { seviye: "uyari", metin: "Bu sınama yalnızca Admin ve Site Sahibi içindir." };
      if (r.sahipOnly && rol !== "owner") return { seviye: "yok", grup: "sorunlu", metin: "Cobalt/yt-dlp ayrıntısı yalnızca Site Sahibi'ne gösterilir.", rehber: rehber(r) };
      const jeton = (await supabase.auth.getSession()).data?.session?.access_token || "";
      const s = await renderSina(r, { jeton, yonetici: true, ortak: { proxyYaniti: await proxy(r.workerAd, jeton) } });
      if (s.kod !== "yapilandirilmadi") gecmisEkle(`render:${r.id}`, s.seviye !== "hata", s.ms || 0);
      return { seviye: s.seviye, grup: s.seviye === "ok" ? "saglikli" : "sorunlu", durumMetni: { ok: "Yanıt veriyor", uyari: "Uyarı", hata: "Ulaşılamadı" }[s.seviye], metin: s.metin, rozetler: olcumRozetleri(`render:${r.id}`), ek: ayrinti(s), rehber: rehber(r, s) };
    } },
  }));

  const hepsi = el("button", { type: "button", class: "sd-btn", text: "Render servislerimi sına" });
  const ozet = el("p", { class: "muted", role: "status" });
  const izgara = izgaraKutusu({
    id: "sd-render-kart", baslik: "Render.com — benim servislerim",
    aciklama: "Render platformunun genel durumu yukarıdaki kartta kendiliğinden izlenir. Aşağıdaki sınama KENDİ servislerini (Cobalt, yt-dlp, LibreOffice) gerçekten çağırır; ücretsiz Render servisi uykudaysa uyandırır (30–60 sn) ve aylık 750 ücretsiz saatten harcar — bu yüzden otomatik değil, yalnızca düğmeyle çalışır. Uykudan uyanma kesinti sayılmaz.",
    durumlar: [{ kimlik: "tumu", etiket: "Tümü" }, { kimlik: "saglikli", etiket: "Sağlıklı" }, { kimlik: "sorunlu", etiket: "Sorunlu" }],
    aramaYer: "Servis ara...", ogeler, ustEylem: el("div", { class: "sd-eylemler" }, hepsi), altNot: ozet,
  });
  hepsi.addEventListener("click", async () => {
    if (!yonetici) { ozet.textContent = "Bu sınama yalnızca Admin ve Site Sahibi içindir."; return; }
    hepsi.disabled = true; hepsi.textContent = "Sınanıyor… (60 sn'ye kadar sürebilir)"; ozet.textContent = "Servisler uyandırılıyor…";
    try { await izgara.hepsiniCalistir(); ozet.textContent = `Kontrol: ${new Date().toLocaleString("tr-TR")}`; }
    finally { hepsi.disabled = false; hepsi.textContent = "Render servislerimi sına"; }
  });
  return izgara.kok;
}
