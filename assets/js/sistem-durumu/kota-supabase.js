// Sistem Durumu › Supabase Kotaları (migration 0195: sistem_kotalari / sistem_kota_notu_yaz).
// Yalnızca Site Sahibi ve (Yetki Ayarları anahtarı açıksa) Yönetici görür. SQL'den ölçülebilenler canlı gelir;
// egress / edge çağrısı / realtime SQL'den ölçülemez → Supabase Dashboard › Usage sayfasından elle girilir.
// CSP uyumlu: innerHTML / satır içi stil yok.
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
const VARSAYILAN = { db: 500 * MB, depo: 1 * GB, mau: 50000, egress: 5 * GB, edge: 500000, realtimeMesaj: 2000000, realtimeEsZamanli: 200 };
let SINIRLAR = { ...VARSAYILAN };
// Düzenlenebilir sınır tanımları: [anahtar(SQL), SINIRLAR alanı, başlık, birim]. Birim GB ise bayt cinsinden saklanır.
const SINIR_TANIMLARI = [
  ["db_bayt", "db", "Veritabanı boyutu", "GB"], ["depo_bayt", "depo", "Depolama (Storage)", "GB"], ["mau", "mau", "Aylık aktif kullanıcı", "adet"],
  ["egress_bayt", "egress", "Çıkış trafiği (egress, ay)", "GB"], ["edge_cagri", "edge", "Edge Function çağrıları (ay)", "adet"],
  ["realtime_mesaj", "realtimeMesaj", "Realtime mesajları (ay)", "adet"], ["realtime_es_zamanli", "realtimeEsZamanli", "Realtime eşzamanlı bağlantı", "adet"],
];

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
      govde.replaceChildren(el("p", { class: "kt-hata", text: `Kotalar okunamadı: ${error?.message || "boş yanıt"}. 0195 migration'ı çalıştırıldı mı?` }));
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
    const kartlar = [
      satir("Veritabanı boyutu", bayt(data.db_bayt), data.db_bayt, SINIRLAR.db, bayt(SINIRLAR.db), "Anlık. Ücretsiz planda 500 MB; dolunca salt-okunur olabilir."),
      satir("Depolama (Storage)", bayt(data.depo_bayt), data.depo_bayt, SINIRLAR.depo, bayt(SINIRLAR.depo), "Anlık. R2 dosyaları burada sayılmaz."),
      satir("Aylık aktif kullanıcı (son 30 gün giriş)", sayi(data.aylik_aktif_kullanici), data.aylik_aktif_kullanici, SINIRLAR.mau, sayi(SINIRLAR.mau), `Toplam kayıtlı kullanıcı: ${sayi(data.toplam_kullanici)}. Resmî MAU ölçümü Dashboard'dadır; bu, son girişe göre yaklaşık değerdir.`),
      satir("Veritabanı bağlantıları", sayi(data.baglanti), data.baglanti, data.maks_baglanti, sayi(data.maks_baglanti), "Anlık; havuz (pooler) bağlantıları da dahildir."),
    ];
    const manuelSatir = (anahtar, baslik, sinir, birim, not) => {
      const girdi = el("input", { type: "text", inputmode: "text", autocomplete: "off", class: "kt-girdi", "aria-label": `${baslik} (${birim === "GB" ? "örn. 500 MB, 1,5 GB, 1 GB 300 MB" : "adet"})`, placeholder: birim === "GB" ? "örn. 1 GB 300 MB" : "adet" });
      if (mv(anahtar) != null) girdi.value = birim === "GB" ? boyutYaz(mv(anahtar)) : String(mv(anahtar));
      const ipucu = el("small", { class: "muted kt-ipucu", role: "status" });
      girdi.addEventListener("input", () => { const c = birim === "GB" ? boyutCoz(girdi.value, "GB") : sayiCozAdet(girdi.value); ipucu.textContent = !girdi.value.trim() ? "" : c == null ? "⚠ Anlaşılamadı (örn. 500 MB, 0,5 GB, 1 GB 300 MB)" : `= ${birim === "GB" ? bayt(c) : sayi(c)}`; });
      const kaydet = el("button", { type: "button", class: "sd-btn" }, "Kaydet");
      kaydet.addEventListener("click", async () => {
        const v = birim === "GB" ? boyutCoz(girdi.value, "GB") : sayiCozAdet(girdi.value);
        if (v == null) { girdi.focus(); girdi.dispatchEvent(new Event("input")); return; }
        kaydet.disabled = true;
        const { error: e } = await supabase.rpc("sistem_kota_notu_yaz", { p_anahtar: anahtar, p_deger: v });
        kaydet.disabled = false;
        if (e) { kaydet.textContent = "Hata"; return; }
        ciz();
      });
      return el("div", { class: "kt-manuel" }, satir(baslik, mv(anahtar) == null ? "girilmedi" : (birim === "GB" ? bayt(mv(anahtar)) : sayi(mv(anahtar))), mv(anahtar), sinir, birim === "GB" ? bayt(sinir) : sayi(sinir), not), el("div", { class: "kt-form" }, girdi, kaydet, ipucu));
    };
    const sinirPaneli = () => {
      const plan = el("input", { type: "text", class: "kt-girdi", maxlength: "40", "aria-label": "Plan adı", placeholder: "Pro, Team…" });
      plan.value = planAdi.startsWith("Ücretsiz (") ? "" : planAdi;
      const alanlar = SINIR_TANIMLARI.map(([k, alan, baslik, birim]) => {
        const g = el("input", { type: "text", autocomplete: "off", class: "kt-girdi", "aria-label": `${baslik} sınırı`, placeholder: birim === "GB" ? "örn. 8 GB, 500 MB, 1 GB 300 MB" : "adet" });
        g.value = birim === "GB" ? boyutYaz(SINIRLAR[alan]) : String(SINIRLAR[alan]);
        const ip = el("small", { class: "muted kt-ipucu", role: "status" });
        g.addEventListener("input", () => { const c = birim === "GB" ? boyutCoz(g.value, "GB") : sayiCozAdet(g.value); ip.textContent = c == null || c <= 0 ? "⚠ Anlaşılamadı" : `= ${birim === "GB" ? bayt(c) : sayi(c)}`; });
        return { k, alan, birim, g, etiket: el("label", { class: "kt-sinir-satir" }, el("span", { text: `${baslik} ${birim === "GB" ? "(MB / GB)" : "(adet)"}` }), g, ip) };
      });
      const durum = el("span", { class: "muted kt-not", role: "status" });
      const kaydet = el("button", { type: "button", class: "sd-btn" }, "Sınırları kaydet");
      const sifirla = el("button", { type: "button", class: "sd-btn" }, "Ücretsiz plana dön");
      kaydet.addEventListener("click", async () => {
        kaydet.disabled = sifirla.disabled = true; durum.textContent = "Kaydediliyor…";
        try {
          for (const a of alanlar) {
            const v = a.birim === "GB" ? boyutCoz(a.g.value, "GB") : sayiCozAdet(a.g.value);
            if (v == null || v <= 0) throw new Error(`“${a.g.value}” anlaşılamadı. Örnekler: 500 MB, 0,5 GB, 1 GB 300 MB.`);
            const { error: e } = await supabase.rpc("sistem_kota_limiti_yaz", { p_anahtar: a.k, p_deger: v, p_metin: null });
            if (e) throw e;
          }
          const { error: e2 } = await supabase.rpc("sistem_kota_limiti_yaz", { p_anahtar: "plan_adi", p_deger: null, p_metin: plan.value.trim() || null });
          if (e2) throw e2;
          await ciz();
        } catch (h) { durum.textContent = `Kaydedilemedi: ${h?.message || h} (0198 migration çalıştı mı?)`; kaydet.disabled = sifirla.disabled = false; }
      });
      sifirla.addEventListener("click", async () => {
        kaydet.disabled = sifirla.disabled = true;
        try { for (const [k] of [...SINIR_TANIMLARI, ["plan_adi"]]) { const { error: e } = await supabase.rpc("sistem_kota_limiti_yaz", { p_anahtar: k, p_deger: null, p_metin: null }); if (e) throw e; } await ciz(); }
        catch (h) { durum.textContent = `Sıfırlanamadı: ${h?.message || h}`; kaydet.disabled = sifirla.disabled = false; }
      });
      return el("details", { class: "kt-sinirlar" },
        el("summary", { text: `Plan ve sınırlar: ${planAdi} — düzenle` }),
        el("p", { class: "muted kt-not", text: "Ücretli plana geçince Supabase Dashboard › Usage'daki sınırları buraya gir; çubuklar bunlara göre hesaplanır." }),
        el("label", { class: "kt-sinir-satir" }, el("span", { text: "Plan adı" }), plan), ...alanlar.map((a) => a.etiket),
        el("div", { class: "kt-form" }, kaydet, sifirla, durum));
    };
    govde.replaceChildren(
      sinirPaneli(),
      ...kartlar,
      el("h4", { class: "kt-alt-baslik", text: "Elle girilenler (SQL'den ölçülemez)" }),
      el("p", { class: "muted", text: "Supabase Dashboard › Project Settings › Usage sayfasındaki güncel değeri gir; burada çubuk olarak izlenir." }),
      manuelSatir("egress_bayt", "Çıkış trafiği (egress, bu ay)", SINIRLAR.egress, "GB", "Ücretsiz planda 5 GB/ay."),
      manuelSatir("edge_cagri", "Edge Function çağrıları (bu ay)", SINIRLAR.edge, "adet", "Ücretsiz planda 500 bin/ay."),
      manuelSatir("realtime_mesaj", "Realtime mesajları (bu ay)", SINIRLAR.realtimeMesaj, "adet", "Ücretsiz planda 2 milyon/ay."),
      manuelSatir("realtime_es_zamanli", "Realtime eşzamanlı bağlantı (anlık tepe)", SINIRLAR.realtimeEsZamanli, "adet", "Ücretsiz planda 200."),
      el("h4", { class: "kt-alt-baslik", text: "En büyük tablolar" }),
      el("ul", { class: "kt-liste" }, ...(data.tablolar || []).map((t) => el("li", { text: `${t.ad} — ${bayt(t.bayt)}` }))),
      el("p", { class: "muted kt-not", text: `Ölçüm zamanı: ${new Date(data.zaman).toLocaleString("tr-TR")}. Sınırlar yukarıdaki «Plan ve sınırlar» bölümündeki değerlerdir (kaydedilmediyse Ücretsiz plan varsayılanı).` }));
  }
  yenile.addEventListener("click", ciz);
  ciz().catch((h) => govde.replaceChildren(el("p", { class: "kt-hata", text: String(h?.message || h) })));
  return kok;
}
