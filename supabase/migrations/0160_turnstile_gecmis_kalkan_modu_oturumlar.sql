-- ============================================================================
-- 0160 — Tur 6: Turnstile geçmişi (silme düzeltmesi + neden/site) · Bot Kalkanı iki kademeli mod · Açık Oturumlar ayrıntıları
-- ----------------------------------------------------------------------------
-- Gereksinim: 0157, 0159. Geçici (TEMP) tablo YOK; her adım tekrar çalıştırılabilir (idempotent).
--
-- A) "Geçmiş silinemedi" KÖK NEDENİ: Supabase, PostgREST (RPC) oturumlarında `pg_safeupdate` korumasını yükler; bu koruma
--    WHERE'siz DELETE/UPDATE'i "DELETE requires a WHERE clause" hatasıyla reddeder. 0159'daki turnstile_gecmis_temizle()
--    içinde `delete from ...;` (WHERE'siz) vardı. Burada `where true` ile açıkça yazılır (davranış aynı: tüm satırlar).
--    Ayrıca olay kaydına "neden" ve "site" (github.io / pages.dev) sütunları eklenir; liste RPC'si bunları döndürür.
-- B) Bot Kalkanı: kalkan_modu ('akilli' = bir kez doğrula, X süre hatırla · 'sert' = her sayfada yeniden doğrula) ve
--    kalkan_surum (mod/süre değişince eski "geçiş" kayıtlarını geçersiz kılar).
-- C) Açık Oturumlar: oturum_bilgileri (site, ülke/şehir, cihaz) + kullanıcıya özel oturum adı (tüm cihazlarda senkron).
--    Ülke/şehir, Supabase API isteğindeki Cloudflare başlıklarından (cf-ipcountry / cf-ipcity) okunur → Worker kotası harcanmaz.
-- ============================================================================

-- ─── A) Geçmiş tablosuna neden + site ───────────────────────────────────────────────────────────────────────────────────
alter table public.turnstile_olay_gecmisi add column if not exists neden text;
alter table public.turnstile_olay_gecmisi add column if not exists site text;

-- Eski 2 parametreli imza kaldırılır (yeni imzayla aynı adlı çağrıda "function is not unique" olmasın). İstemci eski gibi
-- {p_tur, p_sonuc} gönderirse yeni fonksiyonun varsayılanlarıyla çalışır.
drop function if exists public.turnstile_olay_kaydet(text, text);
create or replace function public.turnstile_olay_kaydet(p_tur text, p_sonuc text, p_neden text default null, p_site text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  h jsonb; src text; v_site text; v_neden text;
  izinli_nedenler text[] := array['worker_url_yok','dogrulanamadi','sure_doldu','ulasilamadi','host','yapilandirma','cok_istek',
                                  'betik_yuklenemedi','kutu_hatasi','supabase_reddetti','token_yok','diger'];
begin
  if p_tur not in ('kalkan', 'giris', 'kayit', 'sifre_sifirlama', 'dogrulama', 'diger') then return; end if;
  if p_sonuc not in ('gecti', 'engellendi', 'hata') then return; end if;
  -- Neden yalnızca kısa, bilinen kodlardan biri olabilir (anonim çağrıyla serbest metin yazılamaz)
  v_neden := case when p_neden is null then null when p_neden = any (izinli_nedenler) then p_neden else 'diger' end;
  -- Site: önce istek başlığından (Origin/Referer) türetilir; yoksa istemcinin bildirdiği (yalnızca bilinen) değer
  begin h := nullif(current_setting('request.headers', true), '')::jsonb; exception when others then h := null; end;
  src := lower(coalesce(h->>'origin', h->>'referer', ''));
  v_site := case when src like '%pages.dev%' then 'pages.dev' when src like '%github.io%' then 'github.io' when src like '%localhost%' then 'yerel' else null end;
  if v_site is null and p_site in ('github.io', 'pages.dev', 'yerel') then v_site := p_site; end if;

  insert into public.turnstile_istatistik (gun, tur, sonuc, adet)
  values ((now() at time zone 'UTC')::date, p_tur, p_sonuc, 1)
  on conflict (gun, tur, sonuc) do update set adet = public.turnstile_istatistik.adet + 1;
  update public.turnstile_ayarlari set son_olay_zamani = now(), son_olay_turu = p_tur || ':' || p_sonuc where id;
  insert into public.turnstile_olay_gecmisi (tur, sonuc, neden, site) values (p_tur, p_sonuc, v_neden, v_site);
  delete from public.turnstile_olay_gecmisi
   where id in (select id from public.turnstile_olay_gecmisi order by zaman desc, id offset 1000);
end $$;
revoke all on function public.turnstile_olay_kaydet(text, text, text, text) from public;
grant execute on function public.turnstile_olay_kaydet(text, text, text, text) to anon, authenticated;

-- Liste (owner + admin): neden + site de döner. İmza aynı kalır ama varsayılan/üst sınır değiştiği için önce kaldırılır.
drop function if exists public.turnstile_gecmis_listele(integer);
create or replace function public.turnstile_gecmis_listele(p_limit integer default 500)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or not (public.is_owner() or public.is_admin()) then
    raise exception 'Bu işlem için yetkin yok.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'toplam', (select count(*) from public.turnstile_olay_gecmisi),
    'satirlar', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'zaman', x.zaman, 'tur', x.tur, 'sonuc', x.sonuc, 'neden', x.neden, 'site', x.site)
                                          order by x.zaman desc, x.id)
                           from (select * from public.turnstile_olay_gecmisi order by zaman desc, id
                                  limit greatest(1, least(coalesce(p_limit, 500), 1000))) x), '[]'::jsonb));
end $$;
revoke all on function public.turnstile_gecmis_listele(integer) from public, anon;
grant execute on function public.turnstile_gecmis_listele(integer) to authenticated;

-- Seçilenleri sil (YALNIZCA Site Sahibi) — WHERE zaten vardı; hata iletisi netleştirildi
create or replace function public.turnstile_gecmis_sil(p_idler uuid[])
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if auth.uid() is null or not public.is_owner() then
    raise exception 'Geçmişi yalnızca Site Sahibi silebilir.' using errcode = '42501';
  end if;
  if p_idler is null or coalesce(array_length(p_idler, 1), 0) = 0 then return 0; end if;
  delete from public.turnstile_olay_gecmisi where id = any (p_idler);
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.turnstile_gecmis_sil(uuid[]) from public, anon;
grant execute on function public.turnstile_gecmis_sil(uuid[]) to authenticated;

-- Tüm geçmişi temizle (YALNIZCA Site Sahibi). KÖK NEDEN DÜZELTMESİ: WHERE'siz DELETE → `where true` (pg_safeupdate uyumlu)
create or replace function public.turnstile_gecmis_temizle()
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if auth.uid() is null or not public.is_owner() then
    raise exception 'Geçmişi yalnızca Site Sahibi silebilir.' using errcode = '42501';
  end if;
  delete from public.turnstile_olay_gecmisi where true;
  get diagnostics n = row_count;
  delete from public.turnstile_istatistik where true;
  update public.turnstile_ayarlari set son_olay_zamani = null, son_olay_turu = null where id;
  return n;
end $$;
revoke all on function public.turnstile_gecmis_temizle() from public, anon;
grant execute on function public.turnstile_gecmis_temizle() to authenticated;

-- ─── B) Bot Kalkanı modu ────────────────────────────────────────────────────────────────────────────────────────────────
alter table public.turnstile_ayarlari add column if not exists kalkan_modu text not null default 'akilli' check (kalkan_modu in ('akilli', 'sert'));
alter table public.turnstile_ayarlari add column if not exists kalkan_surum integer not null default 1;
-- Hatırlama süresi: yeni kurulumda 12 saat (dakika cinsinden). Mevcut satırın değeri değiştirilmez.
alter table public.turnstile_ayarlari alter column dogrulama_dk set default 720;

create or replace function public.turnstile_durum_getir()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a public.turnstile_ayarlari; t timestamptz := now(); e boolean;
begin
  select * into a from public.turnstile_ayarlari where id;
  if not found then
    return jsonb_build_object('etkin', true, 'moduller', jsonb_build_object('giris', true, 'kayit', true, 'sifre_sifirlama', true, 'dogrulama', true, 'diger', true),
      'kalkan', false, 'kalkan_modu', 'akilli', 'kalkan_surum', 1, 'hata_modu', 'acik', 'dogrulama_dk', 720, 'gecerlilik_sn', 60, 'sunucu_utc', t);
  end if;
  e := public.turnstile_etkin_mi(a, t);
  return jsonb_build_object(
    'etkin', e,
    'moduller', jsonb_build_object('giris', e and a.mod_giris, 'kayit', e and a.mod_kayit, 'sifre_sifirlama', e and a.mod_sifre_sifirlama,
                                   'dogrulama', e and a.mod_dogrulama, 'diger', e and a.mod_diger),
    'kalkan', a.kalkan_acik,
    'kalkan_modu', a.kalkan_modu,
    'kalkan_surum', a.kalkan_surum,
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

  if a.plan_tur not in ('surekli', 'aralik', 'gunluk') then raise exception 'Geçersiz zamanlama türü.'; end if;
  if a.plan_etki not in ('aktif', 'pasif') then raise exception 'Geçersiz zamanlama etkisi.'; end if;
  if a.hata_modu not in ('acik', 'kapali') then raise exception 'Geçersiz hata modu.'; end if;
  if a.kalkan_modu not in ('akilli', 'sert') then raise exception 'Geçersiz Bot Kalkanı modu.'; end if;
  if a.dogrulama_dk < 1 or a.dogrulama_dk > 1440 then raise exception 'Doğrulama süresi 1–1440 dakika olmalı.'; end if;
  if a.plan_tur = 'aralik' and a.plan_baslangic is not null and a.plan_bitis is not null and a.plan_bitis <= a.plan_baslangic then
    raise exception 'Bitiş, başlangıçtan sonra olmalı.';
  end if;
  if a.plan_tur = 'gunluk' and (a.gunluk_baslangic is null or a.gunluk_bitis is null or a.gunluk_baslangic = a.gunluk_bitis) then
    raise exception 'Günlük plan için farklı bir başlangıç ve bitiş saati (UTC) gir.';
  end if;
  -- Kalkanın davranışını değiştiren ayarlar değiştiyse eski "doğrulandı" kayıtları geçersiz olur (herkes yeniden doğrular)
  if a.kalkan_acik is distinct from o.kalkan_acik or a.kalkan_modu is distinct from o.kalkan_modu or a.dogrulama_dk is distinct from o.dogrulama_dk then
    a.kalkan_surum := o.kalkan_surum + 1;
  end if;

  update public.turnstile_ayarlari set
    acik = a.acik, mod_giris = a.mod_giris, mod_kayit = a.mod_kayit, mod_sifre_sifirlama = a.mod_sifre_sifirlama,
    mod_dogrulama = a.mod_dogrulama, mod_diger = a.mod_diger, plan_tur = a.plan_tur, plan_etki = a.plan_etki,
    plan_baslangic = a.plan_baslangic, plan_bitis = a.plan_bitis, gunluk_baslangic = a.gunluk_baslangic, gunluk_bitis = a.gunluk_bitis,
    hata_modu = a.hata_modu, dogrulama_dk = a.dogrulama_dk, kalkan_acik = a.kalkan_acik, kalkan_modu = a.kalkan_modu,
    kalkan_surum = a.kalkan_surum, guncelleyen = auth.uid(), guncelleme = now()
  where id;
  return public.turnstile_ayar_getir();
end $$;
revoke all on function public.turnstile_ayar_kaydet(jsonb) from public, anon;
grant execute on function public.turnstile_ayar_kaydet(jsonb) to authenticated;

-- ─── C) Açık Oturumlar: ayrıntı + özel ad ───────────────────────────────────────────────────────────────────────────────
create table if not exists public.oturum_bilgileri (
  session_id uuid primary key,
  user_id uuid not null,
  cihaz_id text,
  site text,
  ip text,
  ulke text,
  sehir text,
  user_agent text,
  ad text,
  ilk_gorulme timestamptz not null default now(),
  son_gorulme timestamptz not null default now()
);
create index if not exists oturum_bilgileri_user_idx on public.oturum_bilgileri (user_id, son_gorulme desc);
alter table public.oturum_bilgileri enable row level security;
revoke all on public.oturum_bilgileri from anon, authenticated;
-- (politika yok: tabloya doğrudan erişim kapalı; yalnızca aşağıdaki SECURITY DEFINER RPC'ler, hep auth.uid() ile sınırlı)

-- Oturum açılışında/panel girişinde bir kez çağrılır: site, IP, ülke/şehir (Cloudflare başlıkları) ve tarayıcı bilgisini kaydeder.
create or replace function public.oturum_kaydet(p_site text default null, p_cihaz text default null)
returns void language plpgsql security definer set search_path = public, auth as $$
declare
  v_uid uuid := auth.uid(); v_sid uuid; h jsonb; src text; v_site text; v_ip text; v_ulke text; v_sehir text; v_ua text; v_cihaz text; v_ad text;
begin
  if v_uid is null then return; end if;
  begin v_sid := nullif(auth.jwt()->>'session_id', '')::uuid; exception when others then v_sid := null; end;
  if v_sid is null or not exists (select 1 from auth.sessions s where s.id = v_sid and s.user_id = v_uid) then return; end if;

  begin h := nullif(current_setting('request.headers', true), '')::jsonb; exception when others then h := null; end;
  src := lower(coalesce(h->>'origin', h->>'referer', ''));
  v_site := case when src like '%pages.dev%' then 'pages.dev' when src like '%github.io%' then 'github.io' when src like '%localhost%' then 'yerel' else null end;
  if v_site is null and p_site is not null then
    v_site := case when lower(p_site) like '%pages.dev' then 'pages.dev' when lower(p_site) like '%github.io' then 'github.io' when lower(p_site) like 'localhost%' then 'yerel' else null end;
  end if;

  begin v_ip := host(nullif(btrim(split_part(coalesce(h->>'x-forwarded-for', h->>'x-real-ip', ''), ',', 1)), '')::inet); exception when others then v_ip := null; end;
  v_ulke := nullif(upper(btrim(coalesce(h->>'cf-ipcountry', ''))), '');
  if v_ulke is not null and v_ulke !~ '^[A-Z]{2}$' then v_ulke := null; end if;
  if v_ulke in ('XX', 'T1') then v_ulke := null; end if;
  v_sehir := nullif(left(btrim(coalesce(h->>'cf-ipcity', '')), 80), '');
  v_ua := nullif(left(btrim(coalesce(h->>'user-agent', '')), 400), '');
  v_cihaz := case when p_cihaz ~ '^[A-Za-z0-9_-]{8,64}$' then p_cihaz else null end;

  -- Aynı cihazda (aynı tarayıcı + alan adı) önceki oturuma verilmiş ad varsa yeni oturuma da devralınır
  if v_cihaz is not null then
    select b.ad into v_ad from public.oturum_bilgileri b
     where b.user_id = v_uid and b.cihaz_id = v_cihaz and b.ad is not null and b.session_id <> v_sid
     order by b.son_gorulme desc limit 1;
  end if;

  insert into public.oturum_bilgileri (session_id, user_id, cihaz_id, site, ip, ulke, sehir, user_agent, ad)
  values (v_sid, v_uid, v_cihaz, v_site, v_ip, v_ulke, v_sehir, v_ua, v_ad)
  on conflict (session_id) do update set
    cihaz_id = coalesce(excluded.cihaz_id, public.oturum_bilgileri.cihaz_id),
    site = coalesce(excluded.site, public.oturum_bilgileri.site),
    ip = coalesce(excluded.ip, public.oturum_bilgileri.ip),
    ulke = coalesce(excluded.ulke, public.oturum_bilgileri.ulke),
    sehir = coalesce(excluded.sehir, public.oturum_bilgileri.sehir),
    user_agent = coalesce(excluded.user_agent, public.oturum_bilgileri.user_agent),
    son_gorulme = now()
  where public.oturum_bilgileri.user_id = v_uid;

  -- Düzenli temizlik: artık var olmayan oturumların 90 günü aşan kayıtları (yalnızca bu kullanıcınınkiler)
  delete from public.oturum_bilgileri b
   where b.user_id = v_uid and b.son_gorulme < now() - interval '90 days'
     and not exists (select 1 from auth.sessions s where s.id = b.session_id);
end $$;
revoke all on function public.oturum_kaydet(text, text) from public, anon;
grant execute on function public.oturum_kaydet(text, text) to authenticated;

-- Ayrıntılı liste (yalnızca çağıranın kendi oturumları). Eski oturumlarimi_listele() DEĞİŞMEDİ (geri uyumluluk).
create or replace function public.oturumlarimi_detayli()
returns table (id uuid, olusturulma timestamptz, guncellenme timestamptz, user_agent text, ip text, site text, ulke text, sehir text, ad text)
language sql stable security definer set search_path = public, auth as $$
  select s.id, s.created_at, coalesce(b.son_gorulme, s.updated_at), coalesce(b.user_agent, s.user_agent),
         coalesce(b.ip, host(s.ip)), b.site, b.ulke, b.sehir, b.ad
  from auth.sessions s
  left join public.oturum_bilgileri b on b.session_id = s.id and b.user_id = s.user_id
  where s.user_id = auth.uid()
  order by coalesce(b.son_gorulme, s.updated_at) desc nulls last, s.created_at desc;
$$;
revoke all on function public.oturumlarimi_detayli() from public, anon;
grant execute on function public.oturumlarimi_detayli() to authenticated;

-- Özel ad ver / kaldır (boş metin = adı kaldır). Yalnızca çağıranın KENDİ oturumuna; ad tüm cihazlarda senkron görünür.
create or replace function public.oturum_adi_ayarla(p_session_id uuid, p_ad text)
returns text language plpgsql security definer set search_path = public, auth as $$
declare v_uid uuid := auth.uid(); v_ad text := nullif(btrim(coalesce(p_ad, '')), '');
begin
  if v_uid is null then raise exception 'Bu işlem için giriş yapmış olman gerekiyor.' using errcode = '42501'; end if;
  if not exists (select 1 from auth.sessions s where s.id = p_session_id and s.user_id = v_uid) then
    raise exception 'Bu oturum sana ait değil ya da zaten sonlandırılmış.';
  end if;
  if v_ad is not null and char_length(v_ad) > 40 then raise exception 'Ad en fazla 40 karakter olabilir.'; end if;
  insert into public.oturum_bilgileri (session_id, user_id, ad) values (p_session_id, v_uid, v_ad)
  on conflict (session_id) do update set ad = v_ad where public.oturum_bilgileri.user_id = v_uid;
  return v_ad;
end $$;
revoke all on function public.oturum_adi_ayarla(uuid, text) from public, anon;
grant execute on function public.oturum_adi_ayarla(uuid, text) to authenticated;

-- Oturum sonlandırılınca ona ait ad/bilgi kaydı da silinir (0011'deki oturum_sonlandir DEĞİŞMEZ; bu yüzden burada temizlik
-- listeleme sırasında değil, 90 günlük temizlikle yapılır). Başkasının kaydına erişim yoktur: her RPC auth.uid() ile sınırlıdır.
