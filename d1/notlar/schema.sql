-- D1 veritabanı: notlar   (Worker: veri-api-worker, bağlantı adı: NOTLAR_DB)
-- Worker tabloları ilk istekte kendisi de oluşturur; bu dosya elle kurmak isteyenler içindir:
--   npx wrangler d1 execute notlar --remote --file=d1/notlar/schema.sql
-- ya da Cloudflare › D1 › notlar › Console'a yapıştır.
-- kullanici_adi: üyenin güncel adı; _kullanicilar tablosundan tetikleyicilerle yazılır ve güncellenir.

CREATE TABLE IF NOT EXISTS not_kasasi (user_id TEXT PRIMARY KEY, kullanici_adi TEXT, sema_ver INTEGER NOT NULL DEFAULT 1, kdf_alg TEXT NOT NULL DEFAULT 'PBKDF2-SHA256', kdf_iter INTEGER NOT NULL DEFAULT 600000, kdf_salt TEXT NOT NULL, dek_parola TEXT NOT NULL, dek_kurtarma TEXT, parola_tur TEXT NOT NULL DEFAULT 'giris', rev INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT);
CREATE TABLE IF NOT EXISTS notlar (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, kullanici_adi TEXT, ciphertext TEXT NOT NULL, iv TEXT NOT NULL, sema_ver INTEGER NOT NULL DEFAULT 1, rev INTEGER NOT NULL DEFAULT 1, silindi_at TEXT, created_at TEXT NOT NULL, updated_at TEXT);
CREATE INDEX IF NOT EXISTS notlar_kullanici_idx ON notlar (user_id, updated_at DESC);
CREATE TABLE IF NOT EXISTS not_ek_kayitlari (r2_key TEXT PRIMARY KEY, user_id TEXT NOT NULL, kullanici_adi TEXT, boyut_bayt INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS not_ek_kullanici_idx ON not_ek_kayitlari (user_id, created_at);
CREATE TABLE IF NOT EXISTS _tasinan (tablo TEXT NOT NULL, user_id TEXT NOT NULL, zaman TEXT NOT NULL, PRIMARY KEY (tablo, user_id));
CREATE TABLE IF NOT EXISTS _silinen (tablo TEXT NOT NULL, anahtar TEXT NOT NULL, PRIMARY KEY (tablo, anahtar));
CREATE TABLE IF NOT EXISTS sistem_saglik (id INTEGER PRIMARY KEY, zaman TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS _kullanicilar (user_id TEXT PRIMARY KEY, ad TEXT, guncelleme TEXT);
CREATE TRIGGER IF NOT EXISTS ad_yaz_not_kasasi AFTER INSERT ON not_kasasi BEGIN UPDATE not_kasasi SET kullanici_adi = (SELECT ad FROM _kullanicilar WHERE user_id = NEW.user_id) WHERE rowid = NEW.rowid; END;
CREATE TRIGGER IF NOT EXISTS ad_yeni_not_kasasi AFTER INSERT ON _kullanicilar BEGIN UPDATE not_kasasi SET kullanici_adi = NEW.ad WHERE user_id = NEW.user_id; END;
CREATE TRIGGER IF NOT EXISTS ad_degisti_not_kasasi AFTER UPDATE OF ad ON _kullanicilar BEGIN UPDATE not_kasasi SET kullanici_adi = NEW.ad WHERE user_id = NEW.user_id; END;
CREATE TRIGGER IF NOT EXISTS ad_yaz_notlar AFTER INSERT ON notlar BEGIN UPDATE notlar SET kullanici_adi = (SELECT ad FROM _kullanicilar WHERE user_id = NEW.user_id) WHERE rowid = NEW.rowid; END;
CREATE TRIGGER IF NOT EXISTS ad_yeni_notlar AFTER INSERT ON _kullanicilar BEGIN UPDATE notlar SET kullanici_adi = NEW.ad WHERE user_id = NEW.user_id; END;
CREATE TRIGGER IF NOT EXISTS ad_degisti_notlar AFTER UPDATE OF ad ON _kullanicilar BEGIN UPDATE notlar SET kullanici_adi = NEW.ad WHERE user_id = NEW.user_id; END;
CREATE TRIGGER IF NOT EXISTS ad_yaz_not_ek_kayitlari AFTER INSERT ON not_ek_kayitlari BEGIN UPDATE not_ek_kayitlari SET kullanici_adi = (SELECT ad FROM _kullanicilar WHERE user_id = NEW.user_id) WHERE rowid = NEW.rowid; END;
CREATE TRIGGER IF NOT EXISTS ad_yeni_not_ek_kayitlari AFTER INSERT ON _kullanicilar BEGIN UPDATE not_ek_kayitlari SET kullanici_adi = NEW.ad WHERE user_id = NEW.user_id; END;
CREATE TRIGGER IF NOT EXISTS ad_degisti_not_ek_kayitlari AFTER UPDATE OF ad ON _kullanicilar BEGIN UPDATE not_ek_kayitlari SET kullanici_adi = NEW.ad WHERE user_id = NEW.user_id; END;
