-- ============================================================================
-- 0182 — Turnstile: ALAN ADI BAZLI açma/kapama (github.io ve pages.dev için AYRI, modül modül) — idempotent
-- ----------------------------------------------------------------------------
-- Örnek: github.io'da giriş+kayıt açık, pages.dev'de hepsi kapalı → pages.dev ziyaretçisine hiçbir doğrulama sorulmaz.
-- Genel ayar (turnstile_ayarlari.acik + modüller + zamanlama) ÖNCE uygulanır; alan adı ayarı onu yalnızca KISITLAR (hiçbir şeyi zorla açmaz).
-- Biçim (turnstile_alan_ayarlari.ayar):
--   { "github": {"acik": true, "moduller": {"giris":true,"kayit":true,"sifre_sifirlama":true,"dogrulama":true,"diger":true}},
--     "pages":  {...aynı...} }
-- Gereksinim: 0157, 0161. Tekrar çalıştırmak güvenlidir.
-- ============================================================================
create table if not exists public.turnstile_alan_ayarlari (
  id boolean primary key default true check (id),
  ayar jsonb not null default '{}'::jsonb,
  guncelleyen uuid,
  guncelleme timestamptz not null default now()
);
insert into public.turnstile_alan_ayarlari (id) values (true) on conflict (id) do nothing;
alter table public.turnstile_alan_ayarlari enable row level security;
-- Doğrudan tablo erişimi YOK; yalnızca aşağıdaki RPC'ler (security definer).
revoke all on public.turnstile_alan_ayarlari from anon, authenticated;

-- Herkese açık durum: alan_ayar eklendi (istemci kendi alan adına bakıp uygular).
create or replace function public.turnstile_durum_getir()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a public.turnstile_ayarlari; t timestamptz := now(); e boolean; aa jsonb;
begin
  select ayar into aa from public.turnstile_alan_ayarlari where id;
  aa := coalesce(aa, '{}'::jsonb);
  select * into a from public.turnstile_ayarlari where id;
  if not found then
    return jsonb_build_object('etkin', true, 'moduller', jsonb_build_object('giris', true, 'kayit', true, 'sifre_sifirlama', true, 'dogrulama', true, 'diger', true),
      'kalkan', false, 'kalkan_modu', 'akilli', 'kalkan_surum', 1, 'kalkan_hedef_alan', 'tumu', 'hata_modu', 'acik', 'dogrulama_dk', 720, 'gecerlilik_sn', 60,
      'alan_ayar', aa, 'sunucu_utc', t);
  end if;
  e := public.turnstile_etkin_mi(a, t);
  return jsonb_build_object(
    'etkin', e,
    'moduller', jsonb_build_object('giris', e and a.mod_giris, 'kayit', e and a.mod_kayit, 'sifre_sifirlama', e and a.mod_sifre_sifirlama,
                                   'dogrulama', e and a.mod_dogrulama, 'diger', e and a.mod_diger),
    'kalkan', a.kalkan_acik, 'kalkan_modu', a.kalkan_modu, 'kalkan_surum', a.kalkan_surum, 'kalkan_hedef_alan', a.kalkan_hedef_alan,
    'hata_modu', a.hata_modu, 'dogrulama_dk', a.dogrulama_dk,
    'gecerlilik_sn', public.turnstile_sonraki_degisim_sn(a, t),
    'alan_ayar', aa, 'sunucu_utc', t);
end $$;
revoke all on function public.turnstile_durum_getir() from public;
grant execute on function public.turnstile_durum_getir() to anon, authenticated, service_role;

-- Kaydet (yalnızca owner/admin): biçim doğrulanır, bilinmeyen anahtarlar atılır.
create or replace function public.turnstile_alan_ayar_kaydet(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare sonuc jsonb := '{}'::jsonb; s text; m text; g jsonb; mod_ jsonb;
begin
  if auth.uid() is null or not (public.is_owner() or public.is_admin()) then
    raise exception 'Bu işlem için yetkin yok.' using errcode = '42501';
  end if;
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'Geçersiz istek.'; end if;
  foreach s in array array['github', 'pages'] loop
    g := p -> s;
    if g is null or jsonb_typeof(g) <> 'object' then continue; end if;
    mod_ := '{}'::jsonb;
    foreach m in array array['giris', 'kayit', 'sifre_sifirlama', 'dogrulama', 'diger'] loop
      mod_ := mod_ || jsonb_build_object(m, coalesce((g -> 'moduller' ->> m)::boolean, true));
    end loop;
    sonuc := sonuc || jsonb_build_object(s, jsonb_build_object('acik', coalesce((g ->> 'acik')::boolean, true), 'moduller', mod_));
  end loop;
  update public.turnstile_alan_ayarlari set ayar = sonuc, guncelleyen = auth.uid(), guncelleme = now() where id;
  return sonuc;
end $$;
revoke all on function public.turnstile_alan_ayar_kaydet(jsonb) from public, anon;
grant execute on function public.turnstile_alan_ayar_kaydet(jsonb) to authenticated;
