-- ============================================================================
-- 0172 — kripto_gecis_durumu(): sayaçlar BİRİMİYLE netleştirildi (idempotent; create or replace)
-- ============================================================================
-- Önceki sürümde 2FA yedek kodları SATIR sayılıyordu (her kullanıcıda 8 satır) → "kaç kullanıcı" sorusuna yanlış okunabiliyordu.
-- Artık birimler: not_kasasi = kullanıcı (kasa başına bir satır) · kurtarma_kiti = kullanıcı · yedek_kodlari = KULLANILMAMIŞ kodu olan kullanıcı
-- · silme_makbuzlari = makbuz (her silme işlemi bir makbuz). 'kullanici_toplam' = kayıtlı üye sayısı (oran/bağlam için).
-- Yalnızca sayılar döner; anahtar/özet/kimlik dönmez. Yetki: kripto_pqc_yetkili() (0171).
-- ============================================================================
create or replace function public.kripto_gecis_durumu()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.kripto_pqc_yetkili() then raise exception 'Yetkisiz işlem.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'not_kasasi', coalesce((select jsonb_object_agg(a, n) from (select kdf_alg as a, count(*) as n from public.not_kasasi group by 1) t), '{}'::jsonb),
    'kurtarma_kiti', coalesce((select jsonb_object_agg(a, n) from (select coalesce(kit_kdf_alg, 'PBKDF2-SHA256') as a, count(*) as n
                                                                   from public.e2ee_kullanici_anahtarlari where kit_sarili is not null group by 1) t), '{}'::jsonb),
    'yedek_kodlari', coalesce((select jsonb_object_agg(a, n) from (select hash_alg as a, count(distinct user_id) as n
                                                                   from public.mfa_yedek_kodlar where not coalesce(kullanildi_mi, false) group by 1) t), '{}'::jsonb),
    'silme_makbuzlari', coalesce((select jsonb_object_agg(a, n) from (select belge_hash_alg as a, count(*) as n from public.silme_makbuzlari group by 1) t), '{}'::jsonb),
    'kullanici_toplam', (select count(*) from public.profiles),
    'olcum_zamani', now()
  );
end $$;
revoke all on function public.kripto_gecis_durumu() from public, anon;
grant execute on function public.kripto_gecis_durumu() to authenticated;
