-- ============================================================================
-- 0164 — Üç katmanlı veri silme/saklama · Anonim Silme Makbuzu (10 yıl) · Güvenlik logu saklama süresi (180 gün)
-- ----------------------------------------------------------------------------
-- Gereksinim: 0021 (is_owner / is_admin), 0078 (_hs_* yardımcıları), 0081 (sistem_korumali_tablo_mu), 0139 (yedek tablo kaydı).
-- Tekrar çalıştırmak güvenlidir (idempotent). Supabase SQL Editor'de TEK SEFERDE çalıştır.
--
-- KATMANLAR
--   1) ANINDA (0 gün): hesap silinince profil, listeler, yorum/notlar, R2 dosyaları HEMEN ve geri döndürülemez silinir.
--      → hesap_silme_anlik_temizle() (service_role; Edge Function çağırır).  Kuyruk / bekleme YOK.
--   2) GÜVENLİK LOGLARI (varsayılan 180 gün; 5651 + KVKK ölçülülük): yalnızca maskeli IP + tuzlanmış SHA-256 (ip_hash) tutulur;
--      süresi dolan satırlar guvenlik_loglari_temizle() ile budanır (pg_cron varsa her gün 03:17, ayrıca her olay kaydında fırsatçı).
--      Hesap silinince loglardaki kullanıcı bağı (kullanici_id) KOPARILIR (anonimleştirilir), satır süresi dolana dek kalır.
--   3) ANONİM SİLME MAKBUZU (10 yıl; KVKK Md. 7/11 ispat): silme_makbuzlari — açık kişisel veri YOK; yalnızca makbuz no,
--      tuzlanmış kimlik özeti, kaynak, kategori, katman, UTC + Europe/Istanbul damgası ve bütünlük mührü (SHA-256).
--
-- YETKİ: Makbuzlar yalnızca owner + admin (is_admin() owner'ı da kapsar, askıdaki admin'i dışlar). Diğer roller ve anon KAPALI.
-- Makbuzlar DEĞİŞTİRİLEMEZ (UPDATE tetikleyiciyle engellenir); yalnızca owner/admin tekil ya da toplu SİLEBİLİR (silme günlüğü tutulur).
-- ============================================================================

-- ─── A) Saklama ayarları + gizli tuz ─────────────────────────────────────────────────────────────────────────────────────
create table if not exists public.veri_saklama_ayarlari (
  id               boolean primary key default true check (id),
  guvenlik_log_gun integer not null default 180 check (guvenlik_log_gun between 30 and 730),
  guncelleyen_id   uuid,
  updated_at       timestamptz not null default now()
);
insert into public.veri_saklama_ayarlari (id) values (true) on conflict (id) do nothing;
alter table public.veri_saklama_ayarlari enable row level security;
revoke all on public.veri_saklama_ayarlari from anon, authenticated;

-- Tuz yalnızca burada durur; hiçbir RPC döndürmez, hiçbir rol okuyamaz. DEĞİŞTİRİLMEZ (değişirse eski kimlik özetleri doğrulanamaz).
create table if not exists public.silme_makbuzu_tuzu (
  id  boolean primary key default true check (id),
  tuz text not null default (md5(gen_random_uuid()::text || clock_timestamp()::text || random()::text)
                          || md5(random()::text || gen_random_uuid()::text))
);
insert into public.silme_makbuzu_tuzu (id) values (true) on conflict (id) do nothing;
alter table public.silme_makbuzu_tuzu enable row level security;
revoke all on public.silme_makbuzu_tuzu from anon, authenticated;

-- ─── B) Silme makbuzları ────────────────────────────────────────────────────────────────────────────────────────────────
create table if not exists public.silme_makbuzlari (
  id                 uuid primary key default gen_random_uuid(),
  makbuz_no          text not null unique,
  kimlik_hash        text not null check (kimlik_hash ~ '^[0-9a-f]{64}$'),
  silme_kaynagi      text not null check (silme_kaynagi in ('kullanici_paneli', 'google_play_web', 'google_oauth', 'yonetici')),
  silme_turu         text not null check (silme_turu in ('tam_hesap', 'kismi_veri')),
  dogrulama_yontemi  text not null default 'bilinmiyor'
                     check (dogrulama_yontemi in ('parola', 'eposta_otp', 'google_oauth', 'onay_metni', 'yonetici', 'bilinmiyor')),
  islem_rolu         text not null default 'uye' check (islem_rolu in ('uye', 'owner', 'admin', 'sistem')),
  silinen_kategoriler jsonb not null default '[]'::jsonb,
  sistem_katmanlari  jsonb not null default '[]'::jsonb,
  silinen_ozet       jsonb not null default '{}'::jsonb,   -- yalnızca SAYILAR (kişisel veri yok)
  neden              text check (neden is null or char_length(neden) <= 300),
  islem_zamani       timestamptz not null default clock_timestamp(),
  islem_zamani_utc   text,
  islem_zamani_tr    text,
  saklama_bitis      timestamptz,
  belge_sha256_hash  text,
  olusturma          timestamptz not null default now()
);
create index if not exists silme_makbuzlari_zaman_idx on public.silme_makbuzlari (islem_zamani desc);
create index if not exists silme_makbuzlari_kimlik_idx on public.silme_makbuzlari (kimlik_hash);

create table if not exists public.silme_makbuzu_silme_gunlugu (
  id           uuid primary key default gen_random_uuid(),
  silen_id     uuid,
  silen_rol    text,
  adet         integer not null,
  makbuz_nolari text[] not null default '{}',
  zaman        timestamptz not null default now()
);
alter table public.silme_makbuzlari enable row level security;
alter table public.silme_makbuzu_silme_gunlugu enable row level security;

-- Makbuz saklama süresi (yıl) — metinlerle tutarlı tek yerde.
create or replace function public.silme_makbuzu_saklama_yili()
returns integer language sql immutable set search_path = public as $$ select 10 $$;

-- Makbuz no: KVKK-IMHA-<yıl>-<6 karakter> (karışan harfler yok; sıra numarası hacmi sızdırmasın diye rastgele).
create or replace function public._silme_makbuzu_no_uret()
returns text language plpgsql volatile set search_path = public as $$
declare abc constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; s text; i int; no text;
begin
  loop
    s := '';
    for i in 1..6 loop s := s || substr(abc, 1 + floor(random() * length(abc))::int, 1); end loop;
    no := 'KVKK-IMHA-' || to_char(now() at time zone 'UTC', 'YYYY') || '-' || s;
    exit when not exists (select 1 from public.silme_makbuzlari where makbuz_no = no);
  end loop;
  return no;
end $$;
revoke all on function public._silme_makbuzu_no_uret() from public, anon, authenticated;

-- Bütünlük mührü: makbuzun değişmez alanlarının SHA-256 özeti.
create or replace function public._silme_makbuzu_hash(m public.silme_makbuzlari)
returns text language sql immutable set search_path = public as $$
  select encode(sha256(convert_to(array_to_string(array[
    m.makbuz_no, m.kimlik_hash, m.silme_kaynagi, m.silme_turu, m.dogrulama_yontemi, m.islem_rolu,
    m.silinen_kategoriler::text, m.sistem_katmanlari::text, m.islem_zamani_utc, m.islem_zamani_tr
  ], '|'), 'UTF8')), 'hex');
$$;
revoke all on function public._silme_makbuzu_hash(public.silme_makbuzlari) from public, anon, authenticated;

create or replace function public._silme_makbuzu_ekle_tetik()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.makbuz_no is null or btrim(new.makbuz_no) = '' then new.makbuz_no := public._silme_makbuzu_no_uret(); end if;
  new.islem_zamani      := coalesce(new.islem_zamani, clock_timestamp());
  new.islem_zamani_utc  := coalesce(new.islem_zamani_utc, to_char(new.islem_zamani at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
  new.islem_zamani_tr   := coalesce(new.islem_zamani_tr, to_char(new.islem_zamani at time zone 'Europe/Istanbul', 'DD.MM.YYYY HH24:MI:SS.MS') || ' (UTC+3)');
  new.saklama_bitis     := coalesce(new.saklama_bitis, new.islem_zamani + make_interval(years => public.silme_makbuzu_saklama_yili()));
  new.belge_sha256_hash := public._silme_makbuzu_hash(new);
  return new;
end $$;
revoke all on function public._silme_makbuzu_ekle_tetik() from public, anon, authenticated;

create or replace function public._silme_makbuzu_degistirme_engelle()
returns trigger language plpgsql set search_path = public as $$
begin
  raise exception 'Silme makbuzları değiştirilemez (yasal ispat kaydı). Yalnızca silinebilir.' using errcode = '42501';
end $$;
revoke all on function public._silme_makbuzu_degistirme_engelle() from public, anon, authenticated;

drop trigger if exists silme_makbuzu_ekle on public.silme_makbuzlari;
create trigger silme_makbuzu_ekle before insert on public.silme_makbuzlari
  for each row execute function public._silme_makbuzu_ekle_tetik();
drop trigger if exists silme_makbuzu_degistirme_engeli on public.silme_makbuzlari;
create trigger silme_makbuzu_degistirme_engeli before update on public.silme_makbuzlari
  for each row execute function public._silme_makbuzu_degistirme_engelle();

-- RLS: yalnızca owner + admin (is_admin() owner'ı kapsar, askıdaki admin'i dışlar). Güncelleme politikası/yetkisi YOK.
revoke all on public.silme_makbuzlari from anon, authenticated;
revoke all on public.silme_makbuzu_silme_gunlugu from anon, authenticated;
grant select, insert, delete on public.silme_makbuzlari to authenticated;
grant select on public.silme_makbuzu_silme_gunlugu to authenticated;

drop policy if exists silme_makbuzlari_oku on public.silme_makbuzlari;
create policy silme_makbuzlari_oku on public.silme_makbuzlari for select to authenticated using (public.is_admin());
drop policy if exists silme_makbuzlari_ekle on public.silme_makbuzlari;
create policy silme_makbuzlari_ekle on public.silme_makbuzlari for insert to authenticated with check (public.is_admin());
drop policy if exists silme_makbuzlari_sil on public.silme_makbuzlari;
create policy silme_makbuzlari_sil on public.silme_makbuzlari for delete to authenticated using (public.is_admin());
drop policy if exists silme_makbuzu_silme_gunlugu_oku on public.silme_makbuzu_silme_gunlugu;
create policy silme_makbuzu_silme_gunlugu_oku on public.silme_makbuzu_silme_gunlugu for select to authenticated using (public.is_admin());

-- ─── C) Makbuz üretimi (YALNIZCA service_role / Edge Function) ───────────────────────────────────────────────────────────
-- Kimlik özeti: SHA-256(tuz ':kimlik:' küçük-harf-e-posta). E-posta yoksa kullanıcı kimliği (uuid) kullanılır.
create or replace function public._silme_kimlik_hash(p_eposta text, p_user uuid)
returns text language plpgsql stable security definer set search_path = public as $$
declare t text; k text := lower(btrim(coalesce(nullif(btrim(p_eposta), ''), p_user::text, '')));
begin
  select tuz into t from public.silme_makbuzu_tuzu where id;
  return encode(sha256(convert_to(coalesce(t, '') || ':kimlik:' || k, 'UTF8')), 'hex');
end $$;
revoke all on function public._silme_kimlik_hash(text, uuid) from public, anon, authenticated;

-- Makbuzun dışarı verilen (kişisel veri içermeyen) JSON biçimi.
create or replace function public._silme_makbuzu_json(m public.silme_makbuzlari)
returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object(
    'id', m.id,
    'makbuz_no', m.makbuz_no,
    'kimlik_hash', m.kimlik_hash,
    'silme_kaynagi', m.silme_kaynagi,
    'silme_turu', m.silme_turu,
    'dogrulama_yontemi', m.dogrulama_yontemi,
    'islem_rolu', m.islem_rolu,
    'silinen_kategoriler', m.silinen_kategoriler,
    'sistem_katmanlari', m.sistem_katmanlari,
    'silinen_ozet', m.silinen_ozet,
    'neden', m.neden,
    'islem_zamani', m.islem_zamani,
    'islem_zamani_utc', m.islem_zamani_utc,
    'islem_zamani_tr', m.islem_zamani_tr,
    'saklama_bitis', m.saklama_bitis,
    'belge_sha256_hash', m.belge_sha256_hash,
    'butunluk_ok', (m.belge_sha256_hash = public._silme_makbuzu_hash(m))
  );
$$;
revoke all on function public._silme_makbuzu_json(public.silme_makbuzlari) from public, anon, authenticated;

create or replace function public.silme_makbuzu_olustur(
  p_eposta text, p_user uuid, p_kaynak text, p_tur text, p_yontem text, p_rol text,
  p_kategoriler jsonb, p_katmanlar jsonb, p_ozet jsonb, p_neden text default null)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare m public.silme_makbuzlari;
begin
  insert into public.silme_makbuzlari (kimlik_hash, silme_kaynagi, silme_turu, dogrulama_yontemi, islem_rolu,
                                       silinen_kategoriler, sistem_katmanlari, silinen_ozet, neden)
  values (public._silme_kimlik_hash(p_eposta, p_user), p_kaynak, p_tur, coalesce(nullif(p_yontem, ''), 'bilinmiyor'), coalesce(nullif(p_rol, ''), 'uye'),
          case when jsonb_typeof(p_kategoriler) = 'array' then p_kategoriler else '[]'::jsonb end,
          case when jsonb_typeof(p_katmanlar) = 'array' then p_katmanlar else '[]'::jsonb end,
          case when jsonb_typeof(p_ozet) = 'object' then p_ozet else '{}'::jsonb end,
          left(nullif(btrim(p_neden), ''), 300))
  returning * into m;
  return public._silme_makbuzu_json(m);
end $$;
revoke all on function public.silme_makbuzu_olustur(text, uuid, text, text, text, text, jsonb, jsonb, jsonb, text) from public, anon, authenticated;
grant execute on function public.silme_makbuzu_olustur(text, uuid, text, text, text, text, jsonb, jsonb, jsonb, text) to service_role;

-- ─── D) Yönetim paneli RPC'leri (yalnızca owner + admin) ─────────────────────────────────────────────────────────────────
create or replace function public.silme_makbuzlari_listele(
  p_arama text default null, p_kaynak text default null, p_tur text default null,
  p_baslangic timestamptz default null, p_bitis timestamptz default null,
  p_sira text default 'yeni', p_limit integer default 100, p_ofset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_q text := nullif(btrim(coalesce(p_arama, '')), ''); v_kalip text; v_toplam bigint; v_satirlar jsonb;
        v_lim integer := greatest(1, least(coalesce(p_limit, 100), 1000)); v_ofs integer := greatest(0, coalesce(p_ofset, 0));
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'Yetkisiz işlem: yalnızca Site Sahibi ve Yönetici.' using errcode = '42501';
  end if;
  v_kalip := case when v_q is null then null else '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%' end;

  select count(*) into v_toplam from public.silme_makbuzlari m
   where (v_kalip is null or m.makbuz_no ilike v_kalip or m.kimlik_hash ilike v_kalip or m.belge_sha256_hash ilike v_kalip
          or coalesce(m.neden, '') ilike v_kalip or m.islem_rolu ilike v_kalip)
     and (p_kaynak is null or p_kaynak = '' or p_kaynak = 'tumu' or m.silme_kaynagi = p_kaynak)
     and (p_tur is null or p_tur = '' or p_tur = 'tumu' or m.silme_turu = p_tur)
     and (p_baslangic is null or m.islem_zamani >= p_baslangic)
     and (p_bitis is null or m.islem_zamani < p_bitis);

  select coalesce(jsonb_agg(public._silme_makbuzu_json(x.rec) || jsonb_build_object('kac_gun_once', greatest(0, floor(extract(epoch from (now() - (x.rec).islem_zamani)) / 86400)::int))
                           order by x.sira_no), '[]'::jsonb)
    into v_satirlar
    from (select m as rec, row_number() over (order by case when p_sira = 'eski' then m.islem_zamani end asc, case when coalesce(p_sira, 'yeni') <> 'eski' then m.islem_zamani end desc) as sira_no
            from public.silme_makbuzlari m
           where (v_kalip is null or m.makbuz_no ilike v_kalip or m.kimlik_hash ilike v_kalip or m.belge_sha256_hash ilike v_kalip
                  or coalesce(m.neden, '') ilike v_kalip or m.islem_rolu ilike v_kalip)
             and (p_kaynak is null or p_kaynak = '' or p_kaynak = 'tumu' or m.silme_kaynagi = p_kaynak)
             and (p_tur is null or p_tur = '' or p_tur = 'tumu' or m.silme_turu = p_tur)
             and (p_baslangic is null or m.islem_zamani >= p_baslangic)
             and (p_bitis is null or m.islem_zamani < p_bitis)
           order by case when p_sira = 'eski' then m.islem_zamani end asc, case when coalesce(p_sira, 'yeni') <> 'eski' then m.islem_zamani end desc
           limit v_lim offset v_ofs) x;

  return jsonb_build_object('toplam', v_toplam, 'satirlar', v_satirlar, 'sunucu_utc', now());
end $$;
revoke all on function public.silme_makbuzlari_listele(text, text, text, timestamptz, timestamptz, text, integer, integer) from public, anon;
grant execute on function public.silme_makbuzlari_listele(text, text, text, timestamptz, timestamptz, text, integer, integer) to authenticated;

-- Tekil + toplu silme (en çok 500). Silinen makbuz numaraları günlüğe yazılır (kişisel veri değildir).
create or replace function public.silme_makbuzlari_sil(p_ids uuid[])
returns integer language plpgsql volatile security definer set search_path = public as $$
declare v_no text[]; n integer;
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'Yetkisiz işlem: yalnızca Site Sahibi ve Yönetici.' using errcode = '42501';
  end if;
  if p_ids is null or coalesce(array_length(p_ids, 1), 0) = 0 then return 0; end if;
  if array_length(p_ids, 1) > 500 then raise exception 'Tek seferde en çok 500 makbuz silinebilir.'; end if;
  with s as (delete from public.silme_makbuzlari where id = any (p_ids) returning makbuz_no)
  select coalesce(array_agg(makbuz_no), '{}') into v_no from s;
  n := coalesce(array_length(v_no, 1), 0);
  if n > 0 then
    insert into public.silme_makbuzu_silme_gunlugu (silen_id, silen_rol, adet, makbuz_nolari)
    values (auth.uid(), (select role from public.profiles where id = auth.uid()), n, v_no);
  end if;
  return n;
end $$;
revoke all on function public.silme_makbuzlari_sil(uuid[]) from public, anon;
grant execute on function public.silme_makbuzlari_sil(uuid[]) to authenticated;

-- Hash doğrulama: ilgili kişi e-postasını ibraz eder → kimlik özeti eşleşir mi + belge mührü bozulmuş mu.
create or replace function public.silme_makbuzu_dogrula(p_makbuz_no text, p_eposta text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare m public.silme_makbuzlari;
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'Yetkisiz işlem: yalnızca Site Sahibi ve Yönetici.' using errcode = '42501';
  end if;
  select * into m from public.silme_makbuzlari where makbuz_no = upper(btrim(coalesce(p_makbuz_no, '')));
  if not found then return jsonb_build_object('bulundu', false); end if;
  return jsonb_build_object('bulundu', true, 'makbuz_no', m.makbuz_no,
    'kimlik_eslesti', m.kimlik_hash = public._silme_kimlik_hash(p_eposta, null),
    'belge_butunlugu', m.belge_sha256_hash = public._silme_makbuzu_hash(m));
end $$;
revoke all on function public.silme_makbuzu_dogrula(text, text) from public, anon;
grant execute on function public.silme_makbuzu_dogrula(text, text) to authenticated;

-- ─── E) Güvenlik logu saklama süresi (180 gün) ───────────────────────────────────────────────────────────────────────────
create or replace function public.veri_saklama_ayar_getir()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a public.veri_saklama_ayarlari;
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'Yetkisiz işlem: yalnızca Site Sahibi ve Yönetici.' using errcode = '42501';
  end if;
  select * into a from public.veri_saklama_ayarlari where id;
  return jsonb_build_object('guvenlik_log_gun', a.guvenlik_log_gun, 'makbuz_saklama_yil', public.silme_makbuzu_saklama_yili(),
                            'guncelleme', a.updated_at, 'makbuz_sayisi', (select count(*) from public.silme_makbuzlari));
end $$;
revoke all on function public.veri_saklama_ayar_getir() from public, anon;
grant execute on function public.veri_saklama_ayar_getir() to authenticated;

create or replace function public.veri_saklama_ayar_kaydet(p_guvenlik_log_gun integer)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'Yetkisiz işlem: yalnızca Site Sahibi ve Yönetici.' using errcode = '42501';
  end if;
  if p_guvenlik_log_gun is null or p_guvenlik_log_gun < 30 or p_guvenlik_log_gun > 730 then
    raise exception 'Saklama süresi 30 ile 730 gün arasında olmalı (varsayılan 180).';
  end if;
  update public.veri_saklama_ayarlari set guvenlik_log_gun = p_guvenlik_log_gun, guncelleyen_id = auth.uid(), updated_at = now() where id;
  return public.veri_saklama_ayar_getir();
end $$;
revoke all on function public.veri_saklama_ayar_kaydet(integer) from public, anon;
grant execute on function public.veri_saklama_ayar_kaydet(integer) to authenticated;

-- Süresi dolan güvenlik/trafik loglarını sil. Tablo yoksa sessizce atlar. WHERE'li (pg_safeupdate uyumlu).
create or replace function public.guvenlik_loglari_temizle()
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare g integer; a integer := 0; b integer := 0;
begin
  select guvenlik_log_gun into g from public.veri_saklama_ayarlari where id;
  g := coalesce(g, 180);
  if to_regclass('public.turnstile_olay_gecmisi') is not null then
    delete from public.turnstile_olay_gecmisi where zaman < now() - make_interval(days => g);
    get diagnostics a = row_count;
  end if;
  if to_regclass('public.oturum_risk_olaylari') is not null then
    delete from public.oturum_risk_olaylari where zaman < now() - make_interval(days => g);
    get diagnostics b = row_count;
  end if;
  return jsonb_build_object('saklama_gun', g, 'turnstile', a, 'oturum_risk', b);
end $$;
revoke all on function public.guvenlik_loglari_temizle() from public, anon, authenticated;
grant execute on function public.guvenlik_loglari_temizle() to service_role;

create or replace function public.guvenlik_loglari_simdi_temizle()
returns jsonb language plpgsql volatile security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'Yetkisiz işlem: yalnızca Site Sahibi ve Yönetici.' using errcode = '42501';
  end if;
  return public.guvenlik_loglari_temizle();
end $$;
revoke all on function public.guvenlik_loglari_simdi_temizle() from public, anon;
grant execute on function public.guvenlik_loglari_simdi_temizle() to authenticated;

-- 0161'deki fırsatçı temizleyici artık TEK saklama ayarını (veri_saklama_ayarlari) kullanır. İmza aynı kalır (integer döner).
create or replace function public.turnstile_kvkk_temizle()
returns integer language plpgsql security definer set search_path = public as $$
declare g integer; n integer := 0;
begin
  select guvenlik_log_gun into g from public.veri_saklama_ayarlari where id;
  g := coalesce(g, 180);
  if to_regclass('public.turnstile_olay_gecmisi') is not null then
    delete from public.turnstile_olay_gecmisi where zaman < now() - make_interval(days => g);
    get diagnostics n = row_count;
  end if;
  return n;
end $$;
revoke all on function public.turnstile_kvkk_temizle() from public, anon, authenticated;

-- Günlük otomatik budama (pg_cron yüklüyse). Yoksa sessizce atlanır; fırsatçı temizlik yine çalışır.
do $c$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('guvenlik-loglari-temizle', '17 3 * * *', 'select public.guvenlik_loglari_temizle()');
  end if;
exception when others then
  raise notice '0164: pg_cron zamanlaması atlandı: %', sqlerrm;
end $c$;

-- ─── F) Katman 1: ANINDA kalıcı silme (YALNIZCA service_role / Edge Function) ────────────────────────────────────────────
-- p_kapsam: {"tam": true}  ya da kısmi: {"listeler": bool, "r2_dosyalari": bool, "yorumlar_notlar": bool}
--   listeler → erişim/indirme kayıtları + koleksiyonlar · yorumlar_notlar → yorumlar + notlar + not ekleri · r2_dosyalari → Dosya Yöneticisi + akademik PDF
-- Hesapla birlikte GİDEMEYEN ("set null") satırlar burada açıkça silinir; cascade'li tablolar auth.users silinince zaten gider.
-- R2 nesneleri Edge Function → sistem-yedek-worker /uye-temizle ile silinir (DB satırlarından ÖNCE okunan anahtarlarla).
create or replace function public._hs_bayrak(p jsonb, k text, tam boolean)
returns boolean language sql immutable set search_path = public as $$
  select tam or coalesce(case when jsonb_typeof(p -> k) = 'boolean' then (p ->> k)::boolean end, false);
$$;
revoke all on function public._hs_bayrak(jsonb, text, boolean) from public, anon, authenticated;

create or replace function public.hesap_silme_anlik_temizle(p_user uuid, p_kapsam jsonb default '{"tam": true}'::jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  tam boolean := coalesce((p_kapsam ->> 'tam')::boolean, false);
  s jsonb := '{}'::jsonb; n bigint;
begin
  if p_user is null then raise exception 'Kullanıcı kimliği gerekli.'; end if;

  if public._hs_bayrak(p_kapsam, 'listeler', tam) then
    s := s || jsonb_build_object('listeler',
      public._hs_sil('content_access', 'user_id', p_user)
      + public._hs_sil('indirme_loglari', 'user_id', p_user)
      + public._hs_sil('akademik_koleksiyon_ogeleri', 'user_id', p_user)
      + public._hs_sil('akademik_koleksiyonlar', 'user_id', p_user)
      + public._hs_sil('akademik_paylasimlari', 'user_id', p_user));
  end if;

  if public._hs_bayrak(p_kapsam, 'yorumlar_notlar', tam) then
    s := s || jsonb_build_object('yorumlar', public._hs_sil('yorumlar', 'user_id', p_user));
    s := s || jsonb_build_object('notlar',
      public._hs_sil('akademik_notlar', 'user_id', p_user)
      + public._hs_sil('notlar', 'user_id', p_user)
      + public._hs_sil('not_ek_kayitlari', 'user_id', p_user));   -- not ekleri (R2 nesneleri Worker'da notlar/<id>/ önekiyle silinir)
  end if;

  if public._hs_bayrak(p_kapsam, 'r2_dosyalari', tam) then
    s := s || jsonb_build_object('r2_kayitlari', public._hs_sil('r2_arsiv', 'sahip_id', p_user));
    -- Akademik PDF kaydı kalırsa yolu temizle (nesne R2'den silindi)
    if public._hs_kolon_var('akademik_kaynaklar', 'pdf_r2_yolu') then
      update public.akademik_kaynaklar set pdf_r2_yolu = null where user_id = p_user and pdf_r2_yolu is not null;
      get diagnostics n = row_count;
      s := s || jsonb_build_object('akademik_pdf_baglantisi', n);
    end if;
  end if;

  if tam then
    s := s || jsonb_build_object('icerik',
      public._hs_sil('taslak_icerikler', 'created_by', p_user) + public._hs_sil('taslak_icerikler', 'yazar_id', p_user)
      + public._hs_sil('special_content', 'author_id', p_user)
      + public._hs_sil('yazi_medya', 'olusturan', p_user)
      + public._hs_sil('akademik_kaynaklar', 'user_id', p_user));
    -- Katman 2: güvenlik logları KALIR ama kullanıcı bağı koparılır (maskeli IP + ip_hash ile, süresi dolunca silinir).
    if to_regclass('public.turnstile_olay_gecmisi') is not null and public._hs_kolon_var('turnstile_olay_gecmisi', 'kullanici_id') then
      update public.turnstile_olay_gecmisi set kullanici_id = null, anonim = true where kullanici_id = p_user;
      get diagnostics n = row_count;
      s := s || jsonb_build_object('log_anonimlestirilen', n);
    end if;
    if to_regclass('public.oturum_risk_olaylari') is not null then
      delete from public.oturum_risk_olaylari where user_id = p_user;
    end if;
    if to_regclass('public.kullanici_guvenlik_ayar') is not null then
      delete from public.kullanici_guvenlik_ayar where user_id = p_user;
    end if;
    if to_regclass('public.hesap_silme_talepleri') is not null then
      delete from public.hesap_silme_talepleri where user_id = p_user;
    end if;
  end if;
  return s;
end $$;
revoke all on function public.hesap_silme_anlik_temizle(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.hesap_silme_anlik_temizle(uuid, jsonb) to service_role;

-- ─── G) Yedek (Tüm Site Yedeği) kapsamı + korumalı tablolar ──────────────────────────────────────────────────────────────
-- Makbuz tablosu, silme günlüğü ve saklama ayarları "TÜM SİSTEM" yedeğine (yalnızca Site Sahibi) girer. TUZ GİRMEZ (gizli).
do $y$
begin
  if to_regprocedure('public.sistem_export_tablo_kayitlari()') is not null then
    if to_regprocedure('public.sistem_export_tablo_kayitlari_v1()') is null then
      alter function public.sistem_export_tablo_kayitlari() rename to sistem_export_tablo_kayitlari_v1;
    end if;
    create or replace function public.sistem_export_tablo_kayitlari()
    returns table (tablo text, grup text, kendi_kosul text, sadece_owner boolean, hassas boolean)
    language sql immutable as $b$
      select * from public.sistem_export_tablo_kayitlari_v1()
      union all select * from (values
        ('silme_makbuzlari',            'veri', 'false', true, false),
        ('silme_makbuzu_silme_gunlugu', 'veri', 'false', true, false),
        ('veri_saklama_ayarlari',       'veri', 'false', true, false)
      ) as t(tablo, grup, kendi_kosul, sadece_owner, hassas)
      where not exists (select 1 from public.sistem_export_tablo_kayitlari_v1() o where o.tablo = t.tablo)
    $b$;
    revoke all on function public.sistem_export_tablo_kayitlari() from public, anon, authenticated;
    revoke all on function public.sistem_export_tablo_kayitlari_v1() from public, anon, authenticated;
    alter function public.sistem_export_tablo_kayitlari() set search_path = public, extensions, pg_temp;
    alter function public.sistem_export_tablo_kayitlari_v1() set search_path = public, extensions, pg_temp;
  end if;
exception when others then
  raise notice '0164: yedek tablo kaydı güncellenemedi: %', sqlerrm;
end $y$;

-- Depolama gezgini / geri yükleme koruması: yasal ispat tabloları SİLİNEMEZ, üzerine YAZILAMAZ (0081 listesi + yenileri).
do $k$
begin
  if to_regprocedure('public.sistem_korumali_tablo_mu(text,text)') is not null then
    create or replace function public.sistem_korumali_tablo_mu(p_sema text, p_tablo text)
    returns boolean language sql immutable set search_path = public, extensions, pg_temp as $b$
      select p_sema is distinct from 'public'
          or p_tablo = any (array[
            'profiles', 'roller', 'izinler',
            'ozellik_erisimleri', 'ozellik_kullanici_kisitlari', 'ozellik_kullanici_izinleri', 'ozellik_varsayilan_kapali',
            'sistem_export_yetkileri', 'uye_aktarim_yetkileri', 'site_onizleme_izinleri',
            'site_ayarlari', 'site_settings',
            'e2ee_kullanici_anahtarlari', 'not_kasasi', 'ozel_icerik_anahtarlar',
            'mfa_yedek_kodlar', 'guvenlik_bildirim_ayarlari', 'admin_denetim', 'admin_denetim_log', 'admin_denetim_oylari',
            'sahip_onay_oylari', '_tek_seferlik_islemler', 'denetim_kayitlari', 'onay_gecmisi',
            'sistem_islem_loglari', 'hesap_silme_talepleri', 'r2_silme_kuyrugu',
            'silme_makbuzlari', 'silme_makbuzu_silme_gunlugu', 'silme_makbuzu_tuzu', 'veri_saklama_ayarlari',
            'schema_migrations'
          ]);
    $b$;
    grant execute on function public.sistem_korumali_tablo_mu(text, text) to authenticated;
  end if;
exception when others then
  raise notice '0164: korumalı tablo listesi güncellenemedi: %', sqlerrm;
end $k$;

-- HIZLI KONTROL (owner/admin ile):
--   select public.silme_makbuzlari_listele();
--   select public.veri_saklama_ayar_getir();
