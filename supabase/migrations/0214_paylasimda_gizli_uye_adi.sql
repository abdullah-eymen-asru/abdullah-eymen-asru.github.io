-- 0214: Akademik paylaşım sayfası, gizlenen üyenin ADINI yine de gösteriyordu (0156 süzgeci bu satırı yakalamamıştı).
-- Kaynaklar zaten gizliydi; artık ad da gizli. Tekrar çalıştırmak güvenlidir.
do $$
declare v text := pg_get_functiondef('public.akademik_paylasim_getir(text)'::regprocedure);
        eski text := 'into v_sahip from public.profiles where id = p.user_id;';
        yeni text := 'into v_sahip from public.profiles where id = p.user_id and not public.gizli_satir_mi(id);';
begin
  if position(yeni in v) > 0 then return; end if;                       -- zaten uygulanmış
  if position(eski in v) = 0 then raise exception '0214: beklenen satır bulunamadı; akademik_paylasim_getir değişmiş.'; end if;
  execute replace(v, eski, yeni);
end $$;
