// "Ebook + print": made-up books with saved answers. No request leaves the computer.
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const fs = require('fs'); const path = require('path');
const ok = (n, v, i = '') => { console.log(v ? 'PASS' : 'FAIL', n, v ? '' : i); if (!v) process.exitCode = 1; };
(async () => {
  const X = '/tmp/e2e/both'; const P = `${X}-profile`; for (const d of [X, P]) fs.rmSync(d, { recursive: true, force: true });
  fs.cpSync(path.join(__dirname, '../../extension'), X, { recursive: true });
  const f = `${X}/lib/print.js`; fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('PACE_MS = 21000', 'PACE_MS = 300'));
  const c = await chromium.launchPersistentContext(P, { channel: 'chromium', headless: true, viewport: { width: 1200, height: 1100 }, args: [`--disable-extensions-except=${X}`, `--load-extension=${X}`] });
  const sw = c.serviceWorkers()[0] || await c.waitForEvent('serviceworker'); const errs = []; const asked = [];
  await c.route(/^https:/, (r) => {
    const u = new URL(r.request().url()); if (u.host !== 'catalog.cwmars.org') return r.abort();
    const q = u.searchParams.get('lookfor'); asked.push(q);
    return r.fulfill({ contentType: 'text/html', body: /Fern/.test(q) ? '<div class="result"><a class="result-title">Fern Hill</a><a href="/Author/Home?author=x">Park, Lee</a><div class="row related-manifestation grouped"><div class="manifestation-format"><a>Book</a></div><div class="related-manifestation-shelf-status status-on-shelf"></div><div class="related-manifestation-copies-message">3 copies</div></div></div>' : '<p>No Results Found</p>' });
  });
  const p = await c.newPage(); p.on('pageerror', (e) => errs.push(e.message)); const url = `chrome-extension://${sw.url().split('/')[2]}/app.html`; await p.goto(url); await p.waitForSelector('#welcome:visible');
  await p.evaluate(async () => {
    const { lookupKey, printKey } = await import('./lib/store.js');
    const [cw, bpl, ocln] = [['cwmars', 'CW MARS'], ['bpl', 'Boston Public Library'], ['ocln', 'Old Colony Library Network']].map(([key, name]) => ({ system: 'overdrive', key, name, place: '' }));
    const books = ['Same Boat', 'Two Doors', 'Fern Hill', 'Gone Print', 'Only Ebook', 'Near Shelf', 'Old Answer', 'Sound Only'].map((title, i) => ({ id: `list-${i}`, title, author: 'Lee Park', cover: '' }));
    const has = { // library, format, free
      'Same Boat': [[bpl, 'ebook', 1], [bpl, 'print', 1], [ocln, 'ebook', 0]], 'Two Doors': [[ocln, 'ebook', 1], [bpl, 'print', 1]], 'Fern Hill': [[cw, 'ebook', 1]], 'Gone Print': [[cw, 'ebook', 1], [bpl, 'print', 0]],
      'Only Ebook': [[cw, 'ebook', 1]], 'Near Shelf': [[cw, 'ebook', 1]], 'Old Answer': [[cw, 'ebook', 1]], 'Sound Only': [[bpl, 'audiobook', 1], [bpl, 'print', 1]] };
    const set = { setup: 'done', active: 'me', branch: 'Grafton Public Library', libraries: [cw, bpl, ocln], profiles: [{ id: 'me', name: 'Me', source: 'list', user: '', shelf: '', formats: ['ebook'] }], 'books:me': { at: 1, books } };
    for (const b of books) for (const l of [cw, bpl, ocln]) set[lookupKey(l, b)] = { at: Date.now(), editions: has[b.title].filter((e) => e[0] === l).map(([, format, free]) => ({ format, available: Boolean(free), waitDays: free ? 0 : 20, copies: 2, free: 1, holds: 0, url: `https://x.test/${l.key}/${format}/${b.id}` })) };
    const print = (i, o) => { set[printKey(cw, 'Grafton Public Library', books[i])] = { at: Date.now(), found: false, ...o }; };
    print(0, {}); print(1, {}); print(4, {}); print(5, { found: true, onShelf: true, copies: 4 }); print(6, { found: true, onShelf: true, at: Date.now() - 2 * 864e5 }); print(7, {});
    await chrome.storage.local.set(set);
  });
  await p.goto('about:blank'); await p.goto(url); const text = () => p.$$eval('#books > li', (x) => x.map((y) => y.querySelector('h3')?.textContent.toUpperCase() || y.querySelector('a')?.textContent));
  const tab = p.locator('#filters button', { hasText: 'Ebook + print' }); ok('counts sure ones, also with print off in the list', await tab.textContent() === 'Ebook + print (3)', await tab.textContent());
  await tab.click(); const got = await text();
  ok('groups, near shelf first', got.join('|') === 'EBOOK AND PRINT AT THE SAME LIBRARY|Near Shelf|Same Boat|EBOOK AT ONE LIBRARY, PRINT AT ANOTHER|Two Doors|EBOOK FREE NOW, PRINT STILL TO CHECK|Old Answer|Fern Hill|Gone Print', got.join('|'));
  const row = (t) => p.locator('#books > li', { hasText: t }).textContent();
  ok('says which library has which', /ebook: availableOld Colony.*print: availableBoston/.test(await row('Two Doors')) && /ebook: availableCW MARS.*print: on the shelfGrafton/.test(await row('Near Shelf')) && !/waitlist/.test(await row('Same Boat')), await row('Two Doors'));
  ok('unchecked print is said; Old Colony print too', /on the shelf on \w+ \d+, check again/.test(await row('Old Answer')) && /not checked yet/.test(await row('Fern Hill')) && /Print at Old Colony Library Network can’t be checked/.test(await p.textContent('#books')) && await p.isHidden('#only-format'));
  await p.screenshot({ path: '/tmp/e2e/shots/both.png', fullPage: true }); await p.setViewportSize({ width: 420, height: 900 }); await p.screenshot({ path: '/tmp/e2e/shots/both-narrow.png' }); await p.setViewportSize({ width: 1200, height: 1100 });
  await p.click('#print-actions button'); await p.waitForFunction(() => /Print check done/.test(document.querySelector('#status').textContent)); const after = await text();
  ok('print check asks only the open ones, then sorts them in', asked.length === 3 && after.includes('Fern Hill') && !after.includes('Gone Print') && !after.includes('Old Answer') && !after.some((t) => /STILL/.test(t)) && await tab.textContent() === 'Ebook + print (4)', `${asked} ${after}`);
  await p.selectOption('#only-library', { label: 'Boston Public Library' }); ok('one library', (await text()).join('|') === 'EBOOK AND PRINT AT THE SAME LIBRARY|Same Boat|undefined' || (await text()).filter(Boolean).join('|') === 'EBOOK AND PRINT AT THE SAME LIBRARY|Same Boat', (await text()).join('|'));
  await p.selectOption('#only-library', { label: 'Old Colony Library Network' }); ok('a library without print answers says so', /can’t be checked here/.test(await p.textContent('#books')));
  await p.locator('#filters button', { hasText: 'All' }).click(); await p.selectOption('#only-library', ''); ok('other lists as before', await p.locator('#books > li').count() === 8 && await p.isVisible('#only-format') && !/print:/.test(await row('Two Doors')));
  ok('no page errors', !errs.length, errs.join()); await c.close();
})().catch((e) => { console.error('FAIL', String(e).slice(0, 700)); process.exit(1); });
