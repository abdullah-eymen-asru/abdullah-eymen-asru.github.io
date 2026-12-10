-- ============================================================================
-- 0179 — GÜNDEM 360: KULLANICI BAŞINA GÜNLÜK WORKER İSTEK SINIRI (UTC günü)
-- Önkoşul: 0175, 0177, 0178. Tekrar çalıştırılabilir (idempotent).
--
-- • "Gün" = UTC günü (Worker'ın saatiyle aynı; Türkiye saatiyle DEĞİL). Sıfırlanma: her gün 00:00 UTC (= TR 03:00).
-- • Sayılan şey: kullanıcının Gündem 360 Worker'ına gönderdiği her /batch ve /kesif isteği (bir "Yeni haberleri getir" 1–3 istek olabilir).
-- • Genel sınır: gundem_kota.gunluk_istek (0 = sınırsız, varsayılan). Kullanıcıya özel sınır: gundem_gunluk_sinir (satır yoksa genel sınır;
--   satırda 0 = bu kullanıcı için sınırsız). Site Sahibi sınırdan muaftır.
-- • Worker her istekte gundem_istek_kullan() RPC'sini kullanıcının JWT'siyle çağırır: yetki + sayaç tek çağrıda, atomik.
-- ============================================================================

alter table public.gundem_kota add column if not exists gunluk_istek integer not null default 0 check (gunluk_istek >= 0);

create table if not exists public.gundem_gunluk_sinir (
  user_id uuid primary key references auth.users(id) on delete cascade,
  sinir integer not null check (sinir >= 0),            -- 0 = bu kullanıcı için sınırsız
  guncelleyen_id uuid,
  guncelleme timestamptz not null default now()
);
alter table public.gundem_gunluk_sinir enable row level security;
revoke all on public.gundem_gunluk_sinir from public, anon, authenticated;

create table if not exists public.gundem_istek_sayac (
  user_id uuid not null references auth.users(id) on delete cascade,
  gun date not null,                                      -- UTC günü
  adet integer not null default 0,
  primary key (user_id, gun)
);
alter table public.gundem_istek_sayac enable row level security;
revoke all on public.gundem_istek_sayac from public, anon, authenticated;

-- Worker çağırır. Dönüş: {izin, asildi, kullanilan, sinir, gun}. izin=false → Gündem 360 bu hesap için kapalı.
create or replace function public.gundem_istek_kullan()
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid(); v_gun date := (now() at time zone 'utc')::date;
  v_sinir integer := 0; v_adet integer; v_sahip boolean;
begin
  if v_uid is null or not public.gundem_yetkisi_var_mi() then
    return jsonb_build_object('izin', false);
  end if;
  v_sahip := exists (select 1 from public.profiles where id = v_uid and role = 'owner');
  if not v_sahip then
    select coalesce((select s.sinir from public.gundem_gunluk_sinir s where s.user_id = v_uid),
                    (select k.gunluk_istek from public.gundem_kota k where k.id), 0) into v_sinir;
  end if;
  insert into public.gundem_istek_sayac (user_id, gun, adet) values (v_uid, v_gun, 0) on conflict do nothing;
  update public.gundem_istek_sayac set adet = adet + 1
   where user_id = v_uid and gun = v_gun and (v_sinir = 0 or adet < v_sinir) returning adet into v_adet;
  if v_adet is null then
    select adet into v_adet from public.gundem_istek_sayac where user_id = v_uid and gun = v_gun;
    return jsonb_build_object('izin', true, 'asildi', true, 'kullanilan', v_adet, 'sinir', v_sinir, 'gun', v_gun);
  end if;
  if random() < 0.01 then delete from public.gundem_istek_sayac where gun < v_gun - 7; end if;   -- eski sayaçları seyrek temizle
  return jsonb_build_object('izin', true, 'asildi', false, 'kullanilan', v_adet, 'sinir', v_sinir, 'gun', v_gun);
end $$;
revoke all on function public.gundem_istek_kullan() from public, anon;
grant execute on function public.gundem_istek_kullan() to authenticated;

-- Kullanıcı kendi kullanımını görür (sayaç artmaz).
create or replace function public.gundem_istek_durumum()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('gun', (now() at time zone 'utc')::date,
    'kullanilan', coalesce((select c.adet from public.gundem_istek_sayac c where c.user_id = auth.uid() and c.gun = (now() at time zone 'utc')::date), 0),
    'sinir', case when exists (select 1 from public.profiles where id = auth.uid() and role = 'owner') then 0
                  else coalesce((select s.sinir from public.gundem_gunluk_sinir s where s.user_id = auth.uid()), (select k.gunluk_istek from public.gundem_kota k where k.id), 0) end);
$$;
revoke all on function public.gundem_istek_durumum() from public, anon;
grant execute on function public.gundem_istek_durumum() to authenticated;

create or replace function public.gundem_genel_gunluk_sinir_ayarla(p_sinir integer)
returns void language plpgsql volatile security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Yetkisiz işlem.' using errcode = '42501'; end if;
  if p_sinir is null or p_sinir < 0 or p_sinir > 1000000 then raise exception 'Geçersiz sınır.'; end if;
  update public.gundem_kota set gunluk_istek = p_sinir where id;
end $$;
revoke all on function public.gundem_genel_gunluk_sinir_ayarla(integer) from public, anon;
grant execute on function public.gundem_genel_gunluk_sinir_ayarla(integer) to authenticated;

-- p_sinir NULL → kullanıcıya özel sınırı kaldır (genel sınır geçerli); 0 → bu kullanıcı için sınırsız; >0 → günlük sınır.
create or replace function public.gundem_gunluk_sinir_ayarla(p_user uuid, p_sinir integer)
returns void language plpgsql volatile security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Yetkisiz işlem.' using errcode = '42501'; end if;
  if p_user is null or not exists (select 1 from public.profiles where id = p_user) then raise exception 'Kullanıcı bulunamadı.'; end if;
  if public.gundem_sahip_mi(p_user) then raise exception 'Site Sahibi günlük sınırdan muaftır.'; end if;
  if p_sinir is null then delete from public.gundem_gunluk_sinir where user_id = p_user; return; end if;
  if p_sinir < 0 or p_sinir > 1000000 then raise exception 'Geçersiz sınır.'; end if;
  insert into public.gundem_gunluk_sinir as s (user_id, sinir, guncelleyen_id) values (p_user, p_sinir, auth.uid())
  on conflict (user_id) do update set sinir = excluded.sinir, guncelleyen_id = excluded.guncelleyen_id, guncelleme = now();
end $$;
revoke all on function public.gundem_gunluk_sinir_ayarla(uuid, integer) from public, anon;
grant execute on function public.gundem_gunluk_sinir_ayarla(uuid, integer) to authenticated;

-- Yönetim özeti: kullanıcı satırlarına 'gunluk' {sinir (null = genel), bugun}, kök düzeye 'utc_gun'. (0178 sürümünün üstüne.)
create or replace function public.gundem_yonetim_ozet()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Yetkisiz işlem.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'utc_gun', (now() at time zone 'utc')::date,
    'kota', (select to_jsonb(k) - 'id' - 'guncelleyen_id' from public.gundem_kota k where k.id),
    'toplam', jsonb_build_object('kullanici', (select count(*) from public.gundem_kullanici), 'bayt', (select coalesce(sum(pg_column_size(g)), 0) from public.gundem_kullanici g),
                                 'akis_bayt', (select coalesce(sum(pg_column_size(a)), 0) from public.gundem_akis a)),
    'kullanicilar', coalesce((select jsonb_agg(x order by (x->>'bayt')::bigint desc) from (
        select jsonb_build_object('id', p.id, 'eposta', p.email, 'ad', p.full_name, 'rol', p.role,
          'okunan', coalesce(jsonb_array_length(gk.okunanlar), 0), 'yerimi', coalesce(jsonb_array_length(gk.yer_imleri), 0),
          'ozel', coalesce(jsonb_array_length(gk.ozel_kaynaklar), 0), 'bayt', coalesce(pg_column_size(gk), 0), 'guncelleme', gk.guncelleme,
          'erisim', public.gundem_erisim_modu(p.id),
          'gunluk', jsonb_build_object('sinir', gs.sinir, 'bugun', coalesce(sc.adet, 0)),
          'kural', case when k.user_id is null then null else jsonb_build_object('kayit_acik', k.kayit_acik, 'okunan_azami', k.okunan_azami,
                   'yerimi_azami', k.yerimi_azami, 'ozel_azami', k.ozel_azami, 'aciklama', k.aciklama) end) as x
        from public.profiles p
        left join public.gundem_kullanici gk on gk.user_id = p.id
        left join public.gundem_kullanici_kural k on k.user_id = p.id
        left join public.gundem_gunluk_sinir gs on gs.user_id = p.id
        left join public.gundem_istek_sayac sc on sc.user_id = p.id and sc.gun = (now() at time zone 'utc')::date
        where gk.user_id is not null or k.user_id is not null or gs.user_id is not null or coalesce(sc.adet, 0) > 0 or public.gundem_erisim_modu(p.id) <> 'rol'
        limit 1000) t), '[]'::jsonb));
end $$;
revoke all on function public.gundem_yonetim_ozet() from public, anon;
grant execute on function public.gundem_yonetim_ozet() to authenticated;

-- Kullanıcı arama sonucuna da günlük durum eklenir (0178 sürümünün üstüne).
create or replace function public.gundem_kullanici_ara(p_q text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_q text := btrim(coalesce(p_q, ''));
begin
  if not public.is_owner() then raise exception 'Yetkisiz işlem.' using errcode = '42501'; end if;
  if char_length(v_q) < 2 then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'eposta', p.email, 'ad', p.full_name, 'rol', p.role,
                      'erisim', public.gundem_erisim_modu(p.id), 'sahip', p.role = 'owner',
                      'gunluk', jsonb_build_object('sinir', (select s.sinir from public.gundem_gunluk_sinir s where s.user_id = p.id),
                                                   'bugun', coalesce((select c.adet from public.gundem_istek_sayac c where c.user_id = p.id and c.gun = (now() at time zone 'utc')::date), 0)))
                      order by p.full_name nulls last, p.email)
                   from (select * from public.profiles
                          where position(lower(replace(replace(v_q, '%', ''), '_', '')) in lower(coalesce(email, '') || ' ' || coalesce(full_name, ''))) > 0
                          limit 20) p), '[]'::jsonb);
end $$;
revoke all on function public.gundem_kullanici_ara(text) from public, anon;
grant execute on function public.gundem_kullanici_ara(text) to authenticated;

-- Sistem Yedeği: kullanıcıya özel sınırlar Site Sahibi tam yedeğine girer (sayaç girmez: geçici veri).
do $y$
begin
  if to_regprocedure('public.sistem_export_tablo_kayitlari_gundem_oncesi()') is not null then
    create or replace function public.sistem_export_tablo_kayitlari()
    returns table (tablo text, grup text, kendi_kosul text, sadece_owner boolean, hassas boolean)
    language sql immutable as $b$
      select * from public.sistem_export_tablo_kayitlari_gundem_oncesi()
      union all select * from (values
        ('gundem_kullanici',       'veri', 'user_id = auth.uid()', false, false),
        ('gundem_ayarlari',        'veri', 'false',                true,  false),
        ('gundem_kota',            'veri', 'false',                true,  false),
        ('gundem_kullanici_kural', 'veri', 'false',                true,  false),
        ('gundem_gunluk_sinir',    'veri', 'false',                true,  false)
      ) as t(tablo, grup, kendi_kosul, sadece_owner, hassas)
      where not exists (select 1 from public.sistem_export_tablo_kayitlari_gundem_oncesi() o where o.tablo = t.tablo)
    $b$;
    revoke all on function public.sistem_export_tablo_kayitlari() from public, anon, authenticated;
    alter function public.sistem_export_tablo_kayitlari() set search_path = public, extensions, pg_temp;
  end if;
exception when others then
  raise notice '0179: yedek kaydı güncellenemedi: %', sqlerrm;
end $y$;
