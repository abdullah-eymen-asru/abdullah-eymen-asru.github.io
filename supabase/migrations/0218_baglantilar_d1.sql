-- 0218: Paylaşım bağlantıları (r2_baglantilari, klasörleri, ayarı) Cloudflare D1'e taşındı. Supabase'teki tablolar YEDEK olarak kalır
-- (silinmez) ama siteden okunamaz/yazılamaz; böylece eski sayfa açık kalmış biri kaybolacak bir değişiklik yapamaz.
-- Kopyalamayı r2-arsiv-worker service_role ile yapar; bu dosyadan etkilenmez. Tekrar çalıştırılabilir.
do $y$
declare f record;
begin
  if to_regclass('public.r2_baglantilari') is not null then revoke all on public.r2_baglantilari from public, anon, authenticated; end if;
  if to_regclass('public.r2_baglanti_klasorleri') is not null then revoke all on public.r2_baglanti_klasorleri from public, anon, authenticated; end if;
  if to_regclass('public.r2_baglanti_ayar') is not null then revoke all on public.r2_baglanti_ayar from public, anon, authenticated; end if;
  for f in select p.oid::regprocedure as imza from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname like 'r2\_baglanti\_%' loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.imza);
  end loop;
end $y$;
notify pgrst, 'reload schema';
