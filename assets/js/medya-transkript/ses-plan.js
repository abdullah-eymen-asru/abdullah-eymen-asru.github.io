/*
 * assets/js/medya-transkript/ses-plan.js — Transkript Stüdyosu · SES HAZIRLAMA PLANI (onay penceresi + konuşma netleştirme).
 *
 * Sorun: ses her seferinde sessizce sıkıştırılıyor, kullanıcı ne olacağını bilmiyor; sonuç beğenilmezse işi baştan yapıyordu.
 * Çözüm: iş başlamadan ÖNCE tek bir pencerede plan gösterilir (ne yapılacak, boyut/süre tahmini, avantaj ve dezavantajlar) ve onay alınır;
 * "bir daha sorma" denirse seçim bu tarayıcıda hatırlanır (⚙️ düğmesiyle istenen an değiştirilir). Orijinal dosyaya DOKUNULMAZ: tüm işlem
 * tarayıcı belleğindeki kopyada yapılır, sunucuya yalnızca hazırlanmış ses gider.
 *
 * Plan: { kbps: 32|48|64, iyilestir: boolean (konuşma netleştirme), hassas: boolean (hassas konuşmacı ayrımı) }
 * CSP: inline stil/işleyici yok; görünüm medya-transkript.css (.ts-plan-*).
 */
import { el } from "../donusturucu/ortak.js";
import { groqPlan, groqSureYaz, GROQ_LIMIT_SAYFASI } from "../core/groq-limitler.js";

export const PLAN_VARSAYILAN = Object.freeze({ kbps: 64, iyilestir: true, hassas: false });
const KALITELER = [
  { kbps: 32, ad: "Küçük (32 kbps)", not: "En küçük boyut, en hızlı yükleme; ancak sıkıştırma kayıplıdır — zor kayıtlarda kelime hatası artabilir." },
  { kbps: 48, ad: "Yüksek (48 kbps)", not: "Gürültülü, yankılı ya da kalabalık kayıtlarda daha net; boyut ~%50 büyür." },
  { kbps: 64, ad: "Doğruluk için önerilen (64 kbps)", not: "Whisper için en iyi denge: kelime doğruluğu belirgin artar; 20 dk ≈ 9,6 MB (25 MB sınırının altında)." },
];
const MB = 1024 * 1024;
const boyut = (b) => (b >= MB ? `${(b / MB).toFixed(b >= 10 * MB ? 0 : 1).replace(".", ",")} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const sureYazi = (sn) => { sn = Math.round(sn); const s = Math.floor(sn / 3600), d = Math.floor((sn % 3600) / 60); return s ? `${s} sa ${d} dk` : `${Math.max(1, d)} dk`; };

export function planOku(tercih) {
  const kbps = Number(tercih.oku("plan_kbps_v2", String(PLAN_VARSAYILAN.kbps)));
  return { kbps: KALITELER.some((k) => k.kbps === kbps) ? kbps : PLAN_VARSAYILAN.kbps, iyilestir: tercih.oku("plan_iyilestir", "1") === "1", hassas: tercih.oku("plan_hassas", "0") === "1" };
}
export function planYaz(tercih, p) { tercih.yaz("plan_kbps_v2", p.kbps); tercih.yaz("plan_iyilestir", p.iyilestir ? "1" : "0"); tercih.yaz("plan_hassas", p.hassas ? "1" : "0"); }
export const planSorulsunMu = (tercih) => tercih.oku("plan_sor", "1") !== "0";
export const planOzetYazi = (p) => `${KALITELER.find((k) => k.kbps === p.kbps)?.ad || `${p.kbps} kbps`} · netleştirme ${p.iyilestir ? "açık" : "kapalı"} · ayrım ${p.hassas ? "hassas" : "normal"}`;

/**
 * Onay penceresi. Dönüş: seçilen plan ya da vazgeçildiyse null. ayarModu=true → "Başlat" yerine "Kaydet" (iş başlatmaz).
 * girdi: { dosya, sure (sn, kapsanan aralık), kisiOto, kaynakAd, tercih, ayarModu }
 */
export function planOnayi({ dosya, sure, kisiOto, kaynakAd, tercih, ayarModu = false, yerel = false }) {
  return new Promise((coz) => {
    const plan = planOku(tercih);
    const dlg = el("dialog", { class: "ts-plan", "aria-labelledby": "ts-plan-baslik" });
    const surgu = (acik, ad, aciklama, avantaj, dezavantaj) => {
      const kutu = el("input", { type: "checkbox", class: "ui-surgu", role: "switch", "data-ui-sessiz": "", checked: acik });
      return { kutu, kok: el("div", { class: "ts-plan-blok" },
        el("label", { class: "ts-plan-baslikli" }, kutu, el("span", {}, el("strong", { text: ad }), el("small", { class: "md-soluk", text: aciklama }))),
        el("ul", { class: "ts-plan-artieksi" }, el("li", { class: "arti", text: avantaj }), el("li", { class: "eksi", text: dezavantaj }))) };
    };
    const kalite = el("select", { class: "md-girdi", "aria-label": "Sıkıştırma kalitesi" }, ...KALITELER.map((k) => el("option", { value: String(k.kbps), text: k.ad })));
    kalite.value = String(plan.kbps);
    const kaliteNot = el("small", { class: "md-soluk" }), tahmin = el("p", { class: "ts-plan-tahmin" });
    const orijinal = dosya?.size || 0;
    const yaz = () => {
      const k = KALITELER.find((x) => x.kbps === Number(kalite.value)) || KALITELER[0], hedef = (sure * k.kbps * 1000) / 8;
      kaliteNot.textContent = k.not;
      const kucuk = orijinal > hedef;
      tahmin.textContent = `${dosya?.name || "Kayıt"} · ${sureYazi(sure)} · orijinal ${boyut(orijinal)} → yüklenecek ≈ ${boyut(hedef)}${kucuk ? ` (yaklaşık ${Math.max(1, Math.round(orijinal / hedef))} kat küçük)` : ""}. Orijinal dosya değişmez.`;
    };
    kalite.addEventListener("change", yaz); yaz();
    const iyi = surgu(plan.iyilestir, "Konuşmayı netleştir", "Ses seviyesini dengeler, düşük frekanslı uğultuyu ve doğru akım kaymasını giderir.",
      "Artı: sessiz konuşanlar da duyulur, yazıya dökme ve konuşmacı ayrımı doğruluğu artar.", "Eksi: çok hafif ton değişimi olur; müzik içeren kayıtlarda tını farkı duyulabilir (yalnızca yüklenen kopyada).");
    const has = kisiOto ? surgu(plan.hassas, "Hassas konuşmacı ayrımı", "Ses 5 dakikalık küçük pencerelerle analiz edilir ve sonuç sonradan düzeltilir (tek kelimelik hatalı atlamalar, atanmamış satırlar).",
      "Artı: daha az karışma, uzun kayıtlarda tutarlı etiketler.", `Eksi: ${kaynakAd || "yapay zekâ"} için yaklaşık 2 kat istek (kota/ücret) ve biraz daha uzun süre.`) : null;
    const hatirla = el("input", { type: "checkbox", class: "ui-surgu", role: "switch", "data-ui-sessiz": "", checked: !planSorulsunMu(tercih) });
    let bitti = false;
    const bitir = (sonuc) => { if (bitti) return; bitti = true; try { dlg.close(); } catch { /* kapalı */ } dlg.remove(); coz(sonuc); };
    const tamam = el("button", { type: "button", class: "md-btn md-birincil", text: ayarModu ? "Kaydet" : "Onayla ve başlat" }), vazgec = el("button", { type: "button", class: "md-btn", text: "Vazgeç" });
    tamam.addEventListener("click", () => {
      const p = { kbps: Number(kalite.value), iyilestir: iyi.kutu.checked, hassas: has ? has.kutu.checked : plan.hassas };
      planYaz(tercih, p); tercih.yaz("plan_sor", hatirla.checked ? "0" : "1"); bitir(p);
    });
    vazgec.addEventListener("click", () => bitir(null));
    dlg.addEventListener("cancel", (e) => { e.preventDefault(); bitir(null); });
    dlg.append(el("div", { class: "ts-plan-ic" },
      el("h2", { id: "ts-plan-baslik", text: "🎚️ Ses hazırlama planı" }),
      el("p", { class: "md-soluk", text: "Yazıya dökmeden önce sesin nasıl hazırlanacağını onayla; böylece işi iki kez yapmak zorunda kalmazsın." }),
      tahmin, yerel ? el("p", { class: "ts-plan-tahmin", text: "Motor: bu cihazda Whisper — kota yok, ses cihazdan çıkmaz. Sıkıştırma kalitesi yalnızca konuşmacı ayrımı (yapay zekâ) için kullanılır." }) : groqNotu(sure),
      el("div", { class: "ts-plan-blok" }, el("label", { class: "ts-alan" }, el("span", { class: "ts-alan-ad", text: "Sıkıştırma kalitesi" }), kalite, kaliteNot),
        el("ul", { class: "ts-plan-artieksi" }, el("li", { class: "arti", text: "Artı: dosya küçülür, yükleme hızlanır, servis sınırlarına (25 MB/parça) takılmazsın." }), el("li", { class: "eksi", text: "Eksi: yüksek frekanslar ve müzik kalitesi azalır; konuşma anlaşılırlığı genelde etkilenmez." }))),
      iyi.kok, ...(has ? [has.kok] : []),
      el("label", { class: "ts-plan-hatirla" }, hatirla, el("span", {}, el("strong", { text: "Bu seçimi hatırla, bir daha sorma" }), el("small", { class: "md-soluk", text: "İstediğin an “⚙️ Ses hazırlama” düğmesiyle değiştirebilirsin." }))),
      el("div", { class: "md-eylem ts-plan-eylem" }, tamam, vazgec)));
    document.body.append(dlg);
    dlg.showModal(); tamam.focus();
  });
}

/**
 * Konuşma netleştirme (YERİNDE): ① doğru akım kaymasını (DC) giderir, ② ~80 Hz üstü geçiren süzgeç (uğultu/rüzgâr/titreşim),
 * ③ konuşulan kısımların RMS düzeyini ≈ −20 dBFS'e getirir (en çok +18 dB / −6 dB), tepe değeri 0,98'i aşmasın diye sınırlar.
 * f32: 16 kHz mono örnekler. Dönüş: uygulanan kazanç (dB).
 */
export function sesIyilestir(f32, hz = 16000) {
  const n = f32.length; if (n < hz) return 0;
  let ort = 0; for (let i = 0; i < n; i++) ort += f32[i]; ort /= n;
  const RC = 1 / (2 * Math.PI * 80), a = RC / (RC + 1 / hz);
  let y = 0, xo = 0, tepe = 0;
  for (let i = 0; i < n; i++) { const x = f32[i] - ort; y = a * (y + x - xo); xo = x; f32[i] = y; const m = y < 0 ? -y : y; if (m > tepe) tepe = m; }
  // konuşma düzeyi: 50 ms çerçevelerden sessiz olmayanların (RMS > 0,004) ortalama enerjisi
  const cer = Math.max(1, Math.round(hz * 0.05)); let top = 0, say = 0;
  for (let i = 0; i + cer <= n; i += cer) { let e = 0; for (let j = i; j < i + cer; j++) e += f32[j] * f32[j]; e /= cer; if (e > 0.004 * 0.004) { top += e; say++; } }
  if (!say || tepe < 1e-4) return 0;
  const rms = Math.sqrt(top / say);
  let kazanc = Math.min(8, Math.max(0.5, 0.1 / rms));            // 0,1 ≈ −20 dBFS
  kazanc = Math.min(kazanc, 0.98 / tepe);
  if (Math.abs(kazanc - 1) < 0.02) return 0;
  for (let i = 0; i < n; i++) f32[i] *= kazanc;
  return 20 * Math.log10(kazanc);
}

/** Groq (Whisper) ses süresi limiti notu: kayıt saatlik/günlük sınırı aşıyorsa önceden söyler (bekleme otomatik yapılır). */
function groqNotu(sure) {
  const p = groqPlan(), s = p.ses, saat = groqSureYaz(s.saatSn), gun = groqSureYaz(s.gunSn);
  const asiyor = sure > s.saatSn, gunAsar = sure > s.gunSn;
  const bekle = asiyor ? Math.max(0, Math.ceil(sure / s.saatSn) - 1) : 0;   // her saat penceresinde en çok saatSn kadar ses işlenir
  const satirlar = [
    `KİMİN KOTASI? Site Sistem anahtarı kullanılıyorsa Groq'un ${p.ad.toLowerCase()} sınırı TÜM ÜYELER İÇİN ORTAK havuzdur (kişi başına değil, site geneli): saatte ${saat}, günde ${gun} ses; model başına günde ${s.rpd} istek. Kendi Groq anahtarını eklersen limit yalnızca SENİN Groq hesabına işler.`,
    "NE ZAMAN SIFIRLANIR? Saatlik sınır kayan penceredir: kullandığın süre, kullanımdan yaklaşık 1 saat sonra geri açılır. Günlük sınır her gün 00:00 UTC'de (Türkiye saatiyle 03:00) yenilenir. Sitenin kendi günlük kotası ise Türkiye saatiyle gece yarısı (00:00) sıfırlanır (Kota kartında kalan süre yazar).",
    gunAsar ? `BU KAYIT (${groqSureYaz(sure)}) günlük ${gun} sınırını AŞIYOR: tamamı bugün yazıya dökülemez. Çözüm: “Bu cihazda (kotasız)” motoru ya da kendi Groq anahtarın.` : asiyor ? `BU KAYIT (${groqSureYaz(sure)}) saatlik ${saat} sınırını aşıyor: işlem sınır dolunca otomatik bekleyip devam eder; tahmini ek bekleme ≈ ${bekle} saat. Beklemek istemiyorsan “Bu cihazda (kotasız)” motorunu seç.` : `Bu kayıt (${groqSureYaz(sure)}) saatlik sınırın içinde.`,
  ];
  return el("div", { class: `ts-plan-tahmin ts-plan-groq${asiyor ? " uyari" : ""}` }, ...satirlar.map((t) => el("p", { text: t })), el("p", { class: "md-soluk", text: `Güncel değerler: ${GROQ_LIMIT_SAYFASI}` }));
}
