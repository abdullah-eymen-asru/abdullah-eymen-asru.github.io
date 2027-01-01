-- 0217: Profil sayfası ayarı, profil kayıtları ve CV ayarı Cloudflare D1'e taşındı. Supabase'teki tablolar YEDEK olarak kalır
-- (silinmez) ama siteden okunamaz/yazılamaz: aksi halde D1'de sonradan gizlenen bir kayıt, buradaki eski kopyadan görülebilirdi.
-- Kopyalama (veri-api-worker) service_role ile yapılır; bu dosyadan etkilenmez. Tekrar çalıştırılabilir.
do $y$
begin
  if to_regclass('public.profil_ayar') is not null then revoke all on public.profil_ayar from public, anon, authenticated; end if;
  if to_regclass('public.cv_ayar') is not null then revoke all on public.cv_ayar from public, anon, authenticated; end if;
  if to_regclass('public.profil_kayitlari') is not null then revoke all on public.profil_kayitlari from public, anon, authenticated; end if;

  -- Herkese açık dosya kararı artık r2-arsiv-worker'da D1'den veriliyor; eski kayıtlara bakan işlevler boş döner.
  if to_regprocedure('public.profil_dosya_coz(text,text)') is not null then
    create or replace function public.profil_dosya_coz(p_kayit text, p_ad text)
    returns text language sql stable security definer set search_path = public as $b$ select null::text $b$;
  end if;
  if to_regprocedure('public.cv_dosya_coz()') is not null then
    create or replace function public.cv_dosya_coz()
    returns table (anahtar text, ad text) language sql stable security definer set search_path = public as $b$ select null::text, null::text where false $b$;
  end if;

  -- Sistem yedeği: profil artık yalnız "Profil" bileşeniyle (D1'den) alınır; 0198'in eski Supabase satırlarını eklemesi kaldırılır.
  if to_regprocedure('public.sistem_export_plan_profil_oncesi(public.sistem_export_loglari)') is not null then
    create or replace function public.sistem_export_plan(l public.sistem_export_loglari)
    returns table (tablo text, hedef text, kapsam text, kosul text)
    language sql stable security definer set search_path = public as $b$
      select * from public.sistem_export_plan_profil_oncesi(l) o where o.tablo not in ('profil_ayar', 'profil_kayitlari', 'cv_ayar')
    $b$;
    revoke all on function public.sistem_export_plan(public.sistem_export_loglari) from public, anon, authenticated;
  end if;
  if to_regprocedure('public.sistem_export_r2_listesi_profil_oncesi(uuid)') is not null then
    create or replace function public.sistem_export_r2_listesi(p_id uuid)
    returns table (kaynak text, anahtar text, ad text, boyut bigint, sifreli boolean)
    language plpgsql stable security definer set search_path = public as $b$
    begin
      return query select * from public.sistem_export_r2_listesi_profil_oncesi(p_id);
    end $b$;
    revoke all on function public.sistem_export_r2_listesi(uuid) from public, anon;
    grant execute on function public.sistem_export_r2_listesi(uuid) to authenticated;
  end if;
end $y$;
notify pgrst, 'reload schema';
