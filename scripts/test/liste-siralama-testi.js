// scripts/test/liste-siralama-testi.js — REGRESYON TESTİ: İzlediklerim/Okuduklarım tablosu gerçek tarayıcıda çizilir;
// satırlar Türkçe-İngilizce uyumlu ALFABETİK, "#" 1'den N'ye boşluksuz olmalı; arama yapılınca da bozulmamalı.
// Kullanım: node scripts/test/liste-siralama-testi.js   (ağ gerekmez; Playwright gerekir)
const { chromium } = require('playwright'); const fs = require('fs'), path = require('path');
const KOD = fs.readFileSync(path.resolve(__dirname, '../../assets/js/koleksiyon-tablo.js'), 'utf8');
const BEKLENEN = ['2 Fast 2 Furious', '10 Things', 'Ağaç', 'Ahtapot', 'Çocuk', 'Dune', 'Inception', 'İstanbul', 'Ödül', 'Oppenheimer', 'Şahsiyet', 'Ulak', 'Ümit', 'Zodiac'];
// Kayıtlar bilerek karışık; "no" (ekleme numarası) alfabeye ters verilir: tablo ona göre dizilirse test düşer.
const KARISIK = BEKLENEN.map((t, i) => ({ id: i + 1, title: t, no: BEKLENEN.length - i, 'Tür': i % 2 ? 'Dizi' : 'Film' })).sort((a, b) => a.no - b.no);
(async () => {
  const b = await chromium.launch(); const sayfa = await b.newPage(); const hatalar = [];
  sayfa.on('pageerror', (e) => hatalar.push(e.message));
  await sayfa.route('**/*', (r) => {
    const u = r.request().url();
    if (u.endsWith('/veri.json')) return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ items: KARISIK, fieldOrder: ['Tür'] }) });
    return r.fulfill({ contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><input id="ara"><select id="tur"><option value="">Tüm türler</option></select><div id="tablo"></div>' });
  });
  await sayfa.goto('http://liste.test/');
  await sayfa.addScriptTag({ content: KOD });
  await sayfa.evaluate(() => koleksiyonTablosuOlustur({ jsonUrl: '/veri.json', containerId: 'tablo', searchInputId: 'ara', turSelectId: 'tur', turFieldName: 'Tür', aramaAlanlari: [] }));
  await sayfa.waitForSelector('#tablo tbody tr');
  const oku = () => sayfa.$$eval('#tablo tbody tr.searchable', (ss) => ss.filter((s) => s.style.display !== 'none').map((s) => ({ no: s.querySelector('.col-index').textContent.trim(), ad: s.querySelector('.koleksiyon-baslik-link').textContent.trim() })));
  const esit = (a, b2, ne) => { if (JSON.stringify(a) !== JSON.stringify(b2)) hatalar.push(`${ne}\n  beklenen: ${b2.join(', ')}\n  gelen:    ${a.join(', ')}`); };
  let s = await oku();
  esit(s.map((x) => x.ad), BEKLENEN, 'Alfabetik sıra bozuk');
  esit(s.map((x) => x.no), BEKLENEN.map((_, i) => String(i + 1)), '"#" sütunu 1..N değil');
  await sayfa.fill('#ara', 'o'); await sayfa.waitForTimeout(400);
  s = await oku();
  esit(s.map((x) => x.ad), BEKLENEN.filter((t) => s.some((x) => x.ad === t)), 'Arama sonrası sıra bozuk');
  if (!s.length) hatalar.push('Arama hiçbir satır bırakmadı');
  // Yönetim panelindeki liste de herkese açık listeyle aynı sırayı vermeli.
  const yonetim = fs.readFileSync(path.resolve(__dirname, '../../assets/js/izleme-okuma-yonetim/izleme-okuma-yonetim.js'), 'utf8');
  const parca = yonetim.match(/const alfaAnahtar[\s\S]*?const alfabetik = [^\n]*/);
  if (!parca) hatalar.push('Yönetim listesinin sıralama kodu bulunamadı');
  else esit(new Function('l', parca[0] + '\nreturn alfabetik(l);')(KARISIK).map((x) => x.title), BEKLENEN, 'Yönetim listesi sırası farklı');
  await b.close();
  if (hatalar.length) { console.error('✗ Liste sıralama testi:\n' + hatalar.join('\n')); process.exit(1); }
  console.log(`✓ Liste sıralama testi (${BEKLENEN.length} kayıt)`);
})().catch((e) => { console.error(e); process.exit(1); });
