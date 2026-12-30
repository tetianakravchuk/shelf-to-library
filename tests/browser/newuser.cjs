// A new reader, an updated 0.5 copy, and dates from a made-up Libby page. No request leaves the computer.
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const fs = require('fs'); const path = require('path');
const ok = (n, v) => { console.log(v ? 'PASS' : 'FAIL', n); if (!v) process.exitCode = 1; };
const DAY = 86400e3;
const errs = [];
async function start(name, { granted } = {}) {
  const ext = `/tmp/e2e/${name}`; const prof = `${ext}-profile`;
  for (const d of [ext, prof]) fs.rmSync(d, { recursive: true, force: true });
  fs.cpSync(path.join(__dirname, '../../extension'), ext, { recursive: true });
  if (granted) { // Chrome's own question cannot be answered here, so this copy has the access already
    const m = JSON.parse(fs.readFileSync(`${ext}/manifest.json`)); m.host_permissions.push(...m.optional_host_permissions); delete m.optional_host_permissions;
    fs.writeFileSync(`${ext}/manifest.json`, JSON.stringify(m));
  }
  const c = await chromium.launchPersistentContext(prof, { channel: 'chromium', headless: true, acceptDownloads: true, viewport: { width: 1000, height: 900 }, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`] });
  const sw = c.serviceWorkers()[0] || await c.waitForEvent('serviceworker');
  const x = { c, sw, url: (p) => `chrome-extension://${sw.url().split('/')[2]}/${p}`, libby: { cards: [], loans: [], holds: [], titles: [] } };
  const item = (id, title, author) => ({ id, title, firstCreatorName: author, type: { id: 'ebook' }, ownedCopies: 2, holdsCount: 0, isOwned: true, isAvailable: true, estimatedWaitDays: 0 });
  await c.route(/^https:/, (r) => {
    const u = new URL(r.request().url());
    if (u.host === 'locate.libbyapp.com') return r.fulfill({ json: { branches: decodeURIComponent(u.pathname).endsWith('/Hoboken') ? [{ city: 'Hoboken', regionCode: 'NJ', systems: [{ fulfillmentId: 'bergencountynj', name: 'BCCLS' }] }] : [] } });
    if (u.host === 'thunder.api.overdrive.com') return r.fulfill({ json: u.pathname.endsWith('/media') ? { items: /moon/i.test(u.searchParams.get('query')) ? [item('3', 'Moon Soup', 'Lee Park')] : [] } : { preferredKey: 'bccls', name: 'BCCLS' } });
    if (u.host === 'libbyapp.com') {
      const set = { 'patron:card': x.libby.cards, 'patron:loan': x.libby.loans, 'patron:hold': x.libby.holds, title: x.libby.titles, library: [{ websiteId: '1', name: 'BCCLS' }] };
      return r.fulfill({ contentType: 'text/html', body: `<body><h1>Libby</h1><script>for (const [k, all] of Object.entries(${JSON.stringify(set)})) localStorage['dewey:' + k + ':all'] = JSON.stringify({ all }); localStorage['dewey:sentry.identity'] = '"secret"'</script>` });
    }
    if (u.host === 'www.goodreads.com') return r.fulfill({ contentType: 'text/html', body: '<body>' });
    errs.push(`host ${u.host}`); return r.abort();
  });
  x.open = async (p, o) => { const pg = await c.newPage(); pg.on('pageerror', (e) => errs.push(`${p}: ${e.message}`)); if (o) await pg.setViewportSize(o); await pg.goto(p.startsWith('https') ? p : x.url(p)); return pg; };
  x.store = () => sw.evaluate(() => chrome.storage.local.get(null));
  return x;
}
const shown = (pg, sel, re) => pg.waitForFunction(([s, r]) => { const n = document.querySelector(s); return new RegExp(r).test((n?.shadowRoot || n)?.textContent || ''); }, [sel, re.source], { timeout: 12000 });

async function newReader() {
  const x = await start('new');
  const p = await x.open('app.html'); await p.waitForSelector('#welcome:visible, #everything:visible');
  ok('new: welcome is shown, the rest is not', await p.isVisible('#welcome') && !await p.isVisible('#everything'));
  ok('new: no library of anybody else', !(await x.store()).libraries && await p.locator('#welcome-libraries li').count() === 0);
  await p.screenshot({ path: '/tmp/e2e/shots/n-welcome.png', fullPage: true });
  await p.click('[data-from=list]'); await p.fill('#welcome-list', 'Moon Soup by Lee Park\nMissing Book by No One'); await p.fill('#welcome-name', 'Mia');
  await p.click('#welcome-form .primary'); await shown(p, '#welcome-problem', /Choose your library/); ok('new: library is asked for', true);
  await p.fill('#welcome-find input', 'Hoboken, NJ'); await p.press('#welcome-find input', 'Enter'); await p.click('#welcome-find li button'); await shown(p, '#welcome-libraries', /BCCLS/);
  ok('new: town with state finds the library', (await x.store()).libraries[0].key === 'bccls');
  await p.click('[data-from=list]'); await p.fill('#welcome-name', 'Leo'); await p.fill('#welcome-list', 'Moon Soup by Lee Park'); await p.click('#welcome-form button[value=more]'); await shown(p, '#welcome-people', /Mia: 2 books.*Leo: 1 book/); ok('new: several children', true);
  await p.screenshot({ path: '/tmp/e2e/shots/n-welcome2.png', fullPage: true });
  await p.click('#welcome-form .primary'); await shown(p, '#status', /^Checked 2 books at BCCLS/);
  const s = await x.store(); ok('new: books are checked at once', s.setup === 'done' && s.profiles.map((q) => q.name).join() === 'Mia,Leo' && /Moon Soup/.test(await p.textContent('#books')));
  ok('new: Libby is off until asked', /Get your due dates/.test(await p.textContent('#libby')) && !await x.sw.evaluate(() => chrome.permissions.contains({ origins: ['https://libbyapp.com/*'] })));
  await p.screenshot({ path: '/tmp/e2e/shots/n-after.png', fullPage: true });
  x.libby.cards = [{ cardId: '900' }]; const l = await x.open('https://libbyapp.com/shelf'); await l.waitForTimeout(800); ok('new: Libby page is left alone while off', await l.locator('#shelf-to-library-dates').count() === 0);
  await p.reload(); await p.waitForSelector('#welcome:visible, #everything:visible'); ok('new: welcome does not come back', !await p.isVisible('#welcome') && await p.isVisible('#everything'));
  await x.c.close();
}

async function updated() {
  const x = await start('old');
  const seed = (o) => x.sw.evaluate(async (v) => { await chrome.storage.sync.clear(); await chrome.storage.local.clear(); await chrome.storage.local.set(v); }, o);
  const me = [{ id: 'me', name: 'Me', source: 'goodreads', user: '', shelf: 'to-read', formats: ['ebook'] }];
  await seed({ profiles: me, holds: [{ id: 'typed-1', title: 'Old', kind: 'due', date: '2030-01-01', profile: 'me' }], 'books:me': { at: 1, books: [] } });
  const p = await x.open('app.html'); await p.waitForSelector('#welcome:visible, #everything:visible');
  ok('update: the three libraries stay', await p.locator('#libraries li').count() === 3 && !await p.isVisible('#welcome') && /Old/.test(await p.textContent('#holds')));
  await p.waitForTimeout(300); ok('update: and are saved in both places', (await x.store()).libraries?.length === 3 && (await x.sw.evaluate(() => chrome.storage.sync.get(null))).libraries?.length === 3);
  await seed({ profiles: me, libraries: [] }); await p.reload(); await p.waitForSelector('#welcome:visible, #everything:visible'); ok('update: an emptied list stays empty', await p.locator('#libraries li').count() === 0 && !await p.isVisible('#welcome'));
  await seed({ profiles: me, libraries: [{ system: 'overdrive', key: 'mine', name: 'Mine', place: '' }] }); await p.reload(); await p.waitForSelector('#welcome:visible, #everything:visible'); ok('update: an own list stays', /Mine/.test(await p.textContent('#libraries')));
  await seed({}); await p.reload(); await p.waitForSelector('#welcome:visible, #everything:visible'); await p.waitForSelector('#welcome:visible', { timeout: 5000 }).catch(() => {}); ok('empty copy starts as new', await p.isVisible('#welcome'));
  await x.c.close();
}

async function libby() {
  const x = await start('libby', { granted: true });
  const now = Date.now();
  await x.sw.evaluate((v) => chrome.storage.local.set(v), { setup: 'done', active: 'all', libraries: [{ system: 'overdrive', key: 'bccls', name: 'BCCLS', place: '' }],
    profiles: [{ id: 'a', name: 'Mia', source: 'list', formats: ['ebook'] }, { id: 'b', name: 'Leo', source: 'list', formats: ['ebook'] }],
    'books:a': { at: 1, books: [{ id: 'list-1', title: 'Moon Soup', author: 'Lee Park', cover: '' }] } });
  const l = await x.open('https://libbyapp.com/shelf'); const N = '#shelf-to-library-dates';
  await shown(l, N, /Sign in to Libby/); ok('libby: says so when there is no card', true);
  x.libby.cards = [{ cardId: '900' }];
  x.libby.titles = [['3', 'Moon Soup', 'Lee Park'], ['4', 'Quiet Rivers', 'Dan Sato'], ['5', 'Tall <b>Grass</b>', 'Ada Finch']].map(([titleId, title, name]) => ({ titleId, title, format: 'book', creators: { Creator: [{ name }] } }));
  x.libby.loans = [{ titleId: '3', cardId: '900', websiteId: '1', expireTime: now + 2 * DAY }];
  x.libby.holds = [{ titleId: '4', cardId: '900', websiteId: '1', isAvailable: true, expireTime: now + DAY, holding: {} }, { titleId: '5', cardId: '900', websiteId: '1', suspendTime: 0, holding: { isAvailable: true, estimatedWaitDays: 30 } }];
  await l.reload(); await shown(l, N, /Add 2 dates to your calendar\?.*Also 1 waiting hold/); ok('libby: note counts dates', true); await l.screenshot({ path: '/tmp/e2e/shots/n-libby.png' });
  ok('libby: nothing is saved yet', !(await x.store()).holds?.length && !JSON.stringify(await x.store()).includes('secret'));
  const [p] = await Promise.all([x.c.waitForEvent('page'), l.click(`${N} button.main`)]); p.on('pageerror', (e) => errs.push(e.message)); await p.waitForSelector('#libby li');
  const who = p.locator('#libby li select');
  ok('libby: child known from the list, others asked', await who.count() === 3 && JSON.stringify(await who.evaluateAll((s) => s.map((y) => y.value))) === '["","a",""]');
  ok('libby: guesses are not ticked, titles are text', JSON.stringify(await p.$$eval('#libby li input', (b) => b.map((y) => y.checked))) === '[true,true,false]' && await p.locator('#libby li b').count() === 0);
  await p.screenshot({ path: '/tmp/e2e/shots/n-review.png', fullPage: true });
  await p.click('#libby .primary'); await shown(p, '#status', /Choose whose book “Quiet Rivers”/); ok('libby: person is asked for', true);
  await who.first().selectOption('family'); await p.click('#libby .primary'); await shown(p, '#libby', /2 dates saved/);
  const [d] = await Promise.all([p.waitForEvent('download'), p.click('#libby .primary')]); const ics = fs.readFileSync(await d.path(), 'utf8').replace(/\r\n /g, '');
  ok('libby: calendar file', /Libby loan ends today: Moon Soup \(Mia\)/.test(ics) && /Pick up or borrow by today: Quiet Rivers\r/.test(ics) && !ics.includes('900'));
  await p.screenshot({ path: '/tmp/e2e/shots/n-saved.png', fullPage: true });
  const pop = await x.open('popup.html', { width: 380, height: 560 }); await shown(pop, '#root', /This week.*Tomorrow.*Borrow in Libby: Quiet Rivers.*Family.*Loan ends: Moon Soup.*Mia/); ok('popup: this week, with names', !/Tall/.test(await pop.textContent('#root section'))); await pop.screenshot({ path: '/tmp/e2e/shots/n-popup.png' });
  // renewed, and the ready hold was borrowed
  x.libby.loans = [{ ...x.libby.loans[0], expireTime: now + 20 * DAY }, { titleId: '4', cardId: '900', websiteId: '1', expireTime: now + 21 * DAY }]; x.libby.holds = [x.libby.holds[1]];
  await l.bringToFront(); await l.reload(); await shown(l, N, /2 dates updated/); ok('libby: renewals update by themselves', true);
  await p.bringToFront(); await shown(p, '#holds', /changed in Libby/); const h = (await x.store()).holds; ok('libby: no doubles, person kept', h.length === 2 && h.find((y) => y.title === 'Moon Soup').profile === 'a' && h.every((y) => y.kind === 'due'));
  // returned
  x.libby.loans = [x.libby.loans[1]]; await l.bringToFront(); await l.reload(); await l.waitForTimeout(800); ok('libby: returned loans leave the list', (await x.store()).holds.length === 1);
  // signed out: nothing is lost
  Object.assign(x.libby, { cards: [], loans: [], holds: [] }); await l.reload(); await shown(l, N, /Sign in/); ok('libby: signing out keeps the dates', (await x.store()).holds.length === 1);
  x.libby.cards = [{ cardId: '900' }]; x.libby.loans = [{ titleId: '3', cardId: '900', websiteId: '1' }]; await l.reload(); await shown(l, N, /could read/); ok('libby: a loan without a date is said, saved ones stay', (await x.store()).holds.length === 1);
  await x.c.close();
}

(async () => {
  fs.mkdirSync('/tmp/e2e/shots', { recursive: true });
  const done = await Promise.allSettled([newReader(), updated(), libby()]);
  for (const d of done) if (d.status === 'rejected') { console.log('FAIL', String(d.reason).slice(0, 700)); process.exitCode = 1; }
  ok('no errors or other hosts', !errs.length); if (errs.length) console.log(errs);
  process.exit();
})();
