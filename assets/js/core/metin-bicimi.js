/*
 * Sade, güvenli Markdown gösterici — innerHTML YOK; HTML etiketleri düz yazı olarak görünür.
 * Editör araç çubuğundaki (listeler/metin-editoru.js) her düğmenin karşılığı vardır:
 *   **kalın** · *italik* · ~~üstü çizili~~ · `kod` · ## / ### / #### başlık · "- " "1. " "- [ ] " listeler · "> " alıntı
 *   ``` kod bloğu · --- ayraç · | tablo | · [metin](https://…) · ![açıklama](https://…) · [^1] dipnot
 *   R2 medyası: ![açıklama](/m/anahtar/dosya) ve [ad](/m/anahtar/dosya)
 * Boş satır yeni paragraf; tek satır sonu satır atlar; baştaki boşluklar (girinti) korunur.
 * AYNI kurallar derleme anında _plugins/listeler_sayfalari.rb içinde de uygulanır.
 */
const R2_WORKER = "https://r2-arsiv-worker.aeymena.workers.dev";
const ADRES = String.raw`(?:https?:\/\/[^\s)]+|\/m\/[a-z0-9][a-z0-9-]*\/[A-Za-z0-9][A-Za-z0-9._-]*)`;
const SATIR_ICI = new RegExp(String.raw`(!\[[^\]\n]*\]\(${ADRES}\)|\[\^\d+\]|\[[^\]\n]+\]\(${ADRES}\)|\*\*[^*\n]+\*\*|~~[^~\n]+~~|\*[^*\n]+\*|` + "`[^`\\n]+`)", "g");
const GORSEL = new RegExp(String.raw`^!\[([^\]\n]*)\]\((${ADRES})\)$`);
const BAGLANTI = new RegExp(String.raw`^\[([^\]\n]+)\]\((${ADRES})\)$`);
const tamAdres = (u) => (u.startsWith("/m/") ? R2_WORKER + u : u);

function yap(etiket, metin) { const e = document.createElement(etiket); if (metin != null) e.textContent = metin; return e; }

function satirIci(hedef, metin) {
  for (const p of metin.split(SATIR_ICI)) {
    if (!p) continue;
    let m;
    if ((m = p.match(GORSEL))) { const g = yap("img"); g.src = tamAdres(m[2]); g.alt = m[1]; g.loading = "lazy"; g.decoding = "async"; g.referrerPolicy = "no-referrer"; hedef.append(g); }
    else if ((m = p.match(/^\[\^(\d+)\]$/))) { const s = yap("sup", m[1]); s.className = "md-dipnot"; hedef.append(s); }
    else if ((m = p.match(BAGLANTI))) { const a = yap("a"); satirIci(a, m[1]); a.href = tamAdres(m[2]); a.rel = "noopener nofollow"; a.target = "_blank"; hedef.append(a); }
    else if (p.startsWith("**") && p.endsWith("**") && p.length > 4) { const k = yap("strong"); satirIci(k, p.slice(2, -2)); hedef.append(k); }
    else if (p.startsWith("~~") && p.endsWith("~~") && p.length > 4) { const k = yap("del"); satirIci(k, p.slice(2, -2)); hedef.append(k); }
    else if (p.startsWith("`") && p.endsWith("`") && p.length > 2) hedef.append(yap("code", p.slice(1, -1)));
    else if (p.startsWith("*") && p.endsWith("*") && p.length > 2) { const k = yap("em"); satirIci(k, p.slice(1, -1)); hedef.append(k); }
    else hedef.append(p);
  }
}
const hucreler = (s) => s.trim().replace(/^\||\|$/g, "").split("|").map((h) => h.trim());
const TABLO_AYRACI = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;

export function bicimle(metin, { enUstBaslik = 2 } = {}) {
  const kok = document.createDocumentFragment();
  const dipnotlar = [];
  let blok = null, tur = "";
  const ac = (yeni, etiket) => { if (tur !== yeni) { tur = yeni; blok = yap(etiket); kok.append(blok); return true; } return false; };
  const satirlar = String(metin || "").replace(/\r\n?/g, "\n").split("\n");
  for (let i = 0; i < satirlar.length; i++) {
    const satir = satirlar[i];
    let m;
    if (/^\s*```/.test(satir)) {
      const kod = [];
      while (++i < satirlar.length && !/^\s*```/.test(satirlar[i])) kod.push(satirlar[i]);
      const pre = yap("pre"); pre.append(yap("code", kod.join("\n"))); kok.append(pre); tur = "";
    } else if (!satir.trim()) tur = "";
    else if ((m = satir.match(/^\[\^(\d+)\]:\s*(.*)$/))) { dipnotlar.push([m[1], m[2]]); tur = ""; }
    else if (satir.includes("|") && TABLO_AYRACI.test(satirlar[i + 1] || "") && (satirlar[i + 1] || "").includes("|")) {
      const tablo = yap("table"), bas = yap("thead"), govde = yap("tbody"), ust = yap("tr");
      for (const h of hucreler(satir)) { const th = yap("th"); satirIci(th, h); ust.append(th); }
      bas.append(ust);
      for (i += 2; i < satirlar.length && satirlar[i].includes("|"); i++) {
        const tr = yap("tr"); for (const h of hucreler(satirlar[i])) { const td = yap("td"); satirIci(td, h); tr.append(td); } govde.append(tr);
      }
      i--; tablo.append(bas, govde);
      const sar = yap("div"); sar.className = "md-tablo"; sar.append(tablo); kok.append(sar); tur = "";
    } else if ((m = satir.match(/^(#{1,4})\s+(.*)$/))) { const h = yap(`h${Math.max(enUstBaslik, m[1].length)}`); satirIci(h, m[2]); kok.append(h); tur = ""; }
    else if (/^\s*---+\s*$/.test(satir)) { kok.append(yap("hr")); tur = ""; }
    else if ((m = satir.match(/^\s*[-*]\s+\[([ xX])\]\s+(.*)$/))) { if (ac("gorev", "ul")) blok.className = "md-gorev"; const li = yap("li"), k = yap("input"); k.type = "checkbox"; k.disabled = true; k.checked = m[1] !== " "; li.append(k, " "); satirIci(li, m[2]); blok.append(li); }
    else if ((m = satir.match(/^\s*[-*]\s+(.*)$/))) { ac("ul", "ul"); const li = yap("li"); satirIci(li, m[1]); blok.append(li); }
    else if ((m = satir.match(/^\s*\d+[.)]\s+(.*)$/))) { ac("ol", "ol"); const li = yap("li"); satirIci(li, m[1]); blok.append(li); }
    else if ((m = satir.match(/^>\s?(.*)$/))) { if (!ac("alinti", "blockquote")) blok.append(yap("br")); satirIci(blok, m[1]); }
    else { if (!ac("p", "p")) blok.append(yap("br")); satirIci(blok, satir); }
  }
  if (dipnotlar.length) {
    const ol = yap("ol"); ol.className = "md-dipnotlar";
    for (const [no, m] of dipnotlar) { const li = yap("li"); li.value = Number(no); satirIci(li, m); ol.append(li); }
    kok.append(yap("hr"), ol);
  }
  return kok;
}

/** HTML dizgesi isteyen eski sayfalar için: yalnızca bicimle'nin ürettiği güvenli DOM serileştirilir. */
export function bicimleHtml(metin, ayar) { const d = document.createElement("div"); d.append(bicimle(metin, ayar)); return d.innerHTML; }
