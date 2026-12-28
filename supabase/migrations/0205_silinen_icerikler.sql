-- 0205: Silinen taslak/içerikler için ayrı "Silinenler" alanı. 0203'ten sonra çalıştır. Tekrar çalıştırılabilir.
-- Silinen satır asıl tablodan gerçekten çıkar (sitede görünmez), bir kopyası burada bekler.
create table if not exists public.silinen_icerikler (
  id uuid primary key default gen_random_uuid(),
  taslak_id uuid not null,
  baslik text,
  tur text,
  veri jsonb not null,
  silen uuid not null default auth.uid(),
  silindi_at timestamptz not null default now()
);
create index if not exists silinen_icerikler_tarih_idx on public.silinen_icerikler (silindi_at desc);
alter table public.silinen_icerikler enable row level security;
revoke all on public.silinen_icerikler from anon;
grant select, insert, delete on public.silinen_icerikler to authenticated;

drop policy if exists silinen_oku on public.silinen_icerikler;
create policy silinen_oku on public.silinen_icerikler for select to authenticated
  using ((select public.is_admin_or_owner_gorebilir()));
drop policy if exists silinen_ekle on public.silinen_icerikler;
create policy silinen_ekle on public.silinen_icerikler for insert to authenticated
  with check (silen = (select auth.uid()));
drop policy if exists silinen_kalici_sil on public.silinen_icerikler;
create policy silinen_kalici_sil on public.silinen_icerikler for delete to authenticated
  using ((select public.is_admin_or_owner_gorebilir()));

-- Çöpe at: silme yetkisi çağıranın kendi RLS kurallarıyla sınanır (security invoker).
create or replace function public.taslak_cope_at(p_id uuid)
returns void language plpgsql security invoker set search_path = public as $$
declare v jsonb;
begin
  delete from public.taslak_icerikler t where t.id = p_id returning to_jsonb(t) into v;
  if v is null then
    raise exception 'Bu kaydı silme yetkin yok ya da kayıt zaten silinmiş.' using errcode = '42501';
  end if;
  insert into public.silinen_icerikler (taslak_id, baslik, tur, veri)
  values (p_id, v ->> 'baslik', v ->> 'tur', v);
end;
$$;

-- Geri yükle: yalnızca Site Sahibi / yönetici.
create or replace function public.silinen_geri_yukle(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  if not public.is_admin_or_owner_gorebilir() then
    raise exception 'Geri yükleme yetkin yok.' using errcode = '42501';
  end if;
  delete from public.silinen_icerikler where id = p_id returning veri into v;
  if v is null then raise exception 'Kayıt bulunamadı.'; end if;
  insert into public.taslak_icerikler
  select * from jsonb_populate_record(null::public.taslak_icerikler, v);
end;
$$;
revoke all on function public.taslak_cope_at(uuid) from public, anon;
revoke all on function public.silinen_geri_yukle(uuid) from public, anon;
grant execute on function public.taslak_cope_at(uuid), public.silinen_geri_yukle(uuid) to authenticated;

drop trigger if exists trg_kilit_koru on public.silinen_icerikler;
create trigger trg_kilit_koru before insert or update or delete on public.silinen_icerikler
  for each statement execute function public.kilit_koru('yonetim');
notify pgrst, 'reload schema';
