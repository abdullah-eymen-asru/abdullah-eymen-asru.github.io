-- 0209: Birden fazla doğrulama (2FA) uygulaması için ad/uygulama/not. 0208'den sonra çalıştır. Tekrar çalıştırılabilir.
-- Gizli anahtarlar burada TUTULMAZ (onlar Supabase Auth'tadır); yalnızca kullanıcının verdiği etiketler saklanır.
create table if not exists public.mfa_isimler (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  factor_id uuid not null,
  ad text not null check (char_length(btrim(ad)) between 1 and 40),
  uygulama text not null default '' check (char_length(uygulama) <= 40),
  aciklama text not null default '' check (char_length(aciklama) <= 120),
  guncellendi timestamptz not null default now(),
  primary key (user_id, factor_id)
);
alter table public.mfa_isimler enable row level security;
revoke all on public.mfa_isimler from anon, authenticated;
grant select, insert, update, delete on public.mfa_isimler to authenticated;

-- Herkes yalnızca KENDİ etiketlerini görür. Okuma giriş ekranında (2FA kodu girilmeden) gerekir; yazma için 2FA doğrulanmış oturum şarttır.
drop policy if exists mfa_isim_oku on public.mfa_isimler;
create policy mfa_isim_oku on public.mfa_isimler for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists mfa_isim_ekle on public.mfa_isimler;
create policy mfa_isim_ekle on public.mfa_isimler for insert to authenticated
  with check (user_id = (select auth.uid()) and (select auth.jwt() ->> 'aal') = 'aal2');
drop policy if exists mfa_isim_duzenle on public.mfa_isimler;
create policy mfa_isim_duzenle on public.mfa_isimler for update to authenticated
  using (user_id = (select auth.uid()) and (select auth.jwt() ->> 'aal') = 'aal2')
  with check (user_id = (select auth.uid()));
drop policy if exists mfa_isim_sil on public.mfa_isimler;
create policy mfa_isim_sil on public.mfa_isimler for delete to authenticated using (user_id = (select auth.uid()));
notify pgrst, 'reload schema';
