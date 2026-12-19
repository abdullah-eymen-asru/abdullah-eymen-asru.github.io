-- ============================================================================
-- 0183 — BEKLEYEN ÜYE SİLME (geri alma süresi + yönetici talebi → site sahibi onayı) + SİLİNEN E-POSTA ENGELİ — idempotent
-- ----------------------------------------------------------------------------
-- AKIŞ
--  • Site sahibi (owner) üye siler  → kayıt 'bekliyor' olur, "geri alma süresi" (varsayılan 5 dk, ayarlanabilir) boyunca
--    hesap VE tüm veriler aynen kalır; süre dolunca otomatik kalıcı silinir (+ silme makbuzu). Süre içinde "Geri al" yapılabilir.
--  • Yönetici (admin) üye silmek ister → kayıt 'onay_bekliyor' olur; hesap/veri aynen kalır. Site sahibi onaylarsa HEMEN silinir,
--    reddederse iptal olur, hiçbir şey yapmazsa N gün (varsayılan 3, ayarlanabilir) sonra otomatik silinir (+ makbuz).
--  • Kalıcı silme gerçekleşince: e-posta özeti "silinen_eposta_engeli"ne yazılır → aynı e-postayla yeni hesap AÇILAMAZ
--    (kayıt/Google girişi dahil; auth.users tetikleyicisi engeller) ve giriş/kayıt ekranı kısa açıklama gösterir.
--  • Süresi dolmaya az kalınca owner/admin panelinde bildirim görünür; "Kapat" ile bildirim kişiye özel gizlenir.
-- Gereksinim: 0164/0166 (silme makbuzları), is_owner()/is_admin(). Tekrar çalıştırmak güvenlidir.
-- ============================================================================
create extension if not exists pgcrypto with schema extensions;

create table if not exists public.silme_bekleme_ayarlari (
  id boolean primary key default true check (id),
  owner_geri_alma_sn integer not null default 300 check (owner_geri_alma_sn between 0 and 31536000),        -- 0 = bekleme yok, hemen sil
  yonetici_onay_sn  integer not null default 259200 check (yonetici_onay_sn between 60 and 31536000),        -- 3 gün
  uyari_sn          integer not null default 86400 check (uyari_sn between 0 and 31536000),                  -- bu kadar süre kalınca panelde bildirim
  guncelleyen uuid, guncelleme timestamptz not null default now()
);
insert into public.silme_bekleme_ayarlari (id) values (true) on conflict (id) do nothing;
alter table public.silme_bekleme_ayarlari enable row level security;
revoke all on public.silme_bekleme_ayarlari from anon, authenticated;

create table if not exists public.bekleyen_silmeler (
  id uuid primary key default gen_random_uuid(),
  hedef uuid not null,
  hedef_eposta text,
  hedef_ad text,
  talep_eden uuid,
  talep_eden_rol text not null check (talep_eden_rol in ('owner', 'admin')),
  durum text not null default 'bekliyor' check (durum in ('bekliyor', 'onay_bekliyor', 'uygulandi', 'geri_alindi', 'reddedildi', 'hata')),
  olusturma timestamptz not null default now(),
  bitis timestamptz not null,
  sonuc_zamani timestamptz,
  sonuc_notu text,
  bildirimi_kapatanlar uuid[] not null default '{}'
);
create unique index if not exists bekleyen_silmeler_acik_hedef on public.bekleyen_silmeler (hedef) where durum in ('bekliyor', 'onay_bekliyor');
create index if not exists bekleyen_silmeler_bitis on public.bekleyen_silmeler (bitis) where durum in ('bekliyor', 'onay_bekliyor');
alter table public.bekleyen_silmeler enable row level security;
revoke all on public.bekleyen_silmeler from anon, authenticated;

create table if not exists public.silinen_eposta_engeli (
  eposta_ozet text primary key check (eposta_ozet ~ '^[0-9a-f]{64}$'),   -- SHA-256(küçük harf e-posta); açık e-posta SAKLANMAZ
  neden text not null default 'yonetici',
  tarih timestamptz not null default now()
);
alter table public.silinen_eposta_engeli enable row level security;
revoke all on public.silinen_eposta_engeli from anon, authenticated;

create or replace function public._eposta_ozeti(p text) returns text language sql immutable set search_path = public, extensions as $$
  select encode(extensions.digest(lower(btrim(coalesce(p, ''))), 'sha256'), 'hex')
$$;

-- ─── Ayarlar ────────────────────────────────────────────────────────────────
create or replace function public.silme_bekleme_ayar_getir() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a public.silme_bekleme_ayarlari;
begin
  if auth.uid() is null or not public.is_admin() then raise exception 'Yetkin yok.' using errcode = '42501'; end if;
  select * into a from public.silme_bekleme_ayarlari where id;
  return jsonb_build_object('owner_geri_alma_sn', a.owner_geri_alma_sn, 'yonetici_onay_sn', a.yonetici_onay_sn, 'uyari_sn', a.uyari_sn);
end $$;
create or replace function public.silme_bekleme_ayar_kaydet(p_owner_sn integer, p_yonetici_sn integer, p_uyari_sn integer) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.is_owner() then raise exception 'Bu ayarı yalnızca site sahibi değiştirebilir.' using errcode = '42501'; end if;
  if p_owner_sn is null or p_owner_sn < 0 or p_owner_sn > 31536000 then raise exception 'Geri alma süresi 0 sn – 365 gün arasında olmalı.'; end if;
  if p_yonetici_sn is null or p_yonetici_sn < 60 or p_yonetici_sn > 31536000 then raise exception 'Onay süresi en az 1 dakika, en çok 365 gün olmalı.'; end if;
  if p_uyari_sn is null or p_uyari_sn < 0 or p_uyari_sn > 31536000 then raise exception 'Uyarı süresi geçersiz.'; end if;
  update public.silme_bekleme_ayarlari set owner_geri_alma_sn = p_owner_sn, yonetici_onay_sn = p_yonetici_sn, uyari_sn = p_uyari_sn, guncelleyen = auth.uid(), guncelleme = now() where id;
  return jsonb_build_object('owner_geri_alma_sn', p_owner_sn, 'yonetici_onay_sn', p_yonetici_sn, 'uyari_sn', p_uyari_sn);
end $$;

-- ─── Başlat ─────────────────────────────────────────────────────────────────
-- Döner: {id, durum, bitis, aninda:boolean}. aninda=true (owner + süre 0): istemci hemen kalıcı silme çağrısı yapar.
create or replace function public.bekleyen_silme_baslat(p_hedef uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare rol text; hedef_rol text; a public.silme_bekleme_ayarlari; sn integer; d text; yeni public.bekleyen_silmeler; e text; ad text;
begin
  if auth.uid() is null then raise exception 'Oturum gerekli.' using errcode = '42501'; end if;
  if public.is_owner() then rol := 'owner'; elsif public.is_admin() then rol := 'admin'; else raise exception 'Bu işlem için yetkin yok.' using errcode = '42501'; end if;
  if p_hedef = auth.uid() then raise exception 'Kendi hesabını buradan silemezsin.'; end if;
  select role into hedef_rol from public.profiles where id = p_hedef;
  if not found then raise exception 'Üye bulunamadı.'; end if;
  if hedef_rol = 'owner' then raise exception 'Site sahibi hesabı silinemez.'; end if;
  if rol = 'admin' and hedef_rol = 'admin' then raise exception 'Bir yöneticiyi yalnızca site sahibi silebilir.'; end if;
  if exists (select 1 from public.bekleyen_silmeler where hedef = p_hedef and durum in ('bekliyor', 'onay_bekliyor')) then raise exception 'Bu üye için zaten bekleyen bir silme var.'; end if;
  select * into a from public.silme_bekleme_ayarlari where id;
  if rol = 'owner' then sn := a.owner_geri_alma_sn; d := 'bekliyor'; else sn := a.yonetici_onay_sn; d := 'onay_bekliyor'; end if;
  select u.email into e from auth.users u where u.id = p_hedef;
  select nullif(btrim(p.full_name), '') into ad from public.profiles p where p.id = p_hedef;
  insert into public.bekleyen_silmeler (hedef, hedef_eposta, hedef_ad, talep_eden, talep_eden_rol, durum, bitis)
  values (p_hedef, e, ad, auth.uid(), rol, d, now() + make_interval(secs => greatest(sn, 0))) returning * into yeni;
  return jsonb_build_object('id', yeni.id, 'durum', yeni.durum, 'bitis', yeni.bitis, 'aninda', (rol = 'owner' and sn = 0));
end $$;

-- ─── Geri al / onayla / reddet ──────────────────────────────────────────────
create or replace function public.bekleyen_silme_karar(p_id uuid, p_karar text) returns jsonb language plpgsql security definer set search_path = public as $$
declare b public.bekleyen_silmeler;
begin
  if auth.uid() is null or not public.is_admin() then raise exception 'Yetkin yok.' using errcode = '42501'; end if;
  select * into b from public.bekleyen_silmeler where id = p_id and durum in ('bekliyor', 'onay_bekliyor') for update;
  if not found then raise exception 'Bu silme artık beklemede değil (uygulanmış ya da iptal edilmiş olabilir).'; end if;
  if p_karar = 'geri_al' then
    -- Owner her şeyi geri alabilir; yönetici yalnızca KENDİ açtığı talebi geri çekebilir.
    if not public.is_owner() and b.talep_eden is distinct from auth.uid() then raise exception 'Yalnızca site sahibi ya da talebi açan yönetici geri alabilir.' using errcode = '42501'; end if;
    update public.bekleyen_silmeler set durum = 'geri_alindi', sonuc_zamani = now(), sonuc_notu = 'Geri alındı' where id = p_id;
  elsif p_karar = 'onayla' then
    if not public.is_owner() then raise exception 'Onayı yalnızca site sahibi verebilir.' using errcode = '42501'; end if;
    update public.bekleyen_silmeler set bitis = now(), durum = 'bekliyor', sonuc_notu = 'Site sahibi onayladı' where id = p_id;   -- 1 dk içinde zamanlanmış iş uygular (istemci ayrıca hemen tetikler)
  elsif p_karar = 'reddet' then
    if not public.is_owner() then raise exception 'Yalnızca site sahibi reddedebilir.' using errcode = '42501'; end if;
    update public.bekleyen_silmeler set durum = 'reddedildi', sonuc_zamani = now(), sonuc_notu = 'Site sahibi reddetti' where id = p_id;
  else raise exception 'Geçersiz karar.'; end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.bekleyen_silmeler_getir() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.is_admin() then raise exception 'Yetkin yok.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'hedef', b.hedef, 'eposta', b.hedef_eposta, 'ad', b.hedef_ad, 'talep_eden_rol', b.talep_eden_rol,
      'durum', b.durum, 'olusturma', b.olusturma, 'bitis', b.bitis, 'toplam_sn', extract(epoch from (b.bitis - b.olusturma))::bigint,
      'kalan_sn', greatest(0, extract(epoch from (b.bitis - now()))::bigint), 'benim_talebim', b.talep_eden = auth.uid(),
      'bildirim_kapali', auth.uid() = any (b.bildirimi_kapatanlar)) order by b.bitis)
    from public.bekleyen_silmeler b where b.durum in ('bekliyor', 'onay_bekliyor')), '[]'::jsonb);
end $$;
create or replace function public.bekleyen_silme_bildirim_kapat(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.is_admin() then raise exception 'Yetkin yok.' using errcode = '42501'; end if;
  update public.bekleyen_silmeler set bildirimi_kapatanlar = array_append(bildirimi_kapatanlar, auth.uid()) where id = p_id and not (auth.uid() = any (bildirimi_kapatanlar));
end $$;

-- ─── Zamanlanmış iş (service_role; delete-account Edge Function 'otomatik' modu) ─────────────
create or replace function public.bekleyen_silme_suresi_dolanlar() returns table (id uuid, hedef uuid, talep_eden_rol text, durum text, sonuc_notu text)
language sql stable security definer set search_path = public as $$
  select b.id, b.hedef, b.talep_eden_rol, b.durum, b.sonuc_notu from public.bekleyen_silmeler b
   where b.durum in ('bekliyor', 'onay_bekliyor') and b.bitis <= now() order by b.bitis limit 100
$$;
create or replace function public.bekleyen_silme_sonuclandir(p_id uuid, p_durum text, p_not text) returns void language sql security definer set search_path = public as $$
  update public.bekleyen_silmeler set durum = case when p_durum in ('uygulandi', 'hata') then p_durum else 'hata' end, sonuc_zamani = now(), sonuc_notu = left(coalesce(p_not, ''), 300)
   where id = p_id and durum in ('bekliyor', 'onay_bekliyor')
$$;
create or replace function public.silinen_eposta_engelle(p_eposta text, p_neden text) returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  if coalesce(btrim(p_eposta), '') = '' then return; end if;
  insert into public.silinen_eposta_engeli (eposta_ozet, neden) values (public._eposta_ozeti(p_eposta), coalesce(nullif(p_neden, ''), 'yonetici')) on conflict (eposta_ozet) do nothing;
end $$;

-- ─── Engel sorgusu (giriş/kayıt ekranı; herkese açık, YALNIZCA bool+kısa neden döner) ─────────────
create or replace function public.hesap_engel_durumu(p_eposta text) returns jsonb language plpgsql stable security definer set search_path = public, extensions as $$
declare n text;
begin
  if p_eposta is null or length(p_eposta) > 320 or position('@' in p_eposta) = 0 then return jsonb_build_object('engelli', false); end if;
  select e.neden into n from public.silinen_eposta_engeli e where e.eposta_ozet = public._eposta_ozeti(p_eposta);
  if found then return jsonb_build_object('engelli', true, 'neden', n); end if;
  return jsonb_build_object('engelli', false);
end $$;

-- ─── Veritabanı düzeyinde güvence: engelli e-postayla auth.users kaydı OLUŞTURULAMAZ (e-posta/Google fark etmez) ─────────────
create or replace function public._engelli_eposta_kontrol() returns trigger language plpgsql security definer set search_path = public, extensions as $$
begin
  if new.email is not null and exists (select 1 from public.silinen_eposta_engeli e where e.eposta_ozet = public._eposta_ozeti(new.email)) then
    raise exception 'Bu e-posta adresiyle hesap açılamaz: hesap site yönetimi tarafından silinmiştir.' using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists engelli_eposta_kontrol on auth.users;
create trigger engelli_eposta_kontrol before insert on auth.users for each row execute function public._engelli_eposta_kontrol();

do $$ begin
  revoke all on function public.silme_bekleme_ayar_getir() from public, anon;
  revoke all on function public.silme_bekleme_ayar_kaydet(integer, integer, integer) from public, anon;
  revoke all on function public.bekleyen_silme_baslat(uuid) from public, anon;
  revoke all on function public.bekleyen_silme_karar(uuid, text) from public, anon;
  revoke all on function public.bekleyen_silmeler_getir() from public, anon;
  revoke all on function public.bekleyen_silme_bildirim_kapat(uuid) from public, anon;
  revoke all on function public.bekleyen_silme_suresi_dolanlar() from public, anon, authenticated;
  revoke all on function public.bekleyen_silme_sonuclandir(uuid, text, text) from public, anon, authenticated;
  revoke all on function public.silinen_eposta_engelle(text, text) from public, anon, authenticated;
  revoke all on function public.hesap_engel_durumu(text) from public;
end $$;
grant execute on function public.silme_bekleme_ayar_getir() to authenticated;
grant execute on function public.silme_bekleme_ayar_kaydet(integer, integer, integer) to authenticated;
grant execute on function public.bekleyen_silme_baslat(uuid) to authenticated;
grant execute on function public.bekleyen_silme_karar(uuid, text) to authenticated;
grant execute on function public.bekleyen_silmeler_getir() to authenticated;
grant execute on function public.bekleyen_silme_bildirim_kapat(uuid) to authenticated;
grant execute on function public.bekleyen_silme_suresi_dolanlar() to service_role;
grant execute on function public.bekleyen_silme_sonuclandir(uuid, text, text) to service_role;
grant execute on function public.silinen_eposta_engelle(text, text) to service_role;
grant execute on function public.hesap_engel_durumu(text) to anon, authenticated, service_role;
