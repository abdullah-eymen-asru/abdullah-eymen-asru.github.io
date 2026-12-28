-- 0206_otomatik_bakim_yetkisi.sql — Panel › Otomatik Bakım sayfası için yönetici sürgüsü (varsayılan KAPALI).
-- Tekrar çalıştırılabilir. Gereksinim: 0195.

-- ---------- Yeni kapalı-varsayılan özellik: otomatik_bakim ----------
do $$
begin
  alter table public.ozellik_varsayilan_kapali drop constraint if exists ozellik_varsayilan_kapali_anahtar_chk;
  alter table public.ozellik_varsayilan_kapali
    add constraint ozellik_varsayilan_kapali_anahtar_chk check (ozellik_anahtari in (
      'hesap_silme_onayi', 'yetki_ayarlari', 'havastil', 'havastil_groq_kota', 'izleme_okuma_yonetimi',
      'kilitli_kasa_temizleme', 'duyuru_yonetimi', 'arac_transkript', 'arac_medya_donustur', 'arac_medya_indir', 'yonetim_medya_kota',
      'turnstile_sekmesi', 'silme_makbuzlari_sekmesi', 'kripto_pqc_sekmesi', 'arac_sunucu_uyandir', 'gundem_360', 'hesap_sorgu_yonetimi',
      'profil_belgeler', 'sistem_kotalari', 'otomatik_bakim'));
end $$;

create or replace function public.owner_kapali_ozellik_ayarla(p_ozellik text, p_rol text, p_acik boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Yetkisiz işlem: yalnızca Site Sahibi.'; end if;
  if p_ozellik is null or p_ozellik not in ('hesap_silme_onayi', 'yetki_ayarlari', 'havastil', 'havastil_groq_kota', 'izleme_okuma_yonetimi',
       'kilitli_kasa_temizleme', 'duyuru_yonetimi', 'arac_transkript', 'arac_medya_donustur', 'arac_medya_indir', 'yonetim_medya_kota',
       'turnstile_sekmesi', 'silme_makbuzlari_sekmesi', 'kripto_pqc_sekmesi', 'arac_sunucu_uyandir', 'gundem_360', 'hesap_sorgu_yonetimi',
       'profil_belgeler', 'sistem_kotalari', 'otomatik_bakim') then
    raise exception 'Geçersiz özellik anahtarı.';
  end if;
  if p_rol is null or p_rol not in ('owner', 'admin', 'manager', 'editor', 'special_user', 'user') then raise exception 'Geçersiz rol.'; end if;
  if p_rol = 'owner' and p_ozellik <> 'gundem_360' then raise exception 'Site Sahibi için bu özellik sürgüsü tanımlı değil.'; end if;
  if p_ozellik in ('hesap_silme_onayi', 'yetki_ayarlari') and p_rol in ('special_user', 'user') then raise exception 'Bu özellik üye rolleri için tanımlı değil.'; end if;
  if p_ozellik in ('havastil_groq_kota', 'izleme_okuma_yonetimi', 'kilitli_kasa_temizleme', 'duyuru_yonetimi', 'yonetim_medya_kota', 'turnstile_sekmesi',
                   'silme_makbuzlari_sekmesi', 'kripto_pqc_sekmesi', 'hesap_sorgu_yonetimi', 'profil_belgeler', 'sistem_kotalari', 'otomatik_bakim') and p_rol <> 'admin' then
    raise exception 'Bu özellik yalnızca Yönetici (admin) rolü için tanımlıdır.';
  end if;
  insert into public.ozellik_varsayilan_kapali as o (ozellik_anahtari, rol, acik, guncelleyen_id)
  values (p_ozellik, p_rol, coalesce(p_acik, false), auth.uid())
  on conflict (ozellik_anahtari, rol) do update
    set acik = excluded.acik, guncelleyen_id = excluded.guncelleyen_id, updated_at = now();
end $$;
revoke all on function public.owner_kapali_ozellik_ayarla(text, text, boolean) from public, anon;
grant execute on function public.owner_kapali_ozellik_ayarla(text, text, boolean) to authenticated;

create or replace function public.otomatik_bakim_yetkili()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select p.role = 'owner'
                      or (p.role = 'admin' and not coalesce(p.is_suspended, false) and not public.rol_kilitli('admin')
                          and coalesce((select o.acik from public.ozellik_varsayilan_kapali o
                                         where o.ozellik_anahtari = 'otomatik_bakim' and o.rol = 'admin'), false))
                     from public.profiles p where p.id = auth.uid()), false);
$$;
revoke all on function public.otomatik_bakim_yetkili() from public, anon;
grant execute on function public.otomatik_bakim_yetkili() to authenticated;

notify pgrst, 'reload schema';
