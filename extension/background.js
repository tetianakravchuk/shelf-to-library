import { lookUpBook, findLibraries, hasPrintCatalog, HttpError, printSearchUrl, settleLibrary } from './lib/libraries.js';
import { libraryId, loadState, lookupKey, printKey } from './lib/store.js';
import { furthestRead, parseList } from './lib/lists.js';
import { combine, isFresh, PRINT_FRESH_MS } from './lib/answers.js';
import { atCatalogPace, CatalogRefused, checkPrint } from './lib/print.js';
import { endingPauses, LIBBY_ACCESS, mergeShelf, newItems, readShelf, skipKey } from './lib/libby.js';
import { isNoveList, isStore, NOVELIST, STORES } from './lib/sites.js';
import { fetchNewest, fetchShelf, findOwnId, parseGoodreadsUser } from './lib/goodreads.js';
import { findComing, isUpcoming, monthAlert, nextMonth, soonAlert } from './lib/soon.js';
import { isoDate } from './lib/calendar.js';
import { learn, markDone, pairAlert, planFor, readPlan, toTell, viewPlan } from './lib/pairs.js';
import { changeYear, loadYear, pressYear, yearDaily, yearStep } from './lib/year.js';
import { normalize } from './lib/match.js';
import { alertText, findNewlyAvailable } from './lib/alerts.js';

const DAILY = 'daily-check';
const openApp = (query = '') => chrome.tabs.create({ url: chrome.runtime.getURL(`app.html${query}`) });

// A second copy of the library list, kept with the Chrome profile in case this extension is removed.
chrome.storage.onChanged.addListener(({ libraries, branch }, area) => {
  const kept = {};
  if (libraries?.newValue) kept.libraries = libraries.newValue;
  if (branch?.newValue != null) kept.branch = branch.newValue;
  if (area === 'local' && Object.keys(kept).length) chrome.storage.sync.set(kept).catch(() => {});
});

async function schedule() {
  if (!(await chrome.alarms.get(DAILY))) chrome.alarms.create(DAILY, { delayInMinutes: 60, periodInMinutes: 24 * 60 });
}
chrome.runtime.onInstalled.addListener(({ reason }) => {
  schedule();
  watchPages(); // an update clears page scripts that were added later
  // Works on every website without asking for access to any: Chrome hands over only the highlighted words.
  chrome.contextMenus.removeAll(() => chrome.contextMenus.create({ id: 'check-selection', title: 'Check “%s” at my library', contexts: ['selection'] }));
  if (reason === 'install') openApp();
  startInOpenTabs();
});
/** Chrome adds page scripts only to tabs opened later, so tabs that are already open get them here. */
async function startInOpenTabs() {
  const [{ js: files }] = chrome.runtime.getManifest().content_scripts;
  startIn('https://www.goodreads.com/*', files);
  if (await chrome.permissions.contains({ origins: NOVELIST.origins })) startIn(NOVELIST.origins[0], NOVELIST.files);
}
async function startIn(url, files) {
  for (const tab of await chrome.tabs.query({ url })) {
    chrome.scripting.executeScript({ target: { tabId: tab.id }, files }).catch(() => { /* a sleeping or broken tab */ });
  }
}

chrome.contextMenus.onClicked.addListener(({ menuItemId, selectionText }) => {
  const text = (selectionText || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (menuItemId === 'check-selection' && text) openApp(`?${new URLSearchParams({ find: text })}`);
});
chrome.runtime.onStartup.addListener(() => { schedule(); watchPages(); });
chrome.permissions.onAdded.addListener(({ origins = [] }) => {
  watchPages();
  if (origins.some(isNoveList)) startIn(NOVELIST.origins[0], NOVELIST.files);
});

// Dates from the reader's own Libby page

const PAGE_SCRIPTS = [
  { id: 'libby', matches: LIBBY_ACCESS.origins, js: ['ui.js', 'libby-page.js'], runAt: 'document_idle' },
  ...Object.entries(STORES).map(([id, { origins }]) => ({ id, matches: origins, js: ['ui.js', 'store-page.js'], runAt: 'document_idle' })),
  { id: 'novelist', matches: NOVELIST.origins, js: NOVELIST.files, runAt: 'document_idle' },
];

/** Libby, the bookstores and NoveList are read only when the reader has allowed the site, which Chrome asks after a click. */
async function watchPages() {
  for (const script of PAGE_SCRIPTS) {
    if (!(await chrome.permissions.contains({ origins: script.matches }))) continue;
    if ((await chrome.scripting.getRegisteredContentScripts({ ids: [script.id] })).length) continue;
    try { await chrome.scripting.registerContentScripts([script]); } catch { /* two events at once: it is there already */ }
  }
}

/** Updates the saved dates, keeps the rest for the reader to look at, and says what the note on the page should tell. */
async function takeShelf(shelf) {
  const { signedIn, readable } = shelf;
  if (!signedIn || !readable) return { signedIn, readable };
  const { items, unread } = readShelf(shelf);
  const state = await loadState();
  const { libbySkipped = [] } = await chrome.storage.local.get('libbySkipped');
  const { holds, changed } = mergeShelf(items, state.holds, unread);
  const skipped = libbySkipped.filter((key) => items.some((item) => skipKey(item) === key));
  await chrome.storage.local.set({
    libby: { at: Date.now(), items, unread }, libbySkipped: skipped,
    ...(JSON.stringify(holds) === JSON.stringify(state.holds) ? {} : { holds }),
  });
  const pairs = await changePairs((plans) => plans.map((p) => learn(p, { at: Date.now(), items })));
  await changeYear();
  const forYear = yearStep((await loadYear())?.views || []);
  const steps = [...pairs.map((p) => viewPlan(p, { at: Date.now(), items })).filter((v) => v.due), ...(forYear ? [forYear] : [])];
  const news = newItems(items, holds, skipped);
  const waiting = news.filter((item) => item.kind === 'estimate').length;
  const { pauseSeen = [] } = await chrome.storage.local.get('pauseSeen');
  const ending = endingPauses(items, isoDate(new Date()), PAUSE_NOTE_DAYS).filter((i) => !pauseSeen.includes(i.id));
  return { signedIn, readable, changed, unread, steps, waiting, deadlines: news.length - waiting, paused: { ending: ending.length, first: ending[0]?.date } };
}
// Plans for an ebook and an audiobook together

const loadPairs = async () => (await chrome.storage.local.get({ pairs: [] })).pairs;
/** What Libby showed last, while the reader lets the extension read it. */
const lastLibby = async () => await chrome.permissions.contains(LIBBY_ACCESS) ? (await chrome.storage.local.get('libby')).libby || null : null;

let pairWork = Promise.resolve();
/** One change at a time, so that two pages do not undo each other's. */
function changePairs(change) {
  const run = pairWork.then(async () => {
    const before = await loadPairs();
    const after = await change(before);
    if (JSON.stringify(after) !== JSON.stringify(before)) await chrome.storage.local.set({ pairs: after });
    return after;
  });
  pairWork = run.catch(() => {});
  return run;
}

async function changePair({ type, id, flag, date, plan }) {
  const libby = await lastLibby();
  const made = type === 'pair-save' ? readPlan(plan || {}) : null;
  if (type === 'pair-save' && !made) return null;
  const key = made?.id || String(id);
  const plans = await changePairs((all) => made ? [...all.filter((p) => p.id !== key), made]
    : type === 'pair-stop' ? all.filter((p) => p.id !== key)
      : all.map((p) => p.id !== key ? p : type === 'pair-done' ? markDone(p, flag, libby) : { ...p, calendar: String(date).slice(0, 10) }));
  const found = plans.find((p) => p.id === key);
  return found ? viewPlan(found, libby) : null;
}

/** An alert when a plan needs the reader: restart the paused hold, or a step that is still open. */
async function pairReminders() {
  const { alerts } = await loadState();
  if (!alerts) return;
  const libby = await lastLibby();
  let news = [];
  await changePairs((plans) => { const told = toTell(plans, libby); news = told.news; return told.plans; });
  if (news.length) await chrome.notifications.create('pairs', { type: 'basic', requireInteraction: true, iconUrl: 'icons/128.png', ...pairAlert(news) });
}

/** Places, restarts and loans of the reading year that are due, together in one alert. */
async function yearReminders() {
  const note = await yearDaily((await loadState()).alerts);
  if (note) await chrome.notifications.create('year', { type: 'basic', requireInteraction: true, iconUrl: 'icons/128.png', ...note });
}

const PAUSE_NOTE_DAYS = 45; // the note on Libby comes earlier than the alert, since the reader is there already

/** The note was read. It comes back for holds that get near their end later. */
async function pausesSeen() {
  const { libby } = await chrome.storage.local.get('libby');
  await chrome.storage.local.set({ pauseSeen: endingPauses(libby?.items || [], isoDate(new Date()), PAUSE_NOTE_DAYS).map((i) => i.id) });
}

async function skipNewDates() {
  const { holds } = await loadState();
  const { libby, libbySkipped = [] } = await chrome.storage.local.get(['libby', 'libbySkipped']);
  await chrome.storage.local.set({ libbySkipped: [...libbySkipped, ...newItems(libby?.items || [], holds, libbySkipped).map(skipKey)] });
}

async function dailyCheck() {
  const state = await loadState();
  if (!state.alerts || !state.libraries.length) return 0;
  const news = await findNewlyAvailable(state);
  if (news.length) {
    await chrome.storage.local.set({ news: { at: Date.now(), items: news } });
    await chrome.notifications.create('news', { type: 'basic', requireInteraction: true, iconUrl: 'icons/128.png', ...alertText(news, state.profiles.length > 1) });
  }
  return news.length;
}

// Coming soon: books on the shelf that are not out yet, and new ones by chosen authors

let soonRunning = null;
/** One check at a time. The answer says how many books can newly be put on hold, and whether Goodreads could be read. */
function checkSoon() {
  soonRunning ||= runSoon().finally(() => { soonRunning = null; });
  return soonRunning;
}

const SERIES_EVERY = 7 * 24 * 3600e3;
const parseHiddenShelf = (html) => askHidden({ type: 'parse-shelf', html });

/** The series someone here has started, from the "read" and "currently reading" shelves, read again once a week. */
async function startedSeries(profiles) {
  const { soonSeries } = await chrome.storage.local.get('soonSeries');
  if (Date.now() - soonSeries?.at < SERIES_EVERY) return soonSeries.list;
  try {
    const books = [];
    for (const p of profiles.filter((x) => x.source === 'goodreads')) {
      const user = parseGoodreadsUser(p.user) || await findOwnId();
      for (const shelf of ['read', 'currently-reading']) books.push(...await fetchShelf(user, shelf, parseHiddenShelf));
    }
    const list = furthestRead(books).map(({ name, order, book }) => ({ name, order, author: book.author }));
    await chrome.storage.local.set({ soonSeries: { at: Date.now(), list } });
    return list;
  } catch { return soonSeries?.list || []; /* signed out of Goodreads: tried again on the next check */ }
}

async function runSoon() {
  const state = await loadState();
  const { soon: before = {}, soonAuthors = [], soonIgnored = [], soonHeld = [] } = await chrome.storage.local.get(['soon', 'soonAuthors', 'soonIgnored', 'soonHeld']);
  if (!state.libraries.length) return { news: 0, failed: 0 };
  const today = isoDate(new Date());
  let shelf = before.shelf || [];
  let shelfFailed = false;
  try {
    const found = new Map();
    for (const p of state.profiles.filter((x) => x.source === 'goodreads')) {
      const user = parseGoodreadsUser(p.user) || await findOwnId();
      for (const name of p.shelf.split(',').map((x) => x.trim()).filter(Boolean)) {
        for (const book of await fetchNewest(user, name, parseHiddenShelf)) if (isUpcoming(book, today)) found.set(book.id, book);
      }
    }
    shelf = [...found.values()];
  } catch { shelfFailed = true; /* signed out of Goodreads: go on with the books known from last time */ }
  const started = (await startedSeries(state.profiles)).filter((s) => !soonIgnored.includes(s.name));
  const { news: all, failed, ...result } = await findComing({ shelf, authors: soonAuthors, started, libraries: state.libraries, before, today });
  // A book that already has its hold needs no more news.
  const news = all.filter((n) => !soonHeld.includes(n.key));
  result.fresh = result.fresh.filter((key) => !soonHeld.includes(key));
  await chrome.storage.local.set({ soon: { at: Date.now(), shelf, shelfFailed, ...result } });
  if (news.length && state.alerts) await chrome.notifications.create('soon', { type: 'basic', requireInteraction: true, iconUrl: 'icons/128.png', ...soonAlert(news) });
  return { news: news.length, failed, shelfFailed };
}

const PREVIEW_DAY = 20;
/** Once a month, from the 20th on: what comes out next month. */
async function monthlyPreview() {
  const { alerts } = await loadState();
  const { soon, soonMonth } = await chrome.storage.local.get(['soon', 'soonMonth']);
  const now = new Date();
  const preview = nextMonth(soon?.items || [], isoDate(now));
  if (!alerts || now.getDate() < PREVIEW_DAY || soonMonth === preview.month || !preview.items.length) return;
  await chrome.storage.local.set({ soonMonth: preview.month });
  await chrome.notifications.create('month', { type: 'basic', requireInteraction: true, iconUrl: 'icons/128.png', ...monthAlert(preview) });
}

/** Reminders the reader chose for paused holds, and a warning two weeks before Libby drops one. Each is told once. */
async function pauseReminders() {
  const { holds } = await loadState();
  const { libby, pauseTold = [] } = await chrome.storage.local.get(['libby', 'pauseTold']);
  const today = isoDate(new Date());
  const due = [...holds.filter((h) => h.kind === 'resume' && h.date <= today).map((h) => ({ mark: `${h.id}:${h.date}`, title: h.title })),
    ...endingPauses(libby?.items || [], today).map((i) => ({ mark: `${i.id}:${i.date}`, title: i.title }))].filter((d) => !pauseTold.includes(d.mark));
  if (!due.length) return;
  await chrome.storage.local.set({ pauseTold: [...pauseTold, ...due.map((d) => d.mark)].slice(-200) });
  const titles = [...new Set(due.map((d) => d.title))];
  await chrome.notifications.create('pauses', { type: 'basic', requireInteraction: true, iconUrl: 'icons/128.png', title: titles.length === 1 ? 'Restart a paused Libby hold?' : `Restart ${titles.length} paused Libby holds?`,
    message: `${titles.slice(0, 3).join(', ')}${titles.length > 3 ? ` and ${titles.length - 3} more` : ''}. Libby drops a hold after a year of pause.` });
}

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== DAILY) return;
  for (const job of [dailyCheck, pairReminders, yearReminders, pauseReminders, checkSoon, monthlyPreview]) await job().catch(() => { /* one that fails must not stop the others */ });
});
const NOTE_PAGES = { soon: '?soon=1', month: '?soon=1', pauses: '?pauses=1', pairs: '?dates=1', year: '?year=1' };
chrome.notifications.onClicked.addListener((id) => { chrome.notifications.clear(id); openApp(NOTE_PAGES[id] || '?news=1'); });

/** The one book of a bookstore page. */
async function checkStoreBook({ title, author }) {
  const book = { title: String(title).slice(0, 300), author: String(author).slice(0, 100) };
  return checkBooks([{ id: `store-${normalize(`${book.title} ${book.author}`).replace(/ /g, '-')}`, ...book }], true, false);
}

/** Goodreads numbers its books; on NoveList the title and author stand in for a number. */
const BOOK_ID = /^(\d+|nl-[\p{L}\p{N}-]{1,200})$/u;

/** Answers for books on a Goodreads or NoveList page: from saved results, and from the libraries when `ask` is set. */
async function checkBooks(books, ask, again) {
  const state = await loadState();
  const formats = [...new Set(state.profiles.flatMap((p) => p.formats))];
  const catalog = state.libraries.find(hasPrintCatalog);
  const saved = await chrome.storage.local.get(books.flatMap((book) => [
    ...state.libraries.map((l) => lookupKey(l, book)), ...(catalog ? [printKey(catalog, state.branch, book)] : []),
  ]));
  const [plans, libby] = await Promise.all([loadPairs(), lastLibby()]);
  let failed = 0;
  let refused = false;
  if (ask) {
    await Promise.all(books.flatMap((book) => state.libraries.map(async (library) => {
      const key = lookupKey(library, book);
      if (!again && isFresh(saved[key])) return;
      try {
        saved[key] = await lookUpBook(book, library);
        await chrome.storage.local.set({ [key]: saved[key] });
        if (saved[key].partial) failed++;
        if (saved[key].refused) refused = true;
      } catch (error) {
        failed++;
        if (error instanceof HttpError && [403, 429].includes(error.status)) refused = true;
      }
    })));
  }
  return {
    libraries: state.libraries.length, auto: state.auto, corner: state.corner, failed, refused,
    books: books.map((book) => {
      const { editions, print, onShelf, kind } = combine(book, formats, state, saved);
      const answers = state.libraries.map((l) => saved[lookupKey(l, book)]);
      const plan = planFor(plans, editions.map((e) => e.url));
      return {
        plan: plan && !plan.done ? viewPlan(plan, libby) : null,
        id: book.id, title: book.title, author: book.author, kind, onShelf, branch: state.branch,
        fresh: answers.every(isFresh), at: Math.min(...answers.filter(Boolean).map((a) => a.at)),
        print: print && { found: print.found, copies: print.copies, holds: print.holds, stale: !(Date.now() - print.at < PRINT_FRESH_MS) },
        printLibrary: catalog?.name,
        printUrl: catalog && formats.includes('print') ? printSearchUrl(book, catalog, onShelf ? state.branch : '') : null,
        editions: editions.map(({ format, available, waitDays, waitIsGuess, holds, copies, free, as, url, library, release, language, at, maybe, lineDays }) => ({ maybe, lineDays, release, language, at, as, format, available, waitDays, waitIsGuess, holds, copies, free, url, library: library.name })),
      };
    }),
  };
}

// The print catalog refuses visitors who read many pages, so page visits may use only part of what it lets through.
const PRINT_PER_HOUR = 8;

async function askHidden(message) {
  try {
    await chrome.offscreen.createDocument({ url: 'offscreen.html', reasons: ['DOM_PARSER'], justification: 'Reads catalog and shelf pages' });
  } catch { /* it is open already */ }
  return (await chrome.runtime.sendMessage(message))?.answer;
}
const parseHidden = (html, book) => askHidden({ type: 'parse-print', html, book });

/** Print for the one book whose page is open. Says 'done', 'later' (too many this hour), 'paused' (refused) or 'failed'. */
async function checkOpenBook(book, tabId, asked, path) {
  const { libraries, branch } = await loadState();
  const library = libraries.find(hasPrintCatalog);
  if (!library) return { state: 'done' };
  const key = printKey(library, branch, book);
  try {
    return await atCatalogPace(async () => {
      const { [key]: known, printTimes = [] } = await chrome.storage.local.get([key, 'printTimes']);
      if (Date.now() - known?.at < PRINT_FRESH_MS) return { state: 'done', unused: true };
      if (!asked && printTimes.length > PRINT_PER_HOUR) return { state: 'later' };
      // They may have moved on while this waited its turn.
      const tab = await chrome.tabs.get(tabId).catch(() => null);
      const still = isNoveList(tab?.url) ? new URL(tab.url).pathname === path : tab?.url?.includes(`/book/show/${book.id}`);
      if (!still) return { state: 'later' };
      await chrome.storage.local.set({ [key]: { at: Date.now(), ...await checkPrint(book, library, branch, parseHidden) } });
      return { state: 'done' };
    });
  } catch (error) {
    return error instanceof CatalogRefused ? { state: 'paused', until: error.until } : { state: 'failed' };
  }
}

const MAX_LIBRARIES = 5;
/** Returns what went wrong, or an empty text. */
async function addLibrary(library) {
  let { system, key, name, place } = library;
  if (!['overdrive', 'bibliocommons'].includes(system) || !/^[a-z0-9-]+$/i.test(key)) return 'That library cannot be added.';
  ({ key } = await settleLibrary({ system, key }));
  const { libraries } = await loadState();
  if (libraries.some((l) => libraryId(l) === `${system}:${key}`)) return '';
  if (libraries.length >= MAX_LIBRARIES) return `You can check up to ${MAX_LIBRARIES} libraries. Remove one in the full list first.`;
  await chrome.storage.local.set({ libraries: [...libraries, { system, key, name: String(name), place: String(place) }] });
  return '';
}

// Goodreads pages, the popup, and "Check now" for alerts, ask here.
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return false;
  if (message.type === 'check-books') {
    const books = message.books.slice(0, 200)
      .map(({ id, title, author }) => ({ id: String(id), title: String(title), author: String(author) }))
      .filter((book) => BOOK_ID.test(book.id));
    checkBooks(books, Boolean(message.ask), Boolean(message.again)).then(reply, () => reply(null));
    return true;
  }
  if (message.type === 'check-print' && sender.tab) {
    const book = { id: String(message.book.id), title: String(message.book.title), author: String(message.book.author) };
    if (!BOOK_ID.test(book.id)) return false;
    checkOpenBook(book, sender.tab.id, Boolean(message.asked), String(message.path)).then(reply, () => reply({ state: 'failed' }));
    return true;
  }
  if (message.type === 'check-text') {
    checkBooks(parseList(String(message.text)).slice(0, 1), true, false).then(reply, () => reply(null));
    return true;
  }
  if (['pair-save', 'pair-done', 'pair-stop', 'pair-calendar'].includes(message.type)) { changePair(message).then(reply, () => reply(null)); return true; }
  if (['year-done', 'year-calendar'].includes(message.type)) { pressYear(message).then(reply, () => reply(null)); return true; }
  if (message.type === 'find-libraries') { findLibraries(String(message.text)).then(reply, () => reply(null)); return true; }
  if (message.type === 'add-library') { addLibrary(message.library).then(reply, () => reply('That did not work. Try again.')); return true; }
  if (message.type === 'count' && sender.tab) {
    chrome.action.setBadgeBackgroundColor({ color: '#1f6b4a' });
    chrome.action.setBadgeText({ tabId: sender.tab.id, text: String(message.text).slice(0, 4) });
  }
  if (message.type === 'libby-shelf' && sender.url?.startsWith('https://libbyapp.com/')) { takeShelf(message.shelf).then(reply, () => reply(null)); return true; }
  if (message.type === 'check-store' && isStore(sender.url)) { checkStoreBook(message).then(reply, () => reply(null)); return true; }
  if (message.type === 'check-soon') { checkSoon().then(reply, () => reply(null)); return true; }
  if (message.type === 'libby-skip') skipNewDates();
  if (message.type === 'watch-pages') { watchPages().then(() => reply(true), () => reply(false)); return true; }
  if (message.type === 'libby-pauses-seen') pausesSeen();
  if (message.type === 'open-pauses') openApp('?pauses=1');
  if (message.type === 'open-dates') openApp('?dates=1');
  // Chrome opens the panel only straight after the reader's click, so nothing may come before this.
  if (message.type === 'open-panel' && sender.tab) {
    chrome.sidePanel.open({ windowId: sender.tab.windowId }).catch(() => { /* the steps stay on the page */ });
    chrome.storage.local.set({ panelFocus: String(message.id || '').slice(0, 300) });
  }
  if (message.type === 'open-year') openApp('?year=1');
  if (message.type === 'open-app') openApp();
  if (message.type === 'check-alerts') { dailyCheck().then(reply, () => reply(null)); return true; }
  return false;
});
