// scripts/test/modul-yukleme-testi.js — REGRESYON TESTİ: panel/dashboard.js'teki TÜM araç/panel modüllerini Chromium'da yükler.
// ReferenceError / SyntaxError / 'before initialization' (TDZ) / import hatası varsa KUSURLU basar → 'Araç yüklenemedi' sorunu yayına çıkmadan yakalanır.
// Kullanım: npm i -g playwright && node scripts/test/modul-yukleme-testi.js   (sahte Supabase; ağ gerekmez)
// Tüm dashboard modüllerini tarayıcıda yükler; ReferenceError/SyntaxError/TDZ/import hatalarını bildirir (tür hataları bilgi amaçlı).
const { chromium } = require('playwright'); const http=require('http'),fs=require('fs'),path=require('path');
const ROOT=require('path').resolve(__dirname,'../..');
const dj=fs.readFileSync(ROOT+'/assets/js/dashboard.js','utf8');
const mods=[...dj.matchAll(/src:\s*"\.\/([^"]+\.js)"/g)].map(m=>m[1]);
const srv=http.createServer((q,r)=>{let u=decodeURIComponent(q.url.split('?')[0]);
 if(u.startsWith('/t/')){const ids=decodeURIComponent(u.slice(3)).split(',').filter(Boolean);r.setHeader('content-type','text/html');return r.end('<!doctype html><meta charset=utf-8><body>'+ids.map(i=>`<div id="${i}"></div>`).join(''));}
 const f=path.join(ROOT,u); if(fs.existsSync(f)&&fs.statSync(f).isFile()){r.setHeader('content-type',f.endsWith('.js')?'text/javascript':f.endsWith('.css')?'text/css':'text/plain');return r.end(fs.readFileSync(f));} r.statusCode=404;r.end('');}).listen(8787);
(async()=>{const b=await chromium.launch();let bad=0;
 for(const m of mods){const src=fs.readFileSync(ROOT+'/assets/js/'+m,'utf8');const ids=[...new Set([...src.matchAll(/getElementById\(\s*["']([\w-]+)["']\s*\)/g)].map(x=>x[1]))];
  const pg=await b.newPage({viewport:{width:900,height:800}});const errs=[],info=[];
  pg.on('pageerror',e=>{const t=e.message;(/ReferenceError|SyntaxError|before initialization|is not defined/.test(t)?errs:info).push('PAGE '+t.slice(0,160))});
  pg.on('console',x=>{if(x.type()==='error'){const t=x.text();if(/ReferenceError|SyntaxError|before initialization|is not defined|IMPORTFAIL|Failed to fetch dynamically|does not provide an export/.test(t))errs.push('CON '+t.slice(0,200));else if(/TypeError/.test(t))info.push('CON '+t.slice(0,140));}});
  await pg.addInitScript(()=>{const chain=()=>{const o={};const p=new Proxy(function(){},{get:(t,k)=>{if(k==='then')return(res)=>res({data:[],error:null,count:0});return p},apply:()=>p});return p};
   window.supabase={createClient:()=>({auth:{getSession:async()=>({data:{session:{user:{id:'u1',email:'a@b.c'},access_token:'x'}}}),getUser:async()=>({data:{user:{id:'u1'}}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})},from:()=>chain(),rpc:async(n)=>({data:/yetki|izin|var_mi|yetkili/.test(n)?true:null,error:null}),storage:{from:()=>chain()},functions:{invoke:async()=>({data:null,error:null})},channel:()=>chain(),removeChannel(){}})};});
  await pg.route('https://**',r=>r.fulfill({status:200,body:'',contentType:'text/javascript'}));
  await pg.goto('http://localhost:8787/t/'+encodeURIComponent(ids.join(',')));
  await pg.evaluate(async(t)=>{try{await import('/assets/js/'+t);}catch(e){console.error('IMPORTFAIL '+e.message)}},m);
  await pg.waitForTimeout(700);
  if(errs.length){bad++;console.log('✗',m,'\n   '+errs.slice(0,3).join('\n   '));} else console.log('✓',m,info.length?`(bilgi: ${info.length} tür hatası, sahte veriyle beklenebilir)`:'');
  await pg.close();}
 console.log('TOPLAM',mods.length,'KUSURLU',bad);await b.close();srv.close();})();
