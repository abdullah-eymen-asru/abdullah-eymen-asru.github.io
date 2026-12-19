-- ============================================================================
-- 0187 — Saklama süreleri (ayarlanabilir), spam sınırları, Veri Sorgu Makbuzu listeleme RPC'leri
-- Çalıştırma sırası: ... 0186 → 0187.  Tekrar çalıştırılabilir (idempotent).
--  A) Veri Sorgu Makbuzu saklama süresi: gün/ay/yıl + "süresi dolanları otomatik sil" anahtarı (sabit 400 gün KALDIRILDI)
--  B) "Hesabım var mı?" spam sınırı (doğrulama kodu YOK): e-posta başına / IP başına / genel GÜNLÜK sınır — ayarlanabilir
--  C) Veri Sorgu Makbuzları: sunucu tarafı sayfalı listeleme + toplu silme + süresi dolanları temizleme RPC'leri
--  D) Silme Makbuzu saklama süresi: gün/ay/yıl (varsayılan 10 yıl); süresi aşanlar LİSTELENİR, silme kararı yetkilidedir
-- ============================================================================

-- ---------------------------------------------------------------- A+B) Ayar sütunları
alter table public.hesap_sorgu_ayarlari add column if not exists saklama_deger integer not null default 12;
alter table public.hesap_sorgu_ayarlari add column if not exists saklama_birim text not null default 'ay';
alter table public.hesap_sorgu_ayarlari add column if not exists otomatik_sil boolean not null default true;
alter table public.hesap_sorgu_ayarlari add column if not exists eposta_gunluk integer not null default 1;
alter table public.hesap_sorgu_ayarlari add column if not exists ip_gunluk integer not null default 10;
alter table public.hesap_sorgu_ayarlari add column if not exists global_gunluk integer not null default 250;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'hesap_sorgu_ayarlari_saklama_chk') then
    alter table public.hesap_sorgu_ayarlari add constraint hesap_sorgu_ayarlari_saklama_chk
      check (saklama_birim in ('gun', 'ay', 'yil') and saklama_deger between 1 and 36500
             and eposta_gunluk between 1 and 50 and ip_gunluk between 1 and 1000 and global_gunluk between 1 and 100000);
  end if;
end $$;

create or replace function public._hesap_sorgu_saklama_araligi()
returns interval language sql stable security definer set search_path = public as $$
  select case a.saklama_birim when 'gun' then make_interval(days => a.saklama_deger)
                              when 'yil' then make_interval(years => a.saklama_deger)
                              else make_interval(months => a.saklama_deger) end
    from public.hesap_sorgu_ayarlari a where a.id
$$;
revoke all on function public._hesap_sorgu_saklama_araligi() from public, anon, authenticated;

-- Hız sınırı (imza AYNI kalır → aşırı yükleme belirsizliği olmaz). p_ip_sinir artık kullanılmaz; sınırlar ayarlardan okunur.
-- Yalnızca İZİN VERİLEN istekler sayılır (engellenen istek pencereyi uzatmaz). Her sınır SON 24 SAAT içindir.
create or replace function public.hesap_var_mi_hiz(p_eposta_ozet text, p_ip_ozet text, p_ip_sinir integer default 10) returns boolean
language plpgsql security definer set search_path = public as $$
declare e integer; i integer; g integer; a public.hesap_sorgu_ayarlari;
begin
  select * into a from public.hesap_sorgu_ayarlari where id;
  delete from public.hesap_var_mi_istekleri where zaman < now() - interval '7 days';
  select count(*) into e from public.hesap_var_mi_istekleri where eposta_ozet = p_eposta_ozet and zaman > now() - interval '24 hours';
  select count(*) into i from public.hesap_var_mi_istekleri where ip_ozet = p_ip_ozet and zaman > now() - interval '24 hours';
  select count(*) into g from public.hesap_var_mi_istekleri where zaman > now() - interval '24 hours';
  if e >= coalesce(a.eposta_gunluk, 1) or i >= coalesce(a.ip_gunluk, 10) or g >= coalesce(a.global_gunluk, 250) then return false; end if;
  insert into public.hesap_var_mi_istekleri (eposta_ozet, ip_ozet) values (p_eposta_ozet, p_ip_ozet);
  return true;
end $$;
revoke all on function public.hesap_var_mi_hiz(text, text, integer) from public, anon, authenticated;
grant execute on function public.hesap_var_mi_hiz(text, text, integer) to service_role;

-- Süresi dolan Veri Sorgu Makbuzlarını siler (iç kullanım; yetki denetimi sarmalayıcıda / cron'da)
create or replace function public._hesap_sorgu_temizle()
returns integer language plpgsql security definer set search_path = public as $$
declare a public.hesap_sorgu_ayarlari; n integer := 0;
begin
  select * into a from public.hesap_sorgu_ayarlari where id;
  if a.otomatik_sil then
    delete from public.hesap_sorgu_makbuzlari where zaman < now() - public._hesap_sorgu_saklama_araligi();
    get diagnostics n = row_count;
  end if;
  return n;
end $$;
revoke all on function public._hesap_sorgu_temizle() from public, anon, authenticated;

create or replace function public.hesap_sorgu_makbuz_yaz(p_referans text, p_eposta text, p_bulundu boolean, p_zaman timestamptz default now())
returns void language plpgsql security definer set search_path = public as $$
declare yerel text; alan text; maske text;
begin
  yerel := split_part(btrim(p_eposta), '@', 1); alan := split_part(btrim(p_eposta), '@', 2);
  maske := case when length(yerel) <= 2 then left(yerel, 1) else left(yerel, 2) end || '***@' || alan;
  insert into public.hesap_sorgu_makbuzlari (referans, eposta_maske, sonuc, zaman)
  values (left(coalesce(p_referans, ''), 32), left(maske, 120), case when p_bulundu then 'bulundu' else 'bulunamadi' end, coalesce(p_zaman, now()));
  perform public._hesap_sorgu_temizle();   -- otomatik silme AÇIKSA süresi dolanlar gider (kapalıysa hiçbir şey silinmez)
end $$;
revoke all on function public.hesap_sorgu_makbuz_yaz(text, text, boolean, timestamptz) from public, anon, authenticated;
grant execute on function public.hesap_sorgu_makbuz_yaz(text, text, boolean, timestamptz) to service_role;

-- ---------------------------------------------------------------- Ayarları oku / kaydet (yetkili)
create or replace function public.hesap_sorgu_ayarlari_oku()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a public.hesap_sorgu_ayarlari;
begin
  if auth.uid() is null or not public.hesap_sorgu_yetkili() then raise exception 'Yetkisiz işlem.' using errcode = '42501'; end if;
  select * into a from public.hesap_sorgu_ayarlari where id;
  return jsonb_build_object(
    'acik', a.acik, 'turnstile', a.turnstile,
    'saklama_deger', a.saklama_deger, 'saklama_birim', a.saklama_birim, 'otomatik_sil', a.otomatik_sil,
    'eposta_gunluk', a.eposta_gunluk, 'ip_gunluk', a.ip_gunluk, 'global_gunluk', a.global_gunluk,
    'toplam', (select count(*) from public.hesap_sorgu_makbuzlari),
    'suresi_dolan', (select count(*) from public.hesap_sorgu_makbuzlari m where m.zaman < now() - public._hesap_sorgu_saklama_araligi()),
    'bugun_istek', (select count(*) from public.hesap_var_mi_istekleri where zaman > now() - interval '24 hours'),
    'sunucu_utc', now());
end $$;
revoke all on function public.hesap_sorgu_ayarlari_oku() from public, anon;
grant execute on function public.hesap_sorgu_ayarlari_oku() to authenticated;

create or replace function public.hesap_sorgu_ayarlari_kaydet(p_saklama_deger integer, p_saklama_birim text, p_otomatik_sil boolean,
                                                              p_eposta_gunluk integer, p_ip_gunluk integer, p_global_gunluk integer)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.hesap_sorgu_yetkili() then raise exception 'Yetkisiz işlem.' using errcode = '42501'; end if;
  if p_saklama_birim not in ('gun', 'ay', 'yil') then raise exception 'Birim gün, ay veya yıl olmalı.'; end if;
  if p_saklama_deger is null or p_saklama_deger < 1 or p_saklama_deger > 36500 then raise exception 'Saklama süresi 1 ile 36500 arasında olmalı.'; end if;
  if p_eposta_gunluk is null or p_eposta_gunluk < 1 or p_eposta_gunluk > 50 then raise exception 'E-posta başına günlük sınır 1–50 olmalı.'; end if;
  if p_ip_gunluk is null or p_ip_gunluk < 1 or p_ip_gunluk > 1000 then raise exception 'IP başına günlük sınır 1–1000 olmalı.'; end if;
  if p_global_gunluk is null or p_global_gunluk < 1 or p_global_gunluk > 100000 then raise exception 'Genel günlük sınır 1–100000 olmalı.'; end if;
  update public.hesap_sorgu_ayarlari set saklama_deger = p_saklama_deger, saklama_birim = p_saklama_birim, otomatik_sil = coalesce(p_otomatik_sil, false),
         eposta_gunluk = p_eposta_gunluk, ip_gunluk = p_ip_gunluk, global_gunluk = p_global_gunluk, guncelleyen = auth.uid(), guncelleme = now() where id;
  return public.hesap_sorgu_ayarlari_oku();
end $$;
revoke all on function public.hesap_sorgu_ayarlari_kaydet(integer, text, boolean, integer, integer, integer) from public, anon;
grant execute on function public.hesap_sorgu_ayarlari_kaydet(integer, text, boolean, integer, integer, integer) to authenticated;

-- ---------------------------------------------------------------- C) Listeleme (sunucu tarafı sayfalama) + silme + temizleme
create or replace function public.hesap_sorgu_makbuzlari_listele(
  p_arama text default null, p_sonuc text default null, p_baslangic timestamptz default null, p_bitis timestamptz default null,
  p_sira text default 'yeni', p_limit integer default 50, p_ofset integer default 0, p_sadece_dolan boolean default false)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_q text := nullif(btrim(coalesce(p_arama, '')), ''); v_kalip text; v_toplam bigint; v_satirlar jsonb; v_aralik interval;
        v_lim integer := greatest(1, least(coalesce(p_limit, 50), 500)); v_ofs integer := greatest(0, coalesce(p_ofset, 0));
begin
  if auth.uid() is null or not public.hesap_sorgu_yetkili() then raise exception 'Yetkisiz işlem.' using errcode = '42501'; end if;
  v_aralik := public._hesap_sorgu_saklama_araligi();
  v_kalip := case when v_q is null then null else '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%' end;
  select count(*) into v_toplam from public.hesap_sorgu_makbuzlari m
   where (v_q is null or m.referans ilike v_kalip or m.eposta_maske ilike v_kalip)
     and (p_sonuc is null or p_sonuc in ('', 'tumu') or m.sonuc = p_sonuc)
     and (p_baslangic is null or m.zaman >= p_baslangic) and (p_bitis is null or m.zaman < p_bitis)
     and (not coalesce(p_sadece_dolan, false) or m.zaman < now() - v_aralik);
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'referans', x.referans, 'eposta_maske', x.eposta_maske, 'sonuc', x.sonuc, 'zaman', x.zaman,
                                               'saklama_bitis', x.zaman + v_aralik, 'suresi_doldu', x.zaman < now() - v_aralik) order by x.sn), '[]'::jsonb)
    into v_satirlar
    from (select m.*, row_number() over (order by case when p_sira = 'eski' then m.zaman end asc, case when coalesce(p_sira, 'yeni') <> 'eski' then m.zaman end desc) as sn
            from public.hesap_sorgu_makbuzlari m
           where (v_q is null or m.referans ilike v_kalip or m.eposta_maske ilike v_kalip)
             and (p_sonuc is null or p_sonuc in ('', 'tumu') or m.sonuc = p_sonuc)
             and (p_baslangic is null or m.zaman >= p_baslangic) and (p_bitis is null or m.zaman < p_bitis)
             and (not coalesce(p_sadece_dolan, false) or m.zaman < now() - v_aralik)
           order by case when p_sira = 'eski' then m.zaman end asc, case when coalesce(p_sira, 'yeni') <> 'eski' then m.zaman end desc
           limit v_lim offset v_ofs) x;
  return jsonb_build_object('toplam', v_toplam, 'satirlar', v_satirlar, 'sunucu_utc', now());
end $$;
revoke all on function public.hesap_sorgu_makbuzlari_listele(text, text, timestamptz, timestamptz, text, integer, integer, boolean) from public, anon;
grant execute on function public.hesap_sorgu_makbuzlari_listele(text, text, timestamptz, timestamptz, text, integer, integer, boolean) to authenticated;

create or replace function public.hesap_sorgu_makbuzlari_sil(p_ids uuid[])
returns integer language plpgsql volatile security definer set search_path = public as $$
declare n integer;
begin
  if auth.uid() is null or not public.hesap_sorgu_yetkili() then raise exception 'Yetkisiz işlem.' using errcode = '42501'; end if;
  if p_ids is null or coalesce(array_length(p_ids, 1), 0) = 0 then return 0; end if;
  if array_length(p_ids, 1) > 500 then raise exception 'Tek seferde en çok 500 kayıt silinebilir.'; end if;
  delete from public.hesap_sorgu_makbuzlari where id = any (p_ids);
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.hesap_sorgu_makbuzlari_sil(uuid[]) from public, anon;
grant execute on function public.hesap_sorgu_makbuzlari_sil(uuid[]) to authenticated;

-- "Süresi dolanları şimdi sil" — otomatik silme KAPALI olsa bile yetkilinin AÇIK kararıdır.
create or replace function public.hesap_sorgu_dolanlari_sil()
returns integer language plpgsql volatile security definer set search_path = public as $$
declare n integer;
begin
  if auth.uid() is null or not public.hesap_sorgu_yetkili() then raise exception 'Yetkisiz işlem.' using errcode = '42501'; end if;
  delete from public.hesap_sorgu_makbuzlari where zaman < now() - public._hesap_sorgu_saklama_araligi();
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.hesap_sorgu_dolanlari_sil() from public, anon;
grant execute on function public.hesap_sorgu_dolanlari_sil() to authenticated;

-- ---------------------------------------------------------------- D) Silme Makbuzu saklama süresi (gün/ay/yıl)
create table if not exists public.silme_makbuzu_ayarlari (
  id boolean primary key default true check (id),
  deger integer not null default 10 check (deger between 1 and 36500),
  birim text not null default 'yil' check (birim in ('gun', 'ay', 'yil')),
  guncelleyen uuid,
  guncelleme timestamptz not null default now()
);
insert into public.silme_makbuzu_ayarlari (id) values (true) on conflict (id) do nothing;
alter table public.silme_makbuzu_ayarlari enable row level security;
revoke all on public.silme_makbuzu_ayarlari from anon, authenticated;

create or replace function public._silme_makbuzu_saklama_araligi()
returns interval language sql stable security definer set search_path = public as $$
  select case a.birim when 'gun' then make_interval(days => a.deger) when 'ay' then make_interval(months => a.deger) else make_interval(years => a.deger) end
    from public.silme_makbuzu_ayarlari a where a.id
$$;
revoke all on function public._silme_makbuzu_saklama_araligi() from public, anon, authenticated;

-- Eski yıl fonksiyonu (metinler ve veri_saklama_ayar_getir kullanır) artık ayardan türer (yaklaşık yıl, en az 1).
create or replace function public.silme_makbuzu_saklama_yili()
returns integer language sql stable security definer set search_path = public as $$
  select greatest(1, round(extract(epoch from public._silme_makbuzu_saklama_araligi()) / 31557600)::int)
$$;

-- YENİ makbuzların saklama_bitis değeri güncel ayara göre yazılır (ekle tetikleyicisinden SONRA çalışır; mühür alanlarını etkilemez).
create or replace function public._silme_makbuzu_saklama_ayarla_tetik()
returns trigger language plpgsql set search_path = public as $$
begin
  new.saklama_bitis := new.islem_zamani + public._silme_makbuzu_saklama_araligi();
  return new;
end $$;
revoke all on function public._silme_makbuzu_saklama_ayarla_tetik() from public, anon, authenticated;
drop trigger if exists silme_makbuzu_saklama_ayarla on public.silme_makbuzlari;
create trigger silme_makbuzu_saklama_ayarla before insert on public.silme_makbuzlari
  for each row execute function public._silme_makbuzu_saklama_ayarla_tetik();

create or replace function public.silme_makbuzu_saklama_oku()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a public.silme_makbuzu_ayarlari; ar interval;
begin
  if auth.uid() is null or not public.silme_makbuzlari_yetkili() then raise exception 'Yetkisiz işlem.' using errcode = '42501'; end if;
  select * into a from public.silme_makbuzu_ayarlari where id; ar := public._silme_makbuzu_saklama_araligi();
  return jsonb_build_object('deger', a.deger, 'birim', a.birim,
    'toplam', (select count(*) from public.silme_makbuzlari),
    'suresi_dolan', (select count(*) from public.silme_makbuzlari m where m.islem_zamani + ar < now()),
    'sunucu_utc', now());
end $$;
revoke all on function public.silme_makbuzu_saklama_oku() from public, anon;
grant execute on function public.silme_makbuzu_saklama_oku() to authenticated;

create or replace function public.silme_makbuzu_saklama_kaydet(p_deger integer, p_birim text)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.silme_makbuzlari_yetkili() then raise exception 'Yetkisiz işlem.' using errcode = '42501'; end if;
  if p_birim not in ('gun', 'ay', 'yil') then raise exception 'Birim gün, ay veya yıl olmalı.'; end if;
  if p_deger is null or p_deger < 1 or p_deger > 36500 then raise exception 'Saklama süresi 1 ile 36500 arasında olmalı.'; end if;
  update public.silme_makbuzu_ayarlari set deger = p_deger, birim = p_birim, guncelleyen = auth.uid(), guncelleme = now() where id;
  return public.silme_makbuzu_saklama_oku();
end $$;
revoke all on function public.silme_makbuzu_saklama_kaydet(integer, text) from public, anon;
grant execute on function public.silme_makbuzu_saklama_kaydet(integer, text) to authenticated;

-- Süresi AŞAN makbuzlar: yalnızca ÖNERİ listesi. Silme kararı yetkilidedir (silme_makbuzlari_sil ile, onay kutusuyla).
create or replace function public.silme_makbuzlari_suresi_dolan(p_limit integer default 100, p_ofset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare ar interval; v_toplam bigint; v_satirlar jsonb;
        v_lim integer := greatest(1, least(coalesce(p_limit, 100), 500)); v_ofs integer := greatest(0, coalesce(p_ofset, 0));
begin
  if auth.uid() is null or not public.silme_makbuzlari_yetkili() then raise exception 'Yetkisiz işlem.' using errcode = '42501'; end if;
  ar := public._silme_makbuzu_saklama_araligi();
  select count(*) into v_toplam from public.silme_makbuzlari m where m.islem_zamani + ar < now();
  select coalesce(jsonb_agg(public._silme_makbuzu_json(x.rec) || jsonb_build_object('gecerli_bitis', (x.rec).islem_zamani + ar,
           'asim_gun', greatest(0, floor(extract(epoch from (now() - ((x.rec).islem_zamani + ar))) / 86400)::int)) order by x.sn), '[]'::jsonb)
    into v_satirlar
    from (select m as rec, row_number() over (order by m.islem_zamani asc) as sn from public.silme_makbuzlari m
           where m.islem_zamani + ar < now() order by m.islem_zamani asc limit v_lim offset v_ofs) x;
  return jsonb_build_object('toplam', v_toplam, 'satirlar', v_satirlar, 'sunucu_utc', now());
end $$;
revoke all on function public.silme_makbuzlari_suresi_dolan(integer, integer) from public, anon;
grant execute on function public.silme_makbuzlari_suresi_dolan(integer, integer) to authenticated;

-- ---------------------------------------------------------------- Zamanlama (pg_cron varsa): Veri Sorgu Makbuzlarında otomatik silme AÇIKSA her gece 03:17 UTC
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    begin
      perform cron.unschedule('hesap-sorgu-temizle');
    exception when others then null;
    end;
    perform cron.schedule('hesap-sorgu-temizle', '17 3 * * *', 'select public._hesap_sorgu_temizle()');
  end if;
exception when others then
  raise notice 'pg_cron zamanlaması kurulamadı (önemli değil; makbuz yazılırken ve panel açılırken de temizlenir): %', sqlerrm;
end $$;

-- HIZLI KONTROL (owner ile giriş yapmış SQL oturumunda değil, panelden): select public.hesap_sorgu_ayarlari_oku();  select public.silme_makbuzu_saklama_oku();
