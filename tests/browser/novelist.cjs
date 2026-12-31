// NoveList: made-up pages in its layout, and saved answers. No request leaves the computer.
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const fs = require('fs'); const path = require('path');
const ok = (n, v, i = '') => { console.log(v ? 'PASS' : 'FAIL', n, v ? '' : i); if (!v) process.exitCode = 1; };
const result = (type, title, by) => `<article data-auto="search-result-item"><div data-auto="article-type">${type}</div><div><a data-auto="result-item-title__link" href="/c/x/search/details/1"><h3 data-auto="result-item-title">${title}</h3></a></div><div data-auto="result-item-metadata-content--contributors"><a href="#">${by}</a>; <a href="#">Other, Person</a></div></article>`;
const listed = (type, title, by) => `<div class="novelist-individual-result-block"><div class="novelist-individual-result-block__publication-type">${type}</div><h3 class="novelist-individual-result-block__title"><a href="#">${title}</a></h3><a data-testid="individual-result-block-x-1-author-names" href="#">${by}</a></div>`;
const card = (title, by) => `<div data-auto="title-record-card" style="display:flex;flex-direction:column;width:130px"><a data-auto="title-record-card-image-link" href="#"><div style="height:200px;background:#cde"></div><h3 aria-label="${title}">${title.slice(0, 8)}…</h3></a><p data-auto="title-record-card-author"><span>Author:</span>${by}</p></div>`;
const alike = (title, by) => `<div data-testid="novelist-cover-hover" style="position:relative;width:160px;height:160px"><div data-testid="novelist-cover-hover-image"><div style="height:150px;background:#edc"></div></div><div style="position:absolute;inset:0;opacity:0"><div class="novelist-alikes__cover-hover-text"><div>${title}</div><div class="novelist-alikes__cover-hover-author">${by}</div></div></div></div>`;
const hero = (type, title, by) => `<div data-auto="novelist-hero-content"><div><div class="novelist-hero__title-container"><div class="novelist-hero__publicationtype">${type}</div><span class="novelist-hero__header"><span class="novelist-hero__title">${title}</span> <span>(Sep 2013)</span></span><div>By: <a href="#">${by}</a></div></div><div>Ages 0-8</div></div></div>`;
const PAGES = {
  search: result('Book', 'Moon soup : a bedtime story', 'Lark, Maren E., 1980-') + result('Series', 'Moon soup', 'Lark, Maren E., 1980-') + result('Book', 'Quiet trucks', 'Hale, Otis, (Children\'s book illustrator)') + result('Author', 'Hale, Otis', 'Hale, Otis') + result('Book', 'Lost kite', 'Nobody, Ann'),
  book: hero('Book', 'Quiet trucks', 'Hale, Otis') + alike('Moon soup: a bedtime story', 'Lark, Maren E.') + alike('Lost kite', 'Nobody, Ann'),
  list: hero('Curated List', 'Best picture books', 'Someone, Else') + listed('Book', 'Quiet trucks', 'Hale, Otis') + listed('Series', 'Quiet trucks', 'Hale, Otis'),
  home: `<div style="display:flex;gap:8px">${card('Quiet trucks', 'Hale, Otis')}${card('Lost kite', 'Nobody, Ann')}${card('Quiet trucks', 'Hale, Otis')}</div>`,
};
const doc = (name, title) => `<title>${title}</title><body style="font:16px sans-serif"><main id="m">${PAGES[name]}</main></body>`;
(async () => {
  const X = '/tmp/e2e/novelist'; const P = `${X}-profile`; for (const d of [X, P]) fs.rmSync(d, { recursive: true, force: true });
  fs.cpSync(path.join(__dirname, '../../extension'), X, { recursive: true });
  // Chrome's question cannot be answered here, so this copy has the access from the start.
  const m = JSON.parse(fs.readFileSync(`${X}/manifest.json`)); m.host_permissions.push('https://research.ebsco.com/*'); m.optional_host_permissions = m.optional_host_permissions.filter((o) => !/ebsco/.test(o)); fs.writeFileSync(`${X}/manifest.json`, JSON.stringify(m));
  const c = await chromium.launchPersistentContext(P, { channel: 'chromium', headless: true, viewport: { width: 1200, height: 1000 }, args: [`--disable-extensions-except=${X}`, `--load-extension=${X}`] });
  const sw = c.serviceWorkers()[0] || await c.waitForEvent('serviceworker'); const errs = []; const asked = [];
  let other = false;
  await c.route(/^https?:/, (r) => {
    const u = new URL(r.request().url());
    if (u.host === 'research.ebsco.com') return r.fulfill({ contentType: 'text/html', body: other ? doc('search', 'moon - Search results - eBook Collection') : doc(/details/.test(u.pathname) ? 'book' : /search/.test(u.pathname) ? 'search' : 'home', 'x - NoveList Plus') });
    if (u.host !== 'thunder.api.overdrive.com') return r.abort();
    const q = u.searchParams.get('query'); asked.push(q);
    const item = (id, title, author, o) => ({ id, title, sortTitle: title, firstCreatorName: author, creators: [{ name: author, role: 'Author' }], type: { id: 'ebook', name: 'eBook' }, formats: [], languages: [{ id: 'en', name: 'English' }], covers: {}, ownedCopies: 4, isOwned: true, holdsCount: 0, ...o });
    const items = /moon soup/i.test(q) ? [item('1', 'Moon Soup', 'Maren E. Lark', { isAvailable: true, availableCopies: 1, holdsCount: 27, estimatedWaitDays: 40 })] : /quiet trucks/i.test(q) ? [item('2', 'Quiet Trucks', 'Otis Hale', { isAvailable: true, availableCopies: 2 })] : [];
    return r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ items, totalItems: items.length }) });
  });
  const p = await c.newPage(); p.on('pageerror', (e) => errs.push(e.message)); const url = `chrome-extension://${sw.url().split('/')[2]}/app.html`; await p.goto(url); await p.waitForSelector('#welcome:visible');
  await p.evaluate(() => chrome.storage.local.set({ setup: 'done', active: 'me', libraries: [{ system: 'overdrive', key: 'cwmars', name: 'CW MARS', place: '' }], profiles: [{ id: 'me', name: 'Me', source: 'list', user: '', shelf: '', formats: ['ebook'] }], 'books:me': { at: 1, books: [{ id: 'list-1', title: 'Quiet Trucks', author: 'Otis Hale', cover: '' }] } }));
  await p.reload(); await p.click('#views [data-go=settings]'); ok('settings: a switch for NoveList', await p.locator('#novelist input').isChecked() && /NoveList/.test(await p.textContent('#novelist')));
  await p.evaluate(() => chrome.runtime.sendMessage({ type: 'watch-pages' }));
  const badges = (n) => n.evaluate(() => [...document.querySelectorAll('[data-shelf-to-library]')].map((b) => `${b.parentElement.closest('article, [data-auto="title-record-card"], [data-testid="novelist-cover-hover"], .novelist-individual-result-block').textContent.replace(/\s+/g, ' ').slice(0, 24)}>${b.textContent}`));
  const until = (n, count) => n.waitForFunction((k) => document.querySelectorAll('[data-shelf-to-library]').length === k, count, { timeout: 15000 }).catch(() => {});
  const n = await c.newPage(); n.on('pageerror', (e) => errs.push(e.message)); await n.goto('https://research.ebsco.com/c/x/search/results'); await until(n, 3); let b = await badges(n);
  ok('search: books have badges; series and authors do not', b.length === 3 && b.every((t) => t.startsWith('Book')) && /Maybe free: ebook/.test(b[0]) && /Available: ebook/.test(b[1]) && /Not found/.test(b[2]), b.join('|'));
  ok('search: names are turned round', asked.some((q) => /lark/i.test(q)) && !asked.some((q) => /1980|illustrator/i.test(q)), asked.join('|')); await n.screenshot({ path: '/tmp/e2e/shots/nl-search.png' });
  const go = (name, where) => n.evaluate(([html, to]) => { history.pushState({}, '', to); document.querySelector('#m').innerHTML = html; }, [PAGES[name], where]);
  const before = asked.length; await go('book', '/c/x/recommends/details/abc'); await until(n, 2); await n.waitForFunction(() => /Libby/.test(document.querySelector('#shelf-to-library-check')?.shadowRoot.textContent), null, { timeout: 9000 }).catch(() => {});
  const said = await n.evaluate(() => { const h = document.querySelector('#shelf-to-library-check'); return `${h?.previousElementSibling.className}:${h?.shadowRoot.textContent.replace(/^.*?}\s*(?=[^{}]*$)/s, '')}`; });
  ok('book page, opened without a reload: the full answer under the title', /^novelist-hero__title-container:/.test(said) && /ebook/i.test(said) && /CW MARS/.test(said), said.slice(0, 400));
  b = await badges(n); ok('read-alikes: badges on the covers', b.length === 2 && /Maybe free/.test(b[0]) && /Not found/.test(b[1]), b.join('|')); ok('nothing is asked twice', asked.length === before, asked.slice(before).join('|')); await n.screenshot({ path: '/tmp/e2e/shots/nl-book.png' });
  const corner = () => n.evaluate(() => document.querySelector('#shelf-to-library-corner')?.shadowRoot.querySelector('button').textContent); ok('the corner button counts this page only', /1 of 3 available/.test(await corner()), await corner());
  await go('list', '/c/x/recommends/details/def'); await until(n, 1); await n.waitForTimeout(700); b = await badges(n); ok('curated list: its books, no answer for the list itself', b.length === 1 && /Available: ebook/.test(b[0]) && !await n.$('#shelf-to-library-check'), b.join('|'));
  await go('home', '/c/x/recommends'); await until(n, 3); b = await badges(n); ok('covers: every copy has its badge', b.length === 3 && b.filter((t) => /Available/.test(t)).length === 2, b.join('|')); ok('covers: counted once', /1 of 2 available/.test(await corner()), await corner()); await n.screenshot({ path: '/tmp/e2e/shots/nl-home.png' });
  await p.evaluate(() => chrome.storage.local.set({ branch: 'Grafton Public Library', profiles: [{ id: 'me', name: 'Me', source: 'list', user: '', shelf: '', formats: ['ebook', 'print'] }] }));
  const w = await c.newPage(); await w.goto('https://research.ebsco.com/c/x/search/results'); await until(w, 3); b = await badges(w); ok('print that was not checked is not called missing', /Check print at CW MARS/.test(b[2]) && /catalog\.cwmars\.org/.test(await w.evaluate(() => [...document.querySelectorAll('[data-shelf-to-library]')][2].href)), b.join('|'));
  other = true; const o = await c.newPage(); await o.goto('https://research.ebsco.com/c/y/search/results'); await o.waitForTimeout(3000); ok('other EBSCO databases are left alone', !(await badges(o)).length && !await o.$('#shelf-to-library-corner'));
  ok('no page errors', !errs.length, errs.join()); await c.close();
})();
