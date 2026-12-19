-- ============================================================================
-- 0173 — HavaStil: "düzeltmenin sönümlendiği süre" artık DAKİKA olarak saklanır (10 dk – 24 saat)
-- Önkoşul: 0147, 0148. Tekrar çalıştırılabilir (idempotent).
--
-- Neden: eski alan yalnızca tam saat (1–6) alıyordu. Yeni sütun duzeltme_dk dakika/saat/gün girişini destekler (arayüz bunu dakikaya çevirir).
-- Geriye dönük uyum: eski duzeltme_saat sütunu KALIR ve her kayıtta duzeltme_dk'dan türetilir (1–6 saate yuvarlanıp sıkıştırılır);
-- eski bir sayfa/istemci hâlâ duzeltme_saat gönderirse dakikaya çevrilir.
-- ============================================================================

alter table public.hava_kaynak_ayar add column if not exists duzeltme_dk integer;
update public.hava_kaynak_ayar set duzeltme_dk = duzeltme_saat * 60 where duzeltme_dk is null;
alter table public.hava_kaynak_ayar alter column duzeltme_dk set default 180;
alter table public.hava_kaynak_ayar alter column duzeltme_dk set not null;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'hava_kaynak_ayar_duzeltme_dk_aralik' and conrelid = 'public.hava_kaynak_ayar'::regclass) then
    alter table public.hava_kaynak_ayar add constraint hava_kaynak_ayar_duzeltme_dk_aralik check (duzeltme_dk between 10 and 1440);
  end if;
end $$;

create or replace function public.hava_kaynak_ayar_oku()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_yonetici boolean;
begin
  if auth.uid() is null then return null; end if;
  v_yonetici := coalesce(public._om_yonetici(), false);
  if not (v_yonetici or coalesce(public.havastil_yetkisi_var_mi(), false)) then return null; end if;
  return (select jsonb_build_object(
    'gozlem_sira', to_jsonb(a.gozlem_sira), 'gozlem_acik', jsonb_build_object('mgm', a.mgm_acik, 'metar', a.metar_acik),
    'kalite_istasyon_acik', a.kalite_istasyon_acik,
    'openaq_site_anahtari_tanimli', (a.openaq_site_anahtari_tanimli or exists (select 1 from public.hava_site_anahtar s where s.saglayici = 'openaq')),
    'kendi_anahtar_izni', a.kendi_anahtar_izni, 'yaricap_km', a.yaricap_km, 'tazelik_dk', a.tazelik_dk,
    'aciklama', case when v_yonetici then a.aciklama else null end,
    'guncelleme', case when v_yonetici then a.guncelleme else null end,
    'dogrulama_acik', a.dogrulama_acik, 'duzeltme_acik', a.duzeltme_acik, 'duzeltme_saat', a.duzeltme_saat, 'duzeltme_dk', a.duzeltme_dk)
  from public.hava_kaynak_ayar a where a.id);
end $$;
revoke all on function public.hava_kaynak_ayar_oku() from public, anon;
grant execute on function public.hava_kaynak_ayar_oku() to authenticated;

create or replace function public.hava_kaynak_ayar_kaydet(p_ayar jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare v_sira text[]; v_yar integer; v_taze integer; v_dk integer;
begin
  if not public._om_yonetici() then raise exception 'Yetkisiz işlem.' using errcode = '42501'; end if;
  if p_ayar is null or jsonb_typeof(p_ayar) <> 'object' then raise exception 'Ayar nesnesi geçersiz.'; end if;
  select array_agg(x) into v_sira from jsonb_array_elements_text(coalesce(p_ayar -> 'gozlem_sira', '["mgm","metar"]'::jsonb)) x;
  if v_sira is null or not (v_sira <@ array['mgm', 'metar']) or cardinality(v_sira) not between 1 and 2 then raise exception 'Gözlem sırası yalnızca mgm ve metar içerebilir.'; end if;
  v_yar := coalesce((p_ayar ->> 'yaricap_km')::integer, 25); v_taze := coalesce((p_ayar ->> 'tazelik_dk')::integer, 180);
  v_dk := coalesce((p_ayar ->> 'duzeltme_dk')::integer, (p_ayar ->> 'duzeltme_saat')::integer * 60, 180);   -- eski istemci yalnızca saat gönderir
  if v_yar not between 1 and 25 then raise exception 'Yarıçap 1–25 km olmalı.'; end if;
  if v_taze not between 30 and 1440 then raise exception 'Tazelik 30–1440 dakika olmalı.'; end if;
  if v_dk not between 10 and 1440 then raise exception 'Düzeltme süresi 10 dakika – 24 saat olmalı.'; end if;
  update public.hava_kaynak_ayar set
    gozlem_sira = v_sira,
    mgm_acik = coalesce((p_ayar -> 'gozlem_acik' ->> 'mgm')::boolean, false),
    metar_acik = coalesce((p_ayar -> 'gozlem_acik' ->> 'metar')::boolean, true),
    kalite_istasyon_acik = coalesce((p_ayar ->> 'kalite_istasyon_acik')::boolean, true),
    openaq_site_anahtari_tanimli = coalesce((p_ayar ->> 'openaq_site_anahtari_tanimli')::boolean, false),
    kendi_anahtar_izni = coalesce((p_ayar ->> 'kendi_anahtar_izni')::boolean, true),
    dogrulama_acik = coalesce((p_ayar ->> 'dogrulama_acik')::boolean, true),
    duzeltme_acik = coalesce((p_ayar ->> 'duzeltme_acik')::boolean, true),
    duzeltme_dk = v_dk,
    duzeltme_saat = least(6, greatest(1, ceil(v_dk / 60.0)::integer)),
    yaricap_km = v_yar, tazelik_dk = v_taze,
    aciklama = nullif(btrim(coalesce(p_ayar ->> 'aciklama', '')), ''), guncelleme = now(), guncelleyen = auth.uid()
  where id;
end $$;
revoke all on function public.hava_kaynak_ayar_kaydet(jsonb) from public, anon;
grant execute on function public.hava_kaynak_ayar_kaydet(jsonb) to authenticated;

-- ============================================================================
-- BİTTİ. Etki: düzeltme süresi 10 dk – 24 saat arası, dakika hassasiyetinde. Başka bir adım gerekmez.
-- ============================================================================
