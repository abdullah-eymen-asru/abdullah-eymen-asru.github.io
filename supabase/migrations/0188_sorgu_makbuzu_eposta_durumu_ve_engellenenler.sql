-- ============================================================================
-- 0188 — Veri Sorgu Makbuzu: e-posta gönderim durumu + engellenen (spam sınırı) denemelerin kaydı
-- Çalıştırma sırası: ... 0187 → 0188.  Tekrar çalıştırılabilir (idempotent).
-- Amaç: "Sorgu yaptım ama mail düşmedi" sorununu panelden görebilmek. Her makbuzda şunlar görünür:
--   • eposta_durum: gonderildi | hata | bekliyor | engellendi(sonuc) ; hata ise kısa neden (eposta_hata, sır içermez)
--   • Günlük sınıra takılan denemeler "Sınır aşıldı (mail gönderilmedi)" makbuzu olarak kaydedilir (günde en çok 200 adet; tablo şişirilemez).
-- ============================================================================
alter table public.hesap_sorgu_makbuzlari add column if not exists eposta_durum text not null default 'bekliyor';
alter table public.hesap_sorgu_makbuzlari add column if not exists eposta_hata text;
do $$
declare c record;
begin
  for c in select conname from pg_constraint where conrelid = 'public.hesap_sorgu_makbuzlari'::regclass and contype = 'c'
            and (pg_get_constraintdef(oid) ilike '%sonuc%' or pg_get_constraintdef(oid) ilike '%eposta_durum%') loop
    execute format('alter table public.hesap_sorgu_makbuzlari drop constraint %I', c.conname);
  end loop;
  alter table public.hesap_sorgu_makbuzlari add constraint hesap_sorgu_makbuzlari_sonuc_chk check (sonuc in ('bulundu', 'bulunamadi', 'engellendi'));
  alter table public.hesap_sorgu_makbuzlari add constraint hesap_sorgu_makbuzlari_durum_chk check (eposta_durum in ('bekliyor', 'gonderildi', 'hata', 'gonderilmedi'));
end $$;

-- Edge Function, mail gönderimi bitince durumu yazar (service_role).
create or replace function public.hesap_sorgu_makbuz_durum(p_referans text, p_gonderildi boolean, p_hata text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.hesap_sorgu_makbuzlari
     set eposta_durum = case when p_gonderildi then 'gonderildi' else 'hata' end,
         eposta_hata = case when p_gonderildi then null else left(coalesce(p_hata, 'bilinmeyen hata'), 200) end
   where referans = left(coalesce(p_referans, ''), 32) and sonuc <> 'engellendi';
end $$;
revoke all on function public.hesap_sorgu_makbuz_durum(text, boolean, text) from public, anon, authenticated;
grant execute on function public.hesap_sorgu_makbuz_durum(text, boolean, text) to service_role;

-- Günlük sınıra takılan deneme: hesap araması YAPILMAZ, mail GİTMEZ; yalnızca makbuz kaydı düşülür.
create or replace function public.hesap_sorgu_engel_yaz(p_referans text, p_eposta text, p_neden text default null)
returns void language plpgsql security definer set search_path = public as $$
declare yerel text; alan text; maske text;
begin
  if (select count(*) from public.hesap_sorgu_makbuzlari where sonuc = 'engellendi' and zaman > now() - interval '24 hours') >= 200 then return; end if;
  yerel := split_part(btrim(p_eposta), '@', 1); alan := split_part(btrim(p_eposta), '@', 2);
  maske := case when length(yerel) <= 2 then left(yerel, 1) else left(yerel, 2) end || '***@' || alan;
  insert into public.hesap_sorgu_makbuzlari (referans, eposta_maske, sonuc, eposta_durum, eposta_hata, zaman)
  values (left(coalesce(p_referans, ''), 32), left(maske, 120), 'engellendi', 'gonderilmedi', left(coalesce(p_neden, 'günlük sınır'), 200), now());
end $$;
revoke all on function public.hesap_sorgu_engel_yaz(text, text, text) from public, anon, authenticated;
grant execute on function public.hesap_sorgu_engel_yaz(text, text, text) to service_role;

create or replace function public.hesap_sorgu_makbuzlari_listele(
  p_arama text default null, p_sonuc text default null, p_baslangic timestamptz default null, p_bitis timestamptz default null,
  p_sira text default 'yeni', p_limit integer default 50, p_ofset integer default 0, p_sadece_dolan boolean default false)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_q text := nullif(btrim(coalesce(p_arama, '')), ''); v_kalip text; v_toplam bigint; v_satirlar jsonb; v_aralik interval;
        v_lim integer := greatest(1, least(coalesce(p_limit, 50), 500)); v_ofs integer := greatest(0, coalesce(p_ofset, 0));
begin
  if auth.uid() is null or not public.hesap_sorgu_yetkili() then raise exception 'Yetkisiz işlem.' using errcode = '42501'; end if;
  v_aralik := public._hesap_sorgu_saklama_araligi();
  v_kalip := case when v_q is null then null else '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%' end;
  select count(*) into v_toplam from public.hesap_sorgu_makbuzlari m
   where (v_q is null or m.referans ilike v_kalip or m.eposta_maske ilike v_kalip)
     and (p_sonuc is null or p_sonuc in ('', 'tumu') or m.sonuc = p_sonuc)
     and (p_baslangic is null or m.zaman >= p_baslangic) and (p_bitis is null or m.zaman < p_bitis)
     and (not coalesce(p_sadece_dolan, false) or m.zaman < now() - v_aralik);
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'referans', x.referans, 'eposta_maske', x.eposta_maske, 'sonuc', x.sonuc, 'zaman', x.zaman, 'eposta_durum', x.eposta_durum, 'eposta_hata', x.eposta_hata,
                                               'saklama_bitis', x.zaman + v_aralik, 'suresi_doldu', x.zaman < now() - v_aralik) order by x.sn), '[]'::jsonb)
    into v_satirlar
    from (select m.*, row_number() over (order by case when p_sira = 'eski' then m.zaman end asc, case when coalesce(p_sira, 'yeni') <> 'eski' then m.zaman end desc) as sn
            from public.hesap_sorgu_makbuzlari m
           where (v_q is null or m.referans ilike v_kalip or m.eposta_maske ilike v_kalip)
             and (p_sonuc is null or p_sonuc in ('', 'tumu') or m.sonuc = p_sonuc)
             and (p_baslangic is null or m.zaman >= p_baslangic) and (p_bitis is null or m.zaman < p_bitis)
             and (not coalesce(p_sadece_dolan, false) or m.zaman < now() - v_aralik)
           order by case when p_sira = 'eski' then m.zaman end asc, case when coalesce(p_sira, 'yeni') <> 'eski' then m.zaman end desc
           limit v_lim offset v_ofs) x;
  return jsonb_build_object('toplam', v_toplam, 'satirlar', v_satirlar, 'sunucu_utc', now());
end $$;
revoke all on function public.hesap_sorgu_makbuzlari_listele(text, text, timestamptz, timestamptz, text, integer, integer, boolean) from public, anon;
grant execute on function public.hesap_sorgu_makbuzlari_listele(text, text, timestamptz, timestamptz, text, integer, integer, boolean) to authenticated;

create or replace function public.hesap_sorgu_ayarlari_oku()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a public.hesap_sorgu_ayarlari;
begin
  if auth.uid() is null or not public.hesap_sorgu_yetkili() then raise exception 'Yetkisiz işlem.' using errcode = '42501'; end if;
  select * into a from public.hesap_sorgu_ayarlari where id;
  return jsonb_build_object(
    'acik', a.acik, 'turnstile', a.turnstile,
    'saklama_deger', a.saklama_deger, 'saklama_birim', a.saklama_birim, 'otomatik_sil', a.otomatik_sil,
    'eposta_gunluk', a.eposta_gunluk, 'ip_gunluk', a.ip_gunluk, 'global_gunluk', a.global_gunluk,
    'toplam', (select count(*) from public.hesap_sorgu_makbuzlari),
    'suresi_dolan', (select count(*) from public.hesap_sorgu_makbuzlari m where m.zaman < now() - public._hesap_sorgu_saklama_araligi()),
    'bugun_istek', (select count(*) from public.hesap_var_mi_istekleri where zaman > now() - interval '24 hours'),
    'engellenen_24s', (select count(*) from public.hesap_sorgu_makbuzlari where sonuc = 'engellendi' and zaman > now() - interval '24 hours'),
    'mail_hatali_24s', (select count(*) from public.hesap_sorgu_makbuzlari where eposta_durum = 'hata' and zaman > now() - interval '24 hours'),
    'sunucu_utc', now());
end $$;
revoke all on function public.hesap_sorgu_ayarlari_oku() from public, anon;
grant execute on function public.hesap_sorgu_ayarlari_oku() to authenticated;
