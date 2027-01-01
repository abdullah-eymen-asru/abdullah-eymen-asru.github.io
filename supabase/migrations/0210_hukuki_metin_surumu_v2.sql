-- 0210: Hukuki metinler yeniden yazıldı (Aralık 2026) → üyelerden güncel onay istenir. 0209'dan sonra çalıştır. Tekrar çalıştırılabilir.
-- Yalnızca hâlâ v1.x olan sürümleri yükseltir; panelden daha yeni bir sürüm verdiysen dokunmaz.
update public.site_ayarlari set guncel_kvkk_surumu = 'v2.0' where id = 1 and coalesce(guncel_kvkk_surumu, 'v1.0') like 'v1.%';
update public.site_ayarlari set guncel_riza_surumu = 'v2.0' where id = 1 and coalesce(guncel_riza_surumu, 'v1.0') like 'v1.%';
