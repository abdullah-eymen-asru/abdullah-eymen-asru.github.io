-- 0189 — "Hesabım var mı?": hangi limitin dolduğunu söyleyen hız kontrolü + Dashboard CANLI durum özeti.
-- Idempotent (create or replace). Önceki fonksiyonlar (0187: hesap_var_mi_hiz) DEĞİŞMEZ; geriye dönük uyumludur.
-- Gizlilik: limit bilgisi yalnızca SAYAÇLARA bakar (kaç istek geldi); bu e-postanın bir hesabı olup olmadığını ASLA ifşa etmez.
-- Supabase Dashboard › SQL Editor'e yapıştırıp çalıştır.

-- 1) Hız kontrolü + neden. Dönüş: {"neden":"ok"|"eposta"|"ip"|"global","bekle_sn":<sn>}
--    neden='ok' ise istek sayaca YAZILIR (hesap_var_mi_hiz ile aynı davranış); aksi hâlde yazılmaz.
--    bekle_sn: ilgili sınıra takılan EN ESKİ isteğin 24 saatlik pencereden düşmesine kalan süre (yaklaşık, saniye).
create or replace function public.hesap_var_mi_hiz_nedeni(p_eposta_ozet text, p_ip_ozet text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare e integer; i integer; g integer; a public.hesap_sorgu_ayarlari; v_neden text := 'ok'; v_eski timestamptz;
begin
  select * into a from public.hesap_sorgu_ayarlari where id;
  delete from public.hesap_var_mi_istekleri where zaman < now() - interval '7 days';
  select count(*) into e from public.hesap_var_mi_istekleri where eposta_ozet = p_eposta_ozet and zaman > now() - interval '24 hours';
  select count(*) into i from public.hesap_var_mi_istekleri where ip_ozet = p_ip_ozet and zaman > now() - interval '24 hours';
  select count(*) into g from public.hesap_var_mi_istekleri where zaman > now() - interval '24 hours';
  if e >= coalesce(a.eposta_gunluk, 1) then v_neden := 'eposta';
  elsif i >= coalesce(a.ip_gunluk, 10) then v_neden := 'ip';
  elsif g >= coalesce(a.global_gunluk, 250) then v_neden := 'global';
  end if;
  if v_neden = 'ok' then
    insert into public.hesap_var_mi_istekleri (eposta_ozet, ip_ozet) values (p_eposta_ozet, p_ip_ozet);
    return jsonb_build_object('neden', 'ok', 'bekle_sn', 0);
  end if;
  select min(zaman) into v_eski from public.hesap_var_mi_istekleri
   where zaman > now() - interval '24 hours'
     and case v_neden when 'eposta' then eposta_ozet = p_eposta_ozet when 'ip' then ip_ozet = p_ip_ozet else true end;
  return jsonb_build_object('neden', v_neden,
    'bekle_sn', greatest(60, least(86400, ceil(extract(epoch from (coalesce(v_eski, now()) + interval '24 hours' - now())))::integer)));
end $$;
revoke all on function public.hesap_var_mi_hiz_nedeni(text, text) from public, anon, authenticated;
grant execute on function public.hesap_var_mi_hiz_nedeni(text, text) to service_role;

-- 2) Dashboard canlı durum (yalnızca Site Sahibi + yetkisi açık Yönetici; hesap_sorgu_yetkili ile aynı kapı).
create or replace function public.hesap_sorgu_canli_durum()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare a public.hesap_sorgu_ayarlari; v_e integer; v_i integer; v_g integer; v_engel jsonb;
begin
  if auth.uid() is null or not public.hesap_sorgu_yetkili() then raise exception 'Yetkisiz işlem.' using errcode = '42501'; end if;
  select * into a from public.hesap_sorgu_ayarlari where id;
  select coalesce(max(c), 0) into v_e from (select count(*) c from public.hesap_var_mi_istekleri where zaman > now() - interval '24 hours' and eposta_ozet is not null group by eposta_ozet) t;
  select coalesce(max(c), 0) into v_i from (select count(*) c from public.hesap_var_mi_istekleri where zaman > now() - interval '24 hours' and ip_ozet is not null group by ip_ozet) t;
  select count(*) into v_g from public.hesap_var_mi_istekleri where zaman > now() - interval '24 hours';
  select coalesce(jsonb_agg(jsonb_build_object('zaman', x.zaman, 'neden', case when x.eposta_hata in ('eposta', 'ip', 'global') then x.eposta_hata else 'diger' end, 'eposta_maske', x.eposta_maske) order by x.zaman desc), '[]'::jsonb)
    into v_engel from (select zaman, eposta_hata, eposta_maske from public.hesap_sorgu_makbuzlari where sonuc = 'engellendi' order by zaman desc limit 10) x;
  return jsonb_build_object(
    'acik', a.acik,
    'bugun_toplam', (select count(*) from public.hesap_sorgu_makbuzlari where zaman > now() - interval '24 hours'),
    'bugun_bulundu', (select count(*) from public.hesap_sorgu_makbuzlari where zaman > now() - interval '24 hours' and sonuc = 'bulundu'),
    'bugun_bulunamadi', (select count(*) from public.hesap_sorgu_makbuzlari where zaman > now() - interval '24 hours' and sonuc = 'bulunamadi'),
    'bugun_engellenen', (select count(*) from public.hesap_sorgu_makbuzlari where zaman > now() - interval '24 hours' and sonuc = 'engellendi'),
    'bugun_gonderilen', (select count(*) from public.hesap_sorgu_makbuzlari where zaman > now() - interval '24 hours' and eposta_durum = 'gonderildi'),
    'bugun_eposta_hatasi', (select count(*) from public.hesap_sorgu_makbuzlari where zaman > now() - interval '24 hours' and eposta_durum = 'hata'),
    'eposta_limit', a.eposta_gunluk, 'ip_limit', a.ip_gunluk, 'global_limit', a.global_gunluk,
    'en_yuksek_eposta', v_e, 'en_yuksek_ip', v_i, 'global_kullanilan', v_g,
    'son_engeller', v_engel, 'sunucu_utc', now());
end $$;
revoke all on function public.hesap_sorgu_canli_durum() from public, anon;
grant execute on function public.hesap_sorgu_canli_durum() to authenticated;
