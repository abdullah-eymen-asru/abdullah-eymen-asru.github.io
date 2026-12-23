/*
 * Sade, güvenli metin biçimi (Markdown alt kümesi) — innerHTML YOK; HTML etiketleri düz yazı olarak görünür.
 * # / ## / ### başlık · **kalın** · *italik* · `kod` · [metin](https://…) · "- " ve "1. " listeler · "> " alıntı · --- ayraç
 * Boş satır yeni paragraf; tek satır sonu satır atlar; baştaki boşluklar (girinti) korunur.
 * AYNI kurallar derleme anında _plugins/listeler_sayfalari.rb içinde de uygulanır.
 */
const SATIR_ICI = /(\*\*[^*\n]+\*\*|\*[^*\n]+\*|`[^`\n]+`|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\))/g;

function satirIci(hedef, metin) {
  for (const p of metin.split(SATIR_ICI)) {
    if (!p) continue;
    let m;
    if (p.startsWith("**") && p.endsWith("**") && p.length > 4) hedef.append(yap("strong", p.slice(2, -2)));
    else if (p.startsWith("`") && p.endsWith("`") && p.length > 2) hedef.append(yap("code", p.slice(1, -1)));
    else if (p.startsWith("*") && p.endsWith("*") && p.length > 2) hedef.append(yap("em", p.slice(1, -1)));
    else if ((m = p.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/))) { const a = yap("a", m[1]); a.href = m[2]; a.rel = "noopener nofollow"; a.target = "_blank"; hedef.append(a); }
    else hedef.append(p);
  }
}
function yap(etiket, metin) { const e = document.createElement(etiket); if (metin != null) e.textContent = metin; return e; }

export function bicimle(metin) {
  const kok = document.createDocumentFragment();
  let blok = null, tur = "";
  const ac = (yeni, etiket) => { if (tur !== yeni) { tur = yeni; blok = yap(etiket); kok.append(blok); return true; } return false; };
  for (const satir of String(metin || "").replace(/\r\n?/g, "\n").split("\n")) {
    let m;
    if (!satir.trim()) { tur = ""; continue; }
    if ((m = satir.match(/^(#{1,3})\s+(.*)$/))) { const h = yap(`h${m[1].length + 1}`); satirIci(h, m[2]); kok.append(h); tur = ""; }
    else if (/^\s*---+\s*$/.test(satir)) { kok.append(yap("hr")); tur = ""; }
    else if ((m = satir.match(/^\s*[-*]\s+(.*)$/))) { ac("ul", "ul"); const li = yap("li"); satirIci(li, m[1]); blok.append(li); }
    else if ((m = satir.match(/^\s*\d+[.)]\s+(.*)$/))) { ac("ol", "ol"); const li = yap("li"); satirIci(li, m[1]); blok.append(li); }
    else if ((m = satir.match(/^>\s?(.*)$/))) { if (!ac("alinti", "blockquote")) blok.append(yap("br")); satirIci(blok, m[1]); }
    else { if (!ac("p", "p")) blok.append(yap("br")); satirIci(blok, satir); }
  }
  return kok;
}
