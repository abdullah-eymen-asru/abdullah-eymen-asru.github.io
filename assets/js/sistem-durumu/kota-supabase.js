// Sistem Durumu › Supabase Kotaları. Kalemler ve sıra, Supabase Dashboard › Usage sayfasıyla aynıdır.
// Yalnızca Site Sahibi ve (Yetki Ayarları anahtarı açıksa) Yönetici görür.
// Otomatik: veritabanı, depolama, MAU, bağlantılar (SQL, 0202) ve Edge Function çağrıları (sistem-yedek-worker › /supabase-kullanim).
// Egress, Cached Egress, Log Ingestion, Log Query ve Realtime değerlerini Supabase HİÇBİR API ile vermiyor; isteyen elle not eder.
// CSP uyumlu: innerHTML / satır içi stil yok.
import { workerUrl } from "../core/worker-envanteri.js";
const el = (t, oz = {}, ...c) => { const n = document.createElement(t); for (const [k, v] of Object.entries(oz)) { if (v == null || v === false) continue; if (k === "class") n.className = v; else if (k === "text") n.textContent = v; else n.setAttribute(k, v === true ? "" : v); } n.append(...c.filter((x) => x != null)); return n; };

// Supabase ÜCRETSİZ plan varsayılan sınırları (plan yükseltildiyse çubuklar yanıltıcı olabilir; gerçek kaynak: Dashboard › Usage).
const MB = 1024 * 1024, GB = 1024 * MB;

const BIRIMLER = { b: 1, kb: 1024, mb: MB, gb: GB, tb: 1024 * GB };
/** "500 MB", "0,5 GB", "1 GB 300 MB", "1.5gb" → bayt. Birimsiz sayı → varsayilan birim ("GB"/"MB"). Hatalıysa null. */
export function boyutCoz(metin, varsayilan = "GB") {
  const t = String(metin ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  if (!t) return null;
  if (/^[\d.,]+$/.test(t)) { const v = sayiCoz(t); return v == null ? null : Math.round(v * BIRIMLER[varsayilan.toLowerCase()]); }
  const re = /([\d.,]+)\s*(tb|gb|mb|kb|b)\b/g; let toplam = 0, n = 0, son = 0, m;
  while ((m = re.exec(t))) {
    if (t.slice(son, m.index).replace(/[+\s,ve]|and/g, "")) return null;
    const v = sayiCoz(m[1]); if (v == null) return null;
    toplam += v * BIRIMLER[m[2]]; n++; son = re.lastIndex;
  }
  if (!n || t.slice(son).replace(/[+\s]/g, "")) return null;
  return Math.round(toplam);
}
/** "1.250" (binlik) ile "0,5"/"0.5" (ondalık) ayrımı: virgül her zaman ondalık; tek noktadan sonra tam 3 hane = binlik. */
function sayiCoz(x) {
  let t = x.trim();
  if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, "");
  const v = Number(t); return Number.isFinite(v) && v >= 0 ? v : null;
}
/** bayt → "1 GB 300 MB" gibi okunur metin (girişle aynı biçim). */
export function boyutYaz(b) {
  b = Math.round(Number(b) || 0); if (b <= 0) return "0 MB";
  const parca = []; const gb = Math.floor(b / GB), mb = Math.round((b - gb * GB) / MB);
  if (gb) parca.push(`${gb} GB`); if (mb) parca.push(`${mb} MB`);
  if (!parca.length) return `${Math.round(b / 1024)} KB`;
  return parca.join(" ").replace(/^0 GB /, "");
}
const sayiCozAdet = (m) => { const v = sayiCoz(String(m ?? "").trim().replace(/\s/g, "")); return v == null ? null : Math.round(v); };
const VARSAYILAN = { db: 500 * MB, depo: 1 * GB, mau: 50000, egress: 5 * GB, cached: 5 * GB, edge: 500000, realtimeMesaj: 2000000, realtimeEsZamanli: 200, logAlim: 1 * GB, logSorgu: 100 * GB, ucuncu: 50000 };
let SINIRLAR = { ...VARSAYILAN };
// Düzenlenebilir sınır tanımları: [anahtar(SQL), SINIRLAR alanı, başlık, birim]. Birim GB ise bayt cinsinden saklanır.
const SINIR_TANIMLARI = [
  ["log_alim_bayt", "logAlim", "Log alımı (Log Ingestion)", "GB"], ["db_bayt", "db", "Veritabanı boyutu (Database Size)", "GB"],
  ["edge_cagri", "edge", "Edge Function çağrıları (Edge Function Invocations)", "adet"],
  ["realtime_es_zamanli", "realtimeEsZamanli", "Eşzamanlı gerçek zamanlı bağlantı (Realtime Concurrent Peak Connections)", "adet"],
  ["egress_bayt", "egress", "Çıkış trafiği (Egress)", "GB"], ["mau", "mau", "Aylık aktif kullanıcı (Monthly Active Users)", "adet"],
  ["cached_egress_bayt", "cached", "Önbellekten çıkış trafiği (Cached Egress)", "GB"],
  ["ucuncu_taraf_mau", "ucuncu", "Üçüncü taraf aktif kullanıcı (Monthly Active Third-Party Users)", "adet"],
  ["depo_bayt", "depo", "Depolama boyutu (Storage Size)", "GB"], ["realtime_mesaj", "realtimeMesaj", "Gerçek zamanlı mesaj (Realtime Messages)", "adet"],
  ["log_sorgu_bayt", "logSorgu", "Log sorgulama (Log Query)", "GB"],
];
const USAGE_ADRESI = "https://supabase.com/dashboard/org/_/usage";

function bayt(b) { if (b == null) return "—"; const u = ["B", "KB", "MB", "GB", "TB"]; let i = 0, v = Number(b); while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; } return `${v.toFixed(i ? 1 : 0)} ${u[i]}`; }
const sayi = (n) => (n == null ? "—" : Number(n).toLocaleString("tr-TR"));

function cubuk(deger, sinir) {
  const oran = deger == null || !sinir ? null : Math.min(100, (deger / sinir) * 100);
  const sev = oran == null ? "yok" : oran >= 90 ? "kirmizi" : oran >= 70 ? "sari" : "yesil";
  const ic = el("div", { class: `kt-cubuk-ic kt-${sev}` });
  ic.style.width = `${oran ?? 0}%`;   // dinamik genişlik: CSSOM üzerinden (CSP'de style özniteliği değil)
  return { kap: el("div", { class: "kt-cubuk", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(Math.round(oran ?? 0)) }, ic), oran };
}

function satir(baslik, degerMetni, deger, sinir, sinirMetni, not) {
  const { kap, oran } = cubuk(deger, sinir);
  return el("div", { class: "kt-satir" },
    el("div", { class: "kt-ust" }, el("strong", { text: baslik }), el("span", { text: `${degerMetni}${sinirMetni ? ` / ${sinirMetni}` : ""}${oran != null ? ` · %${oran.toFixed(oran < 10 ? 1 : 0)}` : ""}` })),
    kap, not ? el("p", { class: "muted kt-not", text: not }) : null);
}

export function supabaseKotaKutusu({ supabase }) {
  const kok = el("section", { class: "kt-kutu", "aria-label": "Supabase kotaları" });
  const govde = el("div", { class: "kt-govde" }, el("p", { class: "muted", text: "Kotalar okunuyor…" }));
  const yenile = el("button", { type: "button", class: "sd-btn" }, "⟳ Yenile");
  kok.append(el("h3", { class: "sd-bolum-baslik", text: "Supabase kotaları (aylık ve anlık)" }), govde, el("div", { class: "sd-eylemler" }, yenile));

  async function ciz() {
    yenile.disabled = true;
    const { data, error } = await supabase.rpc("sistem_kotalari");
    yenile.disabled = false;
    if (error || !data) {
      govde.replaceChildren(el("p", { class: "kt-hata", text: `Kotalar okunamadı: ${error?.message || "boş yanıt"}. 0195 ve 0202 migration'ları çalıştırıldı mı?` }));
      return;
    }
    let planAdi = "Ücretsiz (varsayılan)";
    try {
      const { data: lim } = await supabase.rpc("sistem_kota_limitleri_oku");
      SINIRLAR = { ...VARSAYILAN };
      for (const [k, alan] of SINIR_TANIMLARI) if (lim?.[k]?.deger != null && Number(lim[k].deger) > 0) SINIRLAR[alan] = Number(lim[k].deger);
      if (lim?.plan_adi?.metin) planAdi = lim.plan_adi.metin;
    } catch { /* 0198 çalışmadıysa varsayılan sınırlar */ }
    const m = data.manuel || {};
    const mv = (k) => (m[k]?.deger != null ? Number(m[k].deger) : null);
    const donem = data.donem_basi ? new Date(data.donem_basi) : null;
    const otomatik = (n) => el("span", { class: "kt-rozet kt-rozet-oto", text: n });
    const kart = (rozet, ...icerik) => { const k = satir(...icerik); k.querySelector(".kt-ust strong").append(" ", rozet); return k; };

    // Supabase'in API ile vermediği değerler: çubuk + isteğe bağlı elle not (son girildiği tarihle).
    const elle = (anahtar, baslik, sinir, birim, not) => {
      const yazili = mv(anahtar) == null ? "henüz not edilmedi" : (birim === "GB" ? bayt(mv(anahtar)) : sayi(mv(anahtar)));
      const tarih = m[anahtar]?.guncelleme ? ` Son not: ${new Date(m[anahtar].guncelleme).toLocaleDateString("tr-TR")}.` : "";
      const girdi = el("input", { type: "text", autocomplete: "off", class: "kt-girdi", "aria-label": `${baslik} (elle)`, placeholder: birim === "GB" ? "örn. 0,07 GB" : "adet" });
      if (mv(anahtar) != null) girdi.value = birim === "GB" ? boyutYaz(mv(anahtar)) : String(mv(anahtar));
      const durum = el("small", { class: "muted kt-ipucu", role: "status" });
      const kaydet = el("button", { type: "button", class: "sd-btn" }, "Kaydet");
      kaydet.addEventListener("click", async () => {
        const v = birim === "GB" ? boyutCoz(girdi.value, "GB") : sayiCozAdet(girdi.value);
        if (v == null) { durum.textContent = "⚠ Anlaşılamadı (örn. 500 MB, 0,5 GB)"; girdi.focus(); return; }
        kaydet.disabled = true;
        const { error: e } = await supabase.rpc("sistem_kota_notu_yaz", { p_anahtar: anahtar, p_deger: v });
        kaydet.disabled = false;
        if (e) { durum.textContent = `Kaydedilemedi: ${e.message}`; return; }
        ciz();
      });
      const k = kart(el("span", { class: "kt-rozet", text: "API vermiyor" }), baslik, yazili, mv(anahtar), sinir, birim === "GB" ? bayt(sinir) : sayi(sinir), `${not}${tarih}`);
      k.append(el("details", { class: "kt-elle" }, el("summary", { text: "Panelden bakıp not et (isteğe bağlı)" }), el("div", { class: "kt-form" }, girdi, kaydet, durum)));
      return k;
    };
    const planDisi = (baslik) => el("div", { class: "kt-satir" }, el("div", { class: "kt-ust" }, el("strong", { text: baslik }), el("span", { class: "muted", text: "Ücretsiz planda yok (Not included in plan)" })));

    // Edge Function çağrıları: Worker'dan (Supabase log API'si).
    const edgeYer = el("div");
    const edgeKarti = (deger, rozet, not) => kart(rozet, "Edge Function çağrıları (Edge Function Invocations)", deger == null ? "—" : sayi(deger), deger, SINIRLAR.edge, sayi(SINIRLAR.edge), not);
    edgeYer.append(edgeKarti(null, otomatik("okunuyor…"), "Supabase log kayıtlarından sayılıyor."));
    (async () => {
      try {
        const jeton = (await supabase.auth.getSession()).data?.session?.access_token || "";
        const r = await fetch(`${workerUrl("sistem-yedek-worker")}/supabase-kullanim${donem ? `?bas=${donem.toISOString().slice(0, 10)}` : ""}`, { cache: "no-store", headers: { Authorization: `Bearer ${jeton}` } });
        const j = await r.json().catch(() => null);
        if (!r.ok || !j) throw new Error(j?.error || `HTTP ${r.status}`);
        if (!j.yapilandirildi) { edgeYer.replaceChildren(edgeKarti(null, el("span", { class: "kt-rozet", text: "kurulum gerekli" }), `Otomatik sayım için sistem-yedek-worker'a ${j.eksik} ekle (rehber: Supabase kullanım sayımı).`)); return; }
        const gun = j.ilk_gun ? `${new Date(j.ilk_gun).toLocaleDateString("tr-TR")} gününden beri ${j.gun_sayisi} günün toplamı (daha eskisi Supabase'te saklanmıyor). Bugün: ${sayi(j.bugun)}.` : "Henüz ölçüm yok.";
        edgeYer.replaceChildren(edgeKarti(j.edge, otomatik(j.hata ? "son ölçüm" : "otomatik"), `${gun} Yalnızca bu proje.${j.hata ? ` Şu an okunamadı: ${j.hata}` : ""}`));
      } catch (h) { edgeYer.replaceChildren(edgeKarti(null, el("span", { class: "kt-rozet", text: "okunamadı" }), `sistem-yedek-worker'dan okunamadı: ${h.message}`)); }
    })();

    const sinirPaneli = () => {
      const plan = el("input", { type: "text", class: "kt-girdi", maxlength: "40", "aria-label": "Plan adı", placeholder: "Pro, Team…" });
      plan.value = planAdi.startsWith("Ücretsiz (") ? "" : planAdi;
      const gunGirdi = el("input", { type: "number", class: "kt-girdi", min: "1", max: "28", "aria-label": "Fatura döneminin başladığı gün" });
      gunGirdi.value = String(donem ? donem.getUTCDate() : 1);
      const alanlar = SINIR_TANIMLARI.map(([k, alan, baslik, birim]) => {
        const g = el("input", { type: "text", autocomplete: "off", class: "kt-girdi", "aria-label": `${baslik} sınırı`, placeholder: birim === "GB" ? "örn. 8 GB" : "adet" });
        g.value = birim === "GB" ? boyutYaz(SINIRLAR[alan]) : String(SINIRLAR[alan]);
        const ip = el("small", { class: "muted kt-ipucu", role: "status" });
        g.addEventListener("input", () => { const c = birim === "GB" ? boyutCoz(g.value, "GB") : sayiCozAdet(g.value); ip.textContent = c == null || c <= 0 ? "⚠ Anlaşılamadı" : `= ${birim === "GB" ? bayt(c) : sayi(c)}`; });
        return { k, birim, g, etiket: el("label", { class: "kt-sinir-satir" }, el("span", { text: baslik }), g, ip) };
      });
      const durum = el("span", { class: "muted kt-not", role: "status" });
      const kaydet = el("button", { type: "button", class: "sd-btn" }, "Sınırları kaydet");
      const sifirla = el("button", { type: "button", class: "sd-btn" }, "Ücretsiz plana dön");
      const yaz = async (anahtar, deger, metin = null) => { const { error: e } = await supabase.rpc("sistem_kota_limiti_yaz", { p_anahtar: anahtar, p_deger: deger, p_metin: metin }); if (e) throw e; };
      kaydet.addEventListener("click", async () => {
        kaydet.disabled = sifirla.disabled = true; durum.textContent = "Kaydediliyor…";
        try {
          const degerler = alanlar.map((a) => { const v = a.birim === "GB" ? boyutCoz(a.g.value, "GB") : sayiCozAdet(a.g.value); if (v == null || v <= 0) throw new Error(`“${a.g.value}” anlaşılamadı.`); return [a.k, v]; });
          const gun = Number(gunGirdi.value);
          if (!Number.isInteger(gun) || gun < 1 || gun > 28) throw new Error("Fatura günü 1–28 arası olmalı.");
          for (const [k, v] of degerler) await yaz(k, v);
          await yaz("fatura_gunu", gun);
          await yaz("plan_adi", null, plan.value.trim() || null);
          await ciz();
        } catch (h) { durum.textContent = `Kaydedilemedi: ${h?.message || h} (0202 migration çalıştı mı?)`; kaydet.disabled = sifirla.disabled = false; }
      });
      sifirla.addEventListener("click", async () => {
        kaydet.disabled = sifirla.disabled = true;
        try { for (const [k] of [...SINIR_TANIMLARI, ["plan_adi"]]) await yaz(k, null); await ciz(); }
        catch (h) { durum.textContent = `Sıfırlanamadı: ${h?.message || h}`; kaydet.disabled = sifirla.disabled = false; }
      });
      return el("details", { class: "kt-sinirlar" },
        el("summary", { text: `Plan ve sınırlar: ${planAdi} — düzenle` }),
        el("p", { class: "muted kt-not", text: "Ücretli plana geçince Dashboard › Usage'daki sınırları buraya gir; çubuklar bunlara göre hesaplanır." }),
        el("label", { class: "kt-sinir-satir" }, el("span", { text: "Plan adı" }), plan),
        el("label", { class: "kt-sinir-satir" }, el("span", { text: "Fatura dönemi başlangıç günü (Billing cycle)" }), gunGirdi),
        ...alanlar.map((a) => a.etiket), el("div", { class: "kt-form" }, kaydet, sifirla, durum));
    };

    govde.replaceChildren(
      sinirPaneli(),
      el("p", { class: "muted kt-not" }, `${donem ? `Fatura dönemi ${donem.toLocaleDateString("tr-TR")} gününden beri. ` : ""}Veritabanı boyutu proje başına; diğer kotalar organizasyondaki tüm projelerin toplamıdır. Resmî değerler: `, el("a", { href: USAGE_ADRESI, target: "_blank", rel: "noopener noreferrer", text: "Supabase Dashboard › Usage" })),
      el("div", { class: "kt-izgara" },
        elle("log_alim_bayt", "Log alımı (Log Ingestion)", SINIRLAR.logAlim, "GB", "Aylık. Silmek bu kotayı geri vermez."),
        kart(otomatik("anlık"), "Veritabanı boyutu (Database Size)", bayt(data.db_bayt), data.db_bayt, SINIRLAR.db, bayt(SINIRLAR.db), `Dashboard ile aynı ölçüm (tüm veritabanları). Bunun site veritabanı: ${bayt(data.site_db_bayt)}; kalanı Postgres'in sistem veritabanları.`),
        edgeYer,
        elle("realtime_es_zamanli", "Eşzamanlı gerçek zamanlı bağlantı (Realtime Concurrent Peak Connections)", SINIRLAR.realtimeEsZamanli, "adet", "Dönem içindeki en yüksek değer."),
        elle("egress_bayt", "Çıkış trafiği (Egress)", SINIRLAR.egress, "GB", "Aylık."),
        kart(otomatik("yaklaşık"), "Aylık aktif kullanıcı (Monthly Active Users)", sayi(data.aylik_aktif_kullanici), data.aylik_aktif_kullanici, SINIRLAR.mau, sayi(SINIRLAR.mau), `Bu dönemde giriş yapan ya da oturumu yenilenen üyeler. Toplam kayıtlı: ${sayi(data.toplam_kullanici)}.`),
        elle("cached_egress_bayt", "Önbellekten çıkış trafiği (Cached Egress)", SINIRLAR.cached, "GB", "Aylık."),
        kart(otomatik("kullanılmıyor"), "Üçüncü taraf aktif kullanıcı (Monthly Active Third-Party Users)", "0", 0, SINIRLAR.ucuncu, sayi(SINIRLAR.ucuncu), "Site harici kimlik sağlayıcı (Firebase, Auth0 vb.) kullanmıyor."),
        kart(otomatik("anlık"), "Depolama boyutu (Storage Size)", bayt(data.depo_bayt), data.depo_bayt, SINIRLAR.depo, bayt(SINIRLAR.depo), "Yalnızca Supabase Storage; R2 dosyaları sayılmaz."),
        elle("realtime_mesaj", "Gerçek zamanlı mesaj (Realtime Messages)", SINIRLAR.realtimeMesaj, "adet", "Aylık."),
        elle("log_sorgu_bayt", "Log sorgulama (Log Query)", SINIRLAR.logSorgu, "GB", "Aylık."),
        planDisi("Aylık aktif SSO kullanıcısı (Monthly Active SSO Users)"),
        planDisi("Depolama görsel dönüştürme (Storage Image Transformations)"),
        kart(otomatik("anlık"), "Veritabanı bağlantıları (Database Connections)", sayi(data.baglanti), data.baglanti, data.maks_baglanti, sayi(data.maks_baglanti), "Havuz (Pooler) bağlantıları dahil. Usage sayfasında yer almaz.")),
      el("h4", { class: "kt-alt-baslik", text: "En büyük tablolar (Largest tables)" }),
      el("ul", { class: "kt-liste" }, ...(data.tablolar || []).map((t) => el("li", { text: `${t.ad} — ${bayt(t.bayt)}` }))),
      el("p", { class: "muted kt-not", text: `Ölçüm zamanı: ${new Date(data.zaman).toLocaleString("tr-TR")}.` }));
  }
  yenile.addEventListener("click", ciz);
  ciz().catch((h) => govde.replaceChildren(el("p", { class: "kt-hata", text: String(h?.message || h) })));
  return kok;
}
