-- 0192 — Yeni tabloların "Tüm Site Yedeği" kapsamı + korumalı tablo listesi (tekrar çalıştırılabilir).
-- Kapsam: hesap_sorgu_makbuzlari, hesap_sorgu_ayarlari, silme_makbuzu_ayarlari, medya_dosya_siniri (YALNIZCA Site Sahibi yedeği).
-- hesap_var_mi_istekleri bilerek DIŞARIDA: 7 günde silinen, geçici hız-sınırı kaydıdır (yedeğe değmez).
-- Makbuzlarda e-posta adresi YOKTUR (maskeli + tuzlu geri döndürülemez özet); tuz zaten 0167 ile yedeğe dahildir.
-- Korumalı: yasal ispat niteliğindeki makbuz tabloları geri yüklemede üzerine yazılmaz / Depolama Gezgini'nden silinemez.
do $y$
begin
  if to_regprocedure('public.sistem_export_tablo_kayitlari()') is not null then
    if to_regprocedure('public.sistem_export_tablo_kayitlari_sorgu_oncesi()') is null then
      alter function public.sistem_export_tablo_kayitlari() rename to sistem_export_tablo_kayitlari_sorgu_oncesi;
    end if;
    create or replace function public.sistem_export_tablo_kayitlari()
    returns table (tablo text, grup text, kendi_kosul text, sadece_owner boolean, hassas boolean)
    language sql immutable as $b$
      select * from public.sistem_export_tablo_kayitlari_sorgu_oncesi()
      union all select * from (values
        ('hesap_sorgu_makbuzlari', 'veri', 'false', true, false),
        ('hesap_sorgu_ayarlari',   'veri', 'false', true, false),
        ('silme_makbuzu_ayarlari', 'veri', 'false', true, false),
        ('medya_dosya_siniri',     'veri', 'false', true, false)
      ) as t(tablo, grup, kendi_kosul, sadece_owner, hassas)
      where not exists (select 1 from public.sistem_export_tablo_kayitlari_sorgu_oncesi() o where o.tablo = t.tablo)
    $b$;
    revoke all on function public.sistem_export_tablo_kayitlari() from public, anon, authenticated;
    revoke all on function public.sistem_export_tablo_kayitlari_sorgu_oncesi() from public, anon, authenticated;
    alter function public.sistem_export_tablo_kayitlari() set search_path = public, extensions, pg_temp;
    alter function public.sistem_export_tablo_kayitlari_sorgu_oncesi() set search_path = public, extensions, pg_temp;
  end if;
exception when others then
  raise notice '0192: yedek tablo kaydı güncellenemedi: %', sqlerrm;
end $y$;

do $k$
begin
  if to_regprocedure('public.sistem_korumali_tablo_mu(text,text)') is not null then
    create or replace function public.sistem_korumali_tablo_mu(p_sema text, p_tablo text)
    returns boolean language sql immutable set search_path = public, extensions, pg_temp as $b$
      select p_sema is distinct from 'public'
          or p_tablo = any (array[
            'profiles', 'roller', 'izinler',
            'ozellik_erisimleri', 'ozellik_kullanici_kisitlari', 'ozellik_kullanici_izinleri', 'ozellik_varsayilan_kapali',
            'sistem_export_yetkileri', 'uye_aktarim_yetkileri', 'site_onizleme_izinleri',
            'site_ayarlari', 'site_settings',
            'e2ee_kullanici_anahtarlari', 'not_kasasi', 'ozel_icerik_anahtarlar',
            'mfa_yedek_kodlar', 'guvenlik_bildirim_ayarlari', 'admin_denetim', 'admin_denetim_log', 'admin_denetim_oylari',
            'sahip_onay_oylari', '_tek_seferlik_islemler', 'denetim_kayitlari', 'onay_gecmisi',
            'sistem_islem_loglari', 'hesap_silme_talepleri', 'r2_silme_kuyrugu',
            'silme_makbuzlari', 'silme_makbuzu_silme_gunlugu', 'silme_makbuzu_tuzu', 'veri_saklama_ayarlari',
            'hesap_sorgu_makbuzlari', 'hesap_sorgu_ayarlari', 'silme_makbuzu_ayarlari',
            'schema_migrations'
          ]);
    $b$;
    grant execute on function public.sistem_korumali_tablo_mu(text, text) to authenticated;
  end if;
exception when others then
  raise notice '0192: korumalı tablo listesi güncellenemedi: %', sqlerrm;
end $k$;
