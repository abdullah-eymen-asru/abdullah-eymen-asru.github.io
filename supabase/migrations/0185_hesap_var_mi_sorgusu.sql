-- ============================================================================
-- 0185 — "HESABIM / VERİLERİM VAR MI?" (KVKK/GDPR) — Edge Function `hesap-var-mi` için yardımcılar — idempotent
-- ----------------------------------------------------------------------------
-- Ekran HER ZAMAN aynı nötr cevabı verir; gerçek sonuç yalnızca O E-POSTA ADRESİNE gönderilen e-postada yazar (hesap var / yok).
-- Hesap AÇILMAZ, hiçbir veri ekrana sızmaz. Bu iki fonksiyon yalnızca service_role (Edge Function sunucusu) çağırabilir.
-- Gereksinim: yok (profiles tablosu varsa kullanılır). Tekrar çalıştırmak güvenlidir.
-- ============================================================================
create table if not exists public.hesap_var_mi_istekleri (
  id bigint generated always as identity primary key,
  eposta_ozet text not null,
  ip_ozet text not null,
  zaman timestamptz not null default now()
);
create index if not exists hesap_var_mi_istekleri_eposta on public.hesap_var_mi_istekleri (eposta_ozet, zaman desc);
create index if not exists hesap_var_mi_istekleri_ip on public.hesap_var_mi_istekleri (ip_ozet, zaman desc);
alter table public.hesap_var_mi_istekleri enable row level security;
revoke all on public.hesap_var_mi_istekleri from anon, authenticated;

-- Hız sınırı: aynı e-posta saatte 3, aynı IP saatte p_ip_sinir (varsayılan 10) istek. İzin verilirse kayıt eklenir. 7 günden eski kayıtlar silinir.
create or replace function public.hesap_var_mi_hiz(p_eposta_ozet text, p_ip_ozet text, p_ip_sinir integer default 10) returns boolean
language plpgsql security definer set search_path = public as $$
declare e integer; i integer;
begin
  delete from public.hesap_var_mi_istekleri where zaman < now() - interval '7 days';
  select count(*) into e from public.hesap_var_mi_istekleri where eposta_ozet = p_eposta_ozet and zaman > now() - interval '1 hour';
  select count(*) into i from public.hesap_var_mi_istekleri where ip_ozet = p_ip_ozet and zaman > now() - interval '1 hour';
  if e >= 3 or i >= greatest(p_ip_sinir, 1) then return false; end if;
  insert into public.hesap_var_mi_istekleri (eposta_ozet, ip_ozet) values (p_eposta_ozet, p_ip_ozet);
  return true;
end $$;
revoke all on function public.hesap_var_mi_hiz(text, text, integer) from public, anon, authenticated;
grant execute on function public.hesap_var_mi_hiz(text, text, integer) to service_role;

-- Hesap özeti (e-posta büyük/küçük harf duyarsız; Google dahil tüm giriş yöntemleri).
create or replace function public.hesap_var_mi_ozet(p_eposta text) returns jsonb
language plpgsql security definer set search_path = public, auth as $$
declare u auth.users; sag text[]; profil boolean := false;
begin
  select * into u from auth.users where lower(email) = lower(btrim(p_eposta)) limit 1;
  if not found then
    -- Google ile bağlanmış ama birincil e-postası farklı olan kimlikler de sayılır
    select au.* into u from auth.users au join auth.identities i on i.user_id = au.id
     where lower(coalesce(i.identity_data ->> 'email', '')) = lower(btrim(p_eposta)) limit 1;
  end if;
  if not found then return jsonb_build_object('var', false); end if;
  select coalesce(array_agg(distinct i.provider), '{}') into sag from auth.identities i where i.user_id = u.id;
  if to_regclass('public.profiles') is not null then
    execute 'select exists (select 1 from public.profiles where id = $1)' into profil using u.id;
  end if;
  return jsonb_build_object('var', true, 'saglayicilar', to_jsonb(sag), 'profil', profil,
    'kayit_tarihi', u.created_at, 'eposta_dogrulandi', u.email_confirmed_at is not null,
    'askida', coalesce(u.banned_until > now(), false));
end $$;
revoke all on function public.hesap_var_mi_ozet(text) from public, anon, authenticated;
grant execute on function public.hesap_var_mi_ozet(text) to service_role;
