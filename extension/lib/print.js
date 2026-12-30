import { titleMatches, authorMatches } from './match.js';
import { printSearchUrl } from './libraries.js';

// CW MARS's robots.txt: "Crawl-delay: 20".
export const PACE_MS = 21000;
// It also refuses a visitor after a dozen or so pages, so checks come in small batches.
export const BATCH = 10;
const PAUSE_MS = 3600e3;
const NOT_PRINT = /audio|e-?book|kindle|dvd|blu-?ray|playaway|cd\b|online|video|movie|music|libby|all formats/i;

export class CatalogRefused extends Error {
  constructor(until) { super('catalog paused'); this.until = until; }
}

/** After a refusal nothing is sent for an hour, or for as long as the catalog asks. */
async function refuse(response) {
  const asked = Number(response.headers.get('retry-after')) * 1000 || 0;
  const until = Date.now() + Math.max(PAUSE_MS, asked);
  await chrome.storage.local.set({ printPausedUntil: until });
  throw new CatalogRefused(until);
}

async function readPage(url) {
  const response = await fetch(url, { credentials: 'omit' });
  if ([403, 429, 503].includes(response.status)) await refuse(response);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.text();
}

const text = (node) => (node?.textContent || '').replace(/\s+/g, ' ').trim();

/** Reads one search page. Returns null if the page is not a search result. */
export function parsePrint(html, book) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const results = [...doc.querySelectorAll('.result')];
  if (!results.length) return /no results found/i.test(doc.body?.textContent || '') ? { found: false } : null;
  let best = null;
  for (const result of results) {
    const author = text(result.querySelector('a[href*="/Author/Home"]'));
    if (!titleMatches(book.title, text(result.querySelector('.result-title')))) continue;
    if (author && !authorMatches(book.author, [author])) continue;
    for (const row of result.querySelectorAll('.related-manifestation')) {
      const format = text(row.querySelector('.manifestation-format a'));
      if (!format || NOT_PRINT.test(format)) continue;
      const message = text(row.querySelector('.related-manifestation-copies-message'));
      const entry = {
        found: true, format,
        onShelf: Boolean(row.querySelector('.status-on-shelf')),
        copies: Number(message.match(/([\d,]+) cop/)?.[1].replace(',', '')) || 0,
        holds: Number(message.match(/([\d,]+) (?:person|people)/)?.[1].replace(',', '')) || 0,
      };
      if (!best || (entry.onShelf && !best.onShelf) || (entry.onShelf === best.onShelf && entry.copies > best.copies)) best = entry;
    }
  }
  return best || { found: false };
}

/**
 * Looks for a print copy. With a branch, the catalog only lists books on that branch's shelf now, so
 * "found" means "there today". The counts are always for all of CW MARS.
 */
export async function checkPrint(book, library, branch, parse = parsePrint) {
  const answer = await parse(await readPage(printSearchUrl(book, library, branch)), book);
  if (!answer) throw new Error('unreadable page');
  return answer;
}

/**
 * Waits until the catalog may be read again. All tabs share one clock and one queue.
 * `printTimes` keeps the visits of the last hour, this one included.
 */
export function atCatalogPace(work, onWait = () => {}) {
  return navigator.locks.request('print-catalog', async () => {
    const { printNext = 0, printPausedUntil = 0, printTimes = [] } = await chrome.storage.local.get(['printNext', 'printPausedUntil', 'printTimes']);
    if (printPausedUntil > Date.now()) throw new CatalogRefused(printPausedUntil);
    const wait = Math.min(PACE_MS, printNext - Date.now());
    if (wait > 0) {
      onWait(wait);
      await new Promise((done) => setTimeout(done, wait));
    }
    const before = { printNext, printTimes };
    const now = Date.now();
    await chrome.storage.local.set({ printNext: now + PACE_MS, printTimes: [...printTimes.filter((t) => now - t < 3600e3), now] });
    const answer = await work();
    // Nothing was read after all, so the next book does not have to wait for it.
    if (answer?.state === 'later' || answer?.unused) await chrome.storage.local.set(before);
    return answer;
  });
}

/** True if the catalog knows this branch and lists print books on its shelf. */
export async function branchExists(library, branch) {
  const html = await readPage(printSearchUrl({ title: '', author: '' }, library, branch));
  return new DOMParser().parseFromString(html, 'text/html').querySelector('.result') !== null;
}
