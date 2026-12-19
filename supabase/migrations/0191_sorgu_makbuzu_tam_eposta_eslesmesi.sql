-- ============================================================================
-- 0191 — Veri Sorgu Makbuzu: TAM e-posta eşleşmesi (Silme Makbuzu'ndaki gibi, KVKK uyumlu)
-- Çalıştırma sırası: ... 0189 → 0190 → 0191.  Tekrar çalıştırılabilir (idempotent).
-- Yöntem: e-posta ADRESİ saklanmaz (yalnızca maskeli hali: "ab***@gmail.com"). Bunun yanında Silme Makbuzu'ndakiyle AYNI tuzlu, geri döndürülemez
-- özet (eposta_kimlik_hash) saklanır. Yetkili, arama kutusuna tam adresi yazınca özet sunucuda hesaplanır ve yalnızca o adresin makbuzları listelenir.
-- NOT: Bu migration'dan ÖNCE oluşan makbuzların özeti yoktur (adres zaten saklanmıyordu). Onlar tam adres yazılınca MASKELİ biçimle (ab***@alan.com) eşleştirilir:
--      aynı maskeyi paylaşan başka adresler de çıkabilir (olası eşleşme); yeni makbuzlar ise yalnız tam özetle, kesin eşleşir.
-- ============================================================================
alter table public.hesap_sorgu_makbuzlari add column if not exists eposta_kimlik_hash text;
create index if not exists hesap_sorgu_makbuzlari_kimlik on public.hesap_sorgu_makbuzlari (eposta_kimlik_hash);

-- Maske hesabı tek yerde (yazma ve arama aynı kuralı kullanır)
create or replace function public._hesap_sorgu_maske(p_eposta text)
returns text language sql immutable set search_path = public as $$
  select case when length(split_part(btrim($1), '@', 1)) <= 2 then left(split_part(btrim($1), '@', 1), 1) else left(split_part(btrim($1), '@', 1), 2) end
         || '***@' || split_part(btrim($1), '@', 2)
$$;
revoke all on function public._hesap_sorgu_maske(text) from public, anon, authenticated;

create or replace function public.hesap_sorgu_makbuz_yaz(p_referans text, p_eposta text, p_bulundu boolean, p_zaman timestamptz default now())
returns void language plpgsql security definer set search_path = public as $$
declare yerel text; alan text; maske text;
begin
  yerel := split_part(btrim(p_eposta), '@', 1); alan := split_part(btrim(p_eposta), '@', 2);
  maske := case when length(yerel) <= 2 then left(yerel, 1) else left(yerel, 2) end || '***@' || alan;
  insert into public.hesap_sorgu_makbuzlari (referans, eposta_maske, sonuc, zaman, eposta_kimlik_hash)
  values (left(coalesce(p_referans, ''), 32), left(maske, 120), case when p_bulundu then 'bulundu' else 'bulunamadi' end, coalesce(p_zaman, now()),
          public._silme_kimlik_hash(p_eposta, null));
  perform public._hesap_sorgu_temizle();
end $$;
revoke all on function public.hesap_sorgu_makbuz_yaz(text, text, boolean, timestamptz) from public, anon, authenticated;
grant execute on function public.hesap_sorgu_makbuz_yaz(text, text, boolean, timestamptz) to service_role;

create or replace function public.hesap_sorgu_engel_yaz(p_referans text, p_eposta text, p_neden text default null)
returns void language plpgsql security definer set search_path = public as $$
declare yerel text; alan text; maske text;
begin
  if (select count(*) from public.hesap_sorgu_makbuzlari where sonuc = 'engellendi' and zaman > now() - interval '24 hours') >= 200 then return; end if;
  yerel := split_part(btrim(p_eposta), '@', 1); alan := split_part(btrim(p_eposta), '@', 2);
  maske := case when length(yerel) <= 2 then left(yerel, 1) else left(yerel, 2) end || '***@' || alan;
  insert into public.hesap_sorgu_makbuzlari (referans, eposta_maske, sonuc, eposta_durum, eposta_hata, zaman, eposta_kimlik_hash)
  values (left(coalesce(p_referans, ''), 32), left(maske, 120), 'engellendi', 'gonderilmedi', left(coalesce(p_neden, 'günlük sınır'), 200), now(), public._silme_kimlik_hash(p_eposta, null));
end $$;
revoke all on function public.hesap_sorgu_engel_yaz(text, text, text) from public, anon, authenticated;
grant execute on function public.hesap_sorgu_engel_yaz(text, text, text) to service_role;

create or replace function public.hesap_sorgu_makbuzlari_listele(
  p_arama text default null, p_sonuc text default null, p_baslangic timestamptz default null, p_bitis timestamptz default null,
  p_sira text default 'yeni', p_limit integer default 50, p_ofset integer default 0, p_sadece_dolan boolean default false)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_q text := nullif(btrim(coalesce(p_arama, '')), ''); v_kalip text; v_toplam bigint; v_satirlar jsonb; v_aralik interval; v_hash text; v_maske text; v_tur text := 'metin';
        v_lim integer := greatest(1, least(coalesce(p_limit, 50), 500)); v_ofs integer := greatest(0, coalesce(p_ofset, 0));
begin
  if auth.uid() is null or not public.hesap_sorgu_yetkili() then raise exception 'Yetkisiz işlem.' using errcode = '42501'; end if;
  v_aralik := public._hesap_sorgu_saklama_araligi();
  if v_q is null then v_tur := 'yok';
  elsif v_q ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then v_hash := public._silme_kimlik_hash(v_q, null); v_maske := public._hesap_sorgu_maske(v_q); v_tur := 'eposta';   -- tam adres: yalnızca tuzlu özet hesaplanır, adres yazılmaz
  end if;
  v_kalip := case when v_q is null then null else '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%' end;
  select count(*) into v_toplam from public.hesap_sorgu_makbuzlari m
   where (v_q is null or (v_tur = 'eposta' and (m.eposta_kimlik_hash = v_hash or (m.eposta_kimlik_hash is null and lower(m.eposta_maske) = lower(v_maske)))) or (v_tur <> 'eposta' and (m.referans ilike v_kalip or m.eposta_maske ilike v_kalip)))
     and (p_sonuc is null or p_sonuc in ('', 'tumu') or m.sonuc = p_sonuc)
     and (p_baslangic is null or m.zaman >= p_baslangic) and (p_bitis is null or m.zaman < p_bitis)
     and (not coalesce(p_sadece_dolan, false) or m.zaman < now() - v_aralik);
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'referans', x.referans, 'eposta_maske', x.eposta_maske, 'sonuc', x.sonuc, 'zaman', x.zaman, 'eposta_durum', x.eposta_durum, 'eposta_hata', x.eposta_hata,
                                               'saklama_bitis', x.zaman + v_aralik, 'suresi_doldu', x.zaman < now() - v_aralik) order by x.sn), '[]'::jsonb)
    into v_satirlar
    from (select m.*, row_number() over (order by case when p_sira = 'eski' then m.zaman end asc, case when coalesce(p_sira, 'yeni') <> 'eski' then m.zaman end desc) as sn
            from public.hesap_sorgu_makbuzlari m
           where (v_q is null or (v_tur = 'eposta' and (m.eposta_kimlik_hash = v_hash or (m.eposta_kimlik_hash is null and lower(m.eposta_maske) = lower(v_maske)))) or (v_tur <> 'eposta' and (m.referans ilike v_kalip or m.eposta_maske ilike v_kalip)))
             and (p_sonuc is null or p_sonuc in ('', 'tumu') or m.sonuc = p_sonuc)
             and (p_baslangic is null or m.zaman >= p_baslangic) and (p_bitis is null or m.zaman < p_bitis)
             and (not coalesce(p_sadece_dolan, false) or m.zaman < now() - v_aralik)
           order by case when p_sira = 'eski' then m.zaman end asc, case when coalesce(p_sira, 'yeni') <> 'eski' then m.zaman end desc
           limit v_lim offset v_ofs) x;
  return jsonb_build_object('toplam', v_toplam, 'satirlar', v_satirlar, 'sunucu_utc', now(), 'arama_turu', v_tur);
end $$;
revoke all on function public.hesap_sorgu_makbuzlari_listele(text, text, timestamptz, timestamptz, text, integer, integer, boolean) from public, anon;
grant execute on function public.hesap_sorgu_makbuzlari_listele(text, text, timestamptz, timestamptz, text, integer, integer, boolean) to authenticated;
