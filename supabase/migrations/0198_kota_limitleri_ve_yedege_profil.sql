-- 0198: (1) Supabase kota SINIRLARI düzenlenebilir (ücretli plana geçince) + (2) Sistem yedeğine PROFIL. Idempotent.
-- Önkoşul: 0195 (sistem_kota_yetkili), 0194 (profil_ayar / profil_kayitlari.is_public), 0176 (sistem_export_plan sarmalayıcı deseni).

-- ---------- 1) Kota limitleri ----------
create table if not exists public.sistem_kota_limitleri (
  anahtar text primary key check (anahtar in ('plan_adi','db_bayt','depo_bayt','mau','egress_bayt','edge_cagri','realtime_mesaj','realtime_es_zamanli')),
  deger numeric check (deger is null or deger >= 0),
  metin text check (metin is null or char_length(metin) <= 40),
  guncelleyen uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.sistem_kota_limitleri enable row level security;
revoke all on public.sistem_kota_limitleri from public, anon, authenticated;

create or replace function public.sistem_kota_limitleri_oku()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.sistem_kota_yetkili() then raise exception 'Yetkisiz işlem.' using errcode = '42501'; end if;
  return coalesce((select jsonb_object_agg(anahtar, jsonb_build_object('deger', deger, 'metin', metin)) from public.sistem_kota_limitleri), '{}'::jsonb);
end $$;
revoke all on function public.sistem_kota_limitleri_oku() from public, anon;
grant execute on function public.sistem_kota_limitleri_oku() to authenticated;

-- p_deger null ve p_metin null → o anahtar silinir (Ücretsiz plan varsayılanına döner).
create or replace function public.sistem_kota_limiti_yaz(p_anahtar text, p_deger numeric default null, p_metin text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.sistem_kota_yetkili() then raise exception 'Yetkisiz işlem.' using errcode = '42501'; end if;
  if p_deger is null and p_metin is null then
    delete from public.sistem_kota_limitleri where anahtar = p_anahtar; return;
  end if;
  insert into public.sistem_kota_limitleri (anahtar, deger, metin, guncelleyen) values (p_anahtar, p_deger, left(p_metin, 40), auth.uid())
  on conflict (anahtar) do update set deger = excluded.deger, metin = excluded.metin, guncelleyen = excluded.guncelleyen, updated_at = now();
end $$;
revoke all on function public.sistem_kota_limiti_yaz(text, numeric, text) from public, anon;
grant execute on function public.sistem_kota_limiti_yaz(text, numeric, text) to authenticated;

-- ---------- 2) Sistem yedeğine Profil ----------
do $y$
begin
  -- 2a) Veritabanı tabloları: profil_ayar + profil_kayitlari (yalnızca Profil yetkilisi; 'veritabani' bileşeni, TÜM SİSTEM kapsamı)
  if to_regprocedure('public.sistem_export_plan(public.sistem_export_loglari)') is not null then
    if to_regprocedure('public.sistem_export_plan_profil_oncesi(public.sistem_export_loglari)') is null then
      alter function public.sistem_export_plan(public.sistem_export_loglari) rename to sistem_export_plan_profil_oncesi;
    end if;
    create or replace function public.sistem_export_plan(l public.sistem_export_loglari)
    returns table (tablo text, hedef text, kapsam text, kosul text)
    language sql stable security definer set search_path = public as $b$
      select * from public.sistem_export_plan_profil_oncesi(l)
      union all
      select t.tablo::text, 'veritabani'::text, 'tum'::text, 'true'::text
        from (values ('profil_ayar'), ('profil_kayitlari')) t(tablo)
       where to_regclass('public.' || t.tablo) is not null
         and l.kapsam = 'tum' and l.indirilen_bilesenler ? 'veritabani' and public.profil_yetkili()
         and not exists (select 1 from public.sistem_export_plan_profil_oncesi(l) o where o.tablo = t.tablo)
    $b$;
    revoke all on function public.sistem_export_plan(public.sistem_export_loglari) from public, anon, authenticated;
    revoke all on function public.sistem_export_plan_profil_oncesi(public.sistem_export_loglari) from public, anon, authenticated;
  end if;

  -- 2b) R2 dosyaları: profil belge dosyaları 'arsiv' kaynağıyla (Worker'ın /r2/dosya okuması aynı listeye bakar)
  if to_regprocedure('public.sistem_export_r2_listesi(uuid)') is not null then
    if to_regprocedure('public.sistem_export_r2_listesi_profil_oncesi(uuid)') is null then
      alter function public.sistem_export_r2_listesi(uuid) rename to sistem_export_r2_listesi_profil_oncesi;
    end if;
    create or replace function public.sistem_export_r2_listesi(p_id uuid)
    returns table (kaynak text, anahtar text, ad text, boyut bigint, sifreli boolean)
    language plpgsql stable security definer set search_path = public as $b$
    declare l public.sistem_export_loglari;
    begin
      return query select * from public.sistem_export_r2_listesi_profil_oncesi(p_id);
      l := public.sistem_export_oturum_al(p_id);
      if l.kapsam = 'tum' and l.indirilen_bilesenler ? 'r2' and public.profil_yetkili() and to_regclass('public.profil_kayitlari') is not null then
        return query
        select 'arsiv'::text,
               (case when k.is_public then 'public' else 'private' end) || '/profil/belgeler/' || k.id || '/' || (d->>'ad'),
               'profil/' || k.id || '/' || (d->>'ad'),
               coalesce((d->>'boyut')::bigint, 0), false
          from public.profil_kayitlari k
          cross join lateral jsonb_array_elements(coalesce(k.veri->'dosyalar', '[]'::jsonb)) d
         where k.bolum = 'belgeler' and k.tur = 'oge' and coalesce(d->>'ad', '') <> '';
      end if;
    end $b$;
    revoke all on function public.sistem_export_r2_listesi(uuid) from public, anon;
    grant execute on function public.sistem_export_r2_listesi(uuid) to authenticated;
    revoke all on function public.sistem_export_r2_listesi_profil_oncesi(uuid) from public, anon, authenticated;
  end if;
exception when others then
  raise notice '0198: yedek kapsamı güncellenemedi: %', sqlerrm;
end $y$;
