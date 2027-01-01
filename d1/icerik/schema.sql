-- D1 veritabanı: icerik   (Worker: veri-api-worker, bağlantı adı: ICERIK_DB)
-- Worker tabloları ilk istekte kendisi de oluşturur; bu dosya elle kurmak isteyenler içindir:
--   npx wrangler d1 execute icerik --remote --file=d1/icerik/schema.sql
-- ya da Cloudflare › D1 › icerik › Console'a yapıştır.
-- kullanici_adi: üyenin güncel adı; _kullanicilar tablosundan tetikleyicilerle yazılır ve güncellenir.

CREATE TABLE IF NOT EXISTS havastil_konumlari (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, kullanici_adi TEXT, ad TEXT NOT NULL, yer_adi TEXT, enlem REAL NOT NULL, boylam REAL NOT NULL, ikon TEXT, ulke TEXT, admin1 TEXT, ilce TEXT, mahalle TEXT, sokak TEXT, sira INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT, UNIQUE (user_id, ad));
CREATE TABLE IF NOT EXISTS havastil_tercihleri (user_id TEXT PRIMARY KEY, kullanici_adi TEXT, tolerans INTEGER NOT NULL DEFAULT 0, senaryo TEXT NOT NULL DEFAULT 'toplu', stil TEXT DEFAULT 'auto', canta TEXT DEFAULT 'el', updated_at TEXT);
CREATE TABLE IF NOT EXISTS havastil_ai_kasasi (user_id TEXT NOT NULL, kullanici_adi TEXT, saglayici TEXT NOT NULL, sifreli TEXT NOT NULL, model TEXT, guncelleme TEXT, PRIMARY KEY (user_id, saglayici));
CREATE TABLE IF NOT EXISTS _tasinan (tablo TEXT NOT NULL, user_id TEXT NOT NULL, zaman TEXT NOT NULL, PRIMARY KEY (tablo, user_id));
CREATE TABLE IF NOT EXISTS _silinen (tablo TEXT NOT NULL, anahtar TEXT NOT NULL, PRIMARY KEY (tablo, anahtar));
CREATE TABLE IF NOT EXISTS sistem_saglik (id INTEGER PRIMARY KEY, zaman TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS _kullanicilar (user_id TEXT PRIMARY KEY, ad TEXT, guncelleme TEXT);
CREATE TRIGGER IF NOT EXISTS ad_yaz_havastil_konumlari AFTER INSERT ON havastil_konumlari BEGIN UPDATE havastil_konumlari SET kullanici_adi = (SELECT ad FROM _kullanicilar WHERE user_id = NEW.user_id) WHERE rowid = NEW.rowid; END;
CREATE TRIGGER IF NOT EXISTS ad_yeni_havastil_konumlari AFTER INSERT ON _kullanicilar BEGIN UPDATE havastil_konumlari SET kullanici_adi = NEW.ad WHERE user_id = NEW.user_id; END;
CREATE TRIGGER IF NOT EXISTS ad_degisti_havastil_konumlari AFTER UPDATE OF ad ON _kullanicilar BEGIN UPDATE havastil_konumlari SET kullanici_adi = NEW.ad WHERE user_id = NEW.user_id; END;
CREATE TRIGGER IF NOT EXISTS ad_yaz_havastil_tercihleri AFTER INSERT ON havastil_tercihleri BEGIN UPDATE havastil_tercihleri SET kullanici_adi = (SELECT ad FROM _kullanicilar WHERE user_id = NEW.user_id) WHERE rowid = NEW.rowid; END;
CREATE TRIGGER IF NOT EXISTS ad_yeni_havastil_tercihleri AFTER INSERT ON _kullanicilar BEGIN UPDATE havastil_tercihleri SET kullanici_adi = NEW.ad WHERE user_id = NEW.user_id; END;
CREATE TRIGGER IF NOT EXISTS ad_degisti_havastil_tercihleri AFTER UPDATE OF ad ON _kullanicilar BEGIN UPDATE havastil_tercihleri SET kullanici_adi = NEW.ad WHERE user_id = NEW.user_id; END;
CREATE TRIGGER IF NOT EXISTS ad_yaz_havastil_ai_kasasi AFTER INSERT ON havastil_ai_kasasi BEGIN UPDATE havastil_ai_kasasi SET kullanici_adi = (SELECT ad FROM _kullanicilar WHERE user_id = NEW.user_id) WHERE rowid = NEW.rowid; END;
CREATE TRIGGER IF NOT EXISTS ad_yeni_havastil_ai_kasasi AFTER INSERT ON _kullanicilar BEGIN UPDATE havastil_ai_kasasi SET kullanici_adi = NEW.ad WHERE user_id = NEW.user_id; END;
CREATE TRIGGER IF NOT EXISTS ad_degisti_havastil_ai_kasasi AFTER UPDATE OF ad ON _kullanicilar BEGIN UPDATE havastil_ai_kasasi SET kullanici_adi = NEW.ad WHERE user_id = NEW.user_id; END;

-- Gündem 360 kullanıcı verisi (kurallar/kotalar Supabase'te)
CREATE TABLE IF NOT EXISTS gundem_ogeler (user_id TEXT NOT NULL, tur TEXT NOT NULL, anahtar TEXT NOT NULL, sira INTEGER NOT NULL DEFAULT 0, veri TEXT NOT NULL, silme_id INTEGER, PRIMARY KEY (user_id, tur, anahtar));
CREATE INDEX IF NOT EXISTS gundem_ogeler_silme_idx ON gundem_ogeler (silme_id) WHERE silme_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS gundem_tercih (user_id TEXT PRIMARY KEY, veri TEXT NOT NULL, guncelleme TEXT, kullanici_adi TEXT);
CREATE TABLE IF NOT EXISTS gundem_akis (user_id TEXT NOT NULL, kaynak TEXT NOT NULL, son_cekim INTEGER NOT NULL DEFAULT 0, veri TEXT NOT NULL, PRIMARY KEY (user_id, kaynak));
CREATE TABLE IF NOT EXISTS gundem_silinen (id INTEGER PRIMARY KEY AUTOINCREMENT, hedef_id TEXT NOT NULL, silen_id TEXT NOT NULL, kapsam TEXT NOT NULL, zaman TEXT NOT NULL, geri_alindi INTEGER NOT NULL DEFAULT 0, tercih TEXT, adet TEXT);
