-- ============================================================================
-- 0174 — "SUNUCUYU UYANDIR" ÖZELLİĞİ (Yetki Ayarları › Özellikler)
-- ============================================================================
-- Render gibi ücretsiz sunucular boşta uyur; ilk istek 30-60 sn bekler. "Sunucuyu uyandır" düğmesi sunucuyu önceden ısıtır.
-- Anahtar 'arac_sunucu_uyandir': Site Sahibi her zaman; Yönetici/Yönetici Yrd./Editör/Özel Üye/Üye rolleri için Özellikler'den
-- aç/kapa. Varsayılan: sunucu araçlarından (medya indirici / belge dönüştürücü) birine zaten açık olan roller için AÇIK tohumlanır
-- (mevcut kullanıcıların işi bozulmasın); diğer roller KAPALI (satır yok = kapalı, fail-closed).
-- Idempotent.
-- ============================================================================
do $$
begin
  alter table public.ozellik_varsayilan_kapali drop constraint if exists ozellik_varsayilan_kapali_anahtar_chk;
  alter table public.ozellik_varsayilan_kapali
    add constraint ozellik_varsayilan_kapali_anahtar_chk check (ozellik_anahtari in (
      'hesap_silme_onayi', 'yetki_ayarlari', 'havastil', 'havastil_groq_kota', 'izleme_okuma_yonetimi',
      'kilitli_kasa_temizleme', 'duyuru_yonetimi', 'arac_transkript', 'arac_medya_donustur', 'arac_medya_indir', 'yonetim_medya_kota',
      'turnstile_sekmesi', 'silme_makbuzlari_sekmesi', 'kripto_pqc_sekmesi', 'arac_sunucu_uyandir'));
end $$;

create or replace function public.owner_kapali_ozellik_ayarla(p_ozellik text, p_rol text, p_acik boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Yetkisiz işlem: yalnızca Site Sahibi.'; end if;
  if p_ozellik is null or p_ozellik not in ('hesap_silme_onayi', 'yetki_ayarlari', 'havastil', 'havastil_groq_kota', 'izleme_okuma_yonetimi',
       'kilitli_kasa_temizleme', 'duyuru_yonetimi', 'arac_transkript', 'arac_medya_donustur', 'arac_medya_indir', 'yonetim_medya_kota',
       'turnstile_sekmesi', 'silme_makbuzlari_sekmesi', 'kripto_pqc_sekmesi', 'arac_sunucu_uyandir') then
    raise exception 'Geçersiz özellik anahtarı.';
  end if;
  if p_rol is null or p_rol not in ('admin', 'manager', 'editor', 'special_user', 'user') then raise exception 'Geçersiz rol.'; end if;
  if p_ozellik in ('hesap_silme_onayi', 'yetki_ayarlari') and p_rol in ('special_user', 'user') then raise exception 'Bu özellik üye rolleri için tanımlı değil.'; end if;
  if p_ozellik in ('havastil_groq_kota', 'izleme_okuma_yonetimi', 'kilitli_kasa_temizleme', 'duyuru_yonetimi', 'yonetim_medya_kota', 'turnstile_sekmesi', 'silme_makbuzlari_sekmesi', 'kripto_pqc_sekmesi') and p_rol <> 'admin' then
    raise exception 'Bu özellik yalnızca Yönetici (admin) rolü için tanımlıdır.';
  end if;
  insert into public.ozellik_varsayilan_kapali as o (ozellik_anahtari, rol, acik, guncelleyen_id)
  values (p_ozellik, p_rol, coalesce(p_acik, false), auth.uid())
  on conflict (ozellik_anahtari, rol) do update
    set acik = excluded.acik, guncelleyen_id = excluded.guncelleyen_id, updated_at = now();
end $$;
revoke all on function public.owner_kapali_ozellik_ayarla(text, text, boolean) from public, anon;
grant execute on function public.owner_kapali_ozellik_ayarla(text, text, boolean) to authenticated;

-- Tohum: sunucu araçlarından birine açık roller için açık (yalnızca henüz satır yoksa).
insert into public.ozellik_varsayilan_kapali (ozellik_anahtari, rol, acik)
select 'arac_sunucu_uyandir', o.rol, true
  from public.ozellik_varsayilan_kapali o
 where o.ozellik_anahtari in ('arac_medya_indir', 'arac_medya_donustur') and o.acik
 group by o.rol
on conflict (ozellik_anahtari, rol) do nothing;

-- arac_yetkisi_var_mi: 'sunucu_uyandir' eklendi (diğer araçların davranışı aynen korunur).
create or replace function public.arac_yetkisi_var_mi(p_arac text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select p.role = 'owner'
        or (p_arac in ('transkript', 'medya_donustur', 'medya_indir', 'sunucu_uyandir')
            and p.role <> 'demo'
            and not coalesce(p.is_suspended, false)
            and exists (select 1 from public.ozellik_varsayilan_kapali o
                         where o.ozellik_anahtari = 'arac_' || p_arac and o.rol = p.role and o.acik))
    from public.profiles p where p.id = auth.uid()
  ), false);
$$;
revoke all on function public.arac_yetkisi_var_mi(text) from public, anon;
grant execute on function public.arac_yetkisi_var_mi(text) to authenticated;
