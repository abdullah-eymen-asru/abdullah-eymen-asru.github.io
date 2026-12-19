-- 0190 — Medya/belge araçlarında DOSYA BOYUTU SINIRI artık Site Sahibi / yetkili Yönetici tarafından ayarlanır (varsayılan: SINIRSIZ).
-- Neden: ses/video araçlarında sabit "400 MB" sınırı vardı. İşlem tarayıcıda parça parça yapıldığı için boyut tek başına sorun değildir;
-- sınır yalnızca cihaz belleğini korumak isteyen yönetici için isteğe bağlı bir emniyet supapıdır (boş = sınırsız).
-- Idempotent: tekrar çalıştırılabilir. Okuma: giriş yapmış herkes (araçlar sınırı uygular). Yazma: medya_kota_yonetim_yetkili() (Site Sahibi ya da yetkili Yönetici).

create table if not exists public.medya_dosya_siniri (
  arac        text primary key,
  max_mb      integer check (max_mb is null or (max_mb >= 1 and max_mb <= 1048576)),   -- null = sınırsız
  guncelleme  timestamptz not null default now(),
  guncelleyen uuid
);
alter table public.medya_dosya_siniri enable row level security;
revoke all on public.medya_dosya_siniri from anon, authenticated;

insert into public.medya_dosya_siniri (arac, max_mb) values ('ses_donustur', null), ('transkript', null)
on conflict (arac) do nothing;

create or replace function public.medya_dosya_siniri_oku()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(s.arac, s.max_mb), '{}'::jsonb) from public.medya_dosya_siniri s where auth.uid() is not null;
$$;
revoke all on function public.medya_dosya_siniri_oku() from public, anon;
grant execute on function public.medya_dosya_siniri_oku() to authenticated;

create or replace function public.owner_medya_dosya_siniri_ayarla(p_arac text, p_mb integer)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.medya_kota_yonetim_yetkili() then raise exception 'Yetkisiz işlem: Site Sahibi ya da yetkilendirilmiş Yönetici gerekir.' using errcode = '42501'; end if;
  if p_mb is not null and (p_mb < 1 or p_mb > 1048576) then raise exception 'Sınır 1 MB ile 1.048.576 MB arasında olmalı (boş = sınırsız).'; end if;
  update public.medya_dosya_siniri set max_mb = p_mb, guncelleme = now(), guncelleyen = auth.uid() where arac = p_arac;
  if not found then raise exception 'Geçersiz araç.'; end if;
end $$;
revoke all on function public.owner_medya_dosya_siniri_ayarla(text, integer) from public, anon;
grant execute on function public.owner_medya_dosya_siniri_ayarla(text, integer) to authenticated;
