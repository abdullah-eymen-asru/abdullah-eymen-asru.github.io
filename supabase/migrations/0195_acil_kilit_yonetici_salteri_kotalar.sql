-- ============================================================================
-- 0195 — ACİL KİLİT (yalnız owner), YÖNETİCİ SİSTEM ERİŞİMİ ana şalteri, SUPABASE KOTALARI,
--         Profil: belge türleri + arama motoru bayrağı
-- Önkoşullar: 0048 (ozellik_erisimi_var_mi), 0079, 0132 (is_admin/is_manager_or_admin), 0032 (is_editor_or_admin),
--             0193 (ozellik_varsayilan_kapali, profil_*), 0194 (profil_ayar, cv_*). Tekrar çalıştırılabilir (idempotent).
-- DÜRÜST SINIR: Kilit; bu dosyada yamalanan yardımcı fonksiyonlar (is_admin, is_manager_or_admin, is_editor_or_admin,
--   ozellik_erisimi_var_mi, yetki_ayarlari_*, profil_*, cv_*) üzerinden ve istemci menüsünde uygulanır. profiles.role'ü
--   DOĞRUDAN okuyan başka özel SQL fonksiyonları/politikalar varsa onlara dokunmaz. Owner hiçbir koşulda kilitlenmez.
-- ============================================================================

-- ---------- 1) Kilit tablosu (tek satır) ----------
create table if not exists public.sistem_kilitleri (
  id smallint primary key default 1 check (id = 1),
  acil_kilit boolean not null default false,
  admin_sistem_erisimi boolean not null default true,
  guncelleyen uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
insert into public.sistem_kilitleri (id) values (1) on conflict (id) do nothing;
alter table public.sistem_kilitleri enable row level security;
revoke all on public.sistem_kilitleri from public, anon, authenticated;
grant select on public.sistem_kilitleri to authenticated;
drop policy if exists sistem_kilitleri_oku on public.sistem_kilitleri;
create policy sistem_kilitleri_oku on public.sistem_kilitleri for select to authenticated using (true);

create or replace function public.acil_kilit_aktif()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select acil_kilit from public.sistem_kilitleri where id = 1), false);
$$;
create or replace function public.admin_sistem_erisimi_acik()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select admin_sistem_erisimi from public.sistem_kilitleri where id = 1), true);
$$;
-- Owner dışındaki rol için "kilitli mi": acil kilit açıksa herkes; ana şalter kapalıysa yalnız admin.
create or replace function public.rol_kilitli(p_rol text)
returns boolean language sql stable security definer set search_path = public as $$
  select p_rol is not null and p_rol <> 'owner'
     and (public.acil_kilit_aktif() or (p_rol = 'admin' and not public.admin_sistem_erisimi_acik()));
$$;
revoke all on function public.acil_kilit_aktif(), public.admin_sistem_erisimi_acik(), public.rol_kilitli(text) from public, anon;
grant execute on function public.acil_kilit_aktif(), public.admin_sistem_erisimi_acik(), public.rol_kilitli(text) to authenticated, service_role;

create or replace function public.sistem_kilit_durumu()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('acil_kilit', public.acil_kilit_aktif(), 'admin_sistem_erisimi', public.admin_sistem_erisimi_acik());
$$;
revoke all on function public.sistem_kilit_durumu() from public, anon;
grant execute on function public.sistem_kilit_durumu() to authenticated;

create or replace function public.owner_acil_kilit_ayarla(p_acik boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Yetkisiz işlem: yalnızca Site Sahibi.' using errcode = '42501'; end if;
  update public.sistem_kilitleri set acil_kilit = coalesce(p_acik, false), guncelleyen = auth.uid(), updated_at = now() where id = 1;
  return public.sistem_kilit_durumu();
end $$;
create or replace function public.owner_admin_sistem_erisimi_ayarla(p_acik boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Yetkisiz işlem: yalnızca Site Sahibi.' using errcode = '42501'; end if;
  update public.sistem_kilitleri set admin_sistem_erisimi = coalesce(p_acik, true), guncelleyen = auth.uid(), updated_at = now() where id = 1;
  return public.sistem_kilit_durumu();
end $$;
revoke all on function public.owner_acil_kilit_ayarla(boolean), public.owner_admin_sistem_erisimi_ayarla(boolean) from public, anon;
grant execute on function public.owner_acil_kilit_ayarla(boolean), public.owner_admin_sistem_erisimi_ayarla(boolean) to authenticated;

-- ---------- 2) Yardımcı yetki fonksiyonlarına kilit kontrolü ----------
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid()
    and (role = 'owner' or (role = 'admin' and coalesce(is_suspended, false) = false and not public.rol_kilitli('admin'))));
$$;
create or replace function public.is_manager_or_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid()
    and (role = 'owner' or (role in ('admin', 'manager') and coalesce(is_suspended, false) = false and not public.rol_kilitli(role))));
$$;
create or replace function public.is_editor_or_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid()
    and role in ('admin', 'editor', 'manager', 'owner') and coalesce(is_suspended, false) = false
    and not public.rol_kilitli(role));
$$;

create or replace function public.yetki_ayarlari_yonetim_yetkisi_var_mi()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select p.role = 'owner'
        or (p.role = 'admin' and not coalesce(p.is_suspended, false) and not public.rol_kilitli('admin')
            and exists (select 1 from public.ozellik_varsayilan_kapali o
                        where o.ozellik_anahtari = 'yetki_ayarlari' and o.rol = 'admin' and o.acik))
    from public.profiles p where p.id = auth.uid()
  ), false);
$$;

-- Özellik erişimi: kilitli rol → hiçbir şey; ana şalter kapalıyken admin → "üye" gibi değerlendirilir.
create or replace function public.ozellik_erisimi_var_mi(p_ozellik text, p_rol text default null)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare
  hedef_rol text;
  kayit boolean;
begin
  if p_rol is not null then hedef_rol := p_rol;
  else select role into hedef_rol from public.profiles where id = auth.uid();
  end if;
  if hedef_rol is null then return false; end if;
  if hedef_rol = 'owner' then return true; end if;
  if public.acil_kilit_aktif() then return false; end if;
  if hedef_rol = 'admin' and not public.admin_sistem_erisimi_acik() then hedef_rol := 'user'; end if;
  select izinli into kayit from public.ozellik_erisimleri where ozellik_anahtari = p_ozellik and rol = hedef_rol;
  return coalesce(kayit, true);
end $$;
grant execute on function public.ozellik_erisimi_var_mi(text, text) to authenticated, anon;

-- Profil / CV yetkileri
create or replace function public.profil_yetkili()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select p.role = 'owner'
                      or (p.role = 'admin' and not coalesce(p.is_suspended, false) and not public.rol_kilitli('admin')
                          and coalesce((select o.acik from public.ozellik_varsayilan_kapali o
                                         where o.ozellik_anahtari = 'profil_belgeler' and o.rol = 'admin'), false))
                     from public.profiles p where p.id = auth.uid()), false);
$$;
create or replace function public.profil_rol_acik(p_rol text)
returns boolean language sql stable security definer set search_path = public as $$
  select case when p_rol = 'owner' then true
              when p_rol = 'admin' and not public.rol_kilitli('admin') then coalesce((select o.acik from public.ozellik_varsayilan_kapali o
                                                   where o.ozellik_anahtari = 'profil_belgeler' and o.rol = 'admin'), false)
              else false end;
$$;
create or replace function public.cv_yetkili()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.is_owner() or (
    exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin' and not coalesce(p.is_suspended, false))
    and not public.rol_kilitli('admin')
    and public.ozellik_erisimi_var_mi('cv_yonetimi', 'admin')), false);
$$;
create or replace function public.cv_yetkili_uid(p_uid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select (p.role = 'owner' or (p.role = 'admin' and not public.rol_kilitli('admin') and public.ozellik_erisimi_var_mi('cv_yonetimi', 'admin')))
                          and not coalesce(p.is_suspended, false)
                     from public.profiles p where p.id = p_uid), false);
$$;

-- ---------- 3) Yeni kapalı-varsayılan özellik: sistem_kotalari ----------
do $$
begin
  alter table public.ozellik_varsayilan_kapali drop constraint if exists ozellik_varsayilan_kapali_anahtar_chk;
  alter table public.ozellik_varsayilan_kapali
    add constraint ozellik_varsayilan_kapali_anahtar_chk check (ozellik_anahtari in (
      'hesap_silme_onayi', 'yetki_ayarlari', 'havastil', 'havastil_groq_kota', 'izleme_okuma_yonetimi',
      'kilitli_kasa_temizleme', 'duyuru_yonetimi', 'arac_transkript', 'arac_medya_donustur', 'arac_medya_indir', 'yonetim_medya_kota',
      'turnstile_sekmesi', 'silme_makbuzlari_sekmesi', 'kripto_pqc_sekmesi', 'arac_sunucu_uyandir', 'gundem_360', 'hesap_sorgu_yonetimi',
      'profil_belgeler', 'sistem_kotalari'));
end $$;

create or replace function public.owner_kapali_ozellik_ayarla(p_ozellik text, p_rol text, p_acik boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Yetkisiz işlem: yalnızca Site Sahibi.'; end if;
  if p_ozellik is null or p_ozellik not in ('hesap_silme_onayi', 'yetki_ayarlari', 'havastil', 'havastil_groq_kota', 'izleme_okuma_yonetimi',
       'kilitli_kasa_temizleme', 'duyuru_yonetimi', 'arac_transkript', 'arac_medya_donustur', 'arac_medya_indir', 'yonetim_medya_kota',
       'turnstile_sekmesi', 'silme_makbuzlari_sekmesi', 'kripto_pqc_sekmesi', 'arac_sunucu_uyandir', 'gundem_360', 'hesap_sorgu_yonetimi',
       'profil_belgeler', 'sistem_kotalari') then
    raise exception 'Geçersiz özellik anahtarı.';
  end if;
  if p_rol is null or p_rol not in ('owner', 'admin', 'manager', 'editor', 'special_user', 'user') then raise exception 'Geçersiz rol.'; end if;
  if p_rol = 'owner' and p_ozellik <> 'gundem_360' then raise exception 'Site Sahibi için bu özellik sürgüsü tanımlı değil.'; end if;
  if p_ozellik in ('hesap_silme_onayi', 'yetki_ayarlari') and p_rol in ('special_user', 'user') then raise exception 'Bu özellik üye rolleri için tanımlı değil.'; end if;
  if p_ozellik in ('havastil_groq_kota', 'izleme_okuma_yonetimi', 'kilitli_kasa_temizleme', 'duyuru_yonetimi', 'yonetim_medya_kota', 'turnstile_sekmesi',
                   'silme_makbuzlari_sekmesi', 'kripto_pqc_sekmesi', 'hesap_sorgu_yonetimi', 'profil_belgeler', 'sistem_kotalari') and p_rol <> 'admin' then
    raise exception 'Bu özellik yalnızca Yönetici (admin) rolü için tanımlıdır.';
  end if;
  insert into public.ozellik_varsayilan_kapali as o (ozellik_anahtari, rol, acik, guncelleyen_id)
  values (p_ozellik, p_rol, coalesce(p_acik, false), auth.uid())
  on conflict (ozellik_anahtari, rol) do update
    set acik = excluded.acik, guncelleyen_id = excluded.guncelleyen_id, updated_at = now();
end $$;
revoke all on function public.owner_kapali_ozellik_ayarla(text, text, boolean) from public, anon;
grant execute on function public.owner_kapali_ozellik_ayarla(text, text, boolean) to authenticated;

-- ---------- 4) Supabase kotaları ----------
create table if not exists public.sistem_kota_notlari (
  anahtar text primary key check (anahtar in ('egress_bayt', 'edge_cagri', 'realtime_mesaj', 'realtime_es_zamanli')),
  deger numeric not null check (deger >= 0),
  guncelleyen uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.sistem_kota_notlari enable row level security;
revoke all on public.sistem_kota_notlari from public, anon, authenticated;

create or replace function public.sistem_kota_yetkili()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select p.role = 'owner'
                      or (p.role = 'admin' and not coalesce(p.is_suspended, false) and not public.rol_kilitli('admin')
                          and coalesce((select o.acik from public.ozellik_varsayilan_kapali o
                                         where o.ozellik_anahtari = 'sistem_kotalari' and o.rol = 'admin'), false))
                     from public.profiles p where p.id = auth.uid()), false);
$$;
revoke all on function public.sistem_kota_yetkili() from public, anon;
grant execute on function public.sistem_kota_yetkili() to authenticated;

create or replace function public.sistem_kotalari()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  db_boyut bigint; depo_boyut bigint := null; kullanici bigint := null; aylik bigint := null;
  baglanti int; maks_baglanti int; tablolar jsonb; manuel jsonb;
begin
  if not public.sistem_kota_yetkili() then raise exception 'Yetkisiz işlem.' using errcode = '42501'; end if;
  db_boyut := pg_database_size(current_database());
  begin select coalesce(sum((metadata->>'size')::bigint), 0) into depo_boyut from storage.objects; exception when others then depo_boyut := null; end;
  begin
    select count(*) into kullanici from auth.users;
    select count(*) into aylik from auth.users where last_sign_in_at > now() - interval '30 days';
  exception when others then null; end;
  select count(*) into baglanti from pg_stat_activity where datname = current_database();
  maks_baglanti := current_setting('max_connections')::int;
  select coalesce(jsonb_agg(t order by (t->>'bayt')::bigint desc), '[]'::jsonb) into tablolar from (
    select jsonb_build_object('ad', relname, 'bayt', pg_total_relation_size(c.oid)) as t
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r'
     order by pg_total_relation_size(c.oid) desc limit 8) x;
  select coalesce(jsonb_object_agg(anahtar, jsonb_build_object('deger', deger, 'guncelleme', updated_at)), '{}'::jsonb) into manuel from public.sistem_kota_notlari;
  return jsonb_build_object('db_bayt', db_boyut, 'depo_bayt', depo_boyut, 'toplam_kullanici', kullanici, 'aylik_aktif_kullanici', aylik,
                            'baglanti', baglanti, 'maks_baglanti', maks_baglanti, 'tablolar', tablolar, 'manuel', manuel, 'zaman', now());
end $$;
revoke all on function public.sistem_kotalari() from public, anon;
grant execute on function public.sistem_kotalari() to authenticated;

create or replace function public.sistem_kota_notu_yaz(p_anahtar text, p_deger numeric)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.sistem_kota_yetkili() then raise exception 'Yetkisiz işlem.' using errcode = '42501'; end if;
  insert into public.sistem_kota_notlari (anahtar, deger, guncelleyen) values (p_anahtar, p_deger, auth.uid())
  on conflict (anahtar) do update set deger = excluded.deger, guncelleyen = excluded.guncelleyen, updated_at = now();
end $$;
revoke all on function public.sistem_kota_notu_yaz(text, numeric) from public, anon;
grant execute on function public.sistem_kota_notu_yaz(text, numeric) to authenticated;

-- ---------- 5) Profil: belge türleri + arama motoru bayrağı ----------
alter table public.profil_ayar add column if not exists belge_turleri jsonb not null default '{}'::jsonb check (pg_column_size(belge_turleri) < 20000);
alter table public.profil_ayar add column if not exists arama_motoru_acik boolean not null default false;
