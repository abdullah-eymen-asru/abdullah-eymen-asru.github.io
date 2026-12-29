-- 0207: "Silinenler" → Geri yükle hatası.
-- Neden: taslak_icerikler.arama_metni üretilen (generated) bir sütun; 0205'teki "insert ... select *" ona da değer yazmaya
-- çalıştığı için veritabanı işlemi reddediyordu. Artık yalnızca yazılabilir sütunlar aktarılır. Silinenlerdeki kayıtlar korunur.
create or replace function public.silinen_geri_yukle(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v jsonb;
  k text;
begin
  if not public.is_admin_or_owner_gorebilir() then
    raise exception 'Geri yükleme yetkin yok.' using errcode = '42501';
  end if;
  delete from public.silinen_icerikler where id = p_id returning veri into v;
  if v is null then raise exception 'Kayıt bulunamadı.'; end if;
  -- Yedekte bulunan ve elle yazılabilen sütunlar (sonradan eklenen sütunlar varsayılan değerini alır).
  select string_agg(quote_ident(a.attname), ', ' order by a.attnum) into k
    from pg_attribute a
   where a.attrelid = 'public.taslak_icerikler'::regclass and a.attnum > 0
     and not a.attisdropped and a.attgenerated = '' and v ? a.attname;
  execute format('insert into public.taslak_icerikler (%s) select %s from jsonb_populate_record(null::public.taslak_icerikler, $1)', k, k) using v;
end;
$$;
revoke all on function public.silinen_geri_yukle(uuid) from public, anon;
grant execute on function public.silinen_geri_yukle(uuid) to authenticated;
-- "Silinenler" listesine yalnızca içerik yazabilen roller kayıt ekleyebilir (önceden her üye ekleyebiliyordu).
drop policy if exists silinen_ekle on public.silinen_icerikler;
create policy silinen_ekle on public.silinen_icerikler for insert to authenticated
  with check (silen = (select auth.uid()) and (select public.is_editor_or_admin()));
notify pgrst, 'reload schema';
