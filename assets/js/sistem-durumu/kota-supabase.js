// Sistem Durumu › Supabase Kotaları (migration 0195: sistem_kotalari / sistem_kota_notu_yaz).
// Yalnızca Site Sahibi ve (Yetki Ayarları anahtarı açıksa) Yönetici görür. SQL'den ölçülebilenler canlı gelir;
// egress / edge çağrısı / realtime SQL'den ölçülemez → Supabase Dashboard › Usage sayfasından elle girilir.
// CSP uyumlu: innerHTML / satır içi stil yok.
const el = (t, oz = {}, ...c) => { const n = document.createElement(t); for (const [k, v] of Object.entries(oz)) { if (v == null || v === false) continue; if (k === "class") n.className = v; else if (k === "text") n.textContent = v; else n.setAttribute(k, v === true ? "" : v); } n.append(...c.filter((x) => x != null)); return n; };

// Supabase ÜCRETSİZ plan varsayılan sınırları (plan yükseltildiyse çubuklar yanıltıcı olabilir; gerçek kaynak: Dashboard › Usage).
const MB = 1024 * 1024, GB = 1024 * MB;
const SINIRLAR = { db: 500 * MB, depo: 1 * GB, mau: 50000, egress: 5 * GB, edge: 500000, realtimeMesaj: 2000000, realtimeEsZamanli: 200 };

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
    const m = data.manuel || {};
    const mv = (k) => (m[k]?.deger != null ? Number(m[k].deger) : null);
    const kartlar = [
      satir("Veritabanı boyutu", bayt(data.db_bayt), data.db_bayt, SINIRLAR.db, bayt(SINIRLAR.db), "Anlık. Ücretsiz planda 500 MB; dolunca salt-okunur olabilir."),
      satir("Depolama (Storage)", bayt(data.depo_bayt), data.depo_bayt, SINIRLAR.depo, bayt(SINIRLAR.depo), "Anlık. R2 dosyaları burada sayılmaz."),
      satir("Aylık aktif kullanıcı (son 30 gün giriş)", sayi(data.aylik_aktif_kullanici), data.aylik_aktif_kullanici, SINIRLAR.mau, sayi(SINIRLAR.mau), `Toplam kayıtlı kullanıcı: ${sayi(data.toplam_kullanici)}. Resmî MAU ölçümü Dashboard'dadır; bu, son girişe göre yaklaşık değerdir.`),
      satir("Veritabanı bağlantıları", sayi(data.baglanti), data.baglanti, data.maks_baglanti, sayi(data.maks_baglanti), "Anlık; havuz (pooler) bağlantıları da dahildir."),
    ];
    const manuelSatir = (anahtar, baslik, sinir, birim, not) => {
      const girdi = el("input", { type: "number", min: "0", step: "any", class: "kt-girdi", "aria-label": `${baslik} (${birim})`, placeholder: birim });
      if (mv(anahtar) != null) girdi.value = String(birim === "GB" ? (mv(anahtar) / GB).toFixed(2) : mv(anahtar));
      const kaydet = el("button", { type: "button", class: "sd-btn" }, "Kaydet");
      kaydet.addEventListener("click", async () => {
        const v = Number(girdi.value);
        if (!Number.isFinite(v) || v < 0) { girdi.focus(); return; }
        kaydet.disabled = true;
        const { error: e } = await supabase.rpc("sistem_kota_notu_yaz", { p_anahtar: anahtar, p_deger: birim === "GB" ? Math.round(v * GB) : v });
        kaydet.disabled = false;
        if (e) { kaydet.textContent = "Hata"; return; }
        ciz();
      });
      return el("div", { class: "kt-manuel" }, satir(baslik, mv(anahtar) == null ? "girilmedi" : (birim === "GB" ? bayt(mv(anahtar)) : sayi(mv(anahtar))), mv(anahtar), sinir, birim === "GB" ? bayt(sinir) : sayi(sinir), not), el("div", { class: "kt-form" }, girdi, kaydet));
    };
    govde.replaceChildren(
      ...kartlar,
      el("h4", { class: "kt-alt-baslik", text: "Elle girilenler (SQL'den ölçülemez)" }),
      el("p", { class: "muted", text: "Supabase Dashboard › Project Settings › Usage sayfasındaki güncel değeri gir; burada çubuk olarak izlenir." }),
      manuelSatir("egress_bayt", "Çıkış trafiği (egress, bu ay)", SINIRLAR.egress, "GB", "Ücretsiz planda 5 GB/ay."),
      manuelSatir("edge_cagri", "Edge Function çağrıları (bu ay)", SINIRLAR.edge, "adet", "Ücretsiz planda 500 bin/ay."),
      manuelSatir("realtime_mesaj", "Realtime mesajları (bu ay)", SINIRLAR.realtimeMesaj, "adet", "Ücretsiz planda 2 milyon/ay."),
      manuelSatir("realtime_es_zamanli", "Realtime eşzamanlı bağlantı (anlık tepe)", SINIRLAR.realtimeEsZamanli, "adet", "Ücretsiz planda 200."),
      el("h4", { class: "kt-alt-baslik", text: "En büyük tablolar" }),
      el("ul", { class: "kt-liste" }, ...(data.tablolar || []).map((t) => el("li", { text: `${t.ad} — ${bayt(t.bayt)}` }))),
      el("p", { class: "muted kt-not", text: `Ölçüm zamanı: ${new Date(data.zaman).toLocaleString("tr-TR")}. Sınırlar Ücretsiz plan varsayılanıdır; planın farklıysa resmî değerler için Dashboard › Usage'a bak.` }));
  }
  yenile.addEventListener("click", ciz);
  ciz().catch((h) => govde.replaceChildren(el("p", { class: "kt-hata", text: String(h?.message || h) })));
  return kok;
}
