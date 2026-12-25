-- D1 veritabanı: icerik
-- Worker tabloları ilk istekte kendisi de oluşturur; elle kurmak için:
--   npx wrangler d1 execute icerik --remote --file=d1/icerik/schema.sql
-- ya da Cloudflare › D1 › icerik › Console'a yapıştır.

CREATE TABLE IF NOT EXISTS havastil_konumlari (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, ad TEXT NOT NULL, yer_adi TEXT, enlem REAL NOT NULL, boylam REAL NOT NULL, ikon TEXT, ulke TEXT, admin1 TEXT, ilce TEXT, mahalle TEXT, sokak TEXT, sira INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT, UNIQUE (user_id, ad));
CREATE TABLE IF NOT EXISTS havastil_tercihleri (user_id TEXT PRIMARY KEY, tolerans INTEGER NOT NULL DEFAULT 0, senaryo TEXT NOT NULL DEFAULT 'toplu', stil TEXT DEFAULT 'auto', canta TEXT DEFAULT 'el', updated_at TEXT);
CREATE TABLE IF NOT EXISTS havastil_ai_kasasi (user_id TEXT NOT NULL, saglayici TEXT NOT NULL, sifreli TEXT NOT NULL, model TEXT, guncelleme TEXT, PRIMARY KEY (user_id, saglayici));
CREATE TABLE IF NOT EXISTS _tasinan (tablo TEXT NOT NULL, user_id TEXT NOT NULL, zaman TEXT NOT NULL, PRIMARY KEY (tablo, user_id));
CREATE TABLE IF NOT EXISTS _silinen (tablo TEXT NOT NULL, anahtar TEXT NOT NULL, PRIMARY KEY (tablo, anahtar));
CREATE TABLE IF NOT EXISTS sistem_saglik (id INTEGER PRIMARY KEY, zaman TEXT NOT NULL);
