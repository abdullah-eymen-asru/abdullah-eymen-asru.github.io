-- 0208: Bir yazıyı veritabanından KALICI olarak yalnızca Site Sahibi silebilir. 0207'den sonra çalıştır. Tekrar çalıştırılabilir.
--  1) taslak_icerikler'den hangi yoldan silinirse silinsin (panel, doğrudan API, yayına taşıma) satırın kopyası otomatik "Silinenler"e düşer.
--  2) "Silinenler"den kalıcı silme yetkisi yalnızca Site Sahibi'ndedir (yönetici dahil başka kimse silemez).
--  3) Geri yüklerken hedef seçilir: Bekleyenler / Düzeltme istenenler / İptaller / yalnızca taslak. Geri yükleme hiçbir zaman kendiliğinden yayına almaz.

alter table public.silinen_icerikler add column if not exists neden text not null default 'silme';
alter table public.silinen_icerikler alter column silen set default '00000000-0000-0000-0000-000000000000';

-- Kopyayı veritabanı alır: istemci atlayamaz. 'silme' = çöpe atıldı, 'yedek' = yayına taşındı / başka yoldan kaldırıldı.
create or replace function public._taslak_silineni_sakla()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.silinen_icerikler (taslak_id, baslik, tur, veri, silen, neden)
  values (old.id, old.baslik, old.tur, to_jsonb(old),
          coalesce(auth.uid(), '00000000-0000-0000-0000-000000000000'::uuid),
          case when current_setting('aea.silme_nedeni', true) = 'silme' then 'silme' else 'yedek' end);
  return old;
end $$;
revoke all on function public._taslak_silineni_sakla() from public, anon, authenticated;
drop trigger if exists trg_taslak_silineni_sakla on public.taslak_icerikler;
create trigger trg_taslak_silineni_sakla after delete on public.taslak_icerikler
  for each row execute function public._taslak_silineni_sakla();

-- Çöpe at: silme yetkisi çağıranın kendi RLS kurallarıyla sınanır; kopyayı yukarıdaki tetikleyici alır.
create or replace function public.taslak_cope_at(p_id uuid)
returns void language plpgsql security invoker set search_path = public as $$
begin
  perform set_config('aea.silme_nedeni', 'silme', true);
  delete from public.taslak_icerikler t where t.id = p_id;
  if not found then
    raise exception 'Bu kaydı silme yetkin yok ya da kayıt zaten silinmiş.' using errcode = '42501';
  end if;
  perform set_config('aea.silme_nedeni', '', true);
end $$;
revoke all on function public.taslak_cope_at(uuid) from public, anon;
grant execute on function public.taslak_cope_at(uuid) to authenticated;

-- Kopyaları artık yalnızca veritabanı ekler; elle ekleme/değiştirme kapalı. Kalıcı silme yalnızca Site Sahibi.
drop policy if exists silinen_ekle on public.silinen_icerikler;
revoke insert, update on public.silinen_icerikler from authenticated;
drop policy if exists silinen_kalici_sil on public.silinen_icerikler;
create policy silinen_kalici_sil on public.silinen_icerikler for delete to authenticated
  using ((select public.is_owner()));

-- Kilit modu: kopya ekleme (silme/yayına taşıma sırasında) engellenmesin; silme ve değiştirme kilitli kalsın.
drop trigger if exists trg_kilit_koru on public.silinen_icerikler;
create trigger trg_kilit_koru before update or delete on public.silinen_icerikler
  for each statement execute function public.kilit_koru('yonetim');

-- Geri yükle (hedef seçimli).
drop function if exists public.silinen_geri_yukle(uuid);
create or replace function public.silinen_geri_yukle(p_id uuid, p_hedef text default 'bekleyen')
returns void language plpgsql security definer set search_path = public as $$
declare
  v jsonb;
  k text;
  v_taslak uuid;
  v_durum text;
begin
  if not public.is_admin_or_owner_gorebilir() then
    raise exception 'Geri yükleme yetkin yok.' using errcode = '42501';
  end if;
  if p_hedef is null or p_hedef not in ('bekleyen', 'duzeltme', 'iptal', 'taslak') then
    raise exception 'Geçersiz hedef.';
  end if;
  delete from public.silinen_icerikler where id = p_id returning veri into v;
  if v is null then raise exception 'Kayıt bulunamadı.'; end if;
  v := v || '{"yayin_durumu":"taslak"}'::jsonb;
  select string_agg(quote_ident(a.attname), ', ' order by a.attnum) into k
    from pg_attribute a
   where a.attrelid = 'public.taslak_icerikler'::regclass and a.attnum > 0
     and not a.attisdropped and a.attgenerated = '' and v ? a.attname;
  execute format('insert into public.taslak_icerikler (%s) select %s from jsonb_populate_record(null::public.taslak_icerikler, $1) returning id', k, k)
    into v_taslak using v;
  if p_hedef <> 'taslak' then
    v_durum := case p_hedef when 'bekleyen' then 'bekliyor' when 'duzeltme' then 'duzeltme_istendi' else 'iptal' end;
    insert into public.yazi_inceleme (taslak_id, durum, gonderen_id, karar_veren_id, karar_tarihi)
    values (v_taslak, v_durum,
            (select u.id from auth.users u where u.id = (v ->> 'created_by')::uuid),
            case when v_durum = 'bekliyor' then null else auth.uid() end,
            case when v_durum = 'bekliyor' then null else now() end)
    on conflict (taslak_id) do update set durum = excluded.durum, karar_veren_id = excluded.karar_veren_id, karar_tarihi = excluded.karar_tarihi, updated_at = now();
  end if;
end $$;
revoke all on function public.silinen_geri_yukle(uuid, text) from public, anon;
grant execute on function public.silinen_geri_yukle(uuid, text) to authenticated;
notify pgrst, 'reload schema';
