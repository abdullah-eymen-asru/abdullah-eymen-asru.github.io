-- D1 veritabanı: notlar
-- Worker tabloları ilk istekte kendisi de oluşturur; elle kurmak için:
--   npx wrangler d1 execute notlar --remote --file=d1/notlar/schema.sql
-- ya da Cloudflare › D1 › notlar › Console'a yapıştır.

CREATE TABLE IF NOT EXISTS not_kasasi (user_id TEXT PRIMARY KEY, sema_ver INTEGER NOT NULL DEFAULT 1, kdf_alg TEXT NOT NULL DEFAULT 'PBKDF2-SHA256', kdf_iter INTEGER NOT NULL DEFAULT 600000, kdf_salt TEXT NOT NULL, dek_parola TEXT NOT NULL, dek_kurtarma TEXT, parola_tur TEXT NOT NULL DEFAULT 'giris', rev INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT);
CREATE TABLE IF NOT EXISTS notlar (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, ciphertext TEXT NOT NULL, iv TEXT NOT NULL, sema_ver INTEGER NOT NULL DEFAULT 1, rev INTEGER NOT NULL DEFAULT 1, silindi_at TEXT, created_at TEXT NOT NULL, updated_at TEXT);
CREATE INDEX IF NOT EXISTS notlar_kullanici_idx ON notlar (user_id, updated_at DESC);
CREATE TABLE IF NOT EXISTS _tasinan (tablo TEXT NOT NULL, user_id TEXT NOT NULL, zaman TEXT NOT NULL, PRIMARY KEY (tablo, user_id));
CREATE TABLE IF NOT EXISTS _silinen (tablo TEXT NOT NULL, anahtar TEXT NOT NULL, PRIMARY KEY (tablo, anahtar));
CREATE TABLE IF NOT EXISTS sistem_saglik (id INTEGER PRIMARY KEY, zaman TEXT NOT NULL);
