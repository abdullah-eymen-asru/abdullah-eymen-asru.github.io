-- ============================================================================
-- 0159 — Turnstile olay geçmişi (liste) + YALNIZCA Site Sahibi'nin silebildiği geçmiş temizleme
-- ----------------------------------------------------------------------------
-- Gereksinim: 0157. Geçici tablo YOK; her adım tekrar çalıştırılabilir (idempotent).
-- Yetki: geçmişi owner ve admin OKUR; SİLME yalnızca owner (public.is_owner()) — admin silemez. Tabloya doğrudan yazma/silme yok;
--   tüm işlemler SECURITY DEFINER RPC'lerle yapılır, RPC içinde yetki yeniden denetlenir (arayüz gizlemesi güvenlik sayılmaz).
-- Geçmiş en fazla 1000 satır tutulur (en eski olanlar otomatik silinir) → anonim sayaç çağrısıyla tablo şişirilemez.
-- ============================================================================
create table if not exists public.turnstile_olay_gecmisi (
  id uuid primary key default gen_random_uuid(),
  zaman timestamptz not null default now(),
  tur text not null,
  sonuc text not null
);
create index if not exists turnstile_olay_gecmisi_zaman_idx on public.turnstile_olay_gecmisi (zaman desc);
alter table public.turnstile_olay_gecmisi enable row level security;
revoke all on public.turnstile_olay_gecmisi from anon, authenticated;
-- (politika yok: tabloya doğrudan erişim kapalı; okuma/silme yalnızca aşağıdaki RPC'lerle)

-- Olay kaydı: 0157'deki sayaç davranışı aynen + geçmişe satır ekler (en fazla 1000 satır)
create or replace function public.turnstile_olay_kaydet(p_tur text, p_sonuc text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_tur not in ('kalkan', 'giris', 'kayit', 'sifre_sifirlama', 'dogrulama', 'diger') then return; end if;
  if p_sonuc not in ('gecti', 'engellendi', 'hata') then return; end if;
  insert into public.turnstile_istatistik (gun, tur, sonuc, adet)
  values ((now() at time zone 'UTC')::date, p_tur, p_sonuc, 1)
  on conflict (gun, tur, sonuc) do update set adet = public.turnstile_istatistik.adet + 1;
  update public.turnstile_ayarlari set son_olay_zamani = now(), son_olay_turu = p_tur || ':' || p_sonuc where id;
  insert into public.turnstile_olay_gecmisi (tur, sonuc) values (p_tur, p_sonuc);
  delete from public.turnstile_olay_gecmisi
   where id in (select id from public.turnstile_olay_gecmisi order by zaman desc, id offset 1000);
end $$;
revoke all on function public.turnstile_olay_kaydet(text, text) from public;
grant execute on function public.turnstile_olay_kaydet(text, text) to anon, authenticated;

-- Geçmişi listele (owner + admin)
create or replace function public.turnstile_gecmis_listele(p_limit integer default 100)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or not (public.is_owner() or public.is_admin()) then
    raise exception 'Bu işlem için yetkin yok.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'toplam', (select count(*) from public.turnstile_olay_gecmisi),
    'satirlar', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'zaman', x.zaman, 'tur', x.tur, 'sonuc', x.sonuc) order by x.zaman desc, x.id)
                           from (select * from public.turnstile_olay_gecmisi order by zaman desc, id limit greatest(1, least(coalesce(p_limit, 100), 500))) x), '[]'::jsonb));
end $$;
revoke all on function public.turnstile_gecmis_listele(integer) from public, anon;
grant execute on function public.turnstile_gecmis_listele(integer) to authenticated;

-- Seçilen kayıtları sil (YALNIZCA Site Sahibi). Döner: silinen satır sayısı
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

-- Tüm geçmişi temizle (YALNIZCA Site Sahibi): satırlar + günlük sayaçlar + "son olay" alanı. Döner: silinen satır sayısı
create or replace function public.turnstile_gecmis_temizle()
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if auth.uid() is null or not public.is_owner() then
    raise exception 'Geçmişi yalnızca Site Sahibi silebilir.' using errcode = '42501';
  end if;
  delete from public.turnstile_olay_gecmisi;
  get diagnostics n = row_count;
  delete from public.turnstile_istatistik;
  update public.turnstile_ayarlari set son_olay_zamani = null, son_olay_turu = null where id;
  return n;
end $$;
revoke all on function public.turnstile_gecmis_temizle() from public, anon;
grant execute on function public.turnstile_gecmis_temizle() to authenticated;
