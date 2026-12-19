-- 0167 — Silme makbuzu tuzu (silme_makbuzu_tuzu) "Tüm Site Yedeği" kapsamına alınır (YALNIZCA Site Sahibi yedeği; tekrar çalıştırılabilir).
-- Neden: Tuz yedeklenmezse, yedekten geri dönüşte (yeni veritabanı) e-posta → kimlik_hash eşleştirmesi (makbuz arama / resmi doğrulama)
-- yapılamaz. Tuz tek başına kimlik açığa çıkarmaz; ancak yedek dosyası gizli tutulmalıdır (rehber/02'de uyarı vardır).
-- Geri yükleme tarafında tablo KORUMALI listededir: mevcut tuzun üzerine YAZILMAZ (yalnızca eksik/boş veritabanında kullanılır).
do $y$
begin
  if to_regprocedure('public.sistem_export_tablo_kayitlari_v1()') is not null then
    create or replace function public.sistem_export_tablo_kayitlari()
    returns table (tablo text, grup text, kendi_kosul text, sadece_owner boolean, hassas boolean)
    language sql immutable as $b$
      select * from public.sistem_export_tablo_kayitlari_v1()
      union all select * from (values
        ('silme_makbuzlari',            'veri', 'false', true, false),
        ('silme_makbuzu_silme_gunlugu', 'veri', 'false', true, false),
        ('veri_saklama_ayarlari',       'veri', 'false', true, false),
        ('silme_makbuzu_tuzu',          'veri', 'false', true, false)
      ) as t(tablo, grup, kendi_kosul, sadece_owner, hassas)
      where not exists (select 1 from public.sistem_export_tablo_kayitlari_v1() o where o.tablo = t.tablo)
    $b$;
    revoke all on function public.sistem_export_tablo_kayitlari() from public, anon, authenticated;
    alter function public.sistem_export_tablo_kayitlari() set search_path = public, extensions, pg_temp;
  end if;
exception when others then
  raise notice '0167: yedek tablo kaydı güncellenemedi: %', sqlerrm;
end $y$;
