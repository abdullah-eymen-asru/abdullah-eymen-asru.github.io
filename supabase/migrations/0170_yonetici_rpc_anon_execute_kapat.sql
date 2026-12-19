-- ============================================================================
-- 0170 — SAVUNMA DERİNLİĞİ: yönetici/owner RPC'lerinde anon/PUBLIC EXECUTE yetkisini kapat
-- ============================================================================
-- Bulgu: aşağıdaki SECURITY DEFINER fonksiyonlar oluşturulurken anon/PUBLIC'ten EXECUTE geri alınmamıştı (Postgres varsayılanı: PUBLIC çalıştırabilir;
-- Supabase ayrıca anon'a varsayılan yetki verir). Fonksiyonların İÇİNDE rol/oturum denetimi olduğu için sömürülebilir bir açık yoktu; ancak
-- anonim istemcinin bu uçları hiç çağırabilmemesi gerekir (saldırı yüzeyi + hata mesajı/zamanlama sızıntısı + ileride yanlışlıkla denetim
-- eksik bırakılırsa ilk savunma hattı).
-- Politikalarda (RLS) kullanılan yardımcılar (is_admin, is_owner, ozellik_erisimi_var_mi, ...) BİLEREK dokunulmadı: anon rolü politika
-- ifadelerinde bunları değerlendirebilmelidir.
-- İstemci yalnızca giriş yapmış (authenticated) kullanıcıyla çağırır; authenticated + service_role yetkisi açıkça yeniden verilir.
-- Idempotent: tekrar çalıştırılabilir; var olmayan fonksiyon sessizce atlanır.
-- ============================================================================
do $$
declare r record;
begin
  for r in
    select p.oid::regprocedure as sig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in (
         'admin_askiya_al', 'admin_denetim_oy_geri_al', 'admin_denetim_oy_kullan', 'admin_listesi_getir', 'admin_sahip_talebi_oy_kullan',
         'admin_taslak_onayla', 'denetim_vakalarini_listele', 'denetim_vakasi_sil', 'guvenlik_admin_listesi_getir',
         'owner_denetim_karar', 'owner_denetim_kaydi_sil', 'owner_denetim_kayitlarini_temizle', 'owner_kayitlari_ac_kapat',
         'owner_kendi_rolunu_dusur', 'owner_kilit_modu_ayarla', 'owner_ozellik_erisimi_ayarla', 'owner_rolu_ver',
         'ozellik_erisimlerini_getir', 'sahip_onay_durumu_getir', 'sahip_taslak_onayla')
  loop
    execute format('revoke execute on function %s from public, anon', r.sig);
    execute format('grant execute on function %s to authenticated, service_role', r.sig);
  end loop;
end $$;
