-- =====================================================================================================
-- 0201 · Yorum yönetimi: tek bir sayfayı yoruma kapatma, üyeyi yorumdan engelleme; veri-api-worker anahtarı
-- Denetim SUNUCUDA yapılır (yorum_ekle, yorum_duzenle, takma ad değişikliği ve yedek geri yükleme).
-- Yetki: "Yorum yönetimi" (_yorum_moderator). Site Sahibi engellenemez; yöneticileri yalnızca Site Sahibi
-- engelleyebilir / engelini kaldırabilir; kimse kendi engelini kaldıramaz.
-- Gereksinim: 0137, 0138, 0199, 0200. Tekrar çalıştırmak güvenlidir.
-- =====================================================================================================
create table if not exists public.yorum_engelli (
  user_id uuid primary key references auth.users(id) on delete cascade,
  bitis timestamptz,                     -- null = süresiz
  engelleyen uuid,
  zaman timestamptz not null default now()
);
create table if not exists public.yorum_kapali_sayfalar (
  anahtar text primary key,
  kapatan uuid,
  zaman timestamptz not null default now()
);
alter table public.yorum_engelli enable row level security;
alter table public.yorum_kapali_sayfalar enable row level security;
revoke all on public.yorum_engelli, public.yorum_kapali_sayfalar from anon, authenticated;

create or replace function public._yorum_engelli_mi(p_uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.yorum_engelli e where e.user_id = p_uid and (e.bitis is null or e.bitis > now()));
$$;
revoke all on function public._yorum_engelli_mi(uuid) from public, anon, authenticated;

create or replace function public.yorum_durumu(p_anahtar text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'acik', not a.acil_kapali
            and case public._yorum_alani(p_anahtar) when 'liste' then a.liste_acik when 'proje' then a.proje_acik else a.blog_acik end
            and not exists (select 1 from public.yorum_kapali_sayfalar k where k.anahtar = p_anahtar)
            and not public._yorum_engelli_mi(auth.uid()),
    'acil', a.acil_kapali,
    'sayfa', exists (select 1 from public.yorum_kapali_sayfalar k where k.anahtar = p_anahtar),
    'engelli', public._yorum_engelli_mi(auth.uid()),
    'uzunluk', a.uzunluk_siniri)
  from public.yorum_ayarlari a where a.id = 1;
$$;
revoke all on function public.yorum_durumu(text) from public;
grant execute on function public.yorum_durumu(text) to anon, authenticated;

create or replace function public._yorum_denetle(p_anahtar text, p_metin text, p_yeni boolean)
returns void language plpgsql security definer set search_path = public as $$
declare a public.yorum_ayarlari; sahip boolean := coalesce(public.is_owner(), false); n integer;
begin
  if not sahip and public._yorum_engelli_mi(auth.uid()) then
    raise exception 'Yorum yazman geçici olarak kapatıldı.' using errcode = '42501';
  end if;
  if p_yeni and exists (select 1 from public.yorum_kapali_sayfalar k where k.anahtar = p_anahtar) then
    raise exception 'Bu sayfada yorumlar kapalı.' using errcode = '42501';
  end if;
  select * into a from public.yorum_ayarlari where id = 1;
  if a.id is null then return; end if;
  if a.acil_kapali then raise exception 'Yorumlar geçici olarak tüm sitede kapatıldı.' using errcode = '42501'; end if;
  if p_yeni and not (case public._yorum_alani(p_anahtar) when 'liste' then a.liste_acik when 'proje' then a.proje_acik else a.blog_acik end) then
    raise exception 'Bu bölümde yorumlar kapalı.' using errcode = '42501';
  end if;
  if char_length(p_metin) > a.uzunluk_siniri then raise exception 'Yorum en fazla % karakter olabilir.', a.uzunluk_siniri using errcode = '22023'; end if;
  if sahip then return; end if;
  select count(*) into n from regexp_matches(coalesce(p_metin, ''), '(https?://|www\.)', 'gi');
  if n > a.baglanti_siniri then raise exception 'Bir yorumda en fazla % bağlantı olabilir.', a.baglanti_siniri using errcode = '22023'; end if;
  if not p_yeni then return; end if;
  if a.hesap_yasi_dakika > 0 and exists (select 1 from auth.users u where u.id = auth.uid() and u.created_at > now() - make_interval(mins => a.hesap_yasi_dakika)) then
    raise exception 'Yeni hesaplar bir süre yorum yazamaz. Biraz sonra tekrar dene.' using errcode = '42501';
  end if;
  if a.dakika10_siniri > 0 then
    select count(*) into n from public.yorumlar y where y.user_id = auth.uid() and y.created_at > now() - interval '10 minutes';
    if n >= a.dakika10_siniri then raise exception 'Çok sık yorum yazdın. Birkaç dakika sonra tekrar dene.' using errcode = '54000'; end if;
  end if;
  if exists (select 1 from public.yorumlar y where y.user_id = auth.uid() and y.icerik_anahtari = p_anahtar and y.metin = btrim(p_metin) and y.created_at > now() - interval '1 day') then
    raise exception 'Bu yorumu az önce zaten yazdın.' using errcode = '23505';
  end if;
end $$;
revoke all on function public._yorum_denetle(text, text, boolean) from public, anon, authenticated;

-- Engelli üye var olan yorumunun metnini / görünen adını da değiştiremez (takma ad yolu dahil).
create or replace function public._yorum_engel_degisim()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.user_id = auth.uid() and (new.metin is distinct from old.metin or new.gorunen_ad is distinct from old.gorunen_ad)
     and not coalesce(public.is_owner(), false) and public._yorum_engelli_mi(auth.uid()) then
    raise exception 'Yorum yazman geçici olarak kapatıldı.' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public._yorum_engel_degisim() from public, anon, authenticated;
drop trigger if exists yorum_engel_degisim on public.yorumlar;
create trigger yorum_engel_degisim before update on public.yorumlar for each row execute function public._yorum_engel_degisim();

create or replace function public.yorum_sayfa_kapat(p_anahtar text, p_kapali boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not public._yorum_moderator() then raise exception 'Yetkisiz işlem.' using errcode = '42501'; end if;
  if coalesce(btrim(p_anahtar), '') = '' or left(p_anahtar, 1) <> '/' or char_length(p_anahtar) > 300 then raise exception 'Geçersiz sayfa adresi.' using errcode = '22023'; end if;
  if p_kapali then
    insert into public.yorum_kapali_sayfalar (anahtar, kapatan) values (p_anahtar, auth.uid()) on conflict (anahtar) do nothing;
  else
    delete from public.yorum_kapali_sayfalar where anahtar = p_anahtar;
  end if;
end $$;

-- Üye, bir yorumu üzerinden seçilir (arayüz kullanıcı kimliği görmez). p_gun: null/0 = süresiz.
create or replace function public.yorum_uye_engelle(p_yorum_id uuid, p_gun integer default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_uid uuid; v_rol text;
begin
  if auth.uid() is null or not public._yorum_moderator() then raise exception 'Yetkisiz işlem.' using errcode = '42501'; end if;
  select user_id into v_uid from public.yorumlar where id = p_yorum_id;
  if v_uid is null then raise exception 'Bu yorum bir üye hesabına bağlı değil.' using errcode = 'P0002'; end if;
  if v_uid = auth.uid() then raise exception 'Kendini engelleyemezsin.' using errcode = '42501'; end if;
  select role into v_rol from public.profiles where id = v_uid;
  if v_rol = 'owner' then raise exception 'Site Sahibi engellenemez.' using errcode = '42501'; end if;
  if v_rol in ('admin', 'manager') and not coalesce(public.is_owner(), false) then raise exception 'Yöneticileri yalnızca Site Sahibi engelleyebilir.' using errcode = '42501'; end if;
  insert into public.yorum_engelli (user_id, bitis, engelleyen)
  values (v_uid, case when coalesce(p_gun, 0) > 0 then now() + make_interval(days => least(p_gun, 3650)) end, auth.uid())
  on conflict (user_id) do update set bitis = excluded.bitis, engelleyen = excluded.engelleyen, zaman = now();
end $$;

create or replace function public.yorum_uye_engel_kaldir(p_yazar text)
returns void language plpgsql security definer set search_path = public as $$
declare v_uid uuid; v_rol text;
begin
  if auth.uid() is null or not public._yorum_moderator() then raise exception 'Yetkisiz işlem.' using errcode = '42501'; end if;
  select user_id into v_uid from public.yorum_engelli where left(md5(user_id::text), 12) = p_yazar;
  if v_uid is null then return; end if;
  if v_uid = auth.uid() and not coalesce(public.is_owner(), false) then raise exception 'Kendi engelini kaldıramazsın.' using errcode = '42501'; end if;
  select role into v_rol from public.profiles where id = v_uid;
  if v_rol in ('admin', 'manager') and not coalesce(public.is_owner(), false) then raise exception 'Bu engeli yalnızca Site Sahibi kaldırabilir.' using errcode = '42501'; end if;
  delete from public.yorum_engelli where user_id = v_uid;
end $$;

create or replace function public.yorum_moderasyon_durumu()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or not public._yorum_moderator() then raise exception 'Yetkisiz işlem.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'kapali_sayfalar', coalesce((select jsonb_agg(k.anahtar order by k.anahtar) from public.yorum_kapali_sayfalar k), '[]'::jsonb),
    'engelliler', coalesce((select jsonb_agg(jsonb_build_object(
        'yazar', left(md5(e.user_id::text), 12),
        'ad', case when public.uye_gizli_mi(e.user_id) and not public.gizli_goruntulenebilir_mi() then 'Gizli üye'
                   else coalesce((select nullif(btrim(y.gorunen_ad), '') from public.yorumlar y where y.user_id = e.user_id order by y.created_at desc limit 1),
                                 (select nullif(btrim(p.full_name), '') from public.profiles p where p.id = e.user_id), 'Üye') end,
        'bitis', (e.bitis at time zone 'Europe/Istanbul')::date) order by e.zaman desc)
      from public.yorum_engelli e where e.bitis is null or e.bitis > now()), '[]'::jsonb));
end $$;

revoke all on function public.yorum_sayfa_kapat(text, boolean), public.yorum_uye_engelle(uuid, integer), public.yorum_uye_engel_kaldir(text), public.yorum_moderasyon_durumu() from public, anon;
grant execute on function public.yorum_sayfa_kapat(text, boolean), public.yorum_uye_engelle(uuid, integer), public.yorum_uye_engel_kaldir(text), public.yorum_moderasyon_durumu() to authenticated;

-- Yeni Worker için aç-kapa anahtarı (0088).
do $$ begin
  if to_regclass('public.worker_anahtarlari') is not null then
    insert into public.worker_anahtarlari (ad, etiket, tur, korumali)
    values ('veri-api-worker', 'HavaStil verisi ve anahtar kasası (D1)', 'worker', false)
    on conflict (ad) do nothing;
  end if;
end $$;
notify pgrst, 'reload schema';
