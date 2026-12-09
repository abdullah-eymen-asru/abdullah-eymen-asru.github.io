-- ============================================================================
-- 0176 — GÜNDEM 360: kullanıcı verisi Supabase'e taşındı (tarayıcıda HİÇBİR ŞEY saklanmaz) + ayar sadeleştirme + yedeğe dahil etme
-- Önkoşul: 0175. Tekrar çalıştırılabilir (idempotent).
--
-- 1) gundem_kullanici — kullanıcı başına TEK satır: tercih (seçili kaynaklar, sekme, aralık…), özel kaynaklar, okunanlar (başlık+kısa künye),
--    yer imleri. Haber içeriği DEĞİL; satır boyutu kısıtla sınırlıdır (az yer kaplar). Kullanıcı arayüzden tek tek/toplu silebilir.
-- 2) gundem_ayarlari — ttl_dk 0–43200 dk (0 = önbellek yok), hiz_dk 0–100000 (0 = sınırsız); "batch_max" artık kullanılmaz (tek istek).
--    gundem_ayar_kaydet(p_ttl_dk, p_hiz_dk, p_google_yedek).
-- 3) Yedek sistemi: gundem_kullanici ("Supabase Veritabanı" bileşeni + yeni "Gündem 360 verilerim" bileşeni) ve gundem_ayarlari (yalnızca
--    Site Sahibi tam yedeği) yedeğe girer; üye geri yüklemesi beyaz listesine eklenir → yedek, başka Supabase'e de aynen geri yüklenir.
-- ============================================================================

-- ---------- 1) Kullanıcı verisi ----------
create table if not exists public.gundem_kullanici (
  user_id        uuid primary key references public.profiles(id) on delete cascade,
  tercih         jsonb not null default '{}'::jsonb,
  ozel_kaynaklar jsonb not null default '[]'::jsonb,
  okunanlar      jsonb not null default '[]'::jsonb,
  yer_imleri     jsonb not null default '[]'::jsonb,
  guncelleme     timestamptz not null default now(),
  constraint gundem_kullanici_tip_chk check (
    jsonb_typeof(tercih) = 'object' and jsonb_typeof(ozel_kaynaklar) = 'array' and jsonb_typeof(okunanlar) = 'array' and jsonb_typeof(yer_imleri) = 'array'),
  constraint gundem_kullanici_boyut_chk check (
    pg_column_size(tercih) <= 16000 and pg_column_size(ozel_kaynaklar) <= 40000 and pg_column_size(okunanlar) <= 150000 and pg_column_size(yer_imleri) <= 250000)
);
comment on table public.gundem_kullanici is 'Gündem 360 kullanıcı tercihleri/okundu/yer imleri (kullanıcı başına tek satır; haber içeriği DEĞİL). Yedeğe dahildir.';
alter table public.gundem_kullanici enable row level security;
revoke all on public.gundem_kullanici from public, anon;
grant select, insert, update, delete on public.gundem_kullanici to authenticated;

drop policy if exists gundem_kullanici_oku on public.gundem_kullanici;
create policy gundem_kullanici_oku on public.gundem_kullanici for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists gundem_kullanici_ekle on public.gundem_kullanici;
create policy gundem_kullanici_ekle on public.gundem_kullanici for insert to authenticated
  with check (user_id = (select auth.uid()) and coalesce(public.gundem_yetkisi_var_mi(), false));
drop policy if exists gundem_kullanici_guncelle on public.gundem_kullanici;
create policy gundem_kullanici_guncelle on public.gundem_kullanici for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()) and coalesce(public.gundem_yetkisi_var_mi(), false));
drop policy if exists gundem_kullanici_sil on public.gundem_kullanici;
create policy gundem_kullanici_sil on public.gundem_kullanici for delete to authenticated using (user_id = (select auth.uid()));

-- ---------- 2) Worker ayarları ----------
do $$
declare c record;
begin
  for c in select conname from pg_constraint
            where conrelid = 'public.gundem_ayarlari'::regclass and contype = 'c'
              and (pg_get_constraintdef(oid) ilike '%ttl_dk%' or pg_get_constraintdef(oid) ilike '%hiz_dk%') loop
    execute format('alter table public.gundem_ayarlari drop constraint %I', c.conname);
  end loop;
  alter table public.gundem_ayarlari add constraint gundem_ayarlari_ttl_chk check (ttl_dk between 0 and 43200);
  alter table public.gundem_ayarlari add constraint gundem_ayarlari_hiz_chk check (hiz_dk between 0 and 100000);
end $$;

create or replace function public.gundem_calisma_durumu()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'acik', coalesce((select w.acik from public.worker_anahtarlari w where w.ad = 'gundem-360-worker'), true),
    'ttl_dk', a.ttl_dk, 'hiz_dk', a.hiz_dk, 'google_yedek', a.google_yedek, 'guncelleme', a.guncelleme)
  from public.gundem_ayarlari a where a.id;
$$;
revoke all on function public.gundem_calisma_durumu() from public;
grant execute on function public.gundem_calisma_durumu() to anon, authenticated;

drop function if exists public.gundem_ayar_kaydet(integer, integer, integer, boolean);
create or replace function public.gundem_ayar_kaydet(p_ttl_dk integer, p_hiz_dk integer, p_google_yedek boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(public.sistem_export_yetkisi_var_mi(), false) then raise exception 'Yetkisiz işlem.' using errcode = '42501'; end if;
  if p_ttl_dk is null or p_ttl_dk not between 0 and 43200 then raise exception 'Önbellek süresi 0 (önbelleksiz) – 30 gün arasında olmalı.'; end if;
  if p_hiz_dk is null or p_hiz_dk not between 0 and 100000 then raise exception 'Hız sınırı 0 (sınırsız) – 100000 arasında olmalı.'; end if;
  update public.gundem_ayarlari
     set ttl_dk = p_ttl_dk, hiz_dk = p_hiz_dk, google_yedek = coalesce(p_google_yedek, true), guncelleyen_id = auth.uid(), guncelleme = now()
   where id;
end $$;
revoke all on function public.gundem_ayar_kaydet(integer, integer, boolean) from public, anon;
grant execute on function public.gundem_ayar_kaydet(integer, integer, boolean) to authenticated;

-- ---------- 3) Yedek sistemi ----------
-- 3a) Tablo kayıt defteri: gundem_kullanici (kullanıcının kendi satırı) + gundem_ayarlari (yalnızca Site Sahibi tam yedeği)
do $y$
begin
  if to_regprocedure('public.sistem_export_tablo_kayitlari()') is not null then
    if to_regprocedure('public.sistem_export_tablo_kayitlari_gundem_oncesi()') is null then
      alter function public.sistem_export_tablo_kayitlari() rename to sistem_export_tablo_kayitlari_gundem_oncesi;
    end if;
    create or replace function public.sistem_export_tablo_kayitlari()
    returns table (tablo text, grup text, kendi_kosul text, sadece_owner boolean, hassas boolean)
    language sql immutable as $b$
      select * from public.sistem_export_tablo_kayitlari_gundem_oncesi()
      union all select * from (values
        ('gundem_kullanici', 'veri', 'user_id = auth.uid()', false, false),
        ('gundem_ayarlari',   'veri', 'false',                true,  false)
      ) as t(tablo, grup, kendi_kosul, sadece_owner, hassas)
      where not exists (select 1 from public.sistem_export_tablo_kayitlari_gundem_oncesi() o where o.tablo = t.tablo)
    $b$;
    revoke all on function public.sistem_export_tablo_kayitlari() from public, anon, authenticated;
    revoke all on function public.sistem_export_tablo_kayitlari_gundem_oncesi() from public, anon, authenticated;
    alter function public.sistem_export_tablo_kayitlari() set search_path = public, extensions, pg_temp;
    alter function public.sistem_export_tablo_kayitlari_gundem_oncesi() set search_path = public, extensions, pg_temp;
  end if;

  -- 3b) Üye self-servis geri yükleme beyaz listesi (satır her zaman geri yükleyen üyeye yazılır: başka veritabanında da aynen çalışır)
  if to_regprocedure('public._uye_geri_yukleme_tablolari()') is not null then
    if to_regprocedure('public._uye_geri_yukleme_tablolari_gundem_oncesi()') is null then
      alter function public._uye_geri_yukleme_tablolari() rename to _uye_geri_yukleme_tablolari_gundem_oncesi;
    end if;
    create or replace function public._uye_geri_yukleme_tablolari()
    returns table (tablo text, kullanici_kolonu text, anahtar_kolonu text, anahtar_deseni text)
    language sql immutable as $b$
      select * from public._uye_geri_yukleme_tablolari_gundem_oncesi()
      union all select * from (values ('gundem_kullanici', 'user_id', null::text, null::text)) t(tablo, kullanici_kolonu, anahtar_kolonu, anahtar_deseni)
      where not exists (select 1 from public._uye_geri_yukleme_tablolari_gundem_oncesi() o where o.tablo = t.tablo)
    $b$;
    revoke all on function public._uye_geri_yukleme_tablolari() from public, anon, authenticated;
    revoke all on function public._uye_geri_yukleme_tablolari_gundem_oncesi() from public, anon, authenticated;
  end if;

  -- 3c) Yeni yedek bileşeni "gundem" (Kişisel Verilerim ▸ 🧭 Gündem 360): yalnızca kullanıcının kendi satırı, veritabani/json/gundem_kullanici.json
  if to_regprocedure('public.sistem_export_plan(public.sistem_export_loglari)') is not null then
    if to_regprocedure('public.sistem_export_plan_gundem_oncesi(public.sistem_export_loglari)') is null then
      alter function public.sistem_export_plan(public.sistem_export_loglari) rename to sistem_export_plan_gundem_oncesi;
    end if;
    create or replace function public.sistem_export_plan(l public.sistem_export_loglari)
    returns table (tablo text, hedef text, kapsam text, kosul text)
    language sql stable security definer set search_path = public as $b$
      select * from public.sistem_export_plan_gundem_oncesi(l)
      union all
      select 'gundem_kullanici'::text, 'veritabani'::text, 'kendi'::text, 'user_id = auth.uid()'::text
       where to_regclass('public.gundem_kullanici') is not null
         and l.indirilen_bilesenler ? 'gundem' and not (l.indirilen_bilesenler ? 'veritabani')
    $b$;
    revoke all on function public.sistem_export_plan(public.sistem_export_loglari) from public, anon, authenticated;
    revoke all on function public.sistem_export_plan_gundem_oncesi(public.sistem_export_loglari) from public, anon, authenticated;
  end if;
exception when others then
  raise notice '0176: yedek kaydı güncellenemedi: %', sqlerrm;
end $y$;

-- 3d) Bileşen beyaz listesine 'gundem' eklendi (0139 sürümünün aynısı + tek değişiklik)
create or replace function public.sistem_export_baslat(
  p_bilesenler jsonb,
  p_kapsam     text default 'kendi',
  p_hassas     boolean default false,
  p_hedefler   uuid[] default '{}'::uuid[]
)
returns uuid
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_id     uuid;
  v_eposta text;
  v_owner  boolean := public.is_owner();
  v_tam    boolean := public.sistem_export_yetkisi_var_mi();
  v_ip     text;
  v_bas    json;
  v_hedef  uuid[] := '{}'::uuid[];
  gecerli  text[] := array['veritabani', 'r2', 'icerik_md', 'notlar', 'github', 'akademik', 'yorumlar', 'gundem'];
begin
  if not public.sistem_export_uye_yetkisi_var_mi() then
    raise exception 'Yetkisiz işlem: oturum geçersiz ya da hesabın askıda.';
  end if;
  if p_bilesenler is null or jsonb_typeof(p_bilesenler) <> 'array' or jsonb_array_length(p_bilesenler) = 0 then
    raise exception 'En az bir bileşen seçmelisin.';
  end if;
  if exists (select 1 from jsonb_array_elements_text(p_bilesenler) b where b <> all (gecerli)) then
    raise exception 'Geçersiz bileşen.';
  end if;
  if p_kapsam not in ('kendi', 'secili', 'tum') then
    raise exception 'Geçersiz kapsam.';
  end if;
  if p_kapsam = 'tum' and not v_owner then
    raise exception 'Yetkisiz işlem: tüm sistemi yedekleme yalnızca Site Sahibi içindir.';
  end if;
  if not v_tam and exists (select 1 from jsonb_array_elements_text(p_bilesenler) b where b in ('icerik_md', 'github')) then
    raise exception 'Yetkisiz işlem: site içeriği ve GitHub bileşenleri için sistem dışa aktarma yetkisi gerekir. Kendi verilerini (veritabanı, dosyalar, notlar) indirebilirsin.';
  end if;
  if coalesce(p_hassas, false) and not (v_owner and p_kapsam = 'tum') then
    raise exception 'Yetkisiz işlem: hassas veri seçeneği yalnızca Site Sahibi''nin tam yedeğinde kullanılabilir.';
  end if;

  if p_kapsam = 'secili' then
    if not v_owner then
      raise exception 'Yetkisiz işlem: başka üyelerin verisini yalnızca Site Sahibi seçebilir.';
    end if;
    select coalesce(array_agg(distinct p.id), '{}'::uuid[]) into v_hedef
    from public.profiles p where p.id = any (coalesce(p_hedefler, '{}'::uuid[]));
    if cardinality(v_hedef) = 0 then raise exception 'En az bir geçerli üye seçmelisin.'; end if;
    if cardinality(v_hedef) > 100 then raise exception 'Tek seferde en fazla 100 üye seçilebilir.'; end if;
    if p_bilesenler ? 'notlar' and not (auth.uid() = any (v_hedef)) then
      raise exception 'Kişisel Notlar bileşeni yalnızca kendi verilerini içerir: listeye kendini de ekle ya da bu bileşeni kaldır.';
    end if;
  end if;

  begin
    v_bas := current_setting('request.headers', true)::json;
    v_ip  := nullif(btrim(split_part(coalesce(v_bas ->> 'cf-connecting-ip', v_bas ->> 'x-forwarded-for', ''), ',', 1)), '');
  exception when others then
    v_ip := null;
  end;

  select p.email into v_eposta from public.profiles p where p.id = auth.uid();

  insert into public.sistem_export_loglari
    (user_id, kullanici_eposta, indirilen_bilesenler, kapsam, hassas_dahil, ip_adresi, hedef_kullanicilar)
  values
    (auth.uid(), v_eposta, p_bilesenler, p_kapsam, coalesce(p_hassas, false), left(v_ip, 64), v_hedef)
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.sistem_export_baslat(jsonb, text, boolean, uuid[]) from public, anon;
grant execute on function public.sistem_export_baslat(jsonb, text, boolean, uuid[]) to authenticated;

-- HIZLI KONTROL:
--   select public.gundem_calisma_durumu();
--   select * from public.sistem_export_tablo_kayitlari() where tablo like 'gundem%';
