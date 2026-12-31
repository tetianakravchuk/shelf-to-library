// A heavy reader with three children, on sample data: 413 books, messy school lists, fast browsing, many dates.
process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS='1';
const {chromium}=require('/opt/node-tools/node_modules/playwright'); const fs=require('fs');
(async()=>{
 const X='/tmp/e2e/ext3',P='/tmp/e2e/prof3'; for(const d of [X,P])fs.rmSync(d,{recursive:true,force:true}); fs.cpSync(require('path').join(__dirname,'../../extension'),X,{recursive:true});
 const pf=X+'/lib/print.js'; fs.writeFileSync(pf,fs.readFileSync(pf,'utf8').replace('PACE_MS = 21000','PACE_MS = 1500'));
 const c=await chromium.launchPersistentContext(P,{channel:'chromium',headless:true,acceptDownloads:true,viewport:{width:1100,height:900},args:[`--disable-extensions-except=${X}`,`--load-extension=${X}`]});
 const sw=c.serviceWorkers()[0]||await c.waitForEvent('serviceworker'); const id=sw.url().split('/')[2]; const errs=[],print=[]; let calls=0,limited=false;
 const shelf=Array.from({length:413},(_,i)=>({id:1000+i,t:i%5===0?`Saga ${Math.floor(i/15)} Part ${i} (Saga ${Math.floor(i/15)}, #${i%15/5+1})`:`Novel Number ${i}`,a:`Author${i%80} Writer${i%80}`}));
 const H=(r,b)=>r.fulfill({contentType:'text/html',body:b}); const wait=ms=>new Promise(r=>setTimeout(r,ms));
 await c.route(/^https:/,async r=>{const u=new URL(r.request().url());
  if(u.host==='www.goodreads.com'){const m=u.pathname.match(/book\/show\/(\d+)/); if(m){const b=shelf[m[1]-1000];return H(r,`<body><div class="BookPageTitleSection"><h1 data-testid="bookTitle">${b.t}</h1></div><span class="ContributorLink__name">${b.a}</span></body>`);}
   if(u.pathname==='/')return H(r,'<body>'+shelf.slice(0,300).map(b=>`<div style="height:90px"><a class="gr-book__titleLink" href="/book/show/${b.id}">${b.t}</a><a class="gr-book__authorLink" href="/author/show/1">${b.a}</a></div>`).join('')+'</body>');
   const p=+(u.searchParams.get('page')||1),l=shelf.slice((p-1)*100,p*100); return H(r,`<body><div id="shelvesSection"><a href="/x?shelf=to-read">x</a></div><table>${l.map(b=>`<tr class="bookalike"><td class="title"><div class="value"><a title="${b.t}" href="/book/show/${b.id}-x">t</a></div></td><td class="author"><div class="value"><a>${b.a.split(' ').reverse().join(', ')}</a></div></td></tr>`).join('')}</table></body>`);}
  calls++; await wait(40);
  if(u.host==='thunder.api.overdrive.com'){const q=(u.searchParams.get('query')||'').toLowerCase(); const b=shelf.find(b=>q.startsWith(b.t.replace(/ \(.*/,'').toLowerCase()+' ')); const k=/wonder|matilda|holes|hatchet/.exec(q)?.[0]; const n=b?b.id%4:0;
   const it=(t,a,f,o)=>({id:String(Math.random()).slice(2),title:t,firstCreatorName:a,type:{id:f},isOwned:true,ownedCopies:5,availableCopies:0,holdsCount:4,isAvailable:false,estimatedWaitDays:30,ratings:{maturityLevel:{id:'generalcontent'}},...o});
   return r.fulfill({json:{items:b&&n<3?[it(b.t.replace(/ \(.*/,''),b.a,'ebook',n===0?{isAvailable:true,availableCopies:2}:{}),it(b.t.replace(/ \(.*/,''),b.a,'audiobook',{estimatedWaitDays:12})]:k?[it(k[0].toUpperCase()+k.slice(1),{wonder:'R. J. Palacio',matilda:'Roald Dahl',holes:'Louis Sachar',hatchet:'Gary Paulsen'}[k],'audiobook',{isAvailable:true,ratings:{maturityLevel:{id:'juvenile'}},formats:[{duration:'03:30:00'}]})]:[]}});}
  if(u.host==='gateway.bibliocommons.com')return r.fulfill({json:{entities:{bibs:{}}}});
  if(u.host==='catalog.cwmars.org'){print.push(Date.now()); if(limited)return r.fulfill({status:429,body:''}); return H(r,'<p>No Results Found</p>');}
  return r.abort();});
 const ok=(n,v,x='')=>console.log(v?'PASS':'FAIL',n,x); const p=await c.newPage(); p.on('pageerror',e=>errs.push(e.message));
 await sw.evaluate(()=>chrome.storage.local.set({setup:'done',libraries:[['cwmars','CW MARS'],['bpl','Boston Public Library'],['ocln','Old Colony Library Network']].map(([key,name])=>({system:'overdrive',key,name,place:'MA'}))}));
 await p.goto(`chrome-extension://${id}/app.html`); await p.waitForSelector('#libraries li',{state:'attached'});
 await p.evaluate(()=>{window.long=0;new PerformanceObserver(l=>l.getEntries().forEach(e=>{window.long+=e.duration;window.worst=Math.max(window.worst||0,e.duration)})).observe({type:'longtask'})});
 await p.evaluate(()=>{const i=document.querySelector('#user');}); let t=Date.now(); await p.click('#edit-person'); await p.fill('#user','https://www.goodreads.com/user/show/5'); await p.click('#person-form .primary');
 await p.waitForFunction(()=>/^Checked \d+ of/.test(document.querySelector('#status').textContent),null,{timeout:20000}); await wait(1500); const k0=Date.now(); await p.fill('#find','novel number 7'); ok('list usable while checking',Date.now()-k0<700,`typing took ${Date.now()-k0} ms`); await p.fill('#find','');
 await p.waitForFunction(()=>/^(Checked 413 books|Done)/.test(document.querySelector('#status').textContent),null,{timeout:90000}); const m=await p.evaluate(()=>({long:Math.round(long),worst:Math.round(window.worst||0)}));
 ok('413 books at 3 libraries',true,`${((Date.now()-t)/1000).toFixed(1)} s, ${calls} requests, page blocked ${m.long} ms in all, ${m.worst} ms at worst`); console.log(await p.$$eval('#filters button',b=>b.map(x=>x.textContent)));
 await p.evaluate(()=>{long=0;worst=0}); for(const f of ['All','Waitlist','Available'])await p.click(`#filters button:has-text("${f}")`); await p.selectOption('#sort','title'); await p.fill('#find','writer7'); await p.fill('#find',''); await wait(300); ok('filters are quick',await p.evaluate(()=>worst<400),`worst ${await p.evaluate(()=>Math.round(worst))} ms`);
 const n0=calls; await p.reload(); await p.waitForSelector('#books li'); await p.click('#check'); await p.waitForFunction(()=>/^Checked 413 books/.test(document.querySelector('#status').textContent)); ok('checking again the same day asks nothing',calls===n0);
 // three children
 const kids={Mia:'Summer Reading - Grade 3\n1. Wonder by R.J. Palacio\n2) Matilda (Roald Dahl)\n☐ Holes, by Louis Sachar',Leo:'wonder by r.j. palacio\nhatchet by gary paulsen',Zoe:'Matilda\tRoald Dahl'};
 for(const [n,l] of Object.entries(kids)){await p.click('text=+ Add person'); await p.fill('#name',n); await p.fill('#list',l); await p.click('#person-form .primary'); await p.waitForFunction(k=>new RegExp(`^Checked ${k} book`).test(document.querySelector('#status').textContent),{Mia:3,Leo:2,Zoe:1}[n]);}
 ok('headings are not books',true); await p.click('#people button:has-text("Everyone")'); await p.click('#filters button:has-text("All")'); ok('everyone together, shared books once',await p.locator('#books > li').count()===417,String(await p.locator('#books > li').count()));
 const both=await p.locator('#books > li:has-text("Wonder")').first().textContent(); ok('shared book names both children',/Mia/.test(both)&&/Leo/.test(both),both.slice(0,40));
 await p.click('#open-picker'); await p.selectOption('#pick-age','kids'); await p.selectOption('#pick-hours','4'); await p.click('#pick'); ok('car trip: kids audiobooks under 4 hours',await p.locator('#picks li').count()===4,String(await p.locator('#picks li').count())); await p.screenshot({path:'/tmp/e2e/shots/i-pick.png'}); await p.click('#open-picker');
 // dates
 await p.click('#filters button:has-text("Waitlist")'); const add=p.locator('#books button:has-text("Add hold date"):enabled'); for(let i=0;i<8;i++)await add.first().click(); await p.click('#views [data-go=dates]'); await p.click('summary:has-text("Add a due date")'); for(const [x,d,w] of [['14 picture books','2027-01-08','Mia'],['Science kit','2026-12-28','Leo'],['Wonder','2027-01-08','Leo']]){await p.fill('#loan-title',x);await p.fill('#loan-date',d);await p.selectOption('#loan-person',{label:w});await p.click('#loan-form button');}
 ok('11 dates, overdue first',await p.locator('#holds li').count()===11&&/Science kit.*overdue/s.test(await p.locator('#holds li').first().textContent()));
 const [d]=await Promise.all([p.waitForEvent('download'),p.click('#ics')]); const ics=fs.readFileSync(await d.path(),'utf8'); fs.writeFileSync('/tmp/e2e/heavy.ics',ics); ok('calendar file',(ics.match(/BEGIN:VEVENT/g)||[]).length===11&&new Set(ics.match(/^UID:.*/gm)).size===11&&/Leo/.test(ics));
 await p.click('#views [data-go=books]'); await p.click('#people button:has-text("Leo")'); await p.click('#views [data-go=dates]'); ok('dates: everyone’s stay in sight',await p.locator('#holds li').count()===11); await p.click('#views [data-go=books]'); 
 ok('space used',true,`${await p.evaluate(async()=>Math.round(await chrome.storage.local.getBytesInUse()/1024))} KB of 10240`);
 // fast browsing: 14 book pages, a second each
 const g=await c.newPage(); g.on('pageerror',e=>errs.push('gr '+e.message)); print.length=0; for(let i=0;i<14;i++){await g.goto(`https://www.goodreads.com/book/show/${1000+i}-x`);await wait(i<11?900:3400);}
 await wait(1500); ok('print catalog asked gently while browsing',print.length>=1&&print.length<=9&&print.every((x,i)=>!i||x-print[i-1]>=1450),`${print.length} catalog pages for 14 books`); console.log((await g.evaluate(()=>document.querySelector('#shelf-to-library-check').shadowRoot.textContent)).split('font-size: 12px; }').pop().split('}').pop().trim()); await g.screenshot({path:'/tmp/e2e/shots/i-book.png'});
 await p.evaluate(()=>chrome.storage.local.remove(['printTimes','printNext'])); limited=true; print.length=0; for(let i=20;i<24;i++){await g.goto(`https://www.goodreads.com/book/show/${1000+i}-x`);await wait(3500);} ok('one refusal, then silence',print.length===1); ok('refusal is explained',/asked for a pause until/.test(await g.evaluate(()=>document.querySelector('#shelf-to-library-check').shadowRoot.textContent)));
 // long home feed
 await p.evaluate(async()=>{const a=await chrome.storage.local.get(null);await chrome.storage.local.remove(Object.keys(a).filter(k=>k.startsWith('lookup7')))}); const n1=calls; await g.goto('https://www.goodreads.com/'); await wait(5000); ok('only books on screen are asked',calls-n1<=60&&calls-n1>0,`${calls-n1} requests for 300 books`);
 for(let i=0;i<20;i++){await g.mouse.wheel(0,1200);await wait(60);} await wait(9000); ok('fast scroll catches up',(await g.locator('[data-shelf-to-library]').count())>150,`${await g.locator('[data-shelf-to-library]').count()} labels`);
 console.log('errors',errs); await c.close();
})().catch(e=>{console.error(String(e).slice(0,900));process.exit(1)});
