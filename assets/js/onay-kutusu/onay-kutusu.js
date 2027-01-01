/*
 * assets/js/onay-kutusu/onay-kutusu.js — İçerik Yönetimi › Onay Kutusu (migration 0133)
 * Onaya gönderilen taslak yazıları (blog / akademik proje) yetkili inceler: ✅ Onayla · 🛠 Düzeltme iste (not yazılır) · ⛔ İptal · ✏️ Düzenle · 🗑 Sil.
 * Yazar kendi taslaklarının durumunu ve düzeltme notlarını burada görür, düzeltip yeniden onaya gönderir.
 * Notlar yalnızca yazan kişi tarafından silinebilir; yazı yayına alınınca ya da taslak silinince OTOMATİK silinir (depolama dolmaz).
 * Kurallar sunucuda uygulanır: kimse kendi yazısını onaylayamaz (Site Sahibi hariç); onaylayanın rol sırası yazarınkinden yüksek olmalı. CSP: inline stil/olay yok.
 */
import { supabase } from "../core/supabase-client.js";
import { hata as trHata } from "../core/hata-metni.js";
import { taslagiCopeAt } from "../core/cope.js";

const kok = document.getElementById("ok-kok");
const DURUM = { bekliyor: ["⏳ Onay bekliyor", "bekle"], duzeltme_istendi: ["🛠 Düzeltme istendi", "duzelt"], onaylandi: ["✅ Onaylandı — yayına hazır", "tamam"], iptal: ["⛔ İptal edildi", "iptal"], adina_onay: ["🔏 Adına-yayın onayı bekliyor", "bekle"] };
const TUR = { blog: "Blog", proje: "Akademik proje" };
const YAYIN = [
  ["github", "🅰️ GitHub'a yayınla", "Yazı HEMEN GitHub üzerinden yayınlanacak. Devam edilsin mi?"],
  ["github-b", "🅱️ Supabase + GitHub", "Yazı Supabase'e kaydedilip GitHub'da yayınlanacak. Devam edilsin mi?"],
  ["supabase", "🗄️ Yalnızca Supabase'te yayınla", "Yazı GitHub'a gönderilmeden yayınlanacak. Devam edilsin mi?"],
  ["gizle", "🙈 Gizle (gizli taslak)", "Yazı yayından gizlenecek; yalnızca ön izleme bağlantısıyla görülebilecek. Devam edilsin mi?"],
];
const FILTRELER = [["bekleyen", "Bekleyenler", (d) => d === "bekliyor" || d === "adina_onay"], ["duzeltme", "Düzeltme istenenler", (d) => d === "duzeltme_istendi"], ["onayli", "Onaylananlar", (d) => d === "onaylandi"], ["iptal", "İptaller", (d) => d === "iptal"], ["hepsi", "Hepsi", () => true]];

const HEDEFLER = [["bekleyen", "⏳ Bekleyenlere"], ["duzeltme", "🛠 Düzeltme istenenlere"], ["iptal", "⛔ İptallere"], ["taslak", "📝 Yalnızca taslaklara"]];
/* Türkçe + İngilizce uyumlu arama: büyük/küçük harf ve aksan farkı gözetmez (İ/I/ı/i, ş/s, ğ/g…). */
const katla = (m) => String(m || "").toLocaleLowerCase("tr-TR").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ı/g, "i");

function el(t, c, m) { const e = document.createElement(t); if (c) e.className = c; if (m != null) e.textContent = m; return e; }
function dg(m, c, f, oz = {}) { const b = el("button", `ok-btn ${c || ""}`.trim(), m); b.type = "button"; for (const [k, v] of Object.entries(oz)) b.setAttribute(k, v); if (f) b.addEventListener("click", f); return b; }
const tarih = (t) => { try { return new Intl.DateTimeFormat("tr-TR", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Istanbul" }).format(new Date(t)); } catch { return ""; } };

async function kur() {
  if (!kok) return;
  const { data: { session } } = await supabase.auth.getSession(); const uid = session?.user?.id;
  if (!uid) { kok.replaceChildren(el("p", "auth-message error", "Oturum bulunamadı.")); return; }
  let liste = [], filtre = "bekleyen", sahip = false;
  try { sahip = (await supabase.rpc("is_owner")).data === true; } catch { sahip = false; }
  const gyGit = (taslakId, eylem, hash) => { sessionStorage.setItem("gy_bekleyen_eylem", JSON.stringify({ taslakId, eylem })); if (location.hash !== hash) location.hash = hash;
    // Modül daha önce yüklendiyse sekme değişimi onu uyandırmaz: olayı her durumda gönder.
    setTimeout(() => document.dispatchEvent(new CustomEvent("gy:bekleyen-eylem")), 50); };
  const mesaj = el("p", "ok-mesaj"); mesaj.setAttribute("role", "status"); mesaj.setAttribute("aria-live", "polite");
  const bildir = (m, h = false) => { mesaj.textContent = m || ""; mesaj.classList.toggle("ok-hata", !!h); };
  const alan = el("div", "ok-liste"), cubuk = el("div", "ok-filtre"), gonderKutu = el("details", "ok-gonder");

  /* Arama + tür + yıl süzgeci: bütün sekmelerde aynı, sekme değişince korunur. */
  const araKutu = el("input", "search-box"); araKutu.type = "search"; araKutu.placeholder = "Başlık ya da yazar ara…"; araKutu.setAttribute("aria-label", "Başlık ya da yazar ara");
  const turSec = el("select", "tur-select"); turSec.setAttribute("aria-label", "Türe göre süz");
  [["", "Tüm türler"], ...Object.entries(TUR)].forEach(([v, ad]) => { const o = el("option", null, ad); o.value = v; turSec.append(o); });
  const yilSec = el("select", "tur-select"); yilSec.setAttribute("aria-label", "Yıla göre süz");
  const sayac = el("p", "ok-soluk ok-sayac"); sayac.setAttribute("role", "status");
  const suzgec = el("div", "filter-row ok-suzgec"); suzgec.append(araKutu, turSec, yilSec);
  [araKutu, turSec, yilSec].forEach((e) => e.addEventListener(e === araKutu ? "input" : "change", () => ciz()));
  const zaman = (x) => x.guncelleme || x.silindi_at;
  function uyar(x) {
    const q = katla(araKutu.value).trim();
    if (q && !q.split(/\s+/).every((p) => katla(`${x.baslik || "(başlıksız)"} ${x.yazar_adi || ""}`).includes(p))) return false;
    if (turSec.value && x.tur !== turSec.value) return false;
    return !yilSec.value || String(zaman(x) || "").startsWith(yilSec.value);
  }
  const suzuluyor = () => !!(araKutu.value.trim() || turSec.value || yilSec.value);
  function yillariKur() {
    const onceki = yilSec.value, yillar = [...new Set([...liste, ...silinenler].map((x) => String(zaman(x) || "").slice(0, 4)).filter(Boolean))].sort().reverse();
    yilSec.replaceChildren(...[["", "Tüm yıllar"], ...yillar.map((y) => [y, y])].map(([v, ad]) => { const o = el("option", null, ad); o.value = v; return o; }));
    yilSec.value = yillar.includes(onceki) ? onceki : "";
  }

  async function yukle() {
    const { data, error } = await supabase.rpc("yazi_inceleme_listele");
    if (error) { bildir(/yazi_inceleme_listele/.test(error.message) ? "Onay Kutusu için veritabanı güncellemesi (0133) gerekli." : error.message, true); liste = []; } else liste = data || [];
    await gonderSecenekleri(); if (copYetkili) await copOku(); yillariKur(); ciz();
  }
  /* kendi taslaklarımdan onaya gönder */
  async function gonderSecenekleri() {
    gonderKutu.replaceChildren();
    const { data } = await supabase.from("taslak_icerikler").select("id,baslik,tur").eq("created_by", uid).order("updated_at", { ascending: false }).limit(100);
    const var_ = new Set(liste.map((x) => x.taslak_id)), adaylar = (data || []).filter((t) => !var_.has(t.id));
    gonderKutu.dataset.bos = adaylar.length ? "" : "1";
    if (!adaylar.length) return;
    adaylar.sort((a, b) => String(a.baslik || "").localeCompare(String(b.baslik || ""), "tr", { sensitivity: "base", numeric: true }));
    const sec = el("select", "ok-girdi"); sec.setAttribute("aria-label", "Onaya gönderilecek taslak");
    const o0 = el("option", null, "Taslak seç…"); o0.value = ""; sec.append(o0);
    adaylar.forEach((t) => { const o = el("option", null, `${t.baslik || "(başlıksız)"} · ${TUR[t.tur] || t.tur}`); o.value = t.id; sec.append(o); });
    const git = dg("Onaya gönder", "ok-birincil", async () => { if (!sec.value) return; const { error } = await supabase.rpc("yazi_onaya_gonder", { p_taslak_id: sec.value }); if (error) bildir(trHata(error), true); else { bildir("✔ Onaya gönderildi."); await yukle(); } });
    const satir = el("div", "ok-gonder-satir"); satir.append(sec, git);
    gonderKutu.append(el("summary", null, `📤 Kendi taslaklarımdan onaya gönder (${adaylar.length})`), satir);
  }

  function ciz() {
    const sekme = (id, ad, n) => { const b = dg(`${ad} (${n})`, "ok-sekme", () => { if (filtre !== id) bildir(""); filtre = id; ciz(); }); b.setAttribute("aria-pressed", String(filtre === id)); return b; };
    cubuk.replaceChildren(...FILTRELER.flatMap(([id, ad, f]) => {
      const b = sekme(id, ad, liste.filter((x) => f(x.durum) && uyar(x)).length);
      return id === "iptal" && copYetkili ? [b, sekme("silinen", "🗑 Silinenler", silinenler.filter((x) => x.neden !== "yedek" && uyar(x)).length)] : [b];
    }));
    gonderKutu.hidden = filtre === "silinen" || gonderKutu.dataset.bos === "1";
    if (filtre === "silinen") { alan.replaceChildren(...copGorunumu()); return; }
    const f = FILTRELER.find(([id]) => id === filtre)[2], tumu = liste.filter((x) => f(x.durum)), goster = tumu.filter(uyar);
    sayac.textContent = suzuluyor() ? `${goster.length} / ${tumu.length} yazı gösteriliyor` : "";
    alan.replaceChildren(...(goster.length ? goster.map(kart) : [el("p", "ok-soluk", suzuluyor() && tumu.length ? "Aramayla eşleşen yazı yok." : filtre === "bekleyen" ? "Onay bekleyen yazı yok. 🎉" : "Bu filtrede yazı yok.")]));
  }

  function kart(x) {
    const k = el("article", "ok-kart"), [dEt, dSinif] = DURUM[x.durum] || [x.durum, ""];
    const ust = el("div", "ok-kart-ust"); ust.append(el("strong", "ok-baslik", x.baslik || "(başlıksız)"), el("span", `ok-rozet ok-${dSinif}`, dEt));
    k.append(ust, el("p", "ok-meta", `${TUR[x.tur] || x.tur} · ${x.benim ? "Senin yazın" : `Yazar: ${x.yazar_adi}`} · ${tarih(x.guncelleme)}${x.not_sayisi ? ` · 🗒 ${x.not_sayisi} not` : ""}`));
    const eylem = el("div", "ok-eylem"), duzenAlan = el("div", "ok-duzen"); duzenAlan.hidden = true;
    const yayinAlan = el("div", "ok-eylem ok-yayin"); yayinAlan.hidden = true;
    if (x.onizleme_kod) { const a = el("a", "ok-btn", "👁 Önizle"); a.href = `/onizleme/?tur=${encodeURIComponent(x.tur)}&kod=${encodeURIComponent(x.onizleme_kod)}`; a.target = "_blank"; a.rel = "noopener"; eylem.append(a); }
    if (x.durum === "adina_onay") {
      eylem.append(dg("📋 Yazılar listesinde aç", "", () => { location.hash = "#content-all"; }));
      k.append(el("p", "ok-soluk", "Bu yazı başka biri adına yayın onayı bekliyor: kararı “Tüm Yazılar & Projeler” listesindeki onay düğmeleriyle ver."));
    } else {
      eylem.append(dg("✏️ Tam düzenleyici", "", () => gyGit(x.taslak_id, "duzenle", "#content-new"), { title: "Yeni İçerik Ekle formu: zengin metin, medya, R2, tür/kategori, bağlantılar… hepsiyle açılır" }),
        dg("⚡ Hızlı düzenle", "", () => { duzenAlan.hidden = !duzenAlan.hidden; if (!duzenAlan.hidden && !duzenAlan.firstChild) duzenleKur(x, duzenAlan); }));
      if (x.durum === "onaylandi" && (x.karar_verebilir || sahip)) eylem.append(dg("↩ Onayı geri çek", "", () => geriCek(x)));
      if (sahip) eylem.append(dg("🚀 Yayın seçenekleri", "ok-birincil", () => { yayinAlan.hidden = !yayinAlan.hidden; }, { title: "Yalnızca Site Sahibi" }));
      if (sahip) YAYIN.forEach(([kod, ad, soru]) => yayinAlan.append(dg(ad, "", async () => {
        if (!window.confirm(soru)) return;
        if (kod !== "gizle" && x.durum !== "onaylandi") { const { error } = await supabase.rpc("yazi_inceleme_karar", { p_taslak_id: x.taslak_id, p_karar: "onayla", p_not: null }); if (error) { bildir(trHata(error), true); return; } }
        gyGit(x.taslak_id, kod, "#content-new");
      })));
      if (x.karar_verebilir && x.durum !== "onaylandi") eylem.append(dg("✅ Onayla", "ok-birincil", () => karar(x, "onayla", null)));
      if (x.karar_verebilir && x.durum !== "duzeltme_istendi") eylem.append(dg("🛠 Düzeltme iste", "", () => notAlani(x, k, "duzeltme_iste")));
      if (x.karar_verebilir && x.durum !== "iptal") eylem.append(dg("⛔ İptal", "", () => notAlani(x, k, "iptal")));
      if (x.benim && (x.durum === "duzeltme_istendi" || x.durum === "iptal")) eylem.append(dg("📤 Düzelttim, yeniden gönder", "ok-birincil", async () => { const { error } = await supabase.rpc("yazi_onaya_gonder", { p_taslak_id: x.taslak_id }); if (error) bildir(trHata(error), true); else { bildir("✔ Yeniden onaya gönderildi."); await yukle(); } }));
    }
    if (x.benim || x.karar_verebilir) eylem.append(dg("🗑 Sil", "ok-tehlike", async () => {
      if (!window.confirm(`“${x.baslik || "taslak"}” silinsin mi? Silinenler'e taşınır.`)) return;
      const { error } = await taslagiCopeAt(x.taslak_id); if (error) bildir(trHata(error), true); else { bildir("Silinenler'e taşındı."); await yukle(); }
    }));
    k.append(eylem, yayinAlan, duzenAlan, notlar(x));
    return k;
  }

  async function geriCek(x) {
    const neden = window.prompt("Onayı geri çekme nedeni (isteğe bağlı; yazara not olarak iletilir):", "");
    if (neden === null) return;
    const { error } = await supabase.rpc("yazi_onay_geri_cek", { p_taslak_id: x.taslak_id, p_not: neden.trim() || null });
    if (error) { bildir(/yazi_onay_geri_cek/.test(error.message) ? "Bu özellik için veritabanı güncellemesi (0134) gerekli." : error.message, true); return; }
    bildir("✔ Onay geri çekildi; yazı tekrar “onay bekliyor” aşamasında."); await yukle();
  }
  async function karar(x, tur, metin) {
    const { error } = await supabase.rpc("yazi_inceleme_karar", { p_taslak_id: x.taslak_id, p_karar: tur, p_not: metin });
    if (error) { bildir(trHata(error), true); return; }
    bildir(tur === "onayla" ? "✔ Onaylandı. Yazar (ya da yetkili) artık yayına alabilir." : tur === "duzeltme_iste" ? "✔ Düzeltme isteği ve not yazara iletildi." : "✔ İptal edildi."); await yukle();
  }
  function notAlani(x, k, tur) {
    if (k.querySelector(".ok-not-form")) return;
    const f = el("div", "ok-not-form"), t = el("textarea", "ok-girdi"); t.rows = 4; t.placeholder = tur === "duzeltme_iste" ? "Neleri düzeltmeli? Yazarın bakıp kolayca düzenleyebileceği net maddeler yaz…" : "İptal gerekçesi (isteğe bağlı)…";
    t.setAttribute("aria-label", "Not"); const g = dg(tur === "duzeltme_iste" ? "Düzeltme iste" : "İptal et", "ok-birincil", () => { if (tur === "duzeltme_iste" && !t.value.trim()) { bildir("Ne düzeltileceğini yaz.", true); return; } karar(x, tur, t.value.trim() || null); });
    f.append(t, g, dg("Vazgeç", "", () => f.remove())); k.insertBefore(f, k.querySelector(".ok-duzen")); t.focus();
  }
  async function duzenleKur(x, hedef) {
    hedef.append(el("p", "ok-soluk", "Yükleniyor…"));
    const { data, error } = await supabase.from("taslak_icerikler").select("baslik,ozet,govde").eq("id", x.taslak_id).maybeSingle();
    if (error || !data) { hedef.replaceChildren(el("p", "ok-soluk", trHata(error, "Taslak okunamadı."))); return; }
    const b = el("input", "ok-girdi"); b.type = "text"; b.value = data.baslik || ""; b.setAttribute("aria-label", "Başlık");
    const o = el("textarea", "ok-girdi"); o.rows = 2; o.value = data.ozet || ""; o.setAttribute("aria-label", "Özet");
    const g = el("textarea", "ok-girdi ok-govde"); g.rows = 14; g.value = data.govde || ""; g.setAttribute("aria-label", "İçerik (Markdown)");
    const kaydet = dg("💾 Kaydet", "ok-birincil", async () => { const { error: e } = await supabase.from("taslak_icerikler").update({ baslik: b.value.trim(), ozet: o.value, govde: g.value }).eq("id", x.taslak_id); if (e) bildir(trHata(e), true); else { bildir("✔ Kaydedildi."); await yukle(); } });
    hedef.replaceChildren(el("label", "ok-etiket", "Başlık"), b, el("label", "ok-etiket", "Özet"), o, el("label", "ok-etiket", "İçerik (Markdown)"), g, (() => { const d = el("div", "ok-eylem"); d.append(kaydet); return d; })());
  }
  function notlar(x) {
    const d = el("details", "ok-notlar"); d.append(el("summary", null, `🗒 Düzeltme notları${x.not_sayisi ? ` (${x.not_sayisi})` : ""}`));
    const ic = el("div", "ok-not-ic"); d.append(ic);
    async function yenile() {
      const { data, error } = await supabase.rpc("yazi_inceleme_notlari_getir", { p_taslak_id: x.taslak_id });
      ic.replaceChildren(el("p", "ok-soluk", "Not'lar yazı yayına alınınca ya da taslak silinince otomatik silinir; notu yazan kişi istediğinde de silebilir."));
      if (error) { ic.append(el("p", "ok-soluk", trHata(error))); return; }
      (data || []).forEach((n) => { const s = el("div", "ok-not"); s.append(el("div", "ok-not-ust", `${n.yazan_ad} · ${tarih(n.created_at)}`), el("div", "ok-not-metin", n.metin));
        if (n.benim) s.append(dg("🗑 Notumu sil", "ok-kucuk", async () => { const r = await supabase.rpc("yazi_not_sil", { p_id: n.id }); if (r.error) bildir(trHata(r.error), true); else { await yenile(); } })); ic.append(s); });
      if (!(data || []).length) ic.append(el("p", "ok-soluk", "Henüz not yok."));
      const t = el("textarea", "ok-girdi"); t.rows = 2; t.placeholder = "Not / yanıt ekle…"; t.setAttribute("aria-label", "Yeni not");
      ic.append(t, dg("Not ekle", "", async () => { if (!t.value.trim()) return; const r = await supabase.rpc("yazi_not_ekle", { p_taslak_id: x.taslak_id, p_metin: t.value }); if (r.error) bildir(trHata(r.error), true); else await yenile(); }));
    }
    d.addEventListener("toggle", () => { if (d.open) yenile(); });
    return d;
  }

  /* Silinenler (migration 0205/0208): yönetici ve Site Sahibi görür ve geri yükler; KALICI silme yalnızca Site Sahibi'ndedir (veritabanında zorunlu). */
  let silinenler = [], copHata = "", copYetkili = false, yedekGoster = false;
  async function copOku() {
    const oku = (sutun) => supabase.from("silinen_icerikler").select(sutun).order("silindi_at", { ascending: false }).limit(1000);
    let { data, error } = await oku("id,baslik,tur,silindi_at,neden");
    if (error && /neden/.test(error.message)) ({ data, error } = await oku("id,baslik,tur,silindi_at"));
    silinenler = data || [];
    copHata = !error ? "" : /silinen_icerikler/.test(error.message) ? "Silinenler için 0205 numaralı veritabanı dosyasını çalıştır." : trHata(error, "Silinenler okunamadı.");
  }
  async function copYenile() { await copOku(); yillariKur(); ciz(); }
  function geriHatasi(h) {
    return h.code === "428C9" || /arama_metni|non-DEFAULT/i.test(h.message) ? "Geri yüklemek için 0208 numaralı veritabanı dosyasını Supabase'te çalıştır."
      : h.code === "23505" ? "Aynı kayıt (ya da aynı adresli bir yazı) zaten var."
      : h.code === "P0001" || h.code === "42501" ? h.message : trHata(h, "Geri yüklenemedi.");
  }
  async function geriYukle(kayitlar, hedef) {
    if (!kayitlar.length) { bildir("Önce kayıt seç.", true); return; }
    bildir("Geri yükleniyor…");
    let tamam = 0, hata = "", eskiSistem = false;
    for (const k of kayitlar) {
      let r = await supabase.rpc("silinen_geri_yukle", { p_id: k.id, p_hedef: hedef });
      if (r.error?.code === "PGRST202") { // 0208 henüz çalıştırılmamış: geri yükle, sonra istenirse onaya gönder
        eskiSistem = true;
        r = await supabase.rpc("silinen_geri_yukle", { p_id: k.id });
      }
      if (r.error) hata = geriHatasi(r.error); else tamam++;
    }
    const yer = HEDEFLER.find(([id]) => id === hedef)[1].replace(/^\S+ /, "");
    await copOku(); await yukle();
    if (hata) bildir(`${tamam ? `${tamam} kayıt geri yüklendi; ` : ""}${hata}`, true);
    else bildir(eskiSistem ? `✔ ${tamam} kayıt taslaklara geri yüklendi. Hedef seçimi için 0208 numaralı veritabanı dosyasını çalıştır.` : `✔ ${tamam} kayıt geri yüklendi: ${yer.toLocaleLowerCase("tr-TR")}.`);
  }
  /* "Nereye?" — tıklanan yerin altında hedef düğmeleri açılır. */
  function hedefSor(yuva, kayitlar) {
    if (!kayitlar().length) { bildir("Önce kayıt seç.", true); return; }
    if (yuva.firstChild) { yuva.replaceChildren(); return; }
    yuva.append(el("span", "ok-etiket", "Nereye geri yüklensin?"), ...HEDEFLER.map(([id, ad]) => dg(ad, `ok-kucuk${id === "bekleyen" ? " ok-birincil" : ""}`, () => { yuva.replaceChildren(); geriYukle(kayitlar(), id); })), dg("Vazgeç", "ok-kucuk", () => yuva.replaceChildren()));
    yuva.querySelector("button").focus();
  }
  async function kalici(idler) {
    if (!sahip) { bildir("Kalıcı silme yalnızca Site Sahibi'ne açıktır.", true); return; }
    if (!idler.length) { bildir("Önce kayıt seç.", true); return; }
    if (!window.confirm(`${idler.length} kayıt veritabanından KALICI olarak silinecek. Geri getirilemez. Emin misin?`)) return;
    let adet = 0, hata = null;
    for (let i = 0; i < idler.length; i += 100) { // uzun istek adresi oluşmasın
      const { error, data } = await supabase.from("silinen_icerikler").delete().in("id", idler.slice(i, i + 100)).select("id");
      if (error) hata = error; else adet += data?.length || 0;
    }
    if (hata || !adet) bildir(hata ? trHata(hata) : "Silinemedi: yetkin yok.", true); else bildir(`${adet} kayıt kalıcı olarak silindi.`);
    await copYenile();
  }
  function copGorunumu() {
    sayac.textContent = "";
    if (copHata) return [el("p", "ok-soluk", copHata)];
    const yedekSayisi = silinenler.filter((k) => k.neden === "yedek").length;
    const grup = silinenler.filter((k) => (k.neden === "yedek") === yedekGoster), goster = grup.filter(uyar);
    if (suzuluyor()) sayac.textContent = `${goster.length} / ${grup.length} kayıt gösteriliyor`;
    const gecis = el("div", "ok-filtre");
    [[false, `Silinenler (${silinenler.length - yedekSayisi})`], [true, `Taşınan taslak kopyaları (${yedekSayisi})`]].forEach(([deger, ad]) => {
      const b = dg(ad, "ok-sekme ok-kucuk", () => { yedekGoster = deger; ciz(); }); b.setAttribute("aria-pressed", String(yedekGoster === deger)); gecis.append(b);
    });
    const bas = yedekSayisi ? [gecis] : [];
    if (yedekGoster && yedekSayisi) bas.push(el("p", "ok-soluk", "Yayına taşınırken ya da başka yoldan kaldırılan taslakların otomatik yedekleridir; yazının kendisi genellikle hâlâ yayındadır."));
    else yedekGoster = false;
    if (!goster.length) return [...bas, el("p", "ok-soluk", suzuluyor() && grup.length ? "Aramayla eşleşen kayıt yok." : "Burada kayıt yok.")];
    const tumu = el("input"); tumu.type = "checkbox";
    const tumuEt = el("label", "ok-cop-ad"); tumuEt.append(tumu, el("span", null, suzuluyor() ? "Listelenenlerin tümünü seç" : "Tümünü seç"));
    const kutular = [], satirlar = el("div", "ok-cop-liste"), topluYuva = el("div", "ok-hedef");
    const secililer = () => goster.filter((_, i) => kutular[i].checked);
    const secGeri = dg("↩ Seçilenleri geri yükle", "ok-kucuk", () => hedefSor(topluYuva, secililer));
    const secSil = sahip ? dg("Seçilenleri kalıcı sil", "ok-kucuk ok-tehlike", () => kalici(secililer().map((k) => k.id))) : null;
    const esitle = () => { const n = secililer().length; secGeri.disabled = !n; if (secSil) { secSil.disabled = !n; secSil.textContent = n ? `Seçilenleri kalıcı sil (${n})` : "Seçilenleri kalıcı sil"; } if (!n) topluYuva.replaceChildren(); tumu.checked = n === kutular.length; tumu.indeterminate = n > 0 && n < kutular.length; };
    tumu.addEventListener("change", () => { kutular.forEach((i) => (i.checked = tumu.checked)); esitle(); });
    for (const k of goster) {
      const kutu = el("input"); kutu.type = "checkbox"; kutu.addEventListener("change", esitle); kutular.push(kutu);
      const yazi = el("span", "ok-cop-yazi"); yazi.append(el("strong", "ok-baslik", k.baslik || "(başlıksız)"), el("span", "ok-meta", `${TUR[k.tur] || k.tur || ""} · ${k.neden === "yedek" ? "kaldırıldı" : "silindi"}: ${tarih(k.silindi_at)}`));
      const etiket = el("label", "ok-cop-ad"); etiket.append(kutu, yazi);
      const yuva = el("div", "ok-hedef");
      const dugmeler = el("div", "ok-eylem"); dugmeler.append(dg("↩ Geri yükle", "ok-kucuk", () => hedefSor(yuva, () => [k])));
      if (sahip) dugmeler.append(dg("Kalıcı sil", "ok-kucuk ok-tehlike", () => kalici([k.id])));
      const satir = el("div", "ok-cop-satir"); satir.append(etiket, dugmeler, yuva); satirlar.append(satir);
    }
    const toplu = el("div", "ok-cop-toplu");
    toplu.append(tumuEt, secGeri);
    if (sahip) toplu.append(secSil, dg("Listelenenleri kalıcı sil", "ok-kucuk ok-tehlike", () => kalici(goster.map((k) => k.id))));
    esitle();
    const kap = el("div", "ok-kart ok-cop"); kap.append(toplu, topluYuva, satirlar);
    if (!sahip) kap.append(el("p", "ok-soluk", "Buradaki kayıtları yalnızca Site Sahibi kalıcı olarak silebilir."));
    return [...bas, kap];
  }

  try { copYetkili = (await supabase.rpc("is_admin_or_owner_gorebilir")).data === true; } catch { copYetkili = false; }
  kok.classList.add("ok-kok");
  kok.replaceChildren(el("p", "ok-soluk", "Onaya gönderilen taslaklar burada incelenir. Yetkili: onaylar, düzeltme ister (not yazar) ya da iptal eder. Yazar: düzeltme notlarını görür, yazıyı düzenleyip yeniden gönderir. Site Sahibi onaylanan ya da bekleyen yazıyı “Yayın seçenekleri” ile buradan yayınlayabilir."), gonderKutu, cubuk, suzgec, sayac, mesaj, alan);
  await yukle();
}
kur().catch((h) => { console.error("onay-kutusu.js:", h); if (kok) kok.replaceChildren(el("p", "auth-message error", `Onay Kutusu yüklenemedi: ${trHata(h)}`)); });
