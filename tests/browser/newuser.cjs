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
    if (u.host === 'gateway.bibliocommons.com' && x.bibs) { x.bibAsked = u.searchParams; const n = Number(u.searchParams.get('page')); return r.fulfill({ json: { catalogSearch: { pagination: { count: x.bibs.length, page: n, pages: Math.ceil(x.bibs.length / 25) } }, entities: { bibs: Object.fromEntries(x.bibs.slice((n - 1) * 25, n * 25).map((b, i) => [`S${n}x${i}`, b])) } } }); }
    if (u.host === 'covers.test') { x.covers = (x.covers || 0) + 1; return r.fulfill({ contentType: 'image/gif', body: Buffer.from('R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==', 'base64') }); }
    if (['docs.google.com', 'bpl.bibliocommons.com'].includes(u.host)) return r.fulfill({ contentType: 'text/html', body: '<body>' });
    if (u.host === 'thunder.api.overdrive.com' && u.searchParams.get('showOnlyPrerelease')) { x.orderAsks = (x.orderAsks || 0) + 1; const list = x.catalogs?.[u.pathname.split('/')[3]] || []; return r.fulfill({ json: { items: list, totalItems: list.length } }); }
    if (u.host === 'thunder.api.overdrive.com' && x.asked) { x.asked.push(u.searchParams.get('query')); return r.fulfill({ json: { items: (x.catalogs?.[u.pathname.split('/')[3]] || x.catalog).filter((i) => i.title.toLowerCase().split(' ').some((w) => u.searchParams.get('query').toLowerCase().includes(w)) || i.firstCreatorName === u.searchParams.get('query')) } }); }
    if (u.host === 'thunder.api.overdrive.com') return r.fulfill({ json: u.pathname.endsWith('/media') ? { items: /moon/i.test(u.searchParams.get('query')) ? [item('3', 'Moon Soup', 'Lee Park')] : [] } : { preferredKey: 'bccls', name: 'BCCLS' } });
    if (u.host === 'libbyapp.com') {
      const set = { 'patron:card': x.libby.cards, 'patron:loan': x.libby.loans, 'patron:hold': x.libby.holds, title: x.libby.titles, library: [{ websiteId: '1', name: 'BCCLS' }] };
      return r.fulfill({ contentType: 'text/html', body: `<body><h1>Libby</h1><script>for (const [k, all] of Object.entries(${JSON.stringify(set)})) localStorage['dewey:' + k + ':all'] = JSON.stringify({ all }); localStorage['dewey:sentry.identity'] = '"secret"'</script>` });
    }
    if (u.host === 'www.goodreads.com' && u.pathname.startsWith('/review/list')) return r.fulfill({ contentType: 'text/html', body: `<div id="shelvesSection"><a href="/x?shelf=to-read">x</a><a href="/x?shelf=read">x</a><a href="/x?shelf=currently-reading">x</a></div><table>${(u.searchParams.get('shelf') === 'read' ? x.read || [] : u.searchParams.get('shelf') === 'to-read' ? x.shelf || [] : []).map(([i, t, a, d]) => `<tr class="bookalike"><td class="title"><div class="value"><a title="${t}" href="/book/show/${i}-x">t</a></div></td><td class="author"><div class="value"><a>${a}</a></div></td><td class="field date_pub"><div class="value">${d}</div></td></tr>`).join('')}</table>` });
    if (x.stores?.[u.host]) { x.storeHits = (x.storeHits || 0) + 1; return r.fulfill({ contentType: 'text/html', body: x.stores[u.host](u.pathname) }); }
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

async function comingAndStores() {
  const x = await start('soon', { granted: true });
  const item = (id, title, name, o) => ({ id, title, firstCreatorName: name, type: { id: 'ebook' }, ownedCopies: 2, holdsCount: 9, isOwned: true, isAvailable: false, estimatedWaitDays: 60, ...o });
  const pre = { isPreReleaseTitle: true, estimatedReleaseDate: '2030-05-04T04:00:00Z' };
  x.asked = []; x.catalog = [item('70', 'Quiet Rivers', 'Dan Sato', pre)];
  x.shelf = [['501', 'Night Garden (Garden, #2)', 'Ada Finch', 'Mar 01, 2030'], ['502', 'Old Oak', 'Ada Finch', 'Mar 01, 2020'], ['503', 'Older Oak', 'Ada Finch', '2019']];
  await x.sw.evaluate((v) => chrome.storage.local.set(v), { setup: 'done', active: 'me', soonAuthors: [], libraries: [{ system: 'overdrive', key: 'bccls', name: 'BCCLS', place: '' }],
    profiles: [{ id: 'me', name: 'Me', source: 'goodreads', user: '123', shelf: 'to-read', formats: ['ebook'] }], 'books:me': { at: 1, books: [{ id: '1', title: 'A', author: 'Lee Park', cover: '' }, { id: '2', title: 'B', author: 'Lee Park', cover: '' }] } });
  const p = await x.open('app.html?soon=1'); await p.waitForSelector('#everything:visible');
  await p.fill('#author', 'Dan'); await p.click('#author-form button'); ok('soon: a full name is needed', /first and last/.test(await p.textContent('#soon-status')));
  await p.fill('#author', 'Dan Sato'); await p.click('#author-form button'); await p.click('#author-ideas button'); ok('soon: authors, and ideas from the shelf', /Dan Sato/.test(await p.textContent('#authors')) && /Lee Park/.test(await p.textContent('#authors')));
  await p.click('#check-soon'); await shown(p, '#soon-books', /Night Garden.*March 1, 2030.*No library of yours lists it yet.*Quiet Rivers.*Dan Sato, out May 4, 2030.*hold open.*Place hold in Libby/);
  ok('soon: shelf and author books, old ones left out', !/Old/.test(await p.textContent('#soon-books')) && !(await x.store()).soon.fresh.length);
  x.catalog.push(item('71', 'Night Garden', 'Ada Finch', { ...pre, estimatedReleaseDate: '2030-03-01T05:00:00Z' }));
  await p.click('#check-soon'); await p.waitForSelector('.new'); ok('soon: a new listing is marked and told', await x.sw.evaluate(async () => 'soon' in await chrome.notifications.getAll()));
  await p.screenshot({ path: '/tmp/e2e/shots/s-soon.png', fullPage: true });
  const pop = await x.open('popup.html', { width: 380, height: 560 }); await shown(pop, '#root', /1 coming book to put on hold/); ok('soon: popup says it', true);
  await p.bringToFront(); await p.click('text=Mark new ones as seen'); await p.waitForTimeout(200); ok('soon: seen', !(await x.store()).soon.fresh.length);
  // bookstores
  x.stores = {
    'www.barnesandnoble.com': (q) => q.startsWith('/w/') ? '<h1 class="product__title">Quiet Rivers (Board Book)</h1><div class="product__contributor">By <span><a href="/authors/dan-sato">Dan Sato</a></span></div>' : '<h1>Quiet Rivers</h1>',
    'bookshop.org': (q) => `<h1 data-testid="pdp-title">Night Garden</h1><a href="/search" aria-label="link to Ada Finch's contributor page"><p>Ada Finch&nbsp;</p></a>`,
    'www.amazon.com': (q) => q === '/dp/1' ? '<span id="productTitle"> Quiet Rivers </span><div id="bylineInfo"><span class="author"><a>Dan Sato</a><span class="contribution"><span>(Author)</span></span></span></div>' : '<span id="productTitle">Quiet Rivers Toaster</span><div id="bylineInfo"><a>Visit the Store</a></div>',
  };
  const S = '#shelf-to-library-store';
  for (const u of ['https://www.barnesandnoble.com/w/x/1', 'https://bookshop.org/p/books/x/1', 'https://www.amazon.com/dp/1']) { const b = await x.open(u); await shown(b, S, /Library: about 60 days/); await b.click(`${S} button`); await shown(b, S, /Ebook: about 60 days.*BCCLS.*Place hold/); if (u.includes('bookshop')) await b.screenshot({ path: '/tmp/e2e/shots/s-store.png' }); }
  ok('stores: the answer shows on all three', true);
  const n = x.asked.length;
  for (const u of ['https://www.barnesandnoble.com/', 'https://www.amazon.com/dp/2']) { const b = await x.open(u); await b.waitForTimeout(900); if (await b.locator(S).count()) ok(`stores: quiet on ${u}`, false); }
  ok('stores: other pages ask nothing', x.asked.length === n);
  await p.bringToFront(); await p.click('#views [data-go=settings]');  ok('stores: switches show what is on', await p.locator('#stores input:checked').count() === 3);
  // toddler topics
  ok('toddler: hidden without CW MARS', await p.locator('#views [data-go=toddler]:visible').count() === 0);
  await x.sw.evaluate(() => chrome.storage.local.set({ libraries: [{ system: 'overdrive', key: 'cwmars', name: 'CW MARS', place: '' }] }));
  await p.reload(); await p.click('#views [data-go=toddler]'); await p.waitForSelector('#toddler:visible');
  const href = await p.getAttribute('#topics a', 'href'); ok('toddler: links for the branch shelf', /catalog\.cwmars\.org.*lookfor=trucks.*Picture\+Book.*Board\+Book.*Grafton/.test(href));
  await p.screenshot({ path: '/tmp/e2e/shots/s-toddler.png', fullPage: true });
  await x.c.close();
}

async function betterSoon() {
  const x = await start('better', { granted: true }); const now = Date.now();
  const month = (n) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth() + n, 10, 12); }; const iso = (d) => d.toISOString();
  const item = (id, title, name, when, holds, copies, series) => ({ id, title, firstCreatorName: name, type: { id: 'ebook' }, ownedCopies: copies, holdsCount: holds, isOwned: true, isAvailable: false, isPreReleaseTitle: true, estimatedReleaseDate: iso(when), languages: [{ id: 'en' }], ...(series ? { detailedSeries: { seriesId: 1, seriesName: series[0], readingOrder: String(series[1]) } } : {}) });
  x.asked = []; x.catalog = [];
  x.catalogs = { one: [item('70', 'Quiet Rivers', 'Dan Sato', month(1), 90, 3), item('80', 'Reeds', 'Ada Finch', month(3), 4, 2, ['Marsh Lane Mystery', 4]), item('81', 'Mud', 'Ada Finch', month(3), 4, 2, ['Marsh Lane Mystery', 1])], two: [item('70', 'Quiet Rivers', 'Dan Sato', month(1), 10, 5)] };
  x.read = [['601', 'Mist (Marsh Lane, #3)', 'Ada Finch', '2019']]; x.shelf = [];
  await x.sw.evaluate((v) => chrome.storage.local.set(v), { setup: 'done', active: 'me', soonAuthors: ['Dan Sato'], libraries: [{ system: 'overdrive', key: 'one', name: 'First', place: '' }, { system: 'overdrive', key: 'two', name: 'Second', place: '' }],
    profiles: [{ id: 'me', name: 'Me', source: 'goodreads', user: '123', shelf: 'to-read', formats: ['ebook'] }], 'books:me': { at: 1, books: [{ id: '1', title: 'Old Oak: A Tale', author: 'Lee Park', cover: '' }] } });
  const p = await x.open('app.html?soon=1'); await p.waitForSelector('#everything:visible');
  await p.click('#check-soon'); await shown(p, '#soon-books', /Next month: .*Quiet Rivers.*Second.*Shortest line.*about 2 holds per copy.*First.*about 30 holds per copy.*Reeds.*Marsh Lane, book 4. You have read book 3/);
  ok('better: next month, shortest line, next in series', !/Mud/.test(await p.textContent('#soon-books')));
  const day = await p.locator('#soon-books a[href*="calendar.google"]').first().getAttribute('href'); ok('better: release day says where the hold stands', /Out\+today%3A\+Quiet\+Rivers.*No\+hold\+yet.*Second/.test(day));
  await p.locator('#soon-books button', { hasText: 'I placed a hold' }).first().click(); await shown(p, '#soon-books', /Quiet Rivers.*Hold placed/);
  const [d] = await Promise.all([p.waitForEvent('download'), p.click('#soon-ics')]); const ics = fs.readFileSync(await d.path(), 'utf8').replace(/\r\n /g, ''); ok('better: release dates file', (ics.match(/BEGIN:VEVENT/g) || []).length === 2 && /You marked your hold as placed/.test(ics) && !ics.includes('VALARM'));
  await p.screenshot({ path: '/tmp/e2e/shots/b-soon.png', fullPage: true });
  await p.click('text=Stop watching this series'); await shown(p, '#soon-ignored', /Marsh Lane/); ok('better: a series can be left out', !/Reeds/.test(await p.textContent('#soon-books')));
  await p.click('#views [data-go=books]'); await p.click('#filters button:last-child'); const h = await p.locator('#books a[href*="hoopladigital"]').first().getAttribute('href'); ok('better: hoopla link', h === 'https://www.hoopladigital.com/search?q=Old+Oak+Park');
  // paused holds
  x.libby.cards = [{ cardId: '900' }]; x.libby.titles = [['5', 'Tall Grass'], ['6', 'Paper Boats']].map(([titleId, title]) => ({ titleId, title, format: 'ebook', creators: { Author: [{ name: 'Ada Finch' }] } }));
  x.libby.holds = [['5', 9, 1], ['6', 200, 2]].map(([titleId, days, estimatedPosition]) => ({ titleId, cardId: '900', websiteId: '1', isAvailable: false, suspendTime: now + days * DAY, holding: { estimatedWaitDays: 3, estimatedPosition } }));
  const l = await x.open('https://libbyapp.com/shelf'); await l.waitForTimeout(1500); await p.bringToFront(); await shown(p, '#pauses', /1 hold ends within two weeks[^]*Tall Grass.*ends.*1st in line, about 3 days once restarted.*Paper Boats.*2nd in line/); ok('better: paused holds by end date', true);
  await p.click('#views [data-go=dates]'); await p.locator('#paused-holds button', { hasText: 'Remind me' }).first().click(); await shown(p, '#holds', /Tall Grass.*reminder to restart/); ok('better: reminder is saved', (await x.store()).holds.length === 1);
  await p.screenshot({ path: '/tmp/e2e/shots/b-pauses.png', fullPage: true });
  await x.sw.evaluate(() => chrome.alarms.create('daily-check', { when: Date.now() + 100 })); await x.sw.evaluate(async () => { for (let i = 0; i < 40 && !('pauses' in await chrome.notifications.getAll()); i++) await new Promise((y) => setTimeout(y, 250)); });
  const told = await x.store(); ok('better: told once about the ending hold', told.pauseTold?.length >= 1 && await x.sw.evaluate(async () => 'pauses' in await chrome.notifications.getAll()));
  if (new Date().getDate() >= 20) { await x.sw.evaluate(async () => { for (let i = 0; i < 40 && !('month' in await chrome.notifications.getAll()); i++) await new Promise((y) => setTimeout(y, 250)); }); ok('better: monthly preview', Boolean((await x.store()).soonMonth)); }
  x.libby.holds = [x.libby.holds[1]]; await l.bringToFront(); await l.reload(); await l.waitForTimeout(800); ok('better: a restarted hold needs no reminder', !(await x.store()).holds.length);
  await x.c.close();
}

async function onOrder() {
  const x = await start('order', { granted: true }); const now = Date.now();
  const item = (id, title, name, kind, holds, copies) => ({ id, title, firstCreatorName: name, type: { id: kind }, ownedCopies: copies, holdsCount: holds, isOwned: true, isPreReleaseTitle: true, estimatedReleaseDate: '2030-05-04T04:00:00Z' });
  x.catalogs = { cwmars: [item('1', 'Quiet Rivers', 'Dan Sato', 'ebook', 90, 3), item('2', 'Loud Rivers', 'Dan Sato', 'audiobook', 1, 1)], bpl: [] };
  x.bibs = Array.from({ length: 30 }, (_, i) => ({ briefInfo: { title: i ? `Boats ${i}` : 'Quiet Rivers', authors: [i ? 'Finch, Ada' : 'Sato, Dan'], format: 'PICTURE_BOOK', superFormats: ['BOOKS'], publicationDate: '20300601', isbns: [`97800000000${i}`], jacket: { medium: i === 7 ? 'https://covers.test/7.gif' : '' }, audiences: ['JUVENILE'] }, availability: { statusType: 'ON_ORDER', localisedStatus: i === 5 ? 'ON_ORDER_NOT_HOLDABLE' : 'ON_ORDER', heldCopies: i === 7 ? 0 : 40, totalCopies: 10 } }));
  x.asked = []; x.catalog = [];
  await x.sw.evaluate((v) => chrome.storage.local.set(v), { setup: 'done', active: 'me', libraries: [{ system: 'overdrive', key: 'cwmars', name: 'CW MARS', place: '' }, { system: 'overdrive', key: 'bpl', name: 'Boston', place: '' }],
    profiles: [{ id: 'me', name: 'Me', source: 'list', formats: ['ebook'] }], 'books:me': { at: 1, books: [{ id: 'list-1', title: 'Old Oak', author: 'Lee Park', cover: '' }] } });
  const p = await x.open('app.html'); await p.waitForSelector('#everything:visible');
  await p.waitForTimeout(400); ok('order: nothing is asked before it is opened', !x.orderAsks && !x.bibAsked);
  await p.click('#open-orders'); await shown(p, '#orders-status', /2 ebooks and audiobooks. 25 of 30 print books at Boston.*For CW MARS print, use the buttons above/);
  const first = (n) => p.locator('#orders-books > li').nth(n).textContent();
  ok('order: shortest line first, one row per book', /Boats 7/.test(await first(0)) && /Loud Rivers/.test(await first(1)) && /Quiet Rivers.*Boston.*CW MARS/.test(await p.textContent('#orders-books')) && await p.locator('#orders-books > li').count() === 26);
  ok('order: a book without holds yet stands last', /Boats 5.*no holds yet/.test(await p.locator('#orders-books > li').last().textContent()));
  await p.screenshot({ path: '/tmp/e2e/shots/o-order.png' });
  await p.click('#orders-more button'); await shown(p, '#orders-status', /30 of 30 print/); ok('order: next page, ebooks not asked again', x.orderAsks === 2 && await p.locator('#orders-more button').count() === 0);
  await p.selectOption('#orders-who', 'little'); await shown(p, '#orders-status', /^25 of 30/); ok('order: toddler books', x.bibAsked.get('f_FORMAT') === 'PICTURE_BOOK|BOARD_BK' && x.orderAsks === 2);
  await p.check('#orders-week'); await p.waitForTimeout(400); ok('order: new this week', x.bibAsked.get('f_NEWLY_ACQUIRED') === 'PAST_7_DAYS');
  ok('order: a dot instead of a cover is not shown', x.covers > 0 && await p.locator('#orders-books img').count() === 0);
  // one library
  await p.uncheck('#orders-week'); await p.selectOption('#orders-who', '');
  const links = () => p.locator('#orders-catalog-links a').evaluateAll((all) => all.map((a) => decodeURIComponent(a.href).replace(/\+/g, ' ')));
  ok('order: CW MARS lists, for the branch and for all', (await links()).length === 2 && /owning_location:"Grafton Public Library"/.test((await links())[0]) && !/owning/.test((await links())[1]));
  await p.selectOption('#orders-library', { label: 'CW MARS' }); await shown(p, '#orders-status', /^2 ebooks and audiobooks. For CW MARS/); ok('order: CW MARS alone', !/Boston/.test(await p.textContent('#orders-books')) && await p.locator('#orders-books > li').count() === 2);
  await p.selectOption('#orders-who', 'little'); await shown(p, '#orders-status', /^For CW MARS print, use the buttons above. Libby does not mark/); ok('order: says why the list is empty', /Picture books at all/.test(await p.textContent('#orders-catalog')) && /Juvenile Picture Books/.test((await links())[1]));
  await p.screenshot({ path: '/tmp/e2e/shots/o-cwmars.png' });
  await p.selectOption('#orders-library', { label: 'Boston' }); await shown(p, '#orders-status', /^25 of 30 print books at Boston/); ok('order: Boston alone', await p.isHidden('#orders-catalog') && !/CW MARS/.test(await p.textContent('#orders-status')));
  await p.selectOption('#orders-format', 'ebook'); await shown(p, '#orders-status', /^Nothing on order matches/);
  await p.selectOption('#orders-library', ''); await p.selectOption('#orders-format', ''); await p.selectOption('#orders-who', '');
  // pages: menu, Back, reload, remembered choices, setup card
  const at = () => p.locator('#views [aria-current]').textContent(); const only = () => p.locator('[data-view]:visible').count();
  await p.selectOption('#orders-library', { label: 'Boston' }); await p.click('#views [data-go=settings]'); await p.waitForSelector('#settings:visible'); ok('pages: one at a time', await at() === 'Settings' && await only() === 1);
  await p.goBack(); await p.waitForSelector('#orders:visible'); ok('pages: Back works', await at() === 'On order');
  await p.reload(); await shown(p, '#orders-status', /print books at Boston/); ok('pages: reload stays, the library choice is remembered', await at() === 'On order' && await p.isHidden('#orders-catalog'));
  await p.selectOption('#orders-library', ''); await p.click('#views [data-go=books]'); await p.waitForSelector('#helpers li:visible'); const n = await p.locator('#helpers li').count();
  await p.locator('#helpers button', { hasText: 'No thanks' }).first().click(); await p.waitForTimeout(200); await p.reload(); await p.waitForTimeout(500); ok('pages: setup card, a no is kept', await p.locator('#helpers li').count() === n - 1);
  // ask to buy
  await x.c.grantPermissions(['clipboard-read', 'clipboard-write']);
  await p.click('#views [data-go=books]');  await p.click('#check'); await shown(p, '#status', /^Checked 1 book/); await p.locator('#filters button', { hasText: 'All' }).click();
  await p.click('#books button:has-text("Ask my library")'); const [form] = await Promise.all([x.c.waitForEvent('page'), p.click('#books .ask a:text-is("ebook")')]); await form.waitForLoadState(); const filled = new URL(form.url()).searchParams;
  ok('buy: Grafton’s form with title, author and format, and no contact details', filled.get('entry.1701287182') === 'Old Oak' && filled.get('entry.1246225463') === 'Lee Park' && filled.get('entry.1758385271') === 'eBook' && !filled.has('entry.1488875257'), form.url()); await p.bringToFront(); await p.click('text=Boston’s suggestion page');
  await p.bringToFront(); await shown(p, '#books', /Copied: Old Oak by Lee Park/); ok('buy: Boston’s page, title and author copied', await p.evaluate(() => navigator.clipboard.readText()) === 'Old Oak by Lee Park');
  await p.screenshot({ path: '/tmp/e2e/shots/o-buy.png' });
  // note on Libby about paused holds
  x.libby.cards = [{ cardId: '900' }]; x.libby.titles = [{ titleId: '5', title: 'Tall Grass', format: 'ebook' }]; x.libby.holds = [{ titleId: '5', cardId: '900', websiteId: '1', suspendTime: now + 33 * DAY, holding: { estimatedPosition: 1 } }];
  const N = '#shelf-to-library-dates'; const l = await x.open('https://libbyapp.com/shelf'); await shown(l, N, /1 paused hold will be lost soon.*The first ends/); ok('libby: note about paused holds', true); await l.screenshot({ path: '/tmp/e2e/shots/o-libby.png' });
  await l.click(`${N} button:has-text("Not now")`); await l.waitForTimeout(300); await l.reload(); await l.waitForTimeout(900); ok('libby: the note is not repeated', await l.locator(N).count() === 0);
  await x.c.close();
}

(async () => {
  fs.mkdirSync('/tmp/e2e/shots', { recursive: true });
  const done = await Promise.allSettled([newReader(), updated(), libby(), comingAndStores(), betterSoon(), onOrder()]);
  for (const d of done) if (d.status === 'rejected') { console.log('FAIL', String(d.reason).slice(0, 700)); process.exitCode = 1; }
  ok('no errors or other hosts', !errs.length); if (errs.length) console.log(errs);
  process.exit();
})();
