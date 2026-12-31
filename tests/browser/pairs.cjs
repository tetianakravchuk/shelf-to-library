// "Remind me what to do and when": a plan from a book page, through a made-up Libby, to both books. No request leaves the computer.
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const fs = require('fs'); const path = require('path');
const ok = (n, v, i = '') => { console.log(v ? 'PASS' : 'FAIL', n, v ? '' : i); if (!v) process.exitCode = 1; };
const DAY = 86400e3;
(async () => {
  const X = '/tmp/e2e/pairs'; const P = `${X}-profile`; for (const d of [X, P]) fs.rmSync(d, { recursive: true, force: true });
  fs.cpSync(path.join(__dirname, '../../extension'), X, { recursive: true });
  const m = JSON.parse(fs.readFileSync(`${X}/manifest.json`)); m.host_permissions.push('https://libbyapp.com/*'); m.optional_host_permissions = []; fs.writeFileSync(`${X}/manifest.json`, JSON.stringify(m));
  const c = await chromium.launchPersistentContext(P, { channel: 'chromium', headless: true, viewport: { width: 1000, height: 900 }, args: [`--disable-extensions-except=${X}`, `--load-extension=${X}`] });
  const sw = c.serviceWorkers()[0] || await c.waitForEvent('serviceworker'); const errs = []; const libby = { loans: [], holds: [] };
  await c.route(/^https?:/, (r) => {
    const u = new URL(r.request().url());
    if (u.host === 'www.goodreads.com') return r.fulfill({ contentType: 'text/html', body: '<body><div class="BookPageTitleSection"><h1 data-testid="bookTitle">Moon Soup</h1></div><span class="ContributorLink__name">Maren Lark</span></body>' });
    if (u.host === 'libbyapp.com') {
      const set = { 'patron:card': [{ cardId: '9' }], 'patron:loan': libby.loans, 'patron:hold': libby.holds, title: [{ titleId: '1', title: 'Moon Soup', format: 'audiobook' }, { titleId: '2', title: 'Moon Soup', format: 'book' }], library: [{ websiteId: '1', name: 'Town Library' }] };
      return r.fulfill({ contentType: 'text/html', body: `<body><h1>Libby</h1><script>for (const [k, all] of Object.entries(${JSON.stringify(set)})) localStorage['dewey:' + k + ':all'] = JSON.stringify({ all });</script>` });
    }
    return r.abort();
  });
  const open = async (url) => { const p = await c.newPage(); p.on('pageerror', (e) => errs.push(e.message)); await p.goto(url); return p; };
  const app = `chrome-extension://${sw.url().split('/')[2]}/app.html`; const p = await open(app); await p.waitForSelector('#welcome:visible');
  await p.evaluate(async () => {
    const { lookupKey } = await import('./lib/store.js'); const town = { system: 'overdrive', key: 'town', name: 'Town Library', place: '' }; const book = { id: '77', title: 'Moon Soup', author: 'Maren Lark', cover: '' };
    const e = (format, id, waitDays, copies) => ({ format, available: false, waitDays, waitIsGuess: false, copies, free: 0, holds: 20, url: `https://libbyapp.com/library/town/everything/page-1/${id}` });
    await chrome.storage.local.set({ setup: 'done', active: 'me', libraries: [town], profiles: [{ id: 'me', name: 'Me', source: 'list', user: '', shelf: '', formats: ['ebook', 'audiobook'] }], 'books:me': { at: 1, books: [book] }, [lookupKey(town, book)]: { at: Date.now(), editions: [e('ebook', 2, 105, 3), e('audiobook', 1, 203, 2)] } });
  });
  const wait = (q, sel, re) => q.waitForFunction(([s, t]) => { const n = document.querySelector(s); return n && new RegExp(t, 's').test((n.shadowRoot || n).textContent.replace(/^.*?}\s*(?=[^{}]*$)/s, '')); }, [sel, re.source], { timeout: 12000 }).then(() => true, async () => { console.log(await q.evaluate((s) => { const n = document.querySelector(s); return (n?.shadowRoot || n)?.textContent.slice(-500); }, sel)); return false; });
  const H = '#shelf-to-library-check'; const N = '#shelf-to-library-dates';
  const g = await open('https://www.goodreads.com/book/show/77-x');
  ok('book page: both holds today, and a pause', await wait(g, H, /Place both holds at Town Library today. Pause the ebook hold, which would come about 14 weeks too early.*Remind me what to do and when/)); await g.screenshot({ path: '/tmp/e2e/shots/pair-1.png' });
  await g.click(`${H} >> text=Remind me what to do and when`);
  ok('one press: the first of three steps', await wait(g, H, /Your plan: .*Step 1 of 3.*Place the audiobook hold at Town Library.*Press “Place Hold”.*Open it in Libby.*2\. Place the ebook hold.*3\. Pause the ebook hold.*I’ll remind you around .* to restart the ebook hold/)); await g.screenshot({ path: '/tmp/e2e/shots/pair-2.png' });
  const panels = () => sw.evaluate(async () => (await chrome.runtime.getContexts({ contextTypes: ['SIDE_PANEL'] })).length); let side = 0; for (let i = 0; i < 20 && !side; i++) { await g.waitForTimeout(200); side = await panels(); }
  ok('the side panel opens with it', side === 1, side);
  // Goodreads changes its page all the time, and each change draws the answer again
  for (let i = 0; i < 4; i++) { await g.evaluate(() => document.body.append(document.createElement('p'))); await g.waitForTimeout(700); } ok('the plan stays when the page draws again', await wait(g, H, /Step 1 of 3/));
  await g.click(`${H} >> text=Ask my library to buy it`); await g.evaluate(() => document.body.append(document.createElement('p'))); await g.waitForTimeout(900); ok('ask to buy: only what is missing, and it stays open', await g.locator(`${H} >> text=print book`).isVisible() && !await g.locator(`${H} .ask a:text-is("ebook")`).count()); await g.click(`${H} >> text=Ask my library to buy it`);
  const panel = await open(app.replace('app.html', 'panel.html')); await panel.setViewportSize({ width: 380, height: 800 }); ok('the panel has the same step on top', await wait(panel, '#root', /To do now.*Moon Soup.*Step 1 of 3/)); await panel.screenshot({ path: '/tmp/e2e/shots/pair-panel.png' });
  await g.click(`${H} >> text=I placed it. Next step`); ok('step 2 in both places', await wait(g, H, /✓ Place the audiobook hold.*Step 2 of 3.*Place the ebook hold/) && await wait(panel, '#root', /Step 2 of 3/));
  await panel.click('#root >> text=Back one step'); ok('one step back', await wait(panel, '#root', /Step 1 of 3/) && await wait(g, H, /Step 1 of 3/));
  await panel.click('#root >> text=I placed it. Next step'); await wait(panel, '#root', /Step 2 of 3/); await panel.click('#root >> text=I placed it. Next step'); ok('step 3 says where Suspend is', await wait(panel, '#root', /Step 3 of 3.*Pause the ebook hold.*Manage Hold.*Suspend Hold/)); await panel.screenshot({ path: '/tmp/e2e/shots/pair-panel-3.png' });
  await panel.click('#root >> text=I paused it'); ok('done: nothing to do until then', await wait(panel, '#root', /Nothing to do until .*Then restart the ebook hold/) && await wait(g, H, /Nothing to do until/)); await panel.screenshot({ path: '/tmp/e2e/shots/pair-panel-4.png' }); await panel.close();
  const cal = await g.evaluate((h) => [...document.querySelector(h).shadowRoot.querySelectorAll('a')].find((a) => /Google Calendar/.test(a.textContent))?.href, H);
  const url = new URL(cal); const want = new Date(Date.now() + 195 * DAY); ok('calendar: restart about a week before', /Restart your paused Libby hold: Moon Soup/.test(url.searchParams.get('text')) && Math.abs(Date.parse(url.searchParams.get('dates').slice(0, 8).replace(/(....)(..)(..)/, '$1-$2-$3')) - want) < 2 * DAY, cal);
  await g.reload(); ok('still there after a reload', await wait(g, H, /Nothing to do until/));
  await p.goto('about:blank'); await p.goto(`${app}#/dates`); ok('Holds and dates lists the plan', await wait(p, '#pair-list', /Moon Soup.*Nothing to do until.*Stop this plan/) && await p.isVisible('#pairs')); await p.screenshot({ path: '/tmp/e2e/shots/pair-3.png' });
  // Libby: the pause was forgotten, then done; the audiobook gets close; both arrive
  const hold = (titleId, o) => ({ titleId, cardId: '9', websiteId: '1', ...o, holding: { estimatedWaitDays: o.wait } });
  libby.holds = [hold('1', { wait: 200 }), hold('2', { wait: 100 })]; await p.evaluate(() => chrome.runtime.sendMessage({ type: 'watch-pages' }));
  const l = await open('https://libbyapp.com/shelf'); ok('Libby: a forgotten pause is noticed', await wait(l, N, /Moon Soup.*Step 3 of 3: Pause the ebook hold.*Show the steps/)); await l.screenshot({ path: '/tmp/e2e/shots/pair-4.png' });
  await l.evaluate((until) => { const k = 'dewey:patron:hold:all'; const x = JSON.parse(localStorage[k]); x.all[1].suspendTime = until; localStorage[k] = JSON.stringify(x); }, Date.now() + 365 * DAY); ok('Libby: the note leaves once it is paused', await l.waitForFunction((s) => !/Moon Soup/.test(document.querySelector(s)?.shadowRoot.textContent || ''), N, { timeout: 9000 }).then(() => true, () => false));
  libby.holds = [hold('1', { wait: 6 }), hold('2', { wait: 1, suspendTime: Date.now() + 160 * DAY })]; await l.reload(); ok('Libby: time to restart', await wait(l, N, /Press Unsuspend on the ebook hold now. The audiobook should come around/));
  ok('the page follows', await wait(p, '#pair-list', /Press Unsuspend on the ebook hold now/) && /1/.test(await p.textContent('#views [data-go=dates]')));
  const pop = await open(app.replace('app.html', 'popup.html')); ok('the small window says it first', await wait(pop, '#root', /Keep this open.*To do now.*Moon Soup.*Press Unsuspend.*Show me how/));
  await sw.evaluate(() => { globalThis.shown = []; chrome.notifications.create = async (id, o) => { shown.push(`${id}:${o.title}:${o.message}`); }; return chrome.alarms.create('daily-check', { when: Date.now() + 500 }); });
  let told = []; for (let i = 0; i < 80 && !told.length; i++) { await p.waitForTimeout(500); told = await sw.evaluate(() => shown); }
  ok('the daily alert says to restart', told.some((t) => /^pairs:Moon Soup:Press Unsuspend/.test(t)), told.join('|'));
  libby.holds = []; libby.loans = ['1', '2'].map((titleId) => ({ titleId, cardId: '9', websiteId: '1', expireTime: Date.now() + 14 * DAY })); await l.reload(); ok('both borrowed: the plan is over', await wait(p, '#pair-list', /You have both.*Remove/));
  await p.click('#pair-list button:has-text("Remove")'); await p.waitForTimeout(500); ok('removed', await p.isHidden('#pairs') && !(await p.evaluate(() => chrome.storage.local.get('pairs'))).pairs.length);
  ok('no page errors', !errs.length, errs.join()); await c.close();
})();
