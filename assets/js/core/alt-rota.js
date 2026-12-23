/*
 * Alt sekme yolları: #ust-sekme/alt-sekme[/alt-sekme…][/kayit-id]
 * Sayfa yenilenince ya da bağlantı doğrudan açılınca ilgili sekmeler sırayla açılır; geri/ileri çalışır.
 * Sekme = görünümdeki [role="tab"] ya da [data-mod] öğesi. Kısa adı: data-rota → data-mod/koleksiyon/sekme/tab → metin.
 */
const SEKME = '[role="tab"], [data-mod]';
const KIMLIK = /^(\d+|[0-9a-f]{8}-[0-9a-f-]{27})$/i;
const TR = { ç: "c", ğ: "g", ı: "i", ö: "o", ş: "s", ü: "u" };

export const parcala = (hash) => String(hash || "").replace(/^#/, "").split(/[~/]/).filter(Boolean);

export function kisaAd(el) {
  const d = el.dataset;
  return d.rota || d.mod || d.koleksiyon || d.sekme || d.tab
    || el.textContent.toLocaleLowerCase("tr").replace(/\(\d+\)/g, "").replace(/[çğıöşü]/g, (c) => TR[c]).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

const gorunum = () => document.querySelector(".dash-view:not([hidden])");
const gorunur = (el) => !el.closest("[hidden]");
const seciliMi = (el) => el.getAttribute("aria-selected") === "true" || el.classList.contains("active");
const sekmeler = () => [...(gorunum()?.querySelectorAll(SEKME) || [])].filter(gorunur);

let uygulaniyor = 0;     // yol uygulanırken adres yazılmaz; yeni uygulama eskisini iptal eder
let mesgul = false;
let bekleyenKimlik = null;

/** Modül listesini yükledikten sonra çağırır: adresteki kayıt kimliğini bir kez verir. */
export function rotaKimligiAl() { const k = bekleyenKimlik; bekleyenKimlik = null; return k; }

function yaz(parcalar, yontem = "pushState") {
  const yeni = `#${parcalar.join("/")}`;
  if (yeni !== location.hash) history[yontem](null, "", `${location.pathname}${location.search}${yeni}`);
}
const sekmeYolu = () => [parcala(location.hash)[0], ...sekmeler().filter(seciliMi).map(kisaAd)];

/** Açık kaydın kimliğini adrese ekler (null: kaldırır). */
export function rotaKimligiYaz(kimlik) {
  if (mesgul) return;
  yaz([...sekmeYolu(), ...(kimlik == null ? [] : [String(kimlik)])], "replaceState");
}

const bekle = (ms) => new Promise((c) => setTimeout(c, ms));

async function uygula(parcalar) {
  const no = ++uygulaniyor;
  mesgul = true;
  const [ust, ...alt] = parcalar;
  const son = alt.length && KIMLIK.test(alt[alt.length - 1]) ? alt.pop() : null;
  bekleyenKimlik = son;
  for (const ad of alt) {
    let hedef = null;
    for (let i = 0; i < 80 && no === uygulaniyor; i++) {   // modül sekmelerini sonradan kurabilir (en çok 8 sn)
      if (parcala(location.hash)[0] === ust) hedef = sekmeler().find((s) => kisaAd(s) === ad);
      if (hedef) break;
      await bekle(100);
    }
    if (no !== uygulaniyor) return;
    if (!hedef) break;
    // Modül olay dinleyicisini henüz bağlamamış olabilir: seçili olana kadar yeniden tıkla.
    for (let i = 0; i < 40 && no === uygulaniyor && !seciliMi(hedef); i++) { hedef.click(); await bekle(150); }
  }
  if (no === uygulaniyor) mesgul = false;
}

/** @param {string} ilkHash sayfa açılışındaki adres (yönlendirici sadeleştirmeden ÖNCE okunmuş olmalı) */
export function altRotaKur(ilkHash) {
  document.addEventListener("click", (e) => {
    const el = e.target.closest?.(SEKME);
    if (!el || !gorunum()?.contains(el)) return;
    if (el.tagName === "A" && el.dataset.mod) e.preventDefault();   // "#mod" bağlantısı adres yolunu bozmasın
    if (!e.isTrusted) return;
    uygulaniyor++; mesgul = false; bekleyenKimlik = null;     // kullanıcı tıkladı: otomatik açmayı bırak
    setTimeout(() => yaz(sekmeYolu()), 0);
  }, true);
  const adresten = () => { const p = parcala(location.hash); if (p.length > 1) uygula(p); };
  window.addEventListener("hashchange", adresten);
  if (parcala(ilkHash).length > 1) { yaz(parcala(ilkHash), "replaceState"); uygula(parcala(ilkHash)); }
}
