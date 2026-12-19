-- ============================================================================
-- 0161 — Alan bazlı Bot Kalkanı · KVKK uyumlu Turnstile geçmişi · Merkezi Worker listesi · Hareketsizlik ayarı + risk olayları
-- ----------------------------------------------------------------------------
-- Gereksinim: 0088, 0143, 0157, 0159, 0160. Geçici (TEMP) tablo YOK; her adım tekrar çalıştırılabilir (idempotent).
-- Çalıştırma sırası (SQL Editor): 0157 → 0159 → 0160 → 0161.
--
-- A) Merkezi Worker envanterindeki (assets/js/core/worker-envanteri.js) tüm Worker'lar `worker_anahtarlari` listesine eklenir
--    (turnstile-dogrulama-worker, havastil-worker, medya-indirici-worker, belge-donusturucu-worker, transkript-worker).
--    Var olan satırların açık/kapalı durumu ve günlük sınırı DEĞİŞTİRİLMEZ (on conflict do nothing).
-- B) Bot Kalkanı alan bazlı: turnstile_ayarlari.kalkan_hedef_alan = 'tumu' | 'sadece_github' | 'sadece_pages'.
--    Seçili olmayan alanda kalkan hiç tetiklenmez (istemci karar verir → Worker kotası harcanmaz).
-- C) KVKK: ham IP SAKLANMAZ. Maskeli IP (192.168.1.***) + tuzlanmış SHA-256 (ip_hash) saklanır; tuz yalnızca veritabanındadır.
--    Saklama süresi 30 / 90 / 180 gün (varsayılan 90) — süresi dolan satırlar otomatik silinir.
-- D) Hareketsizlik zaman aşımı (kullanıcı başına 7/14/30 gün ya da kapalı) + oturum risk olayları günlüğü.
-- ============================================================================

-- ─── A) Worker anahtarları: envanterdeki eksik Worker'lar ──────────────────────────────────────────────────────────────
insert into public.worker_anahtarlari (ad, etiket, tur, korumali) values
  ('turnstile-dogrulama-worker', 'Turnstile doğrulama (Bot Kalkanı / giriş)', 'worker', false),
  ('havastil-worker',            'HavaStil',                                   'worker', false),
  ('medya-indirici-worker',      'Medya indirici',                             'worker', false),
  ('belge-donusturucu-worker',   'Belge dönüştürücü',                          'worker', false),
  ('transkript-worker',          'Medya transkript',                           'worker', false)
on conflict (ad) do nothing;

-- ─── B) Bot Kalkanı hedef alan + KVKK saklama süresi ───────────────────────────────────────────────────────────────────
alter table public.turnstile_ayarlari add column if not exists kalkan_hedef_alan text not null default 'tumu';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'turnstile_ayarlari_kalkan_hedef_alan_chk') then
    alter table public.turnstile_ayarlari add constraint turnstile_ayarlari_kalkan_hedef_alan_chk
      check (kalkan_hedef_alan in ('tumu', 'sadece_github', 'sadece_pages'));
  end if;
end $$;
alter table public.turnstile_ayarlari add column if not exists kvkk_saklama_gun integer not null default 90;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'turnstile_ayarlari_kvkk_saklama_gun_chk') then
    alter table public.turnstile_ayarlari add constraint turnstile_ayarlari_kvkk_saklama_gun_chk
      check (kvkk_saklama_gun in (30, 90, 180));
  end if;
end $$;

-- Herkese açık durum: kalkan_hedef_alan eklendi (istemci hostname'e bakıp kalkanı tetikleyip tetiklemeyeceğine karar verir)
create or replace function public.turnstile_durum_getir()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a public.turnstile_ayarlari; t timestamptz := now(); e boolean;
begin
  select * into a from public.turnstile_ayarlari where id;
  if not found then
    return jsonb_build_object('etkin', true, 'moduller', jsonb_build_object('giris', true, 'kayit', true, 'sifre_sifirlama', true, 'dogrulama', true, 'diger', true),
      'kalkan', false, 'kalkan_modu', 'akilli', 'kalkan_surum', 1, 'kalkan_hedef_alan', 'tumu', 'hata_modu', 'acik', 'dogrulama_dk', 720, 'gecerlilik_sn', 60, 'sunucu_utc', t);
  end if;
  e := public.turnstile_etkin_mi(a, t);
  return jsonb_build_object(
    'etkin', e,
    'moduller', jsonb_build_object('giris', e and a.mod_giris, 'kayit', e and a.mod_kayit, 'sifre_sifirlama', e and a.mod_sifre_sifirlama,
                                   'dogrulama', e and a.mod_dogrulama, 'diger', e and a.mod_diger),
    'kalkan', a.kalkan_acik,
    'kalkan_modu', a.kalkan_modu,
    'kalkan_surum', a.kalkan_surum,
    'kalkan_hedef_alan', a.kalkan_hedef_alan,
    'hata_modu', a.hata_modu,
    'dogrulama_dk', a.dogrulama_dk,
    'gecerlilik_sn', public.turnstile_sonraki_degisim_sn(a, t),
    'sunucu_utc', t);
end $$;
revoke all on function public.turnstile_durum_getir() from public;
grant execute on function public.turnstile_durum_getir() to anon, authenticated, service_role;

create or replace function public.turnstile_ayar_kaydet(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.turnstile_ayarlari; o public.turnstile_ayarlari;
begin
  if auth.uid() is null or not (public.is_owner() or public.is_admin()) then
    raise exception 'Bu işlem için yetkin yok.' using errcode = '42501';
  end if;
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'Geçersiz istek.'; end if;
  select * into a from public.turnstile_ayarlari where id for update;
  o := a;

  if p ? 'acik' then a.acik := (p->>'acik')::boolean; end if;
  if p ? 'mod_giris' then a.mod_giris := (p->>'mod_giris')::boolean; end if;
  if p ? 'mod_kayit' then a.mod_kayit := (p->>'mod_kayit')::boolean; end if;
  if p ? 'mod_sifre_sifirlama' then a.mod_sifre_sifirlama := (p->>'mod_sifre_sifirlama')::boolean; end if;
  if p ? 'mod_dogrulama' then a.mod_dogrulama := (p->>'mod_dogrulama')::boolean; end if;
  if p ? 'mod_diger' then a.mod_diger := (p->>'mod_diger')::boolean; end if;
  if p ? 'plan_tur' then a.plan_tur := p->>'plan_tur'; end if;
  if p ? 'plan_etki' then a.plan_etki := p->>'plan_etki'; end if;
  if p ? 'plan_baslangic' then a.plan_baslangic := nullif(p->>'plan_baslangic', '')::timestamptz; end if;
  if p ? 'plan_bitis' then a.plan_bitis := nullif(p->>'plan_bitis', '')::timestamptz; end if;
  if p ? 'gunluk_baslangic' then a.gunluk_baslangic := nullif(p->>'gunluk_baslangic', '')::time; end if;
  if p ? 'gunluk_bitis' then a.gunluk_bitis := nullif(p->>'gunluk_bitis', '')::time; end if;
  if p ? 'hata_modu' then a.hata_modu := p->>'hata_modu'; end if;
  if p ? 'dogrulama_dk' then a.dogrulama_dk := (p->>'dogrulama_dk')::integer; end if;
  if p ? 'kalkan_acik' then a.kalkan_acik := (p->>'kalkan_acik')::boolean; end if;
  if p ? 'kalkan_modu' then a.kalkan_modu := p->>'kalkan_modu'; end if;
  if p ? 'kalkan_hedef_alan' then a.kalkan_hedef_alan := p->>'kalkan_hedef_alan'; end if;
  if p ? 'kvkk_saklama_gun' then a.kvkk_saklama_gun := (p->>'kvkk_saklama_gun')::integer; end if;

  if a.plan_tur not in ('surekli', 'aralik', 'gunluk') then raise exception 'Geçersiz zamanlama türü.'; end if;
  if a.plan_etki not in ('aktif', 'pasif') then raise exception 'Geçersiz zamanlama etkisi.'; end if;
  if a.hata_modu not in ('acik', 'kapali') then raise exception 'Geçersiz hata modu.'; end if;
  if a.kalkan_modu not in ('akilli', 'sert') then raise exception 'Geçersiz Bot Kalkanı modu.'; end if;
  if a.kalkan_hedef_alan not in ('tumu', 'sadece_github', 'sadece_pages') then raise exception 'Geçersiz Bot Kalkanı hedef alanı.'; end if;
  if a.kvkk_saklama_gun not in (30, 90, 180) then raise exception 'KVKK saklama süresi 30, 90 ya da 180 gün olmalı.'; end if;
  if a.dogrulama_dk < 1 or a.dogrulama_dk > 1440 then raise exception 'Doğrulama süresi 1–1440 dakika olmalı.'; end if;
  if a.plan_tur = 'aralik' and a.plan_baslangic is not null and a.plan_bitis is not null and a.plan_bitis <= a.plan_baslangic then
    raise exception 'Bitiş, başlangıçtan sonra olmalı.';
  end if;
  if a.plan_tur = 'gunluk' and (a.gunluk_baslangic is null or a.gunluk_bitis is null or a.gunluk_baslangic = a.gunluk_bitis) then
    raise exception 'Günlük plan için farklı bir başlangıç ve bitiş saati (UTC) gir.';
  end if;
  -- Kalkanın davranışını değiştiren ayarlar değiştiyse eski "doğrulandı" kayıtları geçersiz olur (herkes yeniden doğrular)
  if a.kalkan_acik is distinct from o.kalkan_acik or a.kalkan_modu is distinct from o.kalkan_modu
     or a.dogrulama_dk is distinct from o.dogrulama_dk or a.kalkan_hedef_alan is distinct from o.kalkan_hedef_alan then
    a.kalkan_surum := o.kalkan_surum + 1;
  end if;

  update public.turnstile_ayarlari set
    acik = a.acik, mod_giris = a.mod_giris, mod_kayit = a.mod_kayit, mod_sifre_sifirlama = a.mod_sifre_sifirlama,
    mod_dogrulama = a.mod_dogrulama, mod_diger = a.mod_diger, plan_tur = a.plan_tur, plan_etki = a.plan_etki,
    plan_baslangic = a.plan_baslangic, plan_bitis = a.plan_bitis, gunluk_baslangic = a.gunluk_baslangic, gunluk_bitis = a.gunluk_bitis,
    hata_modu = a.hata_modu, dogrulama_dk = a.dogrulama_dk, kalkan_acik = a.kalkan_acik, kalkan_modu = a.kalkan_modu,
    kalkan_hedef_alan = a.kalkan_hedef_alan, kvkk_saklama_gun = a.kvkk_saklama_gun,
    kalkan_surum = a.kalkan_surum, guncelleyen = auth.uid(), guncelleme = now()
  where id;
  return public.turnstile_ayar_getir();
end $$;
revoke all on function public.turnstile_ayar_kaydet(jsonb) from public, anon;
grant execute on function public.turnstile_ayar_kaydet(jsonb) to authenticated;

-- ─── C) KVKK: tuz tablosu + geçmiş ayrıntı sütunları ────────────────────────────────────────────────────────────────────
-- Tuz yalnızca veritabanındadır (hiçbir RPC döndürmez); tabloya doğrudan erişim kapalı.
create table if not exists public.kvkk_ayar (
  id boolean primary key default true check (id),
  ip_hash_salt text not null default md5(gen_random_uuid()::text || clock_timestamp()::text || random()::text),
  salt_degisim timestamptz not null default now()
);
insert into public.kvkk_ayar (id) values (true) on conflict (id) do nothing;
alter table public.kvkk_ayar enable row level security;
revoke all on public.kvkk_ayar from anon, authenticated;

alter table public.turnstile_olay_gecmisi add column if not exists kullanici_id uuid;
alter table public.turnstile_olay_gecmisi add column if not exists anonim boolean not null default true;
alter table public.turnstile_olay_gecmisi add column if not exists ip_maske text;
alter table public.turnstile_olay_gecmisi add column if not exists ip_hash text;
alter table public.turnstile_olay_gecmisi add column if not exists ulke text;
alter table public.turnstile_olay_gecmisi add column if not exists sehir text;
alter table public.turnstile_olay_gecmisi add column if not exists bolge text;
alter table public.turnstile_olay_gecmisi add column if not exists isp text;
alter table public.turnstile_olay_gecmisi add column if not exists asn text;
alter table public.turnstile_olay_gecmisi add column if not exists action text;
alter table public.turnstile_olay_gecmisi add column if not exists challenge_ts timestamptz;
alter table public.turnstile_olay_gecmisi add column if not exists cf_ray text;
alter table public.turnstile_olay_gecmisi add column if not exists tarayici text;
alter table public.turnstile_olay_gecmisi add column if not exists os text;

-- IP maskeleme: IPv4 → 192.168.1.*** ; IPv6 → ilk üç öbek + ::***. Ham IP bu fonksiyonun dışına ÇIKMAZ.
create or replace function public.kvkk_ip_maskele(p_ip text)
returns text language plpgsql immutable as $$
begin
  if p_ip is null or btrim(p_ip) = '' then return null; end if;
  if position(':' in p_ip) > 0 then
    return split_part(p_ip, ':', 1) || ':' || split_part(p_ip, ':', 2) || ':' || split_part(p_ip, ':', 3) || '::***';
  end if;
  return split_part(p_ip, '.', 1) || '.' || split_part(p_ip, '.', 2) || '.' || split_part(p_ip, '.', 3) || '.***';
end $$;
revoke all on function public.kvkk_ip_maskele(text) from public, anon, authenticated;

-- Tuzlanmış SHA-256 (aynı IP → aynı hash: tekrar/saldırı tespiti; IP geri çıkarılamaz). Tuzu döndürmez.
create or replace function public.kvkk_ip_hash(p_ip text)
returns text language plpgsql stable security definer set search_path = public as $$
declare s text;
begin
  if p_ip is null or btrim(p_ip) = '' then return null; end if;
  select ip_hash_salt into s from public.kvkk_ayar where id;
  return encode(sha256(convert_to(coalesce(s, '') || ':' || p_ip, 'UTF8')), 'hex');
end $$;
revoke all on function public.kvkk_ip_hash(text) from public, anon, authenticated;

-- Basit tarayıcı / işletim sistemi ayrıştırma (kullanıcı-ajanı ham halde SAKLANMAZ)
create or replace function public.kvkk_ua_ozet(p_ua text, out tarayici text, out os text)
language plpgsql immutable as $$
declare u text := lower(coalesce(p_ua, ''));
begin
  tarayici := case when u = '' then null when u like '%edg/%' or u like '%edga/%' or u like '%edgios/%' then 'Edge' when u like '%opr/%' or u like '%opera%' then 'Opera'
                   when u like '%firefox/%' or u like '%fxios/%' then 'Firefox' when u like '%chrome/%' or u like '%crios/%' then 'Chrome'
                   when u like '%safari/%' then 'Safari' else 'Diğer' end;
  os := case when u = '' then null when u like '%windows%' then 'Windows' when u like '%android%' then 'Android' when u like '%iphone%' or u like '%ipad%' or u like '%ios%' then 'iOS'
              when u like '%mac os%' or u like '%macintosh%' then 'macOS' when u like '%cros%' then 'ChromeOS' when u like '%linux%' then 'Linux' else 'Diğer' end;
end $$;
revoke all on function public.kvkk_ua_ozet(text) from public, anon, authenticated;

-- Süresi dolan geçmiş satırlarını sil (turnstile_ayarlari.kvkk_saklama_gun). WHERE'li (pg_safeupdate uyumlu).
create or replace function public.turnstile_kvkk_temizle()
returns integer language plpgsql security definer set search_path = public as $$
declare g integer; n integer;
begin
  select kvkk_saklama_gun into g from public.turnstile_ayarlari where id;
  g := coalesce(g, 90);
  delete from public.turnstile_olay_gecmisi where zaman < now() - make_interval(days => g);
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.turnstile_kvkk_temizle() from public, anon, authenticated;

-- Olay kaydı (genişletilmiş): önceki 4 parametreli imza kaldırılır; istemci eski gibi çağırırsa varsayılanlarla çalışır.
-- p_ayrinti (jsonb, isteğe bağlı): { action, challenge_ts, isp, asn } — hepsi kısaltılır/doğrulanır; serbest metin kabul edilmez.
drop function if exists public.turnstile_olay_kaydet(text, text, text, text);
create or replace function public.turnstile_olay_kaydet(p_tur text, p_sonuc text, p_neden text default null, p_site text default null, p_ayrinti jsonb default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  h jsonb; src text; v_site text; v_neden text;
  v_ip text; v_ulke text; v_sehir text; v_bolge text; v_ray text; v_ua text; v_tarayici text; v_os text;
  v_action text; v_cts timestamptz; v_isp text; v_asn text; v_uid uuid := auth.uid();
  izinli_nedenler text[] := array['worker_url_yok','dogrulanamadi','sure_doldu','ulasilamadi','host','yapilandirma','cok_istek',
                                  'betik_yuklenemedi','kutu_hatasi','supabase_reddetti','token_yok','diger'];
begin
  if p_tur not in ('kalkan', 'giris', 'kayit', 'sifre_sifirlama', 'dogrulama', 'diger') then return; end if;
  if p_sonuc not in ('gecti', 'engellendi', 'hata') then return; end if;
  v_neden := case when p_neden is null then null when p_neden = any (izinli_nedenler) then p_neden else 'diger' end;
  begin h := nullif(current_setting('request.headers', true), '')::jsonb; exception when others then h := null; end;
  src := lower(coalesce(h->>'origin', h->>'referer', ''));
  v_site := case when src like '%pages.dev%' then 'pages.dev' when src like '%github.io%' then 'github.io' when src like '%localhost%' then 'yerel' else null end;
  if v_site is null and p_site in ('github.io', 'pages.dev', 'yerel') then v_site := p_site; end if;

  -- Konum / ağ: yalnızca Cloudflare başlıklarından (Worker kotası harcanmaz). Ham IP BURADA işlenir, ASLA saklanmaz.
  begin v_ip := host(nullif(btrim(split_part(coalesce(h->>'x-forwarded-for', h->>'x-real-ip', ''), ',', 1)), '')::inet); exception when others then v_ip := null; end;
  v_ulke := nullif(upper(btrim(coalesce(h->>'cf-ipcountry', ''))), '');
  if v_ulke is not null and v_ulke !~ '^[A-Z]{2}$' then v_ulke := null; end if;
  if v_ulke in ('XX', 'T1') then v_ulke := null; end if;
  v_sehir := nullif(left(btrim(coalesce(h->>'cf-ipcity', '')), 80), '');
  v_bolge := nullif(left(btrim(coalesce(h->>'cf-region', h->>'cf-region-code', '')), 80), '');
  v_ray := nullif(left(btrim(coalesce(h->>'cf-ray', '')), 40), '');
  if v_ray is not null and v_ray !~ '^[A-Za-z0-9-]+$' then v_ray := null; end if;
  v_ua := coalesce(h->>'user-agent', '');
  select u.tarayici, u.os into v_tarayici, v_os from public.kvkk_ua_ozet(v_ua) u;

  if p_ayrinti is not null and jsonb_typeof(p_ayrinti) = 'object' then
    v_action := nullif(left(regexp_replace(coalesce(p_ayrinti->>'action', ''), '[^A-Za-z0-9_-]', '', 'g'), 32), '');
    begin v_cts := nullif(p_ayrinti->>'challenge_ts', '')::timestamptz; exception when others then v_cts := null; end;
    v_isp := nullif(left(regexp_replace(coalesce(p_ayrinti->>'isp', ''), '[^[:alnum:] ._,&()-]', '', 'g'), 80), '');
    v_asn := nullif(left(regexp_replace(coalesce(p_ayrinti->>'asn', ''), '[^0-9A-Za-z]', '', 'g'), 12), '');
  end if;

  insert into public.turnstile_istatistik (gun, tur, sonuc, adet)
  values ((now() at time zone 'UTC')::date, p_tur, p_sonuc, 1)
  on conflict (gun, tur, sonuc) do update set adet = public.turnstile_istatistik.adet + 1;
  update public.turnstile_ayarlari set son_olay_zamani = now(), son_olay_turu = p_tur || ':' || p_sonuc where id;
  insert into public.turnstile_olay_gecmisi (tur, sonuc, neden, site, kullanici_id, anonim, ip_maske, ip_hash, ulke, sehir, bolge, isp, asn, action, challenge_ts, cf_ray, tarayici, os)
  values (p_tur, p_sonuc, v_neden, v_site, v_uid, v_uid is null, public.kvkk_ip_maskele(v_ip), public.kvkk_ip_hash(v_ip), v_ulke, v_sehir, v_bolge, v_isp, v_asn, v_action, v_cts, v_ray, v_tarayici, v_os);
  delete from public.turnstile_olay_gecmisi
   where id in (select id from public.turnstile_olay_gecmisi order by zaman desc, id offset 1000);
  perform public.turnstile_kvkk_temizle();
end $$;
revoke all on function public.turnstile_olay_kaydet(text, text, text, text, jsonb) from public;
grant execute on function public.turnstile_olay_kaydet(text, text, text, text, jsonb) to anon, authenticated;

-- Liste (owner + admin): tüm KVKK ayrıntıları. Ham IP ve tuz YOK. Kullanıcı adı yalnızca kimlik kısaltması olarak döner.
drop function if exists public.turnstile_gecmis_listele(integer);
create or replace function public.turnstile_gecmis_listele(p_limit integer default 500)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or not (public.is_owner() or public.is_admin()) then
    raise exception 'Bu işlem için yetkin yok.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'toplam', (select count(*) from public.turnstile_olay_gecmisi),
    'saklama_gun', (select kvkk_saklama_gun from public.turnstile_ayarlari where id),
    'satirlar', coalesce((select jsonb_agg(jsonb_build_object(
                    'id', x.id, 'zaman', x.zaman, 'tur', x.tur, 'sonuc', x.sonuc, 'neden', x.neden, 'site', x.site,
                    'anonim', x.anonim, 'kullanici', case when x.kullanici_id is null then null else left(x.kullanici_id::text, 8) end,
                    'kullanici_ad', (select coalesce(nullif(btrim(p.full_name), ''), p.email) from public.profiles p where p.id = x.kullanici_id),
                    'ip_maske', x.ip_maske, 'ip_hash', x.ip_hash, 'ulke', x.ulke, 'sehir', x.sehir, 'bolge', x.bolge,
                    'isp', x.isp, 'asn', x.asn, 'action', x.action, 'challenge_ts', x.challenge_ts, 'cf_ray', x.cf_ray,
                    'tarayici', x.tarayici, 'os', x.os)
                  order by x.zaman desc, x.id)
                  from (select * from public.turnstile_olay_gecmisi order by zaman desc, id
                         limit greatest(1, least(coalesce(p_limit, 500), 1000))) x), '[]'::jsonb));
end $$;
revoke all on function public.turnstile_gecmis_listele(integer) from public, anon;
grant execute on function public.turnstile_gecmis_listele(integer) to authenticated;

-- Tuzu yenile (YALNIZCA Site Sahibi): eski hash'ler artık yeni hash'lerle eşleşmez (tam anonimleştirme). WHERE'li güncelleme.
create or replace function public.kvkk_tuz_yenile()
returns timestamptz language plpgsql security definer set search_path = public as $$
declare t timestamptz := now();
begin
  if auth.uid() is null or not public.is_owner() then
    raise exception 'Tuzu yalnızca Site Sahibi yenileyebilir.' using errcode = '42501';
  end if;
  update public.kvkk_ayar set ip_hash_salt = md5(gen_random_uuid()::text || clock_timestamp()::text || random()::text), salt_degisim = t where id;
  return t;
end $$;
revoke all on function public.kvkk_tuz_yenile() from public, anon;
grant execute on function public.kvkk_tuz_yenile() to authenticated;

-- ─── D) Hareketsizlik zaman aşımı (kullanıcı başına) + oturum risk olayları ─────────────────────────────────────────────
-- hareketsizlik_gun: 0 = kapalı; 7 / 14 / 30. Her CİHAZ kendi son etkinliğini yerelde tutar; bu değer yalnızca eşiği belirler.
create table if not exists public.kullanici_guvenlik_ayar (
  user_id uuid primary key,
  hareketsizlik_gun integer not null default 14 check (hareketsizlik_gun in (0, 7, 14, 30)),
  guncelleme timestamptz not null default now()
);
alter table public.kullanici_guvenlik_ayar enable row level security;
revoke all on public.kullanici_guvenlik_ayar from anon, authenticated;

create or replace function public.guvenlik_ayar_getir()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare g integer;
begin
  if auth.uid() is null then raise exception 'Bu işlem için giriş yapmış olman gerekiyor.' using errcode = '42501'; end if;
  select hareketsizlik_gun into g from public.kullanici_guvenlik_ayar where user_id = auth.uid();
  return jsonb_build_object('hareketsizlik_gun', coalesce(g, 14));
end $$;
revoke all on function public.guvenlik_ayar_getir() from public, anon;
grant execute on function public.guvenlik_ayar_getir() to authenticated;

create or replace function public.guvenlik_ayar_kaydet(p_hareketsizlik_gun integer)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Bu işlem için giriş yapmış olman gerekiyor.' using errcode = '42501'; end if;
  if p_hareketsizlik_gun not in (0, 7, 14, 30) then raise exception 'Hareketsizlik süresi 7, 14, 30 gün ya da kapalı (0) olmalı.'; end if;
  insert into public.kullanici_guvenlik_ayar (user_id, hareketsizlik_gun) values (auth.uid(), p_hareketsizlik_gun)
  on conflict (user_id) do update set hareketsizlik_gun = excluded.hareketsizlik_gun, guncelleme = now();
  return jsonb_build_object('hareketsizlik_gun', p_hareketsizlik_gun);
end $$;
revoke all on function public.guvenlik_ayar_kaydet(integer) from public, anon;
grant execute on function public.guvenlik_ayar_kaydet(integer) to authenticated;

-- Risk olayları: istemci "bu cihazda oturum güvenlik gerekçesiyle kapatıldı" bilgisini bir sonraki girişte iletir (kullanıcının kendi günlüğü).
create table if not exists public.oturum_risk_olaylari (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  zaman timestamptz not null default now(),
  tur text not null check (tur in ('hareketsizlik', 'imza_kaymasi', 'token_gecersiz', 'uzaktan_sonlandirma', 'yetkisiz_patlama')),
  cihaz_id text
);
create index if not exists oturum_risk_olaylari_user_idx on public.oturum_risk_olaylari (user_id, zaman desc);
alter table public.oturum_risk_olaylari enable row level security;
revoke all on public.oturum_risk_olaylari from anon, authenticated;

create or replace function public.oturum_risk_kaydet(p_tur text, p_cihaz text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return; end if;
  if p_tur not in ('hareketsizlik', 'imza_kaymasi', 'token_gecersiz', 'uzaktan_sonlandirma', 'yetkisiz_patlama') then return; end if;
  insert into public.oturum_risk_olaylari (user_id, tur, cihaz_id)
  values (auth.uid(), p_tur, case when p_cihaz ~ '^[A-Za-z0-9_-]{8,64}$' then p_cihaz else null end);
  delete from public.oturum_risk_olaylari where user_id = auth.uid() and zaman < now() - interval '180 days';
end $$;
revoke all on function public.oturum_risk_kaydet(text, text) from public, anon;
grant execute on function public.oturum_risk_kaydet(text, text) to authenticated;

create or replace function public.oturum_risk_listele(p_limit integer default 50)
returns table (zaman timestamptz, tur text, cihaz_id text)
language sql stable security definer set search_path = public as $$
  select r.zaman, r.tur, r.cihaz_id from public.oturum_risk_olaylari r
   where r.user_id = auth.uid() order by r.zaman desc limit greatest(1, least(coalesce(p_limit, 50), 200));
$$;
revoke all on function public.oturum_risk_listele(integer) from public, anon;
grant execute on function public.oturum_risk_listele(integer) to authenticated;
