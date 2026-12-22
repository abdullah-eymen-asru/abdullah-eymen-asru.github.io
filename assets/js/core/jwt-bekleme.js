/**
 * assets/js/core/jwt-bekleme.js — PGRST303 "JWT issued at future" için TEK yeniden deneme katmanı.
 * -----------------------------------------------------------------------------------------------
 * Sebep Supabase tarafındadır: eski PostgREST sürümleri (14.18 öncesi) yeni üretilmiş jetonu zaman zaman
 * "gelecekte üretilmiş" sayıp 401 döner. İstek sunucuda ÇALIŞMADAN reddedildiği için aynısını yeniden göndermek güvenlidir.
 * ÖNEMLİ: burada jeton YENİLENMEZ. Yeni jetonun "iat" değeri daha da yenidir ve sorunu baştan başlatır;
 * çözüm AYNI jetonu biraz "yaşlandırmaktır". Başka hiçbir katman (auth-guard vb.) ayrıca tekrar denemez.
 */
export const JWT_BEKLEME_MS = [800, 1500, 2500, 4000, 6000, 8000]; // toplam ~23 sn

export const jwtGelecekHatasiMi = (hata) => /PGRST303|issued at future/i.test(`${hata?.code || ""} ${hata?.message || ""}`);

async function reddedildiMi(yanit) {
  if (yanit?.status !== 401) return false;
  try { return /issued at future/i.test(await yanit.clone().text()); } catch { return false; }
}

const yenidenGonderilebilir = (govde) =>
  !govde || typeof govde === "string" || govde instanceof Blob || govde instanceof FormData || govde instanceof URLSearchParams || ArrayBuffer.isView(govde) || govde instanceof ArrayBuffer;

export function jwtGelecekKorumali(temelFetch, { gecikmeler = JWT_BEKLEME_MS, bekle = (ms) => new Promise((c) => setTimeout(c, ms)) } = {}) {
  return async function korumaliFetch(girdi, init) {
    let yanit = await temelFetch(girdi, init);
    if (!yenidenGonderilebilir(init?.body)) return yanit;
    for (const ms of gecikmeler) {
      if (!(await reddedildiMi(yanit))) break;
      await bekle(ms);
      if (init?.signal?.aborted) break;
      yanit = await temelFetch(girdi, init);
    }
    return yanit;
  };
}
