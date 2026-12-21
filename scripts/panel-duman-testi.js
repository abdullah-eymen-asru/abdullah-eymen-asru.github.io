const { chromium } = require('playwright');
const b64=o=>Buffer.from(JSON.stringify(o)).toString('base64url');
(async()=>{
 const ids=require('fs').readFileSync('/tmp/ids.txt','utf8').trim().split(/\s+/);
 const b=await chromium.launch(); const ctx=await b.newContext(); const p=await ctx.newPage();
 const uid='11111111-1111-1111-1111-111111111111', exp=Math.floor(Date.now()/1000)+3600;
 const jwt=`${b64({alg:'HS256',typ:'JWT'})}.${b64({sub:uid,exp,role:'authenticated',aud:'authenticated',email:'a@b.c'})}.x`;
 const user={id:uid,aud:'authenticated',role:'authenticated',email:'a@b.c',app_metadata:{},user_metadata:{},created_at:'2020-01-01'};
 const sess={access_token:jwt,refresh_token:'r',expires_at:exp,expires_in:3600,token_type:'bearer',user};
 await ctx.addInitScript(([s])=>{ try{localStorage.setItem('sb-eahvcirspmvntffzphye-auth-token',JSON.stringify(s));}catch(e){} },[sess]);
 const prof={id:uid,role:'owner',email:'a@b.c',full_name:'Test',first_name:'T',last_name:'U',is_suspended:false};
 await ctx.route(/supabase\.co/,async r=>{
  const u=r.request().url(), h=r.request().headers();
  const j=(o,s=200)=>r.fulfill({status:s,contentType:'application/json',body:JSON.stringify(o),headers:{'access-control-allow-origin':'*','access-control-allow-headers':'*'}});
  if(r.request().method()==='OPTIONS') return r.fulfill({status:204,headers:{'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'*'}});
  if(u.includes('/auth/v1/user')) return j(user);
  if(u.includes('/auth/v1/token')) return j(sess);
  if(u.includes('/rest/v1/rpc/')) return j(true);
  if(u.includes('/rest/v1/profiles')) return (h['accept']||'').includes('object')?j(prof):j([prof]);
  return (h['accept']||'').includes('object')?j(null,406):j([]);
 });
 await ctx.route(/workers\.dev|jsdelivr|rainviewer|cloudflare|render\.com/,r=>r.abort());
 let cur='';
 p.on('pageerror',e=>console.log(cur,'PAGEERR',e.message.slice(0,200)));
 p.on('console',m=>{ const t=m.text(); if(m.type()==='warning'&&/Sekme geçişi|yüklenemedi/.test(t)||/is not defined|is not a function|Cannot read|is not iterable/.test(t)&&!/oturumlar|data \|\| \[\]/.test(t)) console.log(cur,m.type(),t.slice(0,220)); });
 await p.goto('http://localhost:8765/panel/d.html#me-hub',{waitUntil:'load'}); await p.waitForTimeout(3000);
 for(const id of ids){ cur=id; await p.evaluate(h=>{location.hash=h},id); await p.waitForTimeout(1800);
   const st=await p.evaluate(h=>{const v=document.getElementById('view-'+h); return v? (v.hidden?'HIDDEN':(v.innerText.trim().length)):'NOVIEW'},id);
   if(st==='NOVIEW'||st===0||st==='HIDDEN') console.log(id,'->',st); }
 await b.close();
})();
