# Yayın öncesi otomatik kontroller ("bir daha bozulmasın")
1. `python3 scripts/import-kontrol.py` — var olmayan dosya/dışa aktarım içe aktarımlarını bulur (çıktı 0 olmalı; çok satırlı bildirimlerde yanlış alarm olabilir).
2. ESLint `no-undef` (tanımsız işlev/değişken; `dashboard.js`'te `yukleniyorYerTutucu` böyle kayboldu):
   `npm i eslint@9 globals` → `npx eslint -c scripts/eslint.no-undef.config.mjs assets/js` (config dosyası hedefin üst klasöründe olmalı; kopyala).
3. `scripts/panel-duman-testi.js` — Playwright ile sahte Supabase yanıtlarıyla her panel sekmesini açar; sayfa hatalarını yazar.
4. Her JS için `node --check`.
