import { lookUpBook, findLibraries, hasPrintCatalog, HttpError, printSearchUrl, settleLibrary } from './lib/libraries.js';
import { libraryId, loadState, lookupKey, printKey } from './lib/store.js';
import { parseList } from './lib/lists.js';
import { combine, isFresh, PRINT_FRESH_MS } from './lib/answers.js';
import { atCatalogPace, CatalogRefused, checkPrint } from './lib/print.js';
import { LIBBY_ACCESS, mergeShelf, newItems, readShelf, skipKey } from './lib/libby.js';
import { isStore, STORES } from './lib/sites.js';
import { fetchNewest, findOwnId, parseGoodreadsUser } from './lib/goodreads.js';
import { findComing, isUpcoming, soonAlert } from './lib/soon.js';
import { isoDate } from './lib/calendar.js';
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
/** Chrome adds page scripts only to tabs opened later, so Goodreads tabs that are already open get them here. */
async function startInOpenTabs() {
  const [{ js: files }] = chrome.runtime.getManifest().content_scripts;
  for (const tab of await chrome.tabs.query({ url: 'https://www.goodreads.com/*' })) {
    chrome.scripting.executeScript({ target: { tabId: tab.id }, files }).catch(() => { /* a sleeping or broken tab */ });
  }
}

chrome.contextMenus.onClicked.addListener(({ menuItemId, selectionText }) => {
  const text = (selectionText || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (menuItemId === 'check-selection' && text) openApp(`?${new URLSearchParams({ find: text })}`);
});
chrome.runtime.onStartup.addListener(() => { schedule(); watchPages(); });
chrome.permissions.onAdded.addListener(() => watchPages());

// Dates from the reader's own Libby page

const PAGE_SCRIPTS = [
  { id: 'libby', matches: LIBBY_ACCESS.origins, js: ['ui.js', 'libby-page.js'], runAt: 'document_idle' },
  ...Object.entries(STORES).map(([id, { origins }]) => ({ id, matches: origins, js: ['ui.js', 'store-page.js'], runAt: 'document_idle' })),
];

/** Libby and the bookstores are read only when the reader has allowed the site, which Chrome asks after a click. */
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
  const news = newItems(items, holds, skipped);
  const waiting = news.filter((item) => item.kind === 'estimate').length;
  return { signedIn, readable, changed, unread, waiting, deadlines: news.length - waiting };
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
    await chrome.notifications.create('news', { type: 'basic', iconUrl: 'icons/128.png', ...alertText(news, state.profiles.length > 1) });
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

async function runSoon() {
  const state = await loadState();
  const { soon: before = {}, soonAuthors = [] } = await chrome.storage.local.get(['soon', 'soonAuthors']);
  if (!state.libraries.length) return { news: 0, failed: 0 };
  const today = isoDate(new Date());
  let shelf = before.shelf || [];
  let shelfFailed = false;
  try {
    const found = new Map();
    for (const p of state.profiles.filter((x) => x.source === 'goodreads')) {
      const user = parseGoodreadsUser(p.user) || await findOwnId();
      for (const name of p.shelf.split(',').map((x) => x.trim()).filter(Boolean)) {
        for (const book of await fetchNewest(user, name, (html) => askHidden({ type: 'parse-shelf', html }))) if (isUpcoming(book, today)) found.set(book.id, book);
      }
    }
    shelf = [...found.values()];
  } catch { shelfFailed = true; /* signed out of Goodreads: go on with the books known from last time */ }
  const { news, failed, ...result } = await findComing({ shelf, authors: soonAuthors, libraries: state.libraries, before, today });
  await chrome.storage.local.set({ soon: { at: Date.now(), shelf, shelfFailed, ...result } });
  if (news.length && state.alerts) await chrome.notifications.create('soon', { type: 'basic', iconUrl: 'icons/128.png', ...soonAlert(news) });
  return { news: news.length, failed, shelfFailed };
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === DAILY) dailyCheck().catch(() => {}).then(checkSoon).catch(() => {});
});
chrome.notifications.onClicked.addListener((id) => { chrome.notifications.clear(id); openApp(id === 'soon' ? '?soon=1' : '?news=1'); });

/** The one book of a bookstore page. */
async function checkStoreBook({ title, author }) {
  const book = { title: String(title).slice(0, 300), author: String(author).slice(0, 100) };
  return checkBooks([{ id: `store-${normalize(`${book.title} ${book.author}`).replace(/ /g, '-')}`, ...book }], true, false);
}

/** Answers for books on a Goodreads page: from saved results, and from the libraries when `ask` is set. */
async function checkBooks(books, ask, again) {
  const state = await loadState();
  const formats = [...new Set(state.profiles.flatMap((p) => p.formats))];
  const catalog = state.libraries.find(hasPrintCatalog);
  const saved = await chrome.storage.local.get(books.flatMap((book) => [
    ...state.libraries.map((l) => lookupKey(l, book)), ...(catalog ? [printKey(catalog, state.branch, book)] : []),
  ]));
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
      return {
        id: book.id, title: book.title, author: book.author, kind, onShelf, branch: state.branch,
        fresh: answers.every(isFresh), at: Math.min(...answers.filter(Boolean).map((a) => a.at)),
        print: print && { found: print.found, copies: print.copies, holds: print.holds, stale: !(Date.now() - print.at < PRINT_FRESH_MS) },
        printLibrary: catalog?.name,
        printUrl: catalog && formats.includes('print') ? printSearchUrl(book, catalog, onShelf ? state.branch : '') : null,
        editions: editions.map(({ format, available, waitDays, waitIsGuess, holds, copies, free, as, url, library }) => ({ as, format, available, waitDays, waitIsGuess, holds, copies, free, url, library: library.name })),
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
async function checkOpenBook(book, tabId, asked) {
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
      if (!tab?.url?.includes(`/book/show/${book.id}`)) return { state: 'later' };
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
      .filter((book) => /^\d+$/.test(book.id));
    checkBooks(books, Boolean(message.ask), Boolean(message.again)).then(reply, () => reply(null));
    return true;
  }
  if (message.type === 'check-print' && sender.tab) {
    const book = { id: String(message.book.id), title: String(message.book.title), author: String(message.book.author) };
    if (!/^\d+$/.test(book.id)) return false;
    checkOpenBook(book, sender.tab.id, Boolean(message.asked)).then(reply, () => reply({ state: 'failed' }));
    return true;
  }
  if (message.type === 'check-text') {
    checkBooks(parseList(String(message.text)).slice(0, 1), true, false).then(reply, () => reply(null));
    return true;
  }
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
  if (message.type === 'open-dates') openApp('?dates=1');
  if (message.type === 'open-app') openApp();
  if (message.type === 'check-alerts') { dailyCheck().then(reply, () => reply(null)); return true; }
  return false;
});
