/* Panel › Hukuki Metinler: metin, sürüm, yürürlük, e-posta bildirimi, sağlayıcı/ülke bilgisi ve arşiv — tek yerden (D1). */
import { showMessage } from "../core/supabase-client.js";
import { hukukiGuncel, hukukiMetin, hukukiIstek, trTarih } from "./hukuki-api.js";
import { domdanMetne, ayarUygula } from "./metin-bicim.js";

const el = (t, s, m) => { const e = document.createElement(t); if (s) e.className = s; if (m !== undefined) e.textContent = m; return e; };
const dugme = (m, f, s = "hk-btn") => { const b = el("button", s, m); b.type = "button"; b.addEventListener("click", f); return b; };
const alan = (ad, girdi) => { const l = el("label", "", ad); l.append(girdi); return l; };
const girdi = (deger = "", tip = "text") => { const i = el("input"); i.type = tip; i.value = deger; return i; };

export const VARSAYILAN = [
  { tur: "kvkk", baslik: "KVKK Aydınlatma Metni", sinif: "bilgi", duvar: 1, sayfa: "/kurumsal/kvkk-aydinlatma-metni.html" },
  { tur: "riza", baslik: "Açık Rıza Metni", sinif: "riza", duvar: 0, sayfa: "/kurumsal/acik-riza-metni.html" },
  { tur: "kosullar", baslik: "Kullanım Koşulları", sinif: "kabul", duvar: 1, sayfa: "/kurumsal/kullanim-kosullari.html" },
  { tur: "gizlilik", baslik: "Gizlilik Politikası", sinif: "bilgi", duvar: 1, sayfa: "/kurumsal/gizlilik-politikasi.html" },
  { tur: "cerez", baslik: "Çerez Politikası", sinif: "bilgi", duvar: 0, sayfa: "/kurumsal/cerez-politikasi.html" },
];
const sayfaDom = async (yol) => {
  const r = await fetch(yol, { cache: "no-store" });
  if (!r.ok) throw new Error(`Sayfa açılamadı (${r.status}).`);
  return new DOMParser().parseFromString(await r.text(), "text/html");
};
/** Yayındaki (deploy edilmiş) sayfanın gövdesi, panelde kayıtlı sağlayıcı/ülke bilgisiyle. */
export async function sayfadanAl(yol, ayar) {
  const govde = (await sayfaDom(yol)).querySelector(".project-body");
  if (!govde) throw new Error("Bu sayfada metin gövdesi bulunamadı.");
  ayarUygula(govde, ayar);
  return domdanMetne(govde);
}
const indir = (ad, blob) => { const a = el("a"); a.href = URL.createObjectURL(blob); a.download = ad; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 30000); };

export async function hukukiYonetim(kok, { sahip }) {
  if (!document.getElementById("hukuki-css")) { const l = el("link"); l.id = "hukuki-css"; l.rel = "stylesheet"; l.href = "/assets/css/hukuki.css"; document.head.append(l); }
  const bolum = el("section", "sy-kart");
  const mesaj = el("p", "auth-message"); mesaj.hidden = true;
  const liste = el("div", "tablo-kaydir"), editor = el("div"), ayarKutu = el("details"), arsivKutu = el("details");
  bolum.append(el("h2", "", "Metinler, sürümler ve arşiv"), el("p", "muted", "Sayfalar, kayıt formu, onay ekranı ve Panelim bu kaynaktan okur. Sayfa dosyasını değiştirdiysen ya da sağlayıcı bilgisini güncellediysen ilgili metni yeniden yayımla."), mesaj, liste, editor, ayarKutu, arsivKutu);
  kok.append(bolum);
  const soyle = (m, t = "success") => showMessage(mesaj, m, t);
  let g;

  const yayimla = (govde) => hukukiIstek("yayinla", govde);
  async function duzenle(b, yeniTur = false) {
    const tur = girdi(b.tur), baslik = girdi(b.baslik), sayfa = girdi(b.sayfa), surum = girdi(""), yururluk = girdi(new Date().toISOString().slice(0, 10), "date");
    tur.disabled = !yeniTur; surum.placeholder = "boş: otomatik";
    const sinif = el("select"); for (const [k, m] of [["bilgi", "Bilgilendirme (okudum)"], ["kabul", "Sözleşme (kabul)"], ["riza", "Açık rıza (isteğe bağlı)"]]) sinif.add(new Option(m, k));
    sinif.value = b.sinif;
    const duvar = girdi("", "checkbox"); duvar.checked = !!b.duvar;
    const eposta = girdi("", "checkbox");
    const metin = el("textarea", "hk-yon-editor"); metin.spellcheck = false; metin.setAttribute("aria-label", "Metin");
    const al = async () => { try { metin.value = await sayfadanAl(sayfa.value, g.ayar); soyle("Sayfadaki metin alındı; kontrol edip yayımla."); } catch (h) { soyle(h.message, "error"); } };
    const gonder = async (e) => {
      const btn = e.currentTarget;
      if (!window.confirm(`“${baslik.value}” yeni sürüm olarak yayımlansın mı?${duvar.checked ? " Üyeler girişte yeniden onay verecek." : ""}`)) return;
      btn.disabled = true;
      try {
        const s = await yayimla({ tur: tur.value.trim(), baslik: baslik.value, sinif: sinif.value, duvar: duvar.checked, sayfa: sayfa.value.trim(), surum: surum.value.trim() || undefined, yururluk: yururluk.value, metin: metin.value, eposta: eposta.checked });
        soyle(s.degismedi ? `Metin değişmemiş; ${s.surum} yürürlükte kaldı.` : `${s.surum} yayımlandı.${s.arsivlendi ? " R2 arşivine yazıldı." : ""}${s.kuyruk ? ` ${s.kuyruk} üyeye bildirim sıraya alındı.` : ""}`);
        editor.replaceChildren(); await ciz();
      } catch (h) { soyle(h.message, "error"); btn.disabled = false; }
    };
    const form = el("div", "hk-yon-form");
    form.append(alan("Kısa ad", tur), alan("Başlık", baslik), alan("Tür", sinif), alan("Sayfa adresi", sayfa), alan("Yeni sürüm", surum), alan("Yürürlük", yururluk), alan("Girişte onay ekranı", duvar), alan("Üyelere e-posta gönder", eposta));
    const d = el("div", "hk-duvar-dugmeler"); d.append(dugme("Vazgeç", () => editor.replaceChildren()), dugme("Sayfadan al", al), dugme("Yayımla", gonder, "hk-btn hk-btn--ana"));
    editor.replaceChildren(el("h3", "", yeniTur ? "Yeni metin türü" : `${b.baslik} — yeni sürüm`), form, metin, d);
    if (!yeniTur) { try { metin.value = (await hukukiMetin(b.tur)).metin; } catch { await al(); } }
    editor.scrollIntoView({ block: "nearest" });
  }

  async function ciz() {
    g = await hukukiGuncel({ yenile: true });
    if (!g) { liste.replaceChildren(el("p", "auth-message auth-message--error", "veri-api-worker'a ulaşılamadı. Worker'ı güncelle ve ICERIK_DB bağlantısını kontrol et.")); return; }
    const yayinda = new Map(g.belgeler.map((b) => [b.tur, b]));
    const turler = [...VARSAYILAN.map((v) => yayinda.get(v.tur) || v), ...g.belgeler.filter((b) => !VARSAYILAN.some((v) => v.tur === b.tur))];
    const tablo = el("table", "hk-yon-tablo");
    const bas = el("tr"); for (const x of ["Metin", "Sürüm", "Yürürlük", "SHA-256", ""]) bas.append(el("th", "", x)); tablo.append(bas);
    for (const b of turler) {
      const tr = el("tr"); const son = el("td"); son.append(dugme(b.surum ? "Yeni sürüm" : "Hazırla", () => duzenle(b)));
      tr.append(el("td", "", b.baslik), el("td", "", b.surum || "yayımlanmadı"), el("td", "", b.yururluk ? trTarih(b.yururluk) : "—"), el("td", "hk-ozet", b.hash ? `${b.hash.slice(0, 12)}…` : "—"), son);
      tablo.append(tr);
    }
    const alt = el("div", "hk-duvar-dugmeler");
    const eksik = VARSAYILAN.filter((v) => !yayinda.has(v.tur));
    if (eksik.length && sahip) alt.append(dugme(`İlk yayın: ${eksik.length} metni sayfalardan al`, async (e) => {
      const btn = e.currentTarget;
      if (!window.confirm("Yayındaki sayfalardaki metinler, şu anki sürüm numaralarıyla ilk sürüm olarak kaydedilsin mi?")) return;
      btn.disabled = true;
      const { guncelOnaySurumleri } = await import("../core/supabase-client.js");
      const s = await guncelOnaySurumleri({ yenile: true });
      const hatalar = [];
      for (const v of eksik) {
        try { await yayimla({ ...v, surum: v.tur === "kvkk" ? s.kvkk || "v2.0" : v.tur === "riza" ? s.riza || "v2.0" : "v1.0", metin: await sayfadanAl(v.sayfa, g.ayar) }); } catch (h) { hatalar.push(`${v.baslik}: ${h.message}`); }
      }
      soyle(hatalar.length ? hatalar.join(" · ") : "Tüm metinler yayımlandı.", hatalar.length ? "error" : "success");
      await ciz();
    }, "hk-btn hk-btn--ana"));
    if (sahip) alt.append(dugme("+ Yeni metin türü", () => duzenle({ tur: "", baslik: "", sinif: "bilgi", duvar: 0, sayfa: "" }, true)));
    liste.replaceChildren(tablo, alt);
  }

  async function ayarCiz() {
    const doc = await sayfaDom(VARSAYILAN[0].sayfa).catch(() => null);
    const adlar = [...(doc?.querySelectorAll("[data-hukuki-sozlesme]") || [])].map((e) => e.getAttribute("data-hukuki-sozlesme"));
    const konum = girdi(g?.ayar?.veritabani_konumu || doc?.querySelector("[data-hukuki-konum]")?.textContent || "");
    const satirlar = adlar.map((ad) => {
      const s = g?.ayar?.saglayicilar?.[ad] || {};
      const c = girdi("", "checkbox"); c.checked = !!s.standart_sozlesme;
      const t = girdi(s.bildirim_tarihi || ""); t.placeholder = "GG.AA.YYYY";
      const f = el("div", "hk-yon-form"); f.append(el("strong", "", ad), alan("Standart sözleşme imzalandı ve Kurum'a bildirildi", c), alan("Bildirim tarihi", t));
      return { ad, c, t, f };
    });
    const kaydet = dugme("Bilgileri kaydet", async () => {
      const saglayicilar = {};
      for (const { ad, c, t } of satirlar) {
        if (c.checked && !/^\d{2}\.\d{2}\.\d{4}$/.test(t.value)) return soyle(`${ad}: bildirim tarihini GG.AA.YYYY biçiminde yaz.`, "error");
        saglayicilar[ad] = { standart_sozlesme: c.checked, bildirim_tarihi: c.checked ? t.value : "" };
      }
      try { await hukukiIstek("ayar", { veri: { veritabani_konumu: konum.value.trim(), saglayicilar } }); await ciz(); soyle("Kaydedildi. Metinlere yansıması için ilgili metinleri “Yeni sürüm” → “Sayfadan al” → “Yayımla” ile yayımla. Kayıt formu hemen güncellendi."); } catch (h) { soyle(h.message, "error"); }
    }, "hk-btn hk-btn--ana");
    ayarKutu.replaceChildren(el("summary", "", "Sunucu ülkesi ve sağlayıcı sözleşmeleri"), el("p", "muted", "İmzalanmamış bir sözleşmeyi asla işaretleme."), alan("Veritabanı konumu", konum), ...satirlar.map((x) => x.f), kaydet);
  }

  async function arsivCiz() {
    let a;
    try { a = await hukukiIstek("arsiv"); } catch (h) { arsivKutu.replaceChildren(el("summary", "", "Arşiv ve e-posta"), el("p", "muted", h.message)); return; }
    const dosyalar = () => a.surumler.map((s) => ({ ad: `legal-archive/${s.tur}/${s.surum}_${s.yururluk}.md`, blob: new Blob([s.metin], { type: "text/markdown" }) }));
    const d = el("div", "hk-duvar-dugmeler");
    d.append(
      dugme("JSON indir", () => indir("hukuki-arsiv.json", new Blob([JSON.stringify(a, null, 2)], { type: "application/json" }))),
      dugme("ZIP indir", async () => { try { const { zipPaketle } = await import("../donusturucu/donustur.js"); indir("legal-archive.zip", await zipPaketle(dosyalar())); } catch (h) { soyle(`ZIP hazırlanamadı: ${h.message}`, "error"); } }),
      dugme(`Bekleyen e-postaları gönder (${a.kuyruk})`, async () => { try { const s = await hukukiIstek("kuyruk-isle"); soyle(s.hata || `${s.gonderilen} e-posta gönderildi, ${s.kalan} sırada.`, s.hata ? "error" : "success"); arsivCiz(); } catch (h) { soyle(h.message, "error"); } }));
    const l = el("ul");
    for (const s of a.surumler) l.append(el("li", "", `${s.tur} ${s.surum} · ${trTarih(s.yururluk)} · ${s.hash.slice(0, 16)}…${s.arsiv ? " · R2 ✓" : ""}`));
    arsivKutu.replaceChildren(el("summary", "", "Arşiv ve e-posta"), el("p", "muted", `R2 arşivi: ${a.r2 ? "bağlı" : "bağlı değil (metinler D1'de saklanıyor; ARSIV_KOVA ekleyebilirsin)"} · E-posta: ${a.eposta ? "hazır" : "anahtarlar eksik"}`), d, l);
  }

  await ciz();
  if (sahip) { await ayarCiz(); await arsivCiz(); }
}
