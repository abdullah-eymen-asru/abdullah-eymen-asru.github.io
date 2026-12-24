/*
 * assets/js/yorumlarim/yorumlarim.js — Hesabım › Yorumlarım (0137/0138)
 * Üstte sekmeler: [Yorumlarım] ve (yönetici/Site Sahibi için, "Yorum yönetimi" yetkisi açıksa) [Yorum yönetimi]. Her sekmede alt sekmeler: Blog · Akademik projeler · Diğer.
 * Yorumlar KENDİ YAZI BAŞLIĞI altında gruplanır (katlanır). Arama: yorum metni, yorumu yapanın adı VE yazı/proje başlığı — tüm üyeler için aynı.
 * Kendi yorumunu herkes düzenler/siler; yönetim yalnızca gizler/siler.
 * Yönetim araçları (0199/0201): acil koruma ve sınırlar (Site Sahibi), tek sayfayı yoruma kapatma, üyeyi yorumdan engelleme, gizli/görünür süzgeci. CSP: inline stil/olay yok; innerHTML yok.
 */
import { supabase } from "../core/supabase-client.js";
import { hata as trHata } from "../core/hata-metni.js";
const kok = document.getElementById("yy-kok");
const LISTE = [["izleme", "🎬 İzlediklerim"], ["okuma", "📚 Okuduklarım"]];
const LISTE_YOLU = /^\/kayit\/(izleme|okuma)\//;
function el(t, c, m) { const e = document.createElement(t); if (c) e.className = c; if (m != null) e.textContent = m; return e; }
function dg(m, c, f) { const b = el("button", `yk-btn ${c || ""}`.trim(), m); b.type = "button"; if (f) b.addEventListener("click", f); return b; }
const tarih = (t) => { try { return new Intl.DateTimeFormat("tr-TR", { dateStyle: "long", timeZone: "UTC" }).format(new Date(`${t}T00:00:00Z`)); } catch { return String(t || ""); } };
const norm = (s) => String(s || "").toLocaleLowerCase("tr").replace(/[ıİ]/g, "i").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const TURLER = [["blog", "📝 Blog"], ["proje", "📚 Akademik projeler"], ["liste", "🗂 Listelerim"], ["diger", "📄 Diğer"]];

async function kur() {
  if (!kok) return;
  const indeks = new Map();
  try { const r = await fetch("/assets/data/yazilar.json", { cache: "no-cache" }); if (r.ok) (await r.json()).forEach((y) => { if (y.url && y.url !== "/") indeks.set(y.url, y); }); } catch { /* başlıksız devam: adres gösterilir */ }
  // Liste kayıtlarının başlıkları (her kayıt kendi "klasörü"): herkese açık D1 API'sinden.
  try {
    const api = document.querySelector('meta[name="aea-liste-api"]')?.content;
    if (api) { const v = await (await fetch(`${api}?project=hepsi`)).json(); for (const [konu] of LISTE) for (const k of v[konu]?.items || []) { const url = `/kayit/${konu}/${k.id}/`; indeks.set(url, { url, baslik: k.title, tur: "liste" }); } }
  } catch { /* başlıksız devam */ }
  const turBul = (a) => indeks.get(a)?.tur || (LISTE_YOLU.test(a) ? "liste" : /^\/projects?\//.test(a) ? "proje" : /^\/blog\//.test(a) ? "blog" : "diger");
  const baslikBul = (a) => indeks.get(a)?.baslik || a.replace(/\/+$/, "").split("/").pop().replace(/-/g, " ") || a;
  const moderator = (await supabase.rpc("_yorum_moderator")).data === true;
  const sahip = moderator && (await supabase.rpc("is_owner")).data === true;
  const mesaj = el("p", "yk-mesaj"); mesaj.setAttribute("role", "status");
  const bildir = (m, h = false) => { mesaj.textContent = m || ""; mesaj.classList.toggle("yk-hata", !!h); };
  const durum = { ana: "benim", tur: "blog", liste: "izleme", ara: "", sira: "baslik", gorunurluk: "hepsi" };
  let modr = { kapali_sayfalar: [], engelliler: [], hata: "" };
  const listeCubuk = el("div", "yk-sekmeler");
  const anaCubuk = el("div", "yk-sekmeler"), turCubuk = el("div", "yk-sekmeler"), ara = el("input", "yk-girdi"), alan = el("div", "yk-liste");
  ara.type = "search"; ara.placeholder = "Ara: yorum metni, yorumu yapan, yazı/proje başlığı…"; ara.setAttribute("aria-label", "Yorumlarda ara");
  const sira = el("select", "yk-girdi"); sira.setAttribute("aria-label", "Sırala");
  [["baslik", "Sırala: yazı başlığı (A–Z)"], ["yeni", "Sırala: en yeni önce"], ["eski", "Sırala: en eski önce"], ["cok", "Sırala: en çok yorum"]].forEach(([v, ad]) => { const o = el("option", null, ad); o.value = v; sira.append(o); });
  sira.addEventListener("change", () => { durum.sira = sira.value; ciz(); });
  const gorunurluk = el("select", "yk-girdi"); gorunurluk.setAttribute("aria-label", "Gizlilik süzgeci");
  [["hepsi", "Göster: tüm yorumlar"], ["acik", "Göster: yalnızca görünenler"], ["gizli", "Göster: yalnızca gizlenenler"]].forEach(([v, ad]) => { const o = el("option", null, ad); o.value = v; gorunurluk.append(o); });
  gorunurluk.addEventListener("change", () => { durum.gorunurluk = gorunurluk.value; ciz(); });
  const arac = el("div", "yk-arac"); arac.append(ara, sira, gorunurluk);
  const yonetimKutu = el("div"), kisitKutu = el("details", "yk-kutu"); yonetimKutu.hidden = true;
  let ayarKuruldu = false;
  let veri = [];

  function sekmeCiz() {
    anaCubuk.replaceChildren(); if (!moderator) anaCubuk.hidden = true;
    [["benim", "💬 Yorumlarım"], ...(moderator ? [["yonetim", "🛡 Yorum yönetimi"]] : [])].forEach(([id, ad]) => { const b = dg(ad, "yk-sekme", () => { durum.ana = id; durum.tur = "blog"; durum.turSecildi = false; sekmeCiz(); yonetimGorunumu(); yukle(); }); b.setAttribute("aria-pressed", String(durum.ana === id)); anaCubuk.append(b); });
    turCubuk.replaceChildren(...TURLER.map(([id, ad]) => { const b = dg(ad, "yk-sekme", () => { durum.tur = id; durum.turSecildi = true; sekmeCiz(); ciz(); }); b.setAttribute("aria-pressed", String(durum.tur === id)); return b; }));
  }
  async function yukle() {
    alan.replaceChildren(el("p", "yk-soluk", "Yükleniyor…")); bildir("");
    const q = norm(durum.ara).trim(), eslesen = q ? [...indeks.values()].filter((y) => norm(y.baslik).includes(q)).map((y) => y.url) : [];
    const arg = { p_ara: durum.ara || null, p_anahtarlar: eslesen.length ? eslesen : null };
    const { data, error } = durum.ana === "benim" ? await supabase.rpc("yorumlarim_listele", arg) : await supabase.rpc("yorum_yonetim_listele", arg);
    if (error) { alan.replaceChildren(el("p", "yk-soluk", trHata(error))); veri = []; return; }
    veri = data || [];
    if (durum.ana === "yonetim") await moderasyonOku();
    if (!durum.turSecildi && veri.length) durum.tur = (TURLER.find(([id]) => veri.some((y) => turBul(y.icerik_anahtari) === id)) || TURLER[0])[0];
    ciz();
  }
  async function moderasyonOku() {
    const r = await supabase.rpc("yorum_moderasyon_durumu");
    modr = r.error ? { kapali_sayfalar: [], engelliler: [], hata: /yorum_moderasyon_durumu/.test(r.error.message || "") ? "Sayfa kapatma ve üye engelleme için 0201 numaralı veritabanı güncellemesini çalıştır." : trHata(r.error) } : { ...r.data, hata: "" };
    kisitCiz();
  }
  async function moderasyonIslemi(ad, arg, basari) {
    const r = await supabase.rpc(ad, arg);
    if (r.error) { bildir(trHata(r.error), true); return; }
    await moderasyonOku(); ciz(); bildir(basari);
  }
  const sayfaKapat = (adres, kapat) => moderasyonIslemi("yorum_sayfa_kapat", { p_anahtar: adres, p_kapali: kapat }, kapat ? "✔ Bu sayfada yeni yorum yazılamaz." : "✔ Sayfa yeniden yoruma açıldı.");
  const engelKaldir = (yazar) => moderasyonIslemi("yorum_uye_engel_kaldir", { p_yazar: yazar }, "✔ Üyenin yorum engeli kaldırıldı.");
  /* Kapalı sayfalar ve engelli üyelerin tek listesi; yorumu olmayan bir sayfa da buradan kapatılabilir. */
  function kisitCiz() {
    const k = modr.kapali_sayfalar, e = modr.engelliler;
    kisitKutu.replaceChildren(el("summary", null, `⛔ Kapalı sayfalar (${k.length}) ve engelli üyeler (${e.length})`));
    if (modr.hata) { kisitKutu.append(el("p", "yk-soluk", modr.hata)); return; }
    const sec = el("input", "yk-girdi"), liste = el("datalist"); liste.id = "yy-sayfalar"; sec.setAttribute("list", liste.id); sec.placeholder = "Yoruma kapatılacak sayfa (başlık yaz ya da /adres/)"; sec.setAttribute("aria-label", "Yoruma kapatılacak sayfa");
    for (const y of indeks.values()) { const o = el("option", null, y.url); o.value = y.baslik || y.url; liste.append(o); }
    const ekle = el("div", "yk-arac"); ekle.append(sec, liste, dg("🔒 Sayfayı kapat", "yk-kucuk", () => {
      const v = sec.value.trim(), adres = v.startsWith("/") ? v : [...indeks.values()].find((y) => norm(y.baslik) === norm(v))?.url;
      if (!adres) { bildir("Sayfa bulunamadı. Listeden bir başlık seç ya da / ile başlayan adresi yaz.", true); return; }
      sayfaKapat(adres, true);
    }));
    kisitKutu.append(ekle);
    for (const adres of k) { const s = el("div", "yk-arac"); s.append(el("span", null, `🔒 ${baslikBul(adres)}`), dg("Yoruma aç", "yk-kucuk", () => sayfaKapat(adres, false))); kisitKutu.append(s); }
    for (const u of e) { const s = el("div", "yk-arac"); s.append(el("span", null, `⛔ ${u.ad} · ${u.bitis ? `${tarih(u.bitis)} tarihine kadar` : "süresiz"}`), dg("Engeli kaldır", "yk-kucuk", () => engelKaldir(u.yazar))); kisitKutu.append(s); }
    if (!k.length && !e.length) kisitKutu.append(el("p", "yk-soluk", "Kapalı sayfa ya da engelli üye yok."));
  }
  function yonetimGorunumu() {
    yonetimKutu.hidden = durum.ana !== "yonetim"; gorunurluk.hidden = durum.ana !== "yonetim";
    if (durum.ana !== "yonetim") { durum.gorunurluk = gorunurluk.value = "hepsi"; return; }
    if (ayarKuruldu) return;
    ayarKuruldu = true;
    if (sahip) {
      const d = el("details", "yk-kutu"); d.open = true; d.append(el("summary", null, "🚨 Acil koruma ve yorum ayarları")); yonetimKutu.append(d);
      import("../yorumlar/yorum-ayar.js").then((m) => m.kur(d, "yy-ayar")).catch(() => d.append(el("p", "yk-soluk", "Yorum ayarları yüklenemedi; sayfayı yenile.")));
    }
    yonetimKutu.append(kisitKutu);
  }
  function yorumSatiri(y) {
    const k = el("article", `yk-yorum${y.gizli ? " yk-gizli" : ""}`), m = el("p", "yk-metin", y.metin), e = el("div", "yk-eylem");
    k.append(el("div", "yk-ust", `${durum.ana === "yonetim" ? `${y.ad}${y.anonim ? " (anonim yazdı)" : ""}${y.rumuz ? " (takma ad)" : ""} · ` : ""}${tarih(y.tarih)}${y.duzenlendi ? ` (Düzenlendi - ${y.duzenlendi})` : ""}${y.ust_id ? " · ↳ yanıt" : ""}${y.gizli ? " · 🙈 gizli" : ""}`), m, e);
    const git = el("a", "yk-btn yk-kucuk", "↗ Yoruma git"); git.href = `${y.icerik_anahtari}#yorum-${y.id}`; e.append(git);
    if (durum.ana === "benim") {
      e.append(dg("✏️ Düzenle", "yk-kucuk", () => { const t = el("textarea", "yk-girdi"); t.value = y.metin; t.rows = 4; m.replaceWith(t); e.replaceChildren(dg("Kaydet", "yk-birincil yk-kucuk", async () => { const r = await supabase.rpc("yorum_duzenle", { p_id: y.id, p_metin: t.value }); if (r.error) bildir(trHata(r.error), true); else { bildir("✔ Güncellendi."); await yukle(); } }), dg("Vazgeç", "yk-kucuk", ciz)); }),
        dg("🗑 Sil", "yk-kucuk yk-tehlike", async () => { if (!window.confirm("Yorumun silinsin mi?")) return; const r = await supabase.rpc("yorum_sil", { p_id: y.id }); if (r.error) bildir(trHata(r.error), true); else await yukle(); }));
    } else {
      e.append(dg(y.gizli ? "👁 Göster" : "🙈 Gizle", "yk-kucuk", async () => { const r = await supabase.rpc("yorum_gizle", { p_id: y.id, p_gizli: !y.gizli }); if (r.error) bildir(trHata(r.error), true); else await yukle(); }),
        dg("🗑 Sil", "yk-kucuk yk-tehlike", async () => { if (!window.confirm("Bu yorum kalıcı olarak silinsin mi?")) return; const r = await supabase.rpc("yorum_sil", { p_id: y.id }); if (r.error) bildir(trHata(r.error), true); else await yukle(); }));
    }
    return k;
  }
  /* Yönetim görünümü: her kaydın "klasörü" içinde yorumlar kullanıcıya göre ayrılır; kullanıcının o kayıttaki tüm yorumları tek seferde gizlenip silinebilir. */
  function kullaniciGruplari(kap, liste) {
    const kisiler = new Map();
    for (const y of liste) { const k = y.yazar || `${y.ad}|${y.anonim ? 1 : 0}`; if (!kisiler.has(k)) kisiler.set(k, []); kisiler.get(k).push(y); }
    for (const l of [...kisiler.values()].sort((a, b) => String(a[0].ad).localeCompare(String(b[0].ad), "tr"))) {
      const d = el("details", "yk-grup yk-kisi"); d.open = kisiler.size <= 3 || !!durum.ara;
      const engel = modr.engelliler.find((u) => u.yazar === l[0].yazar);
      d.append(el("summary", null, `👤 ${l[0].ad}${l.every((y) => y.anonim) ? " (anonim)" : ""} (${l.length})${engel ? " · ⛔ engelli" : ""}`));
      const ic = el("div", "yk-grup-liste");
      if (!modr.hata) {
        const satir = el("div", "yk-arac");
        if (engel) satir.append(dg("✅ Yorum engelini kaldır", "yk-kucuk", () => engelKaldir(engel.yazar)));
        else {
          const sure = el("select", "yk-girdi"); sure.setAttribute("aria-label", `${l[0].ad} için engel süresi`);
          [["1", "1 gün"], ["7", "7 gün"], ["30", "30 gün"], ["0", "süresiz"]].forEach(([v, ad]) => { const o = el("option", null, ad); o.value = v; sure.append(o); }); sure.value = "7";
          satir.append(sure, dg("⛔ Yorum engelle", "yk-kucuk yk-tehlike", () => { if (window.confirm(`${l[0].ad} adlı üye yorum yazamasın mı? (${sure.options[sure.selectedIndex].text})`)) moderasyonIslemi("yorum_uye_engelle", { p_yorum_id: l[0].id, p_gun: Number(sure.value) }, "✔ Üye yorumdan engellendi."); }));
        }
        ic.append(satir);
      }
      if (l.length > 1) {
        const toplu = el("div", "yk-eylem"), gizle = l.some((y) => !y.gizli);
        toplu.append(dg(gizle ? "🙈 Hepsini gizle" : "👁 Hepsini göster", "yk-kucuk", () => topluIslem(l, (y) => supabase.rpc("yorum_gizle", { p_id: y.id, p_gizli: gizle }))),
          dg("🗑 Hepsini sil", "yk-kucuk yk-tehlike", () => { if (window.confirm(`${l[0].ad} adlı kullanıcının buradaki ${l.length} yorumu kalıcı olarak silinsin mi?`)) topluIslem(l, (y) => supabase.rpc("yorum_sil", { p_id: y.id })); }));
        ic.append(toplu);
      }
      l.forEach((y) => ic.append(yorumSatiri(y))); d.append(ic); kap.append(d);
    }
  }
  async function topluIslem(liste, is) {
    let hata = null;
    for (const y of liste) { const r = await is(y); if (r.error) { hata = r.error; if (!/bulunamad/i.test(r.error.message || "")) break; hata = null; } }   // üst yorum silinince yanıtı da gitmiş olabilir
    await yukle(); if (hata) bildir(trHata(hata), true);
  }
  function ciz() {
    alan.replaceChildren();
    const say = { blog: 0, proje: 0, liste: 0, diger: 0 }; veri.forEach((y) => { say[turBul(y.icerik_anahtari)]++; });
    [...turCubuk.children].forEach((b, i) => { b.textContent = `${TURLER[i][1]} (${say[TURLER[i][0]]})`; b.setAttribute("aria-pressed", String(durum.tur === TURLER[i][0])); });
    const tumu = veri.filter((y) => turBul(y.icerik_anahtari) === durum.tur && (durum.gorunurluk === "hepsi" || !!y.gizli === (durum.gorunurluk === "gizli")));
    listeCubuk.hidden = durum.tur !== "liste";
    listeCubuk.replaceChildren(...LISTE.map(([id, ad]) => { const b = dg(`${ad} (${tumu.filter((y) => y.icerik_anahtari.startsWith(`/kayit/${id}/`)).length})`, "yk-sekme", () => { durum.liste = id; ciz(); }); b.dataset.rota = id; b.setAttribute("aria-pressed", String(durum.liste === id)); return b; }));
    const secili = durum.tur === "liste" ? tumu.filter((y) => y.icerik_anahtari.startsWith(`/kayit/${durum.liste}/`)) : tumu, gruplar = new Map();
    secili.forEach((y) => { if (!gruplar.has(y.icerik_anahtari)) gruplar.set(y.icerik_anahtari, []); gruplar.get(y.icerik_anahtari).push(y); });
    if (!gruplar.size) { alan.append(el("p", "yk-soluk", durum.ara ? "Aramaya uyan yorum yok." : "Bu bölümde yorum yok.")); return; }
    const enYeni = (l) => l.reduce((m, y) => (y.tarih > m ? y.tarih : m), "");
    const enEski = (l) => l.reduce((m, y) => (!m || y.tarih < m ? y.tarih : m), "");
    const gSira = { baslik: (a, b) => baslikBul(a[0]).localeCompare(baslikBul(b[0]), "tr"), yeni: (a, b) => enYeni(b[1]).localeCompare(enYeni(a[1])), eski: (a, b) => enEski(a[1]).localeCompare(enEski(b[1])), cok: (a, b) => b[1].length - a[1].length || baslikBul(a[0]).localeCompare(baslikBul(b[0]), "tr") }[durum.sira];
    [...gruplar.entries()].sort(gSira).forEach(([adres, liste]) => {
      liste = [...liste].sort((a, b) => (durum.sira === "eski" ? a.tarih.localeCompare(b.tarih) : b.tarih.localeCompare(a.tarih)));
      const d = el("details", "yk-grup"); d.open = gruplar.size <= 3 || !!durum.ara;
      const s = el("summary", null, `${baslikBul(adres)} (${liste.length})`), a = el("a", "yk-link", durum.tur === "liste" ? " ↗ kayda git" : " ↗ yazıya git"); a.href = adres; s.append(a); d.append(s);
      const g = el("div", "yk-grup-liste");
      if (durum.ana === "yonetim") kullaniciGruplari(g, liste); else liste.forEach((y) => g.append(yorumSatiri(y)));
      if (durum.ana === "yonetim" && !modr.hata) {
        const kapali = modr.kapali_sayfalar.includes(adres), satir = el("div", "yk-eylem");
        if (kapali) s.append(el("span", "yk-rozet", "🔒 yoruma kapalı"));
        satir.append(dg(kapali ? "🔓 Sayfayı yoruma aç" : "🔒 Bu sayfayı yoruma kapat", "yk-kucuk", () => sayfaKapat(adres, !kapali)));
        g.prepend(satir);
      }
      d.append(g); alan.append(d);
    });
  }
  let z; ara.addEventListener("input", () => { clearTimeout(z); z = setTimeout(() => { durum.ara = ara.value.trim(); yukle(); }, 300); });
  const kutu = el("details", "yk-kutu"); kutu.append(el("summary", null, "🏷 Takma ad"));
  const takma = el("input", "yk-girdi"); takma.type = "text"; takma.maxLength = 40; takma.placeholder = "Yeni takma ad (boş = adıma dön)"; takma.setAttribute("aria-label", "Takma ad");
  const takmaBtn = dg("🏷 Takma adı uygula", "yk-kucuk", async () => { const r = await supabase.rpc("yorum_takma_ad_degistir", { p_ad: takma.value }); if (r.error) bildir(trHata(r.error), true); else { bildir(`✔ ${r.data} yorumda görünen ad güncellendi (anonim yorumlar değişmez).`); await yukle(); } });
  const arac2 = el("div", "yk-arac"); arac2.append(takma, takmaBtn);
  kutu.append(el("p", "yk-soluk", "Takma adın, anonim olmayan tüm yorumlarında görünür; istediğin zaman değiştirebilirsin. Yorumlarını yedeklemek/geri yüklemek için Yedekleme & Verilerim bölümünü kullan."), arac2);
  sekmeCiz(); yonetimGorunumu(); kok.replaceChildren(anaCubuk, kutu, yonetimKutu, turCubuk, listeCubuk, arac, alan, mesaj); await yukle();
}
kur().catch((h) => { console.error("yorumlarim.js:", h); if (kok) kok.textContent = "Yorumlar yüklenemedi."; });
