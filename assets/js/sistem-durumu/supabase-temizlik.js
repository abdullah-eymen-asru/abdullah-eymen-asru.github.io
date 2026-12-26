// Sistem Durumu › Supabase Temizlik (yalnızca Site Sahibi; migration 0202).
// Veritabanında yer tutan kayıt tabloları klasör gibi gösterilir: klasör (kaynak) → ay → kayıt. Tek tek ya da toplu silinir.
// Supabase'in platform logları (Dashboard › Logs) silinemez: hiçbir API bunu sunmaz. CSP uyumlu: innerHTML yok.
import { onayIste } from "../sistem-yedek/ortak.js";

const el = (t, oz = {}, ...c) => { const n = document.createElement(t); for (const [k, v] of Object.entries(oz)) { if (v == null || v === false) continue; if (k === "class") n.className = v; else if (k === "text") n.textContent = v; else n.setAttribute(k, v === true ? "" : v); } n.append(...c.filter((x) => x != null)); return n; };

const KAYNAKLAR = {
  auth_denetim: ["Oturum açma kayıtları (Auth Audit Logs)", "Giriş, çıkış, parola ve 2FA olayları. Yeni kayıt istemiyorsan: Dashboard › Authentication › Audit Logs › “Write audit logs to the database” kapat."],
  cron_gecmisi: ["Zamanlanmış görev geçmişi (Cron Job Run Details)", "pg_cron görevlerinin çalışma kayıtları. Çalışmakta olanlar silinmez."],
  http_yanitlari: ["Giden istek yanıtları (HTTP Responses, pg_net)", "Veritabanının gönderdiği isteklerin yanıtları."],
  icerik_denetim: ["İçerik yayın denetimi (Content Audit Log)", "GitHub içerik değişiklikleri: kim, neyi, ne zaman."],
  site_ayarlari: ["Site ayarı değişiklikleri (Site Settings Log)", "Ayar güncellemeleri ve önizleme izinleri."],
  yonetici_denetim: ["Yönetici denetimi (Admin Review Log)", "Askıya alma, oylama ve karar olayları."],
  sistem_islem: ["Sistem işlemleri (System Operation Logs)", "Silme, temizleme, geri yükleme işlemleri. Son 1 günde yarım kalanlar korunur."],
  yedek_indirme: ["Yedek indirme kayıtları (Export Logs)", "Kim hangi yedeği indirdi. Son 1 günde yarım kalanlar korunur."],
  dosya_indirme: ["Dosya indirme kayıtları (Download Logs)", "Paylaşılan dosyaların indirilme kayıtları."],
  turnstile: ["İnsan doğrulaması olayları (Turnstile Events)", "Bot koruması sonuçları."],
  oturum_risk: ["Oturum risk olayları (Session Risk Events)", "Hareketsizlik, uzaktan sonlandırma vb."],
  hesap_sorgu: ["Hesap sorgu sayaçları (Account Lookup Requests)", "Hız sınırlama izleri. Son 1 günün kayıtları sınır için korunur."],
};
const bayt = (b) => { const u = ["B", "KB", "MB", "GB"]; let i = 0, v = Number(b) || 0; while (v >= 1024 && i < 3) { v /= 1024; i++; } return `${v.toFixed(i ? 1 : 0)} ${u[i]}`; };
const sayi = (n) => Number(n || 0).toLocaleString("tr-TR");
const ayAdi = (a) => new Date(`${a}-01T00:00:00Z`).toLocaleDateString("tr-TR", { month: "long", year: "numeric", timeZone: "UTC" });
const zamanMetni = (z) => new Date(z).toLocaleString("tr-TR", { dateStyle: "medium", timeStyle: "medium" });
const kisalt = (s, n = 140) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Kaydın okunur adı: ne oldu + kim/neyle ilgili. */
export function kayitBasligi(kaynak, d = {}) {
  const p = d.payload || {};
  const secim = {
    auth_denetim: [p.action, p.actor_username || p.actor_id, d.ip_address],
    cron_gecmisi: [d.status, d.command, d.return_message],
    http_yanitlari: [d.status_code && `HTTP ${d.status_code}`, d.error_msg || d.content_type],
    icerik_denetim: [d.yontem, d.hedef_yol, d.sonuc, d.aktor_email],
    site_ayarlari: [d.ozet, d.actor_bilgi?.email],
    yonetici_denetim: [d.olay],
    sistem_islem: [d.tur, d.durum, d.eposta],
    yedek_indirme: [d.durum, d.kullanici_eposta, Array.isArray(d.indirilen_bilesenler) ? d.indirilen_bilesenler.join(", ") : ""],
    dosya_indirme: [d.dosya_adi],
    turnstile: [d.tur, d.sonuc, d.neden, d.sehir],
    oturum_risk: [d.tur],
    hesap_sorgu: ["Hesap sorgusu"],
  }[kaynak] || [];
  return kisalt(secim.filter(Boolean).join(" · ") || "Kayıt");
}

export function supabaseTemizlikKutusu({ supabase }) {
  const kok = el("section", { class: "kt-kutu tz-kutu", "aria-label": "Supabase temizlik" });
  const agac = el("div", { class: "tz-agac" });
  const durum = el("p", { class: "muted", role: "status" });
  const ozetMetni = el("strong", { text: "Seçim yok" });
  const silDugme = el("button", { type: "button", class: "sd-btn tz-sil", disabled: true }, "Seçilenleri sil");
  const temizleDugme = el("button", { type: "button", class: "sd-btn", disabled: true }, "Seçimi kaldır");
  const tumuDugme = el("button", { type: "button", class: "sd-btn" }, "Tüm klasörleri seç");
  const yenile = el("button", { type: "button", class: "sd-btn" }, "⟳ Yenile");
  kok.append(
    el("h3", { class: "sd-bolum-baslik", text: "Supabase temizlik" }),
    el("p", { class: "muted kt-not", text: "Burada silinenler veritabanından kalıcı olarak gider ve veritabanı kotasında yer açar (Postgres alanı hemen küçültmeyebilir; önce yeni kayıtlar için yeniden kullanır). Supabase'in kendi platform logları (Dashboard › Logs) silinemez; saklama süresi dolunca kendiliğinden kaybolur ve silmek Log Ingestion kotasını geri vermez. Rıza geçmişi ve silme makbuzları yasal kanıt olduğu için listede yoktur." }),
    el("div", { class: "sd-eylemler" }, yenile, tumuDugme), durum, agac,
    el("div", { class: "tz-cubuk" }, ozetMetni, el("div", { class: "sd-eylemler" }, temizleDugme, silDugme)));

  let klasorler = [], okundu = false;
  const secim = new Map();                                   // kaynak → { tumu, aylar:Set, idler:Set }
  const sec = (k) => secim.get(k) || secim.set(k, { tumu: false, aylar: new Set(), idler: new Map() }).get(k);
  const ayToplami = (k, ay) => klasorler.find((x) => x.kaynak === k)?.aylar.find((a) => a.ay === ay)?.adet || 0;
  const klasorToplami = (k) => klasorler.find((x) => x.kaynak === k)?.aylar.reduce((t, a) => t + a.adet, 0) || 0;

  function secimSayisi() {
    let n = 0;
    for (const [k, s] of secim) {
      if (s.tumu) { n += klasorToplami(k); continue; }
      for (const ay of s.aylar) n += ayToplami(k, ay);
      for (const ay of s.idler.values()) if (!s.aylar.has(ay)) n++;
    }
    return n;
  }
  function yansit() {
    const n = secimSayisi();
    ozetMetni.textContent = n ? `${sayi(n)} kayıt seçili` : "Seçim yok";
    silDugme.disabled = temizleDugme.disabled = !n;
    for (const c of agac.querySelectorAll("input[type=checkbox]")) {
      const { kaynak, ay, kimlik } = c.dataset, s = secim.get(kaynak);
      const ust = kimlik ? !!(s?.tumu || s?.aylar.has(ay)) : ay ? !!s?.tumu : false;
      c.disabled = ust;
      c.checked = ust || (kimlik ? !!s?.idler.has(kimlik) : ay ? !!s?.aylar.has(ay) : !!s?.tumu);
      c.indeterminate = !c.checked && !kimlik && !!s && (ay ? [...s.idler.values()].includes(ay) : s.aylar.size + s.idler.size > 0);
    }
  }
  const kutucuk = (etiket, veri, degisti) => {
    const c = el("input", { type: "checkbox", "aria-label": etiket });
    Object.assign(c.dataset, veri);
    c.addEventListener("change", () => { degisti(c.checked); yansit(); });
    c.addEventListener("click", (e) => e.stopPropagation());
    return c;
  };

  function kayitSatiri(kaynak, ay, r) {
    const d = r.detay || {};
    const alanlar = Object.entries(d).filter(([, v]) => v != null && v !== "").map(([a, v]) => el("div", { class: "tz-alan" }, el("span", { class: "muted", text: a }), el("code", { text: typeof v === "object" ? JSON.stringify(v) : String(v) })));
    const baslik = kayitBasligi(kaynak, d);
    return el("li", { class: "tz-kayit" },
      kutucuk(`${baslik} kaydını seç`, { kaynak, ay, kimlik: r.id }, (on) => { const s = sec(kaynak); if (on) s.idler.set(r.id, ay); else s.idler.delete(r.id); }),
      el("div", { class: "tz-kayit-govde" },
        el("div", { class: "tz-kayit-ad", text: baslik }),
        el("small", { class: "muted", text: `${zamanMetni(r.zaman)} · No: ${kisalt(String(r.id), 13)}` }),
        el("details", {}, el("summary", { text: "Ayrıntı" }), ...alanlar)));
  }

  function ayDugumu(kaynak, { ay, adet }) {
    const liste = el("ul", { class: "tz-liste" });
    const daha = el("button", { type: "button", class: "sd-btn", hidden: true }, "Daha fazla göster");
    let ofset = 0, yukleniyor = false;
    async function yukle() {
      if (yukleniyor) return; yukleniyor = true; daha.disabled = true;
      const { data, error } = await supabase.rpc("sistem_log_listele", { p_kaynak: kaynak, p_ay: ay, p_ofset: ofset });
      yukleniyor = false; daha.disabled = false;
      if (error) { liste.append(el("li", { class: "kt-hata", text: `Okunamadı: ${error.message}` })); return; }
      liste.append(...(data || []).map((r) => kayitSatiri(kaynak, ay, r)));
      ofset += (data || []).length;
      daha.hidden = ofset >= adet || !(data || []).length;
      yansit();
    }
    daha.addEventListener("click", yukle);
    const d = el("details", { class: "tz-ay" },
      el("summary", {}, kutucuk(`${ayAdi(ay)} ayının tamamını seç`, { kaynak, ay }, (on) => { const s = sec(kaynak); if (on) s.aylar.add(ay); else { s.aylar.delete(ay); for (const [id, a] of s.idler) if (a === ay) s.idler.delete(id); } }), el("span", { text: `📁 ${ayAdi(ay)}` }), el("span", { class: "tz-say", text: `${sayi(adet)} kayıt` })),
      liste, daha);
    d.addEventListener("toggle", () => { if (d.open && !ofset) yukle(); });
    return d;
  }

  function klasorDugumu(k) {
    const [ad, aciklama] = KAYNAKLAR[k.kaynak] || [k.kaynak, ""];
    const toplam = k.aylar.reduce((t, a) => t + a.adet, 0);
    return el("details", { class: "tz-klasor" },
      el("summary", {}, kutucuk(`${ad} klasörünün tamamını seç`, { kaynak: k.kaynak }, (on) => { const s = sec(k.kaynak); s.tumu = on; s.aylar.clear(); s.idler.clear(); }), el("span", { class: "tz-ad", text: `📂 ${ad}` }), el("span", { class: "tz-say", text: `${sayi(toplam)} kayıt · ${bayt(k.bayt)}` })),
      el("p", { class: "muted kt-not", text: `${aciklama} Tablo (table): ${k.tablo}` }),
      k.hata ? el("p", { class: "kt-hata", text: `Okunamadı: ${k.hata}` }) : null,
      ...(toplam ? k.aylar.map((a) => ayDugumu(k.kaynak, a)) : [el("p", { class: "muted kt-not", text: "Silinebilecek kayıt yok." })]));
  }

  async function ciz() {
    yenile.disabled = true; durum.textContent = "Klasörler okunuyor…";
    const acik = new Set([...agac.querySelectorAll(".tz-klasor[open]")].map((d) => d.dataset.kaynak));
    const { data, error } = await supabase.rpc("sistem_log_klasorleri");
    yenile.disabled = false;
    if (error) { durum.textContent = `Okunamadı: ${error.message} (0202 migration çalıştı mı?)`; return; }
    okundu = true; klasorler = data || []; secim.clear();
    agac.replaceChildren(...klasorler.map((k) => { const d = klasorDugumu(k); d.dataset.kaynak = k.kaynak; d.open = acik.has(k.kaynak); return d; }));
    durum.textContent = `${sayi(klasorler.reduce((t, k) => t + k.aylar.reduce((x, a) => x + a.adet, 0), 0))} silinebilir kayıt · ${bayt(klasorler.reduce((t, k) => t + Number(k.bayt || 0), 0))} tablo alanı`;
    yansit();
  }

  tumuDugme.addEventListener("click", () => { for (const k of klasorler) if (k.aylar.length) { const s = sec(k.kaynak); s.tumu = true; s.aylar.clear(); s.idler.clear(); } yansit(); });
  temizleDugme.addEventListener("click", () => { secim.clear(); yansit(); });
  yenile.addEventListener("click", ciz);

  silDugme.addEventListener("click", async () => {
    const istek = [], ozet = [];
    for (const [kaynak, s] of secim) {
      const ad = KAYNAKLAR[kaynak]?.[0] || kaynak;
      if (s.tumu) { istek.push({ kaynak, tumu: true }); ozet.push(`📂 ${ad}: tamamı (${sayi(klasorToplami(kaynak))})`); continue; }
      for (const ay of s.aylar) { istek.push({ kaynak, ay }); ozet.push(`📁 ${ad} › ${ayAdi(ay)}: tamamı (${sayi(ayToplami(kaynak, ay))})`); }
      const idler = [...s.idler].filter(([, ay]) => !s.aylar.has(ay)).map(([id]) => id);
      if (idler.length) { istek.push({ kaynak, idler }); ozet.push(`${ad}: ${sayi(idler.length)} seçili kayıt`); }
    }
    if (!istek.length) return;
    if (!(await onayIste({ baslik: `${sayi(secimSayisi())} kayıt kalıcı olarak silinsin mi?`, metin: [...ozet, "Geri alınamaz. Gerekirse önce Sistem Yedeği'nden yedek al."], tamam: "Kalıcı sil", tehlike: true }))) return;
    silDugme.disabled = true; durum.textContent = "Siliniyor…";
    const { data, error } = await supabase.rpc("sistem_log_sil", { p_secim: istek });
    if (error) { durum.textContent = `Silinemedi (hiçbir kayıt silinmedi): ${error.message}`; silDugme.disabled = false; return; }
    await ciz();
    durum.textContent = `✅ ${sayi(data?.silinen)} kayıt silindi. ${durum.textContent}`;
  });

  return { kok, ac: () => { if (!okundu) ciz(); } };
}
