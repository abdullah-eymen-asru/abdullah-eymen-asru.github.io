// Derlenmiş sitenin HER sayfasını ve panelin HER sekmesini sahte Site Sahibi oturumuyla Chromium'da açar.
// Yakalar: JS hatası, içe aktarma hatası, "yüklenemedi" yazısı, takılı kalan "Yükleniyor…", eksik kripto bildirimi. Ağ gerekmez.
// Kullanım: jekyll build -d _site && node scripts/test/sayfa-tarama-testi.js [_site yolu]
const { chromium } = require('playwright'); const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.resolve(process.argv[2] || path.join(__dirname, '../../_site'));
const TUR = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml', '.wasm': 'application/wasm' };
const srv = http.createServer((q, r) => { let u = decodeURIComponent(q.url.split('?')[0]); if (u.endsWith('/')) u += 'index.html'; let f = path.join(ROOT, u);
  if (!fs.existsSync(f) && fs.existsSync(f + '.html')) f += '.html';
  if (f.startsWith(ROOT) && fs.existsSync(f) && fs.statSync(f).isFile()) { r.setHeader('content-type', TUR[path.extname(f)] || 'application/octet-stream'); return r.end(fs.readFileSync(f)); }
  r.statusCode = 404; r.end('yok: ' + u); });
const gez = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? (e.name === 'assets' ? [] : gez(path.join(d, e.name))) : e.name.endsWith('.html') ? [path.join(d, e.name)] : []);
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const uid = '11111111-1111-4111-8111-111111111111', exp = Math.floor(Date.now() / 1000) + 36000;
const jwt = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: uid, role: 'authenticated', aal: 'aal1', exp, email: 'a@b.co' })}.imza`;
const user = { id: uid, email: 'a@b.co', aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, factors: [], created_at: '2026-01-01T00:00:00Z' };
const profil = { id: uid, email: 'a@b.co', first_name: 'A', last_name: 'B', full_name: 'A B', role: 'owner', is_suspended: false, kvkk_onay_verildi: true, yurtdisi_onay_verildi: true };
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': 'content-range' };
(async () => {
  await new Promise((c) => srv.listen(0, c)); const taban = `http://localhost:${srv.address().port}`;
  const b = await chromium.launch(); let kusur = 0;
  const ac = async (url, { oturum }) => {
    const ctx = await b.newContext({ viewport: { width: 1200, height: 900 } }); const pg = await ctx.newPage(); const hata = []; let anahtar = null;
    if (oturum) await ctx.addInitScript((s) => { for (const ref of s.refs) localStorage.setItem(`sb-${ref}-auth-token`, s.deger); },
      { refs: ['eahvcirspmvntffzphye'], deger: JSON.stringify({ access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 36000, expires_at: exp, user }) });
    await ctx.route((u) => !u.href.startsWith(taban), (rt) => {
      const q = rt.request(), u = new URL(q.url()), h = { ...CORS };
      if (q.method() === 'OPTIONS') return rt.fulfill({ status: 204, headers: h });
      if (u.hostname.endsWith('supabase.co')) {
        const tek = (q.headers().accept || '').includes('vnd.pgrst.object');
        let g = tek ? null : [];
        if (u.pathname === '/auth/v1/user') g = user;
        else if (u.pathname.endsWith('/rest/v1/profiles')) g = tek ? profil : [profil];
        else if (u.pathname.endsWith('/rest/v1/e2ee_kullanici_anahtarlari')) { if (q.method() === 'POST') anahtar = JSON.parse(q.postData()); const a = [].concat(anahtar || []); g = tek ? a[0] || null : a; }
        else if (/\/rpc\//.test(u.pathname)) g = /is_demo|bekliyor|askida/.test(u.pathname) ? false : /(_mi$|yetki|izin|_var|is_)/.test(u.pathname) ? true : null;
        return rt.fulfill({ status: 200, headers: { ...h, 'content-range': '0-0/0' }, contentType: 'application/json', body: JSON.stringify(g) });
      }
      if (/\.(js|mjs)$/.test(u.pathname)) return rt.fulfill({ status: 200, headers: h, contentType: 'text/javascript', body: '' });
      return rt.fulfill({ status: 200, headers: h, contentType: 'application/json', body: u.pathname === '/hukuki/guncel' ? JSON.stringify({ belgeler: [], ayar: {} }) : u.pathname === '/kasa-anahtari' ? JSON.stringify({ anahtar: Buffer.alloc(32, 7).toString('base64') }) : '{}' });
    });
    pg.on('pageerror', (e) => hata.push('JS: ' + e.message.slice(0, 200)));
    pg.on('console', (m) => { const t = m.text(); if (m.type() === 'error' || m.type() === 'warning') { if (/sistem-yedek.js:|ReferenceError|SyntaxError|is not defined|before initialization|does not provide an export|dynamically imported module|Araç yüklenemedi|requireAuth/.test(t)) hata.push('KONSOL: ' + t.slice(0, 900)); } });
    pg.on('response', (r) => { if (r.url().startsWith(taban) && r.status() >= 400 && /\.(js|mjs|css)(\?|$)/.test(r.url())) hata.push('EKSİK DOSYA: ' + r.url().replace(taban, '')); });
    await pg.goto(taban + url, { waitUntil: 'load' }).catch((e) => hata.push('AÇILMADI: ' + e.message.slice(0, 100)));
    await pg.waitForTimeout(2500);
    const metin = await pg.evaluate(() => document.body ? document.body.innerText : '').catch(() => '');
    const satirlar = metin.split('\n').filter((s) => /yüklenemedi|yüklenemiyor|^\s*Yükleniyor\W*$|sayfa açılamadı/i.test(s)).slice(0, 3);
    for (const s of satirlar) hata.push('EKRANDA: ' + s.trim().slice(0, 160));
    return { pg, ctx, hata, metin };
  };
  const rapor = (ad, hata) => { if (hata.length) { kusur++; console.log('✗ ' + ad + '\n   ' + [...new Set(hata)].slice(0, 5).join('\n   ')); } };
  const sayfalar = gez(ROOT).map((f) => f.slice(ROOT.length).split(path.sep).join('/'));
  for (const s of sayfalar) for (const oturum of [false, true]) { const r = await ac(encodeURI(s), { oturum }); rapor(`${s} ${oturum ? '(oturum açık)' : '(ziyaretçi)'}`, r.hata); await r.ctx.close(); }
  const d = await ac('/panel/dashboard.html', { oturum: true });
  const sekmeler = await d.pg.$$eval('#dash-nav a[data-view-id]', (l) => l.map((a) => a.dataset.viewId)).catch(() => []);
  await d.ctx.close();
  for (const id of sekmeler) { const r = await ac('/panel/dashboard.html#' + id, { oturum: true });
    if (id === 'sys-kripto') { const m = await r.pg.evaluate(() => document.querySelector('#view-sys-kripto')?.textContent || ''); const x = m.match(/\d+ sekmenin kriptografi bildirimi eksik/); if (x) r.hata.push(x[0]); }
    rapor('panel #' + id, r.hata); await r.ctx.close(); }
  console.log(`TARANAN sayfa ${sayfalar.length} (x2), panel sekmesi ${sekmeler.length}, KUSURLU ${kusur}`);
  await b.close(); srv.close(); process.exit(kusur ? 1 : 0);
})();
