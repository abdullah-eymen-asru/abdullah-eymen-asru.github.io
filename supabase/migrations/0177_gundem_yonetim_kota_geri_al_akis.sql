-- ============================================================================
-- 0177 — GÜNDEM 360: site sahibi yönetimi (kota · kaydetmeyi kapatma · silme · 5 dk geri alma) + cihazlar arası son çekim kopyası
-- Önkoşul: 0175 + 0176. Tekrar çalıştırılabilir (idempotent).
--
-- 1) Kullanıcı verisinde SERT KAYNAK SINIRI KALKTI: varsayılan = sınırsız (0). Yalnızca site sahibi (owner) genel kota ve kullanıcı bazlı
--    kural koyabilir (kayıt kapatma, okunan/okuma listesi/özel kaynak kotası). Site sahibinin kendi verisi hiçbir kurala takılmaz.
--    Kurallar veritabanında (tetikleyici) uygulanır; arayüzü atlatan istekler de durdurulur. Küçülten yazımlar (silme) her zaman serbesttir.
-- 2) Silme/geri alma: gundem_sil() silinenin anlık kopyasını gundem_silinen tablosuna alır; gundem_silmeyi_geri_al() süre (varsayılan 5 dk,
--    site sahibi 1–120 dk ayarlar) içinde eski haline getirir. Site sahibi herkesin silmesini geri alabilir; kullanıcı kendi silmesini.
-- 3) gundem_akis: kullanıcının SON ÇEKİM kopyası (küçük künyeler). Başka cihazdan girince Worker'a gitmeden aynı haberler görünür.
-- 4) Yedek kaydı: gundem_kota ve gundem_kullanici_kural Site Sahibi tam yedeğine eklenir.
-- ============================================================================

-- ---------- 0) Sert boyut sınırlarını gevşet (teknik tavan: sütun başına 4 MB) ----------
alter table public.gundem_kullanici drop constraint if exists gundem_kullanici_boyut_chk;
alter table public.gundem_kullanici add constraint gundem_kullanici_boyut_chk check (
  pg_column_size(tercih) <= 200000 and pg_column_size(ozel_kaynaklar) <= 4000000
  and pg_column_size(okunanlar) <= 4000000 and pg_column_size(yer_imleri) <= 4000000);

-- ---------- 1) Genel kota (tek satır) ve kullanıcı bazlı kurallar ----------
create table if not exists public.gundem_kota (
  id             boolean primary key default true check (id),
  kayit_acik     boolean not null default true,
  okunan_azami   integer not null default 0 check (okunan_azami between 0 and 1000000),   -- 0 = sınırsız
  yerimi_azami   integer not null default 0 check (yerimi_azami between 0 and 1000000),
  ozel_azami     integer not null default 0 check (ozel_azami between 0 and 10000),
  okunan_gun     integer not null default 0 check (okunan_gun between 0 and 3650),        -- 0 = süresiz
  geri_al_dk     integer not null default 5 check (geri_al_dk between 1 and 120),
  guncelleyen_id uuid references public.profiles(id) on delete set null,
  guncelleme     timestamptz not null default now()
);
insert into public.gundem_kota (id) values (true) on conflict (id) do nothing;
alter table public.gundem_kota enable row level security;
revoke all on public.gundem_kota from public, anon, authenticated;

create table if not exists public.gundem_kullanici_kural (
  user_id      uuid primary key references public.profiles(id) on delete cascade,
  kayit_acik   boolean,                                   -- null = genel ayar
  okunan_azami integer check (okunan_azami is null or okunan_azami between 0 and 1000000),
  yerimi_azami integer check (yerimi_azami is null or yerimi_azami between 0 and 1000000),
  ozel_azami   integer check (ozel_azami is null or ozel_azami between 0 and 10000),
  aciklama     text check (aciklama is null or char_length(aciklama) <= 300),
  guncelleyen_id uuid references public.profiles(id) on delete set null,
  guncelleme   timestamptz not null default now()
);
alter table public.gundem_kullanici_kural enable row level security;
revoke all on public.gundem_kullanici_kural from public, anon, authenticated;

create table if not exists public.gundem_silinen (
  id        bigserial primary key,
  hedef_id  uuid not null references public.profiles(id) on delete cascade,
  silen_id  uuid references public.profiles(id) on delete set null,
  kapsam    text not null check (kapsam in ('okunanlar', 'yer_imleri', 'ozel_kaynaklar', 'tercih', 'tumu')),
  anlik     jsonb not null,
  zaman     timestamptz not null default now(),
  geri_alindi boolean not null default false
);
create index if not exists gundem_silinen_zaman_idx on public.gundem_silinen (zaman);
alter table public.gundem_silinen enable row level security;
revoke all on public.gundem_silinen from public, anon, authenticated;

-- ---------- 2) Son çekim kopyası (cihazlar arası) ----------
create table if not exists public.gundem_akis (
  user_id    uuid primary key references public.profiles(id) on delete cascade,
  son_cekim  timestamptz not null default now(),
  kaynaklar  jsonb not null default '{}'::jsonb,
  guncelleme timestamptz not null default now(),
  constraint gundem_akis_tip_chk check (jsonb_typeof(kaynaklar) = 'object'),
  constraint gundem_akis_boyut_chk check (pg_column_size(kaynaklar) <= 8000000)
);
comment on table public.gundem_akis is 'Gündem 360 son çekim kopyası (kaynak başına küçük künyeler). Başka cihazda Worker kotası harcamadan gösterilir. Yedeğe girmez (türetilmiş veri).';
alter table public.gundem_akis enable row level security;
revoke all on public.gundem_akis from public, anon;
grant select, insert, update, delete on public.gundem_akis to authenticated;
drop policy if exists gundem_akis_oku on public.gundem_akis;
create policy gundem_akis_oku on public.gundem_akis for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists gundem_akis_ekle on public.gundem_akis;
create policy gundem_akis_ekle on public.gundem_akis for insert to authenticated
  with check (user_id = (select auth.uid()) and coalesce(public.gundem_yetkisi_var_mi(), false));
drop policy if exists gundem_akis_guncelle on public.gundem_akis;
create policy gundem_akis_guncelle on public.gundem_akis for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()) and coalesce(public.gundem_yetkisi_var_mi(), false));
drop policy if exists gundem_akis_sil on public.gundem_akis;
create policy gundem_akis_sil on public.gundem_akis for delete to authenticated using (user_id = (select auth.uid()));

-- ---------- 3) Etkin kural + denetim tetikleyicisi ----------
create or replace function public.gundem_sahip_mi(p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = p_user and role = 'owner');
$$;
revoke all on function public.gundem_sahip_mi(uuid) from public, anon, authenticated;

create or replace function public.gundem_etkin_kural(p_user uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare g public.gundem_kota; u public.gundem_kullanici_kural;
begin
  select * into g from public.gundem_kota where id;
  if public.gundem_sahip_mi(p_user) then
    return jsonb_build_object('sahip', true, 'kayit_acik', true, 'okunan_azami', 0, 'yerimi_azami', 0, 'ozel_azami', 0,
                              'okunan_gun', coalesce(g.okunan_gun, 0), 'geri_al_dk', coalesce(g.geri_al_dk, 5));
  end if;
  select * into u from public.gundem_kullanici_kural where user_id = p_user;
  return jsonb_build_object('sahip', false,
    'kayit_acik',   coalesce(u.kayit_acik,   g.kayit_acik, true),
    'okunan_azami', coalesce(u.okunan_azami, g.okunan_azami, 0),
    'yerimi_azami', coalesce(u.yerimi_azami, g.yerimi_azami, 0),
    'ozel_azami',   coalesce(u.ozel_azami,   g.ozel_azami, 0),
    'okunan_gun',   coalesce(g.okunan_gun, 0),
    'geri_al_dk',   coalesce(g.geri_al_dk, 5),
    'aciklama',     u.aciklama);
end $$;
revoke all on function public.gundem_etkin_kural(uuid) from public, anon, authenticated;

create or replace function public.gundem_kullanici_denetle()
returns trigger language plpgsql security definer set search_path = public as $$
declare k jsonb; yo int; yy int; yz int; eo int := 0; ey int := 0; ez int := 0; qo int; qy int; qz int;
begin
  -- Servis/yedek geri yükleme (oturum yok), site sahibinin kendi verisi ve gundem_sil/geri_al RPC'leri denetime takılmaz.
  if auth.uid() is null or coalesce(current_setting('aea.gundem_islem', true), '') = '1' or public.gundem_sahip_mi(new.user_id) then
    return new;
  end if;
  k := public.gundem_etkin_kural(new.user_id);
  yo := jsonb_array_length(new.okunanlar); yy := jsonb_array_length(new.yer_imleri); yz := jsonb_array_length(new.ozel_kaynaklar);
  if tg_op = 'UPDATE' then
    eo := jsonb_array_length(old.okunanlar); ey := jsonb_array_length(old.yer_imleri); ez := jsonb_array_length(old.ozel_kaynaklar);
  end if;
  if not (k->>'kayit_acik')::boolean then
    if tg_op = 'INSERT' then
      raise exception 'GUNDEM_KAYIT_KAPALI: Gündem 360 verilerini kaydetme site sahibi tarafından bu hesap için kapatıldı (silmek serbest).' using errcode = 'P0001';
    elsif yo > eo or yy > ey or yz > ez or new.tercih is distinct from old.tercih then
      raise exception 'GUNDEM_KAYIT_KAPALI: Gündem 360 verilerini kaydetme site sahibi tarafından bu hesap için kapatıldı (silmek serbest).' using errcode = 'P0001';
    end if;
  end if;
  qo := (k->>'okunan_azami')::int; qy := (k->>'yerimi_azami')::int; qz := (k->>'ozel_azami')::int;
  if qo > 0 and yo > qo and yo > eo then raise exception 'GUNDEM_KOTA: Okundu işareti kotası doldu (en çok %).', qo using errcode = 'P0001'; end if;
  if qy > 0 and yy > qy and yy > ey then raise exception 'GUNDEM_KOTA: Okuma listesi kotası doldu (en çok %).', qy using errcode = 'P0001'; end if;
  if qz > 0 and yz > qz and yz > ez then raise exception 'GUNDEM_KOTA: Özel kaynak kotası doldu (en çok %).', qz using errcode = 'P0001'; end if;
  return new;
end $$;
revoke all on function public.gundem_kullanici_denetle() from public, anon, authenticated;
drop trigger if exists gundem_kullanici_denetle_tg on public.gundem_kullanici;
create trigger gundem_kullanici_denetle_tg before insert or update on public.gundem_kullanici
  for each row execute function public.gundem_kullanici_denetle();

-- ---------- 4) Kullanıcının kendi durumu ----------
create or replace function public.gundem_kotam()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r public.gundem_kullanici;
begin
  if auth.uid() is null then raise exception 'Oturum gerekli.' using errcode = '42501'; end if;
  select * into r from public.gundem_kullanici where user_id = auth.uid();
  return public.gundem_etkin_kural(auth.uid()) || jsonb_build_object('kullanim', jsonb_build_object(
    'okunan', coalesce(jsonb_array_length(r.okunanlar), 0), 'yerimi', coalesce(jsonb_array_length(r.yer_imleri), 0),
    'ozel', coalesce(jsonb_array_length(r.ozel_kaynaklar), 0), 'bayt', coalesce(pg_column_size(r), 0)));
end $$;
revoke all on function public.gundem_kotam() from public, anon;
grant execute on function public.gundem_kotam() to authenticated;

-- ---------- 5) Silme + geri alma ----------
create or replace function public.gundem_sil(p_kapsam text default 'tumu', p_hedef uuid default null)
returns bigint language plpgsql volatile security definer set search_path = public as $$
declare v_hedef uuid := coalesce(p_hedef, auth.uid()); r public.gundem_kullanici; v_anlik jsonb; v_id bigint;
begin
  if auth.uid() is null then raise exception 'Oturum gerekli.' using errcode = '42501'; end if;
  if v_hedef <> auth.uid() and not public.is_owner() then raise exception 'Yetkisiz işlem.' using errcode = '42501'; end if;
  if p_kapsam is null or p_kapsam not in ('okunanlar', 'yer_imleri', 'ozel_kaynaklar', 'tercih', 'tumu') then raise exception 'Geçersiz kapsam.'; end if;
  delete from public.gundem_silinen where zaman < now() - interval '1 day';
  select * into r from public.gundem_kullanici where user_id = v_hedef;
  if not found then return null; end if;
  v_anlik := case p_kapsam
    when 'okunanlar'      then jsonb_build_object('okunanlar', r.okunanlar)
    when 'yer_imleri'     then jsonb_build_object('yer_imleri', r.yer_imleri)
    when 'ozel_kaynaklar' then jsonb_build_object('ozel_kaynaklar', r.ozel_kaynaklar)
    when 'tercih'         then jsonb_build_object('tercih', r.tercih)
    else jsonb_build_object('tercih', r.tercih, 'ozel_kaynaklar', r.ozel_kaynaklar, 'okunanlar', r.okunanlar, 'yer_imleri', r.yer_imleri) end;
  insert into public.gundem_silinen (hedef_id, silen_id, kapsam, anlik) values (v_hedef, auth.uid(), p_kapsam, v_anlik) returning id into v_id;
  perform set_config('aea.gundem_islem', '1', true);
  if p_kapsam = 'tumu' then
    delete from public.gundem_kullanici where user_id = v_hedef;
    delete from public.gundem_akis where user_id = v_hedef;
  else
    update public.gundem_kullanici set
      okunanlar      = case when p_kapsam = 'okunanlar'      then '[]'::jsonb else okunanlar end,
      yer_imleri     = case when p_kapsam = 'yer_imleri'     then '[]'::jsonb else yer_imleri end,
      ozel_kaynaklar = case when p_kapsam = 'ozel_kaynaklar' then '[]'::jsonb else ozel_kaynaklar end,
      tercih         = case when p_kapsam = 'tercih'         then '{}'::jsonb else tercih end,
      guncelleme = now()
    where user_id = v_hedef;
  end if;
  perform set_config('aea.gundem_islem', '', true);
  return v_id;
end $$;
revoke all on function public.gundem_sil(text, uuid) from public, anon;
grant execute on function public.gundem_sil(text, uuid) to authenticated;

create or replace function public.gundem_silmeyi_geri_al(p_id bigint)
returns void language plpgsql volatile security definer set search_path = public as $$
declare s public.gundem_silinen; v_dk integer;
begin
  if auth.uid() is null then raise exception 'Oturum gerekli.' using errcode = '42501'; end if;
  select * into s from public.gundem_silinen where id = p_id for update;
  if not found then raise exception 'Kayıt bulunamadı (süresi dolmuş olabilir).'; end if;
  if s.silen_id is distinct from auth.uid() and not public.is_owner() then raise exception 'Yetkisiz işlem.' using errcode = '42501'; end if;
  if s.geri_alindi then raise exception 'Bu silme zaten geri alınmış.'; end if;
  select geri_al_dk into v_dk from public.gundem_kota where id;
  if s.zaman < now() - make_interval(mins => coalesce(v_dk, 5)) then raise exception 'Geri alma süresi (% dk) doldu.', coalesce(v_dk, 5); end if;
  perform set_config('aea.gundem_islem', '1', true);
  insert into public.gundem_kullanici as g (user_id, tercih, ozel_kaynaklar, okunanlar, yer_imleri)
  values (s.hedef_id, coalesce(s.anlik->'tercih', '{}'::jsonb), coalesce(s.anlik->'ozel_kaynaklar', '[]'::jsonb),
          coalesce(s.anlik->'okunanlar', '[]'::jsonb), coalesce(s.anlik->'yer_imleri', '[]'::jsonb))
  on conflict (user_id) do update set
    tercih         = coalesce(s.anlik->'tercih', g.tercih),
    ozel_kaynaklar = coalesce(s.anlik->'ozel_kaynaklar', g.ozel_kaynaklar),
    okunanlar      = coalesce(s.anlik->'okunanlar', g.okunanlar),
    yer_imleri     = coalesce(s.anlik->'yer_imleri', g.yer_imleri),
    guncelleme = now();
  perform set_config('aea.gundem_islem', '', true);
  update public.gundem_silinen set geri_alindi = true where id = p_id;
end $$;
revoke all on function public.gundem_silmeyi_geri_al(bigint) from public, anon;
grant execute on function public.gundem_silmeyi_geri_al(bigint) to authenticated;

-- Geri alınabilir silmeler: site sahibi herkesinkini, diğerleri yalnızca kendi yaptıklarını görür (yalnızca süresi dolmamışlar).
create or replace function public.gundem_silinenler()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_dk integer; v_sahip boolean := public.is_owner();
begin
  if auth.uid() is null then raise exception 'Oturum gerekli.' using errcode = '42501'; end if;
  select geri_al_dk into v_dk from public.gundem_kota where id; v_dk := coalesce(v_dk, 5);
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', s.id, 'kapsam', s.kapsam, 'zaman', s.zaman, 'hedef_id', s.hedef_id, 'eposta', p.email, 'ad', p.full_name, 'kendi', s.hedef_id = auth.uid(),
      'kalan_sn', greatest(0, extract(epoch from (s.zaman + make_interval(mins => v_dk) - now()))::int),
      'okunan', coalesce(jsonb_array_length(s.anlik->'okunanlar'), 0), 'yerimi', coalesce(jsonb_array_length(s.anlik->'yer_imleri'), 0),
      'ozel', coalesce(jsonb_array_length(s.anlik->'ozel_kaynaklar'), 0)) order by s.zaman desc)
    from public.gundem_silinen s join public.profiles p on p.id = s.hedef_id
    where not s.geri_alindi and s.zaman >= now() - make_interval(mins => v_dk)
      and (v_sahip or s.silen_id = auth.uid())), '[]'::jsonb);
end $$;
revoke all on function public.gundem_silinenler() from public, anon;
grant execute on function public.gundem_silinenler() to authenticated;

-- ---------- 6) Site sahibi yönetimi ----------
create or replace function public.gundem_yonetim_ozet()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Yetkisiz işlem.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'kota', (select to_jsonb(k) - 'id' - 'guncelleyen_id' from public.gundem_kota k where k.id),
    'toplam', jsonb_build_object('kullanici', (select count(*) from public.gundem_kullanici), 'bayt', (select coalesce(sum(pg_column_size(g)), 0) from public.gundem_kullanici g),
                                 'akis_bayt', (select coalesce(sum(pg_column_size(a)), 0) from public.gundem_akis a)),
    'kullanicilar', coalesce((select jsonb_agg(x order by (x->>'bayt')::bigint desc) from (
        select jsonb_build_object('id', p.id, 'eposta', p.email, 'ad', p.full_name, 'rol', p.role,
          'okunan', coalesce(jsonb_array_length(gk.okunanlar), 0), 'yerimi', coalesce(jsonb_array_length(gk.yer_imleri), 0),
          'ozel', coalesce(jsonb_array_length(gk.ozel_kaynaklar), 0), 'bayt', coalesce(pg_column_size(gk), 0), 'guncelleme', gk.guncelleme,
          'kural', case when k.user_id is null then null else jsonb_build_object('kayit_acik', k.kayit_acik, 'okunan_azami', k.okunan_azami,
                   'yerimi_azami', k.yerimi_azami, 'ozel_azami', k.ozel_azami, 'aciklama', k.aciklama) end) as x
        from public.profiles p
        left join public.gundem_kullanici gk on gk.user_id = p.id
        left join public.gundem_kullanici_kural k on k.user_id = p.id
        where gk.user_id is not null or k.user_id is not null
        limit 1000) t), '[]'::jsonb));
end $$;
revoke all on function public.gundem_yonetim_ozet() from public, anon;
grant execute on function public.gundem_yonetim_ozet() to authenticated;

create or replace function public.gundem_kota_kaydet(p_kayit_acik boolean, p_okunan integer, p_yerimi integer, p_ozel integer, p_okunan_gun integer, p_geri_al_dk integer)
returns void language plpgsql volatile security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Yetkisiz işlem.' using errcode = '42501'; end if;
  if p_okunan is null or p_okunan not between 0 and 1000000 or p_yerimi is null or p_yerimi not between 0 and 1000000
     or p_ozel is null or p_ozel not between 0 and 10000 or p_okunan_gun is null or p_okunan_gun not between 0 and 3650
     or p_geri_al_dk is null or p_geri_al_dk not between 1 and 120 then raise exception 'Değerler aralık dışında (0 = sınırsız; geri alma 1–120 dk).'; end if;
  update public.gundem_kota set kayit_acik = coalesce(p_kayit_acik, true), okunan_azami = p_okunan, yerimi_azami = p_yerimi, ozel_azami = p_ozel,
    okunan_gun = p_okunan_gun, geri_al_dk = p_geri_al_dk, guncelleyen_id = auth.uid(), guncelleme = now() where id;
end $$;
revoke all on function public.gundem_kota_kaydet(boolean, integer, integer, integer, integer, integer) from public, anon;
grant execute on function public.gundem_kota_kaydet(boolean, integer, integer, integer, integer, integer) to authenticated;

create or replace function public.gundem_kullanici_kural_kaydet(p_user uuid, p_kayit_acik boolean, p_okunan integer, p_yerimi integer, p_ozel integer, p_aciklama text)
returns void language plpgsql volatile security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Yetkisiz işlem.' using errcode = '42501'; end if;
  if p_user is null or not exists (select 1 from public.profiles where id = p_user) then raise exception 'Kullanıcı bulunamadı.'; end if;
  if p_kayit_acik is null and p_okunan is null and p_yerimi is null and p_ozel is null and coalesce(btrim(p_aciklama), '') = '' then
    delete from public.gundem_kullanici_kural where user_id = p_user; return;
  end if;
  insert into public.gundem_kullanici_kural as k (user_id, kayit_acik, okunan_azami, yerimi_azami, ozel_azami, aciklama, guncelleyen_id)
  values (p_user, p_kayit_acik, p_okunan, p_yerimi, p_ozel, nullif(btrim(p_aciklama), ''), auth.uid())
  on conflict (user_id) do update set kayit_acik = excluded.kayit_acik, okunan_azami = excluded.okunan_azami, yerimi_azami = excluded.yerimi_azami,
    ozel_azami = excluded.ozel_azami, aciklama = excluded.aciklama, guncelleyen_id = auth.uid(), guncelleme = now();
end $$;
revoke all on function public.gundem_kullanici_kural_kaydet(uuid, boolean, integer, integer, integer, text) from public, anon;
grant execute on function public.gundem_kullanici_kural_kaydet(uuid, boolean, integer, integer, integer, text) to authenticated;

-- ---------- 7) Yedek kaydı (yalnızca Site Sahibi tam yedeği) ----------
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
        ('gundem_kullanici_kural', 'veri', 'false',                true,  false)
      ) as t(tablo, grup, kendi_kosul, sadece_owner, hassas)
      where not exists (select 1 from public.sistem_export_tablo_kayitlari_gundem_oncesi() o where o.tablo = t.tablo)
    $b$;
    revoke all on function public.sistem_export_tablo_kayitlari() from public, anon, authenticated;
    alter function public.sistem_export_tablo_kayitlari() set search_path = public, extensions, pg_temp;
  end if;
exception when others then
  raise notice '0177: yedek kaydı güncellenemedi: %', sqlerrm;
end $y$;
