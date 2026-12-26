-- D1 #1: İzlediklerim / Okuduklarım. Her konunun tabloları bağımsızdır (FOREIGN KEY yok):
-- wrangler d1 export izleme-okuma-db --remote --table=izleme_kayitlari --table=izleme_alanlar --table=izleme_surum --output=izleme.sql

CREATE TABLE IF NOT EXISTS izleme_kayitlari (
  numara INTEGER PRIMARY KEY AUTOINCREMENT,       -- eski GitHub Issue numarası korunur
  baslik TEXT NOT NULL,
  aciklama TEXT NOT NULL DEFAULT '',              -- issue gövdesi + yorumları (notlar)
  alanlar TEXT NOT NULL DEFAULT '{}',             -- JSON: {"Durum":"İzlendi","Puan":8,...}
  durum TEXT NOT NULL DEFAULT 'OPEN',
  sira INTEGER NOT NULL DEFAULT 0,                -- eski pano sırası
  eski_url TEXT,                                  -- yalnızca arşiv; siteye gönderilmez
  olusturma TEXT NOT NULL DEFAULT (datetime('now')),
  guncelleme TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS izleme_kayitlari_sira ON izleme_kayitlari (sira, numara);
CREATE TABLE IF NOT EXISTS izleme_alanlar (
  ad TEXT PRIMARY KEY,
  tip TEXT NOT NULL CHECK (tip IN ('TEXT','NUMBER','DATE','SINGLE_SELECT')),
  secenekler TEXT NOT NULL DEFAULT '[]',
  sira INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS izleme_surum (id INTEGER PRIMARY KEY CHECK (id = 1), surum INTEGER NOT NULL DEFAULT 1);
INSERT OR IGNORE INTO izleme_surum (id, surum) VALUES (1, 1);

CREATE TABLE IF NOT EXISTS okuma_kayitlari (
  numara INTEGER PRIMARY KEY AUTOINCREMENT,       -- eski GitHub Issue numarası korunur
  baslik TEXT NOT NULL,
  aciklama TEXT NOT NULL DEFAULT '',              -- issue gövdesi + yorumları (notlar)
  alanlar TEXT NOT NULL DEFAULT '{}',             -- JSON: {"Durum":"İzlendi","Puan":8,...}
  durum TEXT NOT NULL DEFAULT 'OPEN',
  sira INTEGER NOT NULL DEFAULT 0,                -- eski pano sırası
  eski_url TEXT,                                  -- yalnızca arşiv; siteye gönderilmez
  olusturma TEXT NOT NULL DEFAULT (datetime('now')),
  guncelleme TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS okuma_kayitlari_sira ON okuma_kayitlari (sira, numara);
CREATE TABLE IF NOT EXISTS okuma_alanlar (
  ad TEXT PRIMARY KEY,
  tip TEXT NOT NULL CHECK (tip IN ('TEXT','NUMBER','DATE','SINGLE_SELECT')),
  secenekler TEXT NOT NULL DEFAULT '[]',
  sira INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS okuma_surum (id INTEGER PRIMARY KEY CHECK (id = 1), surum INTEGER NOT NULL DEFAULT 1);
INSERT OR IGNORE INTO okuma_surum (id, surum) VALUES (1, 1);

-- Ad değişince eski adres yenisine yönlendirilsin diye eski adlar saklanır.
CREATE TABLE IF NOT EXISTS izleme_eski_adlar (numara INTEGER NOT NULL, ad TEXT NOT NULL, PRIMARY KEY (numara, ad));
CREATE TRIGGER IF NOT EXISTS izleme_ad_gecmisi AFTER UPDATE OF baslik ON izleme_kayitlari WHEN OLD.baslik <> NEW.baslik BEGIN INSERT OR IGNORE INTO izleme_eski_adlar (numara, ad) VALUES (NEW.numara, OLD.baslik); END;
CREATE TRIGGER IF NOT EXISTS izleme_ad_gecmisi_sil AFTER DELETE ON izleme_kayitlari BEGIN DELETE FROM izleme_eski_adlar WHERE numara = OLD.numara; END;
CREATE TABLE IF NOT EXISTS okuma_eski_adlar (numara INTEGER NOT NULL, ad TEXT NOT NULL, PRIMARY KEY (numara, ad));
CREATE TRIGGER IF NOT EXISTS okuma_ad_gecmisi AFTER UPDATE OF baslik ON okuma_kayitlari WHEN OLD.baslik <> NEW.baslik BEGIN INSERT OR IGNORE INTO okuma_eski_adlar (numara, ad) VALUES (NEW.numara, OLD.baslik); END;
CREATE TRIGGER IF NOT EXISTS okuma_ad_gecmisi_sil AFTER DELETE ON okuma_kayitlari BEGIN DELETE FROM okuma_eski_adlar WHERE numara = OLD.numara; END;
