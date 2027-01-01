-- 0213: Günlük yeni üye sınırı (gün = UTC takvim günü; Türkiye saatiyle 03:00'te sıfırlanır).
-- Ayarı yalnızca Site Sahibi ve Yönetici değiştirir. "Sınırsız" kapalıyken sınır 0 ise KİMSE üye olamaz.
-- Yönetici davetiyle açılan hesaplar sınırdan etkilenmez (yine sayılır). Sınır veritabanında zorlanır. Tekrar çalıştırmak güvenlidir.

create table if not exists public.uye_alim_ayar (
  id int primary key default 1 check (id = 1),
  sinirsiz boolean not null default true,
  gunluk_sinir int not null default 0 check (gunluk_sinir between 0 and 100000),
  guncelleyen uuid,
  guncelleme timestamptz not null default now()
);
insert into public.uye_alim_ayar (id) values (1) on conflict (id) do nothing;

create table if not exists public.uye_alim_sayac (
  gun date primary key,
  adet int not null default 0
);
-- Kurulduğu gün daha önce üye olanlar da sayılsın
insert into public.uye_alim_sayac (gun, adet)
  select (now() at time zone 'utc')::date, count(*) from auth.users
   where (created_at at time zone 'utc')::date = (now() at time zone 'utc')::date
on conflict (gun) do nothing;

-- Doğrudan erişim yok: yalnızca aşağıdaki işlevler
alter table public.uye_alim_ayar enable row level security;
alter table public.uye_alim_sayac enable row level security;
revoke all on public.uye_alim_ayar, public.uye_alim_sayac from anon, authenticated;

create or replace function public.uye_alim_denetle()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_gun date := (now() at time zone 'utc')::date; v_adet int; v_ayar public.uye_alim_ayar;
begin
  if coalesce((to_jsonb(new) ->> 'is_anonymous')::boolean, false) then return new; end if;
  -- Satır kilidi eşzamanlı kayıtları sıraya sokar; sınır aşılırsa işlem (sayaç dahil) geri alınır.
  insert into public.uye_alim_sayac as s (gun, adet) values (v_gun, 1)
    on conflict (gun) do update set adet = s.adet + 1 returning s.adet into v_adet;
  if exists (select 1 from public.kullanici_davetleri d
              where d.eposta = lower(new.email) and not d.kullanildi and d.son_kullanma > now()) then
    return new;
  end if;
  select * into v_ayar from public.uye_alim_ayar where id = 1;
  if found and not v_ayar.sinirsiz and v_adet > v_ayar.gunluk_sinir then
    raise exception 'GUNLUK_UYE_SINIRI: Bugünkü üyelik kontenjanı doldu.';
  end if;
  return new;
end $$;
revoke all on function public.uye_alim_denetle() from public, anon, authenticated;
drop trigger if exists trg_uye_alim_siniri on auth.users;
create trigger trg_uye_alim_siniri before insert on auth.users
  for each row execute function public.uye_alim_denetle();

-- Kayıt sayfası için: yalnızca "şu an üye olunabilir mi" (sayılar sızmaz)
create or replace function public.uye_alim_acik()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select a.sinirsiz or coalesce((select s.adet from public.uye_alim_sayac s
                     where s.gun = (now() at time zone 'utc')::date), 0) < a.gunluk_sinir
                   from public.uye_alim_ayar a where a.id = 1), true);
$$;
revoke all on function public.uye_alim_acik() from public;
grant execute on function public.uye_alim_acik() to anon, authenticated;

create or replace function public.uye_alim_yonetim()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_gun date := (now() at time zone 'utc')::date; v jsonb;
begin
  if not public.is_admin() then raise exception 'Bu ayarı yalnızca Site Sahibi ve Yönetici görebilir.' using errcode = '42501'; end if;
  select jsonb_build_object(
      'sinirsiz', a.sinirsiz, 'sinir', a.gunluk_sinir, 'gun', v_gun,
      'bugun', coalesce((select adet from public.uye_alim_sayac where gun = v_gun), 0),
      'sifirlanma', ((v_gun + 1)::timestamp at time zone 'utc'),
      'kayitlar_acik', coalesce((select kayitlar_acik from public.site_settings where id = 1), true))
    into v from public.uye_alim_ayar a where a.id = 1;
  return v;
end $$;
revoke all on function public.uye_alim_yonetim() from public, anon;
grant execute on function public.uye_alim_yonetim() to authenticated;

create or replace function public.uye_alim_kaydet(p_sinirsiz boolean, p_sinir int)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Bu ayarı yalnızca Site Sahibi ve Yönetici değiştirebilir.' using errcode = '42501'; end if;
  if p_sinirsiz is null or p_sinir is null or p_sinir < 0 or p_sinir > 100000 then
    raise exception 'Günlük sınır 0 ile 100000 arasında bir tam sayı olmalı.' using errcode = '22023';
  end if;
  update public.uye_alim_ayar set sinirsiz = p_sinirsiz, gunluk_sinir = p_sinir, guncelleyen = auth.uid(), guncelleme = now() where id = 1;
  return public.uye_alim_yonetim();
end $$;
revoke all on function public.uye_alim_kaydet(boolean, int) from public, anon;
grant execute on function public.uye_alim_kaydet(boolean, int) to authenticated;

-- Kilit Modu: yöneticiler kilitliyken ayarı değiştiremez (Site Sahibi etkilenmez)
drop trigger if exists trg_kilit_koru on public.uye_alim_ayar;
create trigger trg_kilit_koru before insert or update or delete on public.uye_alim_ayar
  for each statement execute function public.kilit_koru('yonetim');

notify pgrst, 'reload schema';
