/*
 * assets/js/medya-transkript/yerel-whisper.js — KOTASIZ, BU CİHAZDA yazıya dökme (Whisper, tarayıcıda; ses hiçbir yere gönderilmez).
 *
 * NEDEN: Sunucu yolu (Groq) ücretsiz katmanın saatlik/günlük limitine takılır. Bu motor Whisper'ı Transformers.js (ONNX Runtime Web) ile
 * kullanıcının kendi cihazında çalıştırır: kota yok, ses cihazdan çıkmaz. Model ilk kullanımda indirilir ve tarayıcı önbelleğinde saklanır.
 *   • "En iyi"    → Whisper large-v3-turbo (WebGPU gerekir; Türkçe/İngilizce için en yüksek doğruluk)
 *   • "Dengeli"   → Whisper small (WebGPU varsa hızlı, yoksa WASM/CPU)
 *   • "Hızlı"     → Whisper base (zayıf cihazlar)
 * DÜRÜST SINIRLAR: ilk indirme büyüktür (large ≈ 0,8–1,5 GB); işlem hızı cihazın GPU/CPU'suna bağlıdır (WebGPU'suz CPU'da large çok yavaştır);
 * Whisper yalnızca İNGİLİZCEYE çeviri yapar (Türkçe'ye çeviri için sunucu motoru kullanılır). Kütüphane CDN'den (jsDelivr, sürüm sabit) yüklenir.
 */
const TF_URL = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.0/+esm";
export const YEREL_MODELLER = {
  buyuk: { id: "onnx-community/whisper-large-v3-turbo", ad: "En iyi doğruluk — Whisper large-v3-turbo", boyut: "≈ 0,8–1,5 GB ilk indirme", gpuGerekli: true, dtype: { encoder_model: "fp16", decoder_model_merged: "q4" } },
  dengeli: { id: "onnx-community/whisper-small", ad: "Dengeli — Whisper small", boyut: "≈ 250–450 MB ilk indirme", gpuGerekli: false, dtype: { encoder_model: "fp32", decoder_model_merged: "q4" }, wasmId: "Xenova/whisper-small", wasmDtype: "q8" },
  hizli: { id: "onnx-community/whisper-base", ad: "Hızlı — Whisper base", boyut: "≈ 80–150 MB ilk indirme", gpuGerekli: false, dtype: { encoder_model: "fp32", decoder_model_merged: "q4" }, wasmId: "Xenova/whisper-base", wasmDtype: "q8" },
};
const DIL_ADI = { tr: "turkish", en: "english", de: "german", fr: "french", es: "spanish", it: "italian", pt: "portuguese", nl: "dutch", ru: "russian", ar: "arabic", fa: "persian", zh: "chinese", ja: "japanese", ko: "korean", hi: "hindi", uk: "ukrainian", pl: "polish" };
export const webgpuVarMi = () => typeof navigator !== "undefined" && !!navigator.gpu;

let tfSoz = null, hatti = null, hattiAnahtar = "";
const tfYukle = () => (tfSoz ||= import(TF_URL).catch((h) => { tfSoz = null; throw new Error(`Yerel Whisper kütüphanesi indirilemedi (${h?.message || "ağ"}). İnternet bağlantını ve içerik engelleyicini kontrol et.`); }));

/** Modeli hazırlar (ilk seferde indirir). ilerle(0..1, metin). Dönüş: { cihaz, model }. */
export async function yerelHazirla(modelAnahtar, ilerle = () => {}) {
  const m = YEREL_MODELLER[modelAnahtar] || YEREL_MODELLER.dengeli, gpu = webgpuVarMi();
  if (m.gpuGerekli && !gpu) throw new Error("Bu model WebGPU gerektirir; bu tarayıcıda/cihazda WebGPU yok. “Dengeli” ya da “Hızlı” modeli seç (CPU'da çalışır) ya da sunucu motorunu kullan.");
  const cihaz = gpu ? "webgpu" : "wasm", id = cihaz === "wasm" && m.wasmId ? m.wasmId : m.id, dtype = cihaz === "wasm" && m.wasmDtype ? m.wasmDtype : m.dtype;
  const anahtar = `${id}|${cihaz}`;
  if (hatti && hattiAnahtar === anahtar) return { cihaz, model: id };
  ilerle(0, "Yerel yazıya dökme motoru yükleniyor");
  const tf = await tfYukle();
  const dosyalar = new Map();
  try {
    hatti = await tf.pipeline("automatic-speech-recognition", id, {
      device: cihaz, dtype,
      progress_callback: (p) => {
        if (p?.status === "progress" && p.file) { dosyalar.set(p.file, { yuklenen: p.loaded || 0, toplam: p.total || 0 }); let y = 0, t = 0; for (const d of dosyalar.values()) { y += d.yuklenen; t += d.toplam; } if (t) ilerle(Math.min(0.99, y / t), `Model indiriliyor (${(y / 1048576).toFixed(0)} / ${(t / 1048576).toFixed(0)} MB) — bir kez indirilir, sonra önbellekten açılır`); }
        else if (p?.status === "ready") ilerle(1, "Model hazır");
      },
    });
    hattiAnahtar = anahtar;
  } catch (h) { hatti = null; hattiAnahtar = ""; throw new Error(`Yerel model yüklenemedi: ${h?.message || h}. Bellek yetersiz olabilir; daha küçük bir model seç ya da sunucu motorunu kullan.`); }
  return { cihaz, model: id };
}

/**
 * Bir ses parçasını (16 kHz mono Float32) yazıya döker. ofset: parçanın kayıttaki başlangıcı (sn). mod: "orijinal" | "en" (yalnızca İngilizce çeviri).
 * Dönüş: { segmentler:[{b,s,m}], dil } (zamanlar kayıt başından).
 */
export async function yerelCoz(f32, { ofset = 0, dil = "", mod = "orijinal", istem = "", sinyal } = {}) {
  if (!hatti) throw new Error("Yerel motor hazır değil.");
  if (sinyal?.aborted) throw Object.assign(new Error("İptal edildi."), { name: "AbortError" });
  const secenek = { task: mod === "en" ? "translate" : "transcribe", return_timestamps: true, chunk_length_s: 30, stride_length_s: 5 };
  if (dil && DIL_ADI[dil]) secenek.language = DIL_ADI[dil];
  const cikti = await hatti(f32, secenek);
  const parcalar = Array.isArray(cikti?.chunks) && cikti.chunks.length ? cikti.chunks : (cikti?.text ? [{ timestamp: [0, f32.length / 16000], text: cikti.text }] : []);
  const sureSn = f32.length / 16000, segmentler = [];
  for (const c of parcalar) {
    const m = String(c.text || "").replace(/\s+/g, " ").trim(); if (!m) continue;
    const b = Number(c.timestamp?.[0]) || 0; let s = Number(c.timestamp?.[1]); if (!Number.isFinite(s) || s <= b) s = Math.min(sureSn, b + 5);
    segmentler.push({ b: Math.round((ofset + b) * 100) / 100, s: Math.round((ofset + s) * 100) / 100, m });
  }
  return { segmentler, dil: dil || null };
}
export function yerelBirak() { try { hatti?.dispose?.(); } catch { /* yok say */ } hatti = null; hattiAnahtar = ""; }
