// "My year": a plan for twelve months, its steps on every page, swaps and moves, and the daily alert. No request leaves the computer.
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const fs = require('fs'); const path = require('path');
const ok = (n, v, i = '') => { console.log(v ? 'PASS' : 'FAIL', n, v ? '' : i); if (!v) process.exitCode = 1; };
const DAY = 86400e3;
(async () => {
  const X = '/tmp/e2e/year'; const P = `${X}-profile`; for (const d of [X, P]) fs.rmSync(d, { recursive: true, force: true });
  fs.cpSync(path.join(__dirname, '../../extension'), X, { recursive: true });
  const m = JSON.parse(fs.readFileSync(`${X}/manifest.json`)); m.host_permissions.push('https://libbyapp.com/*'); m.optional_host_permissions = []; fs.writeFileSync(`${X}/manifest.json`, JSON.stringify(m));
  const c = await chromium.launchPersistentContext(P, { channel: 'chromium', headless: true, viewport: { width: 1000, height: 900 }, args: [`--disable-extensions-except=${X}`, `--load-extension=${X}`] });
  const sw = c.serviceWorkers()[0] || await c.waitForEvent('serviceworker'); const errs = []; const libby = { loans: [], holds: [] };
  await c.route(/^https?:/, (r) => {
    if (new URL(r.request().url()).host !== 'libbyapp.com') return r.abort();
    const set = { 'patron:card': [{ cardId: '9' }], 'patron:loan': libby.loans, 'patron:hold': libby.holds, title: [901, 902, 903].map((n) => ({ titleId: String(n), title: `Harbor Song ${n}`, format: 'audiobook', creators: { a: [{ name: `Bo Quill${n}` }] } })), library: [{ websiteId: '1', name: 'Town Library' }] };
    return r.fulfill({ contentType: 'text/html', body: `<body><h1>Libby</h1><script>for (const [k, all] of Object.entries(${JSON.stringify(set)})) localStorage['dewey:' + k + ':all'] = JSON.stringify({ all });</script>` });
  });
  const open = async (url) => { const p = await c.newPage(); p.on('pageerror', (e) => errs.push(e.message)); await p.goto(url); return p; };
  const app = `chrome-extension://${sw.url().split('/')[2]}/app.html`; const p = await open(app); await p.waitForSelector('#welcome:visible');
  await p.evaluate(async () => {
    const { lookupKey } = await import('./lib/store.js'); const town = { system: 'overdrive', key: 'town', name: 'Town Library', place: '' };
    const books = Array.from({ length: 80 }, (_, i) => ({ id: String(1000 + i), title: `Lantern ${['North', 'South', 'East', 'West'][i % 4]} ${i}`, author: `Ann ${String.fromCharCode(65 + (i % 26))}${'aeiou'[i % 5]}rrow`, cover: '' }));
    const all = {}; books.forEach((b, i) => { const e = (format, waitDays) => ({ format, available: !waitDays, waitDays, waitIsGuess: false, copies: 3, free: waitDays ? 0 : 3, holds: waitDays ? 20 : 0, url: `https://libbyapp.com/library/town/everything/page-1/${i}${format === 'ebook' ? 1 : 2}` }); const w = i % 2 ? 0 : 30 + i; all[lookupKey(town, b)] = { at: Date.now(), editions: [e('ebook', w), e('audiobook', w)] }; });
    await chrome.storage.local.set({ setup: 'done', active: 'me', libraries: [town], profiles: [{ id: 'me', name: 'Me', source: 'list', user: '', shelf: '', formats: ['ebook', 'audiobook', 'print'] }], 'books:me': { at: 1, books }, ...all });
  });
  const wait = (q, sel, re) => q.waitForFunction(([s, t]) => { const n = document.querySelector(s); return n && new RegExp(t, 's').test((n.shadowRoot || n).textContent); }, [sel, re.source], { timeout: 12000 }).then(() => true, async () => { console.log(await q.evaluate((s) => { const n = document.querySelector(s); return (n?.shadowRoot || n)?.textContent.slice(-600); }, sel)); return false; });
  const N = '#shelf-to-library-dates'; const saved = () => p.evaluate(async () => (await chrome.storage.local.get('year')).year);
  await p.evaluate(() => chrome.runtime.sendMessage({ type: 'watch-pages' }));
  const hold = (titleId, days, o = {}) => ({ titleId, cardId: '9', websiteId: '1', suspendTime: Date.now() + days * DAY, holding: { estimatedPosition: 1, estimatedWaitDays: 1 }, ...o });
  libby.holds = [hold('901', 20), hold('902', 60), hold('903', 300)]; const l = await open('https://libbyapp.com/shelf'); await l.waitForTimeout(1500);
  await p.reload(); ok('My books offers it', await wait(p, '#helpers', /A reading year, planned for you/)); await p.click('#helpers button:has-text("Plan my year")');
  ok('an empty page explains itself', await p.isVisible('#year-form') && await p.inputValue('#year-count') === '4'); await p.selectOption('#year-count', '5'); await p.click('#year-make');
  ok('twelve months of five', await p.waitForFunction(() => document.querySelectorAll('#year-books .month').length === 12).then(() => true, () => false) && (await saved()).items.length === 60, JSON.stringify((await saved())?.items.length));
  const y = await saved(); ok('own paused holds are in it, the first one in time', ['901', '902', '903'].every((n) => y.items.some((i) => i.titleId === n)) && await wait(p, '#year-books', /Harbor Song 901.*(Press Unsuspend|Restart it on)/));
  ok('steps name the library and the day', await wait(p, '#year-books', /Place the (ebook|audiobook) hold at Town Library (now|on ).*/) && await wait(p, '#year-books', /Free at Town Library, so no hold needed/));
  // Everything below needs a due step, so one hold runs out within the two weeks before Libby drops it
  libby.holds[0].suspendTime = Date.now() + 9 * DAY; await l.reload(); ok('Libby says it', await wait(l, N, /Harbor Song 901|things to do for your reading year/)); await l.screenshot({ path: '/tmp/e2e/shots/year-libby.png' });
  ok('the top of the page follows', await wait(p, '#year-now', /Now: .*Harbor Song 901.*Press Unsuspend/) && /\d/.test(await p.textContent('#views [data-go=year]')));
  await p.evaluate(() => { document.documentElement.style.scrollBehavior = 'auto'; scrollTo(0, 0); }); await p.screenshot({ path: '/tmp/e2e/shots/year-1.png' });
  const pop = await open(app.replace('app.html', 'popup.html')); await pop.setViewportSize({ width: 360, height: 700 }); ok('the small window too', await wait(pop, '#root', /This week.*Harbor Song 901.*Press Unsuspend/)); await pop.screenshot({ path: '/tmp/e2e/shots/year-popup.png' });
  await p.click('#views [data-go=books]'); ok('and My books', await wait(p, '#year-strip', /Harbor Song 901.*Open My year/) && !/A reading year, planned/.test(await p.textContent('#helpers'))); await p.screenshot({ path: '/tmp/e2e/shots/year-books.png' }); await p.click('#year-strip a'); ok('its button opens the page', await p.waitForSelector('#year', { state: 'visible', timeout: 5000 }).then(() => true, () => false));
  await sw.evaluate(() => { globalThis.shown = []; chrome.notifications.create = async (id, o) => { shown.push(`${id}:${o.title}:${o.message}`); }; return chrome.alarms.create('daily-check', { when: Date.now() + 500 }); });
  let told = []; for (let i = 0; i < 80 && !told.some((t) => t.startsWith('year:')); i++) { await p.waitForTimeout(500); told = await sw.evaluate(() => shown); } ok('a daily alert', told.some((t) => /^year:.*(Harbor Song 901|reading year)/s.test(t)), told.join('|'));
  await p.locator('#year-now .next', { hasText: 'Harbor Song 901' }).locator('button:has-text("Done: restarted")').click(); ok('done: it leaves the list of things to do', await p.waitForFunction(() => !/Harbor Song 901/.test(document.querySelector('#year-now').textContent)).then(() => true, () => false));
  // Changes by hand
  const last = async () => (await saved()).items.filter((i) => i.id !== i.titleId && !i.titleId).at(-1); let it = await last(); const row = (t) => p.locator('#year-books > li', { hasText: t });
  await row(it.title).locator('button:has-text("Another book")').click(); await p.waitForTimeout(600); let now = await saved(); ok('another book, same month', !now.items.some((i) => i.id === it.id) && now.items.length === 60 && now.skipped.includes(it.id));
  it = await last(); const to = now.items.find((i) => i.month !== it.month && i.month > now.items[6].month).month; await row(it.title).locator('select').selectOption(to); await p.waitForTimeout(600); ok('moved', (await saved()).items.find((i) => i.id === it.id).month === to);
  await p.selectOption('#year-count', '4'); await p.click('#year-make'); await p.waitForTimeout(1500); now = await saved(); ok('Plan again keeps what was moved and restarted, and what was swapped out stays out', now.perMonth === 4 && now.items.find((i) => i.id === it.id)?.month === to && now.items.some((i) => i.titleId === '901' && i.restarted) && !now.items.some((i) => now.skipped.includes(i.id)), `${now.items.length}`);
  const [file] = await Promise.all([p.waitForEvent('download'), p.click('#year-ics')]); const ics = fs.readFileSync(await file.path(), 'utf8'); ok('calendar file with the days to act', (ics.match(/BEGIN:VEVENT/g) || []).length > 30 && /SUMMARY:Place this library hold: Lantern/.test(ics) && /SUMMARY:Borrow in Libby: /.test(ics));
  // Three months later nothing was read
  await p.evaluate(async () => { const { year } = await chrome.storage.local.get('year'); const back = (m) => { const d = new Date(`${m}-15T12:00:00`); d.setMonth(d.getMonth() - 3); return d.toISOString().slice(0, 7); }; await chrome.storage.local.set({ year: { ...year, items: year.items.map((i) => ({ ...i, month: back(i.month) })) } }); });
  await p.reload(); await p.waitForSelector('#year-books .month'); now = await saved(); const first = [...new Set(now.items.map((i) => i.month))].sort()[0]; ok('unread books move on, none is lost', first === new Date().toLocaleDateString('sv').slice(0, 7), first);
  await p.setViewportSize({ width: 390, height: 800 }); await p.screenshot({ path: '/tmp/e2e/shots/year-phone.png' }); ok('fits a narrow window', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  ok('no page errors', !errs.length, errs.join()); await c.close();
})();
