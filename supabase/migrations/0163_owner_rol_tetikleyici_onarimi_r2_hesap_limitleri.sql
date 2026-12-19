-- ============================================================================
-- 0163_owner_rol_tetikleyici_onarimi_r2_hesap_limitleri.sql
-- Gereksinim: 0021, 0132, 0162. Tekrar çalıştırmak güvenlidir (idempotent).
--
--  1) KÖK NEDEN: profiles.role tetikleyicisi (prevent_role_self_escalation) eski sürümde kalmıştı ve yalnızca 'admin' rolünü tanıyordu →
--     Site Sahibi (owner) rol değiştirirken "Rol değişikliği sadece admin tarafından yapılabilir." hatası alıyordu (0001/0002'nin yeniden
--     çalıştırılması 0023 düzeltmesini ezebilir). Burada tetikleyici owner'ı da tanıyacak biçimde yeniden yazılır; 0001/0002 dosyaları da düzeltildi.
--  2) Site Sahibi için genel sağlık denetimi: owner_yetki_sagligi() — kritik yetki fonksiyonlarının owner'ı tanıyıp tanımadığını raporlar.
--  3) R2 HESAP limitleri (Cloudflare ücretsiz katmanı HESAP geneli ortaktır: kova başına ayrı kota yoktur) — Site Sahibi/Yönetici değiştirebilir.
--  4) R2 kova bütçesini kaldırma RPC'si (kova limiti artık yalnızca isteğe bağlı iç bütçedir).
-- ============================================================================

-- ---------------------------------------------------------------------------- 1) Rol tetikleyicisi
create or replace function public.prevent_role_self_escalation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  caller_role text;
begin
  if new.role is distinct from old.role then
    select role into caller_role from public.profiles where id = auth.uid();
    if caller_role is null or caller_role not in ('admin', 'owner') then
      raise exception 'Rol değişikliği sadece admin/owner (Site Sahibi) tarafından yapılabilir.';
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function public.prevent_role_self_escalation() from public, anon, authenticated;

drop trigger if exists trg_prevent_role_escalation on public.profiles;
create trigger trg_prevent_role_escalation
  before update on public.profiles
  for each row execute function public.prevent_role_self_escalation();

-- ---------------------------------------------------------------------------- 2) Owner yetki sağlığı
create or replace function public.owner_yetki_sagligi()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  sonuc jsonb := '[]'::jsonb;
  ad text;
  govde text;
begin
  if not public.is_owner() then raise exception 'Yetkisiz işlem: yalnızca Site Sahibi.' using errcode = '42501'; end if;
  -- Owner'ı dışlayan eski desen: yalnızca 'admin' ile karşılaştıran rol kapıları
  foreach ad in array array['prevent_role_self_escalation', 'is_admin', 'is_owner', 'admin_set_user_role', 'r2_kova_yonetim_yetkili', 'turnstile_sekmesi_yetkili'] loop
    select pg_get_functiondef(p.oid) into govde from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = ad limit 1;
    sonuc := sonuc || jsonb_build_array(jsonb_build_object(
      'fonksiyon', ad,
      'var', govde is not null,
      'owner_taniyor', govde is not null and (govde ~* 'owner' or ad = 'is_owner')));
  end loop;
  return sonuc;
end $$;
revoke all on function public.owner_yetki_sagligi() from public, anon;
grant execute on function public.owner_yetki_sagligi() to authenticated;

-- ---------------------------------------------------------------------------- 3) R2 hesap limitleri
create table if not exists public.r2_hesap_limitleri (
  id            smallint primary key default 1 check (id = 1),
  kapasite_gb   numeric(12,3) not null default 10 check (kapasite_gb >= 0),
  aylik_a       bigint not null default 1000000  check (aylik_a >= 0),
  aylik_b       bigint not null default 10000000 check (aylik_b >= 0),
  guncelleyen_id uuid,
  updated_at    timestamptz not null default now()
);
alter table public.r2_hesap_limitleri enable row level security;
revoke all on public.r2_hesap_limitleri from public, anon, authenticated;
insert into public.r2_hesap_limitleri (id) values (1) on conflict (id) do nothing;

create or replace function public.r2_hesap_limitleri_getir()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare k record;
begin
  if not public.r2_kova_yonetim_yetkili() then raise exception 'Bu işlem için yetkin yok.' using errcode = '42501'; end if;
  select * into k from public.r2_hesap_limitleri where id = 1;
  return jsonb_build_object('kapasite_gb', k.kapasite_gb, 'aylik_a', k.aylik_a, 'aylik_b', k.aylik_b, 'updated_at', k.updated_at);
end $$;
revoke all on function public.r2_hesap_limitleri_getir() from public, anon;
grant execute on function public.r2_hesap_limitleri_getir() to authenticated;

create or replace function public.r2_hesap_limiti_kaydet(p_kapasite_gb numeric, p_aylik_a bigint, p_aylik_b bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.r2_kova_yonetim_yetkili() then raise exception 'Yetkisiz işlem: yalnızca Site Sahibi ve Yönetici.' using errcode = '42501'; end if;
  if p_kapasite_gb is null or p_kapasite_gb < 0 or p_kapasite_gb > 1000000 then raise exception 'Kapasite (GB) 0–1000000 arasında olmalı.'; end if;
  if p_aylik_a is null or p_aylik_a < 0 or p_aylik_b is null or p_aylik_b < 0 then raise exception 'Aylık işlem limitleri negatif olamaz.'; end if;
  insert into public.r2_hesap_limitleri as h (id, kapasite_gb, aylik_a, aylik_b, guncelleyen_id, updated_at)
  values (1, p_kapasite_gb, p_aylik_a, p_aylik_b, auth.uid(), now())
  on conflict (id) do update
    set kapasite_gb = excluded.kapasite_gb, aylik_a = excluded.aylik_a, aylik_b = excluded.aylik_b,
        guncelleyen_id = excluded.guncelleyen_id, updated_at = now();
end $$;
revoke all on function public.r2_hesap_limiti_kaydet(numeric, bigint, bigint) from public, anon;
grant execute on function public.r2_hesap_limiti_kaydet(numeric, bigint, bigint) to authenticated;

-- ---------------------------------------------------------------------------- 4) Kova bütçesini kaldır
create or replace function public.r2_kova_limiti_sil(p_kova text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.r2_kova_yonetim_yetkili() then raise exception 'Yetkisiz işlem: yalnızca Site Sahibi ve Yönetici.' using errcode = '42501'; end if;
  delete from public.r2_kova_limitleri where kova = p_kova;
end $$;
revoke all on function public.r2_kova_limiti_sil(text) from public, anon;
grant execute on function public.r2_kova_limiti_sil(text) to authenticated;
