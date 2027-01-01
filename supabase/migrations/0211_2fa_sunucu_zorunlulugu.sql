-- 0211: İki aşamalı doğrulama SUNUCUDA da zorunlu.
-- ÖNCEKİ DURUM (açık): 2FA yalnızca tarayıcıda denetleniyordu. Şifreyi ele geçiren biri, kodu girmeden alınan oturumla (AAL1)
-- veritabanı API'sini doğrudan çağırabiliyordu.
-- ŞİMDİ: Doğrulanmış 2FA uygulaması olan bir hesap, kodu girmeden (AAL2 olmadan) yalnızca giriş için gerekenlere ve herkese açık
-- verilere erişir. 2FA'sı olmayan hesaplarda ve ziyaretçilerde hiçbir şey değişmez. Tekrar çalıştırmak güvenlidir.
--
-- ACİL GERİ ALMA (site API'si tümden hata verirse SQL Editor'da çalıştır):
--   alter role authenticator reset pgrst.db_pre_request; notify pgrst, 'reload config';

create or replace function public.aea_2fa_yeterli()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select auth.uid() is null
      or coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
      or not exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status::text = 'verified');
$$;
revoke all on function public.aea_2fa_yeterli() from public;
grant execute on function public.aea_2fa_yeterli() to anon, authenticated, service_role;

-- Her REST/RPC isteğinden önce çalışır (PostgREST "pre-request").
create or replace function public.aea_on_istek()
returns void
language plpgsql stable
set search_path = ''
as $$
declare
  yol text := coalesce(current_setting('request.path', true), '');
  yontem text := coalesce(current_setting('request.method', true), '');
begin
  if coalesce(auth.role(), '') <> 'authenticated' then return; end if;
  if public.aea_2fa_yeterli() then return; end if;
  -- Kod girilmeden gerekenler: yedek kodla 2FA kaldırma ve uygulama adları (giriş ekranı)
  if yol = '/rpc/yedek_kod_ile_2fa_kaldir' then return; end if;
  if yontem in ('GET', 'HEAD') and yol in ('/mfa_isimler', '/site_settings', '/site_ayarlari', '/worker_anahtarlari', '/profil_ayar', '/cv_ayar') then return; end if;
  -- Zaten ziyaretçiye açık olan okumalar (yarım kalmış girişte herkese açık sayfalar bozulmasın)
  if yol in ('/rpc/yorum_listele', '/rpc/yorum_durumu', '/rpc/guncel_onay_surumleri', '/rpc/aktif_duyurular', '/rpc/demo_config_getir',
             '/rpc/sadece_supabase_feed_listele', '/rpc/sadece_supabase_sitemap_listele', '/rpc/sadece_supabase_yayinlari_listele',
             '/rpc/sadece_supabase_yazi_getir', '/rpc/turnstile_durum_getir', '/rpc/turnstile_olay_kaydet', '/rpc/profil_bolum_acik', '/rpc/uye_alim_acik') then return; end if;
  raise sqlstate 'PT403' using message = 'AAL2_GEREKLI', hint = 'İki aşamalı doğrulama kodunu girerek oturumu tamamla.';
end $$;
grant execute on function public.aea_on_istek() to anon, authenticated, service_role;

-- İkinci savunma katmanı (Realtime ve dosya deposu "pre-request"ten geçmez): RLS'ye kısıtlayıcı politika.
do $$
declare t record;
begin
  for t in
    select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p') and c.relrowsecurity
       and c.relname not in ('mfa_isimler', 'site_settings', 'site_ayarlari', 'worker_anahtarlari', 'profil_ayar', 'cv_ayar')
  loop
    execute format('drop policy if exists aea_2fa_zorunlu on public.%I', t.relname);
    execute format('create policy aea_2fa_zorunlu on public.%I as restrictive for all to authenticated using ((select public.aea_2fa_yeterli())) with check ((select public.aea_2fa_yeterli()))', t.relname);
  end loop;
  if to_regclass('storage.objects') is not null then
    execute 'drop policy if exists aea_2fa_zorunlu on storage.objects';
    execute 'create policy aea_2fa_zorunlu on storage.objects as restrictive for all to authenticated using ((select public.aea_2fa_yeterli())) with check ((select public.aea_2fa_yeterli()))';
  end if;
end $$;

alter role authenticator set pgrst.db_pre_request = 'public.aea_on_istek';
notify pgrst, 'reload config';
notify pgrst, 'reload schema';
