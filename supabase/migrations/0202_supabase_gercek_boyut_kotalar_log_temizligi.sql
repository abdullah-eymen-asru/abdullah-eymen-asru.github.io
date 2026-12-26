-- =====================================================================================================
-- 0202 · Supabase kotaları: Dashboard ile aynı veritabanı boyutu, eksik kota kalemleri, kayıt (log) temizliği
-- Gereksinim: 0084, 0195, 0198. Tekrar çalıştırmak güvenlidir.
--
-- 1) Veritabanı boyutu: Supabase Dashboard, kümedeki TÜM veritabanlarının toplamını gösterir
--    (select sum(pg_database_size(datname)) from pg_database). Site yalnızca current_database() ölçüyordu.
--    Artık tek işlev var: supabase_db_bayt(). Eski ölçümü kullanan bütün işlevler otomatik ona bağlanır.
-- 2) Kota kalemleri ve fatura dönemi.
-- 3) Veritabanındaki kayıt tabloları için klasörlü listeleme ve silme (yalnızca Site Sahibi).
--    NOT: Supabase'in platform logları (Dashboard › Logs) buradan ya da herhangi bir API'den SİLİNEMEZ;
--    saklama süresi dolunca kendiliğinden silinir ve silmek Log Ingestion kotasını geri vermez.
-- =====================================================================================================

-- ---------- 1) Gerçek veritabanı boyutu ----------
create or replace function public.supabase_db_bayt()
returns bigint language plpgsql stable security definer set search_path = public as $$
declare toplam bigint := 0; r record;
begin
  for r in select datname from pg_database loop
    begin
      toplam := toplam + pg_database_size(r.datname);
    exception when insufficient_privilege then null;   -- bağlanma izni olmayan sistem veritabanı
    end;
  end loop;
  return toplam;
end $$;
revoke all on function public.supabase_db_bayt() from public, anon, authenticated;

-- Eski ifadeyi kullanan (public şemasındaki) her işlev yeniden tanımlanır: depolama kartı, sistem yedeği, kotalar.
do $d$
declare r record; tanim text;
begin
  for r in select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.prokind = 'f' and p.prosecdef
              and p.prosrc ~* 'pg_database_size\s*\(\s*current_database\s*\(\s*\)\s*\)' loop
    tanim := regexp_replace(pg_get_functiondef(r.oid), 'pg_database_size\s*\(\s*current_database\s*\(\s*\)\s*\)', 'public.supabase_db_bayt()', 'gi');
    execute tanim;
  end loop;
end $d$;

-- ---------- 2) Kota kalemleri ve fatura dönemi ----------
alter table public.sistem_kota_limitleri drop constraint if exists sistem_kota_limitleri_anahtar_check;
alter table public.sistem_kota_limitleri add constraint sistem_kota_limitleri_anahtar_check check (anahtar in
  ('plan_adi','db_bayt','depo_bayt','mau','egress_bayt','edge_cagri','realtime_mesaj','realtime_es_zamanli',
   'cached_egress_bayt','log_alim_bayt','log_sorgu_bayt','ucuncu_taraf_mau','fatura_gunu'));
alter table public.sistem_kota_notlari drop constraint if exists sistem_kota_notlari_anahtar_check;
alter table public.sistem_kota_notlari add constraint sistem_kota_notlari_anahtar_check check (anahtar in
  ('egress_bayt','edge_cagri','realtime_mesaj','realtime_es_zamanli','cached_egress_bayt','log_alim_bayt','log_sorgu_bayt'));
-- Fatura döneminin başladığı gün (Dashboard › Usage sağ üstte görünür). Panelden değiştirilebilir.
insert into public.sistem_kota_limitleri (anahtar, deger) values ('fatura_gunu', 16) on conflict (anahtar) do nothing;

create or replace function public.sistem_kota_donem_basi()
returns timestamptz language sql stable security definer set search_path = public as $$
  with g as (select least(greatest(coalesce((select deger::int from public.sistem_kota_limitleri where anahtar = 'fatura_gunu'), 1), 1), 28) as gun),
       s as (select (now() at time zone 'UTC') as simdi)
  select (date_trunc('month', s.simdi - make_interval(days => g.gun - 1)) + make_interval(days => g.gun - 1)) at time zone 'UTC' from g, s;
$$;
revoke all on function public.sistem_kota_donem_basi() from public, anon, authenticated;

create or replace function public.sistem_kotalari()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  depo_boyut bigint := null; kullanici bigint := null; aylik bigint := null;
  baglanti int; tablolar jsonb; manuel jsonb; donem timestamptz;
begin
  if not public.sistem_kota_yetkili() then raise exception 'Yetkisiz işlem.' using errcode = '42501'; end if;
  donem := public.sistem_kota_donem_basi();
  begin select coalesce(sum((metadata->>'size')::bigint), 0) into depo_boyut from storage.objects; exception when others then depo_boyut := null; end;
  begin
    select count(*) into kullanici from auth.users;
    -- MAU: bu fatura döneminde giriş yapan VEYA oturumunu yenileyen farklı üyeler.
    select count(*) into aylik from (
      select id from auth.users where last_sign_in_at >= donem
      union select user_id from auth.sessions where updated_at >= donem) u;
  exception when others then null; end;
  select count(*) into baglanti from pg_stat_activity where datname = current_database();
  select coalesce(jsonb_agg(t order by (t->>'bayt')::bigint desc), '[]'::jsonb) into tablolar from (
    select jsonb_build_object('ad', n.nspname || '.' || c.relname, 'bayt', pg_total_relation_size(c.oid)) as t
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname in ('public', 'auth', 'storage', 'cron', 'net') and c.relkind = 'r'
     order by pg_total_relation_size(c.oid) desc limit 10) x;
  select coalesce(jsonb_object_agg(anahtar, jsonb_build_object('deger', deger, 'guncelleme', updated_at)), '{}'::jsonb) into manuel from public.sistem_kota_notlari;
  return jsonb_build_object('db_bayt', public.supabase_db_bayt(), 'site_db_bayt', pg_database_size(current_database()),
    'depo_bayt', depo_boyut, 'toplam_kullanici', kullanici, 'aylik_aktif_kullanici', aylik, 'donem_basi', donem,
    'baglanti', baglanti, 'maks_baglanti', current_setting('max_connections')::int,
    'tablolar', tablolar, 'manuel', manuel, 'zaman', now());
end $$;
revoke all on function public.sistem_kotalari() from public, anon;
grant execute on function public.sistem_kotalari() to authenticated;

-- ---------- 3) Kayıt temizliği ----------
alter table public.sistem_islem_loglari drop constraint if exists sistem_islem_loglari_tur_check;
alter table public.sistem_islem_loglari add constraint sistem_islem_loglari_tur_check
  check (tur in ('tablo_temizle', 'satir_sil', 'r2_temizle', 'geri_yukleme', 'silinen_uye_dosya_indirme', 'r2_kuyruk_isle', 'log_temizle'));

-- Silinebilir kaynakların SABİT listesi (dinamik SQL yalnızca buradan beslenir).
-- Rıza geçmişi (onay_gecmisi) ve silme makbuzları yasal kanıt olduğu için listede YOKTUR.
create or replace function public.sistem_log_kaynaklari()
returns table (sira int, kaynak text, tablo text, zaman_sutunu text, kimlik_sutunu text, kosul text)
language sql immutable set search_path = public as $$
  values
   ( 1, 'auth_denetim',   'auth.audit_log_entries',       'created_at', 'id', 'true'),
   ( 2, 'cron_gecmisi',   'cron.job_run_details',         'start_time', 'runid', 'status <> ''running'''),
   ( 3, 'http_yanitlari', 'net._http_response',           'created', 'id', 'true'),
   ( 4, 'icerik_denetim', 'public.denetim_kayitlari',     'olusturuldu', 'id', 'true'),
   ( 5, 'site_ayarlari',  'public.site_ayarlari_loglari', 'created_at', 'id', 'true'),
   ( 6, 'yonetici_denetim','public.admin_denetim_log',    'created_at', 'id', 'true'),
   ( 7, 'sistem_islem',   'public.sistem_islem_loglari',  'olusturma', 'id', 'not (durum = ''basladi'' and olusturma > now() - interval ''1 day'')'),
   ( 8, 'yedek_indirme',  'public.sistem_export_loglari', 'olusturma_tarihi', 'id', 'not (durum = ''basladi'' and olusturma_tarihi > now() - interval ''1 day'')'),
   ( 9, 'dosya_indirme',  'public.indirme_loglari',       'created_at', 'id', 'true'),
   (10, 'turnstile',      'public.turnstile_olay_gecmisi','zaman', 'id', 'true'),
   (11, 'oturum_risk',    'public.oturum_risk_olaylari',  'zaman', 'id', 'true'),
   (12, 'hesap_sorgu',    'public.hesap_var_mi_istekleri','zaman', 'id', 'zaman < now() - interval ''1 day''');
$$;
revoke all on function public.sistem_log_kaynaklari() from public, anon, authenticated;

create or replace function public.sistem_log_klasorleri()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare k record; sonuc jsonb := '[]'::jsonb; aylar jsonb; bayt bigint;
begin
  if not coalesce(public.is_owner(), false) then raise exception 'Yetkisiz işlem: yalnızca Site Sahibi.' using errcode = '42501'; end if;
  for k in select * from public.sistem_log_kaynaklari() order by sira loop
    begin
      if to_regclass(k.tablo) is null then continue; end if;
      bayt := pg_total_relation_size(to_regclass(k.tablo));
      execute format('select coalesce(jsonb_agg(jsonb_build_object(''ay'', ay, ''adet'', n) order by ay desc), ''[]''::jsonb)
                        from (select to_char(%I at time zone ''UTC'', ''YYYY-MM'') ay, count(*) n from %s where %s group by 1) q',
                     k.zaman_sutunu, to_regclass(k.tablo), k.kosul) into aylar;
      sonuc := sonuc || jsonb_build_object('kaynak', k.kaynak, 'tablo', k.tablo, 'bayt', bayt, 'aylar', aylar);
    exception when others then
      sonuc := sonuc || jsonb_build_object('kaynak', k.kaynak, 'tablo', k.tablo, 'bayt', 0, 'aylar', '[]'::jsonb, 'hata', sqlerrm);
    end;
  end loop;
  return sonuc;
end $$;
revoke all on function public.sistem_log_klasorleri() from public, anon;
grant execute on function public.sistem_log_klasorleri() to authenticated;

create or replace function public.sistem_log_listele(p_kaynak text, p_ay text, p_ofset int default 0)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare k record; sonuc jsonb;
begin
  if not coalesce(public.is_owner(), false) then raise exception 'Yetkisiz işlem: yalnızca Site Sahibi.' using errcode = '42501'; end if;
  select * into k from public.sistem_log_kaynaklari() x where x.kaynak = p_kaynak;
  if not found or to_regclass(k.tablo) is null then raise exception 'Geçersiz kayıt kaynağı.'; end if;
  execute format(
    'select coalesce(jsonb_agg(jsonb_build_object(''id'', q.kimlik, ''zaman'', q.z, ''detay'',
        case when length(q.d::text) > 4000 then jsonb_build_object(''kisaltildi'', left(q.d::text, 4000)) else q.d end) order by q.z desc, q.kimlik desc), ''[]''::jsonb)
       from (select t.%I::text kimlik, t.%I z, to_jsonb(t) d from %s t
              where (%s) and to_char(t.%I at time zone ''UTC'', ''YYYY-MM'') = $1
              order by t.%I desc, t.%I desc limit 50 offset $2) q',
    k.kimlik_sutunu, k.zaman_sutunu, to_regclass(k.tablo), k.kosul, k.zaman_sutunu, k.zaman_sutunu, k.kimlik_sutunu)
    into sonuc using p_ay, greatest(coalesce(p_ofset, 0), 0);
  return sonuc;
end $$;
revoke all on function public.sistem_log_listele(text, text, int) from public, anon;
grant execute on function public.sistem_log_listele(text, text, int) to authenticated;

-- p_secim: [{"kaynak": "...", "idler": ["..."]}] | [{"kaynak": "...", "ay": "2026-12"}] | [{"kaynak": "...", "tumu": true}]
-- Tek işlemde toplu silme: bir kaynakta hata olursa hiçbir şey silinmez.
create or replace function public.sistem_log_sil(p_secim jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s jsonb; k record; n bigint; toplam bigint := 0; ozet jsonb := '[]'::jsonb; idler text[]; ay text; tumu boolean;
begin
  if not coalesce(public.is_owner(), false) then raise exception 'Yetkisiz işlem: yalnızca Site Sahibi.' using errcode = '42501'; end if;
  if jsonb_typeof(p_secim) is distinct from 'array' or jsonb_array_length(p_secim) not between 1 and 200 then raise exception 'Geçersiz seçim.'; end if;
  for s in select * from jsonb_array_elements(p_secim) loop
    select * into k from public.sistem_log_kaynaklari() x where x.kaynak = s->>'kaynak';
    if not found or to_regclass(k.tablo) is null then raise exception 'Geçersiz kayıt kaynağı: %', s->>'kaynak'; end if;
    idler := null; ay := s->>'ay'; tumu := coalesce((s->>'tumu')::boolean, false);
    if jsonb_typeof(s->'idler') = 'array' then select array_agg(v) into idler from jsonb_array_elements_text(s->'idler') v; end if;
    if idler is null and ay is null and not tumu then raise exception 'Neyin silineceği belirtilmedi.'; end if;
    execute format('delete from %s t where (%s) and case when $1 is not null then t.%I::text = any($1)
                      when $2 is not null then to_char(t.%I at time zone ''UTC'', ''YYYY-MM'') = $2 else $3 end',
                   to_regclass(k.tablo), k.kosul, k.kimlik_sutunu, k.zaman_sutunu) using idler, ay, tumu;
    get diagnostics n = row_count;
    toplam := toplam + n;
    ozet := ozet || jsonb_build_object('kaynak', k.kaynak, 'ay', ay, 'secili', coalesce(array_length(idler, 1), 0), 'silinen', n);
  end loop;
  -- İz kalsın: kim, ne zaman, hangi klasörden kaç kayıt.
  insert into public.sistem_islem_loglari (user_id, eposta, tur, ayrinti, durum, bitis)
  values (auth.uid(), (select email from public.profiles where id = auth.uid()), 'log_temizle', jsonb_build_object('silinen', toplam, 'secim', ozet), 'tamamlandi', now());
  return jsonb_build_object('silinen', toplam, 'ozet', ozet);
end $$;
revoke all on function public.sistem_log_sil(jsonb) from public, anon;
grant execute on function public.sistem_log_sil(jsonb) to authenticated;

notify pgrst, 'reload schema';
