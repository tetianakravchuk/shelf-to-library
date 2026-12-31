import { hasPrintCatalog } from './libraries.js';
import { lookupKey, printKey } from './store.js';

export const PRINT_FRESH_MS = 12 * 3600e3;
export const FRESH_MS = 6 * 3600e3;
export const isFresh = (answer) => !answer?.partial && Date.now() - answer?.at < FRESH_MS;

/**
 * Libby can list a copy as free while more people wait for the book than there are free copies. The copy may be one that a
 * member library bought for its own readers, or the line may be paused holds. Libby offers it, but it may not lend it.
 */
export const maybeFree = (e) => Boolean(e.available && e.format !== 'print' && e.holds > (e.free ?? Infinity));

/** Puts everything saved about one book together: the editions in the wanted formats, and whether it can be had now. */
export function combine(book, formats, { libraries, branch }, saved) {
  const wants = new Set(formats);
  const answers = libraries.map((library) => ({ library, answer: saved[lookupKey(library, book)] }));
  // The same catalog can be reached through two libraries on the list, so each record counts once.
  const editions = [...new Map(answers
    .flatMap(({ library, answer }) => (answer?.editions || []).map((e) => ({ ...e, library, at: answer.at, ...(maybeFree(e) ? { maybe: true } : {}) })))
    .map((e) => [e.url || e, e])).values()]
    .filter((e) => wants.has(e.format))
    .sort((a, b) => a.waitDays - b.waitDays || Boolean(a.maybe) - Boolean(b.maybe));
  const printLibrary = libraries.find(hasPrintCatalog);
  const print = printLibrary && wants.has('print') ? saved[printKey(printLibrary, branch, book)] : null;
  const onShelf = Boolean(print?.found && (branch || print.onShelf));
  const kind = onShelf || editions.some((e) => e.available) ? 'available'
    : editions.length || print?.found ? 'waitlist'
      : answers.length && answers.every((a) => a.answer) ? 'missing' : 'unchecked';
  return { editions, print, onShelf, kind };
}

/** The same question for ebook and audiobook is answered by stlUi.together, which also looks ahead.
 * Can a book be had right now as an ebook and in print? 'same': at one library. 'apart': the ebook at one, print at another.
 * 'try': as above, but the only free ebook is one Libby may not lend. 'maybe': the ebook is free, and the slow print catalog still has to be asked. shelf is 'yes', 'no' or 'ask'.
 */
export function bothWays({ editions }, slowLibrary, shelf) {
  const free = (format, maybe = false) => editions.filter((e) => e.available && e.format === format && Boolean(e.maybe) === maybe).map((e) => e.library.key);
  const ebooks = free('ebook');
  const prints = free('print');
  if (slowLibrary && shelf === 'yes') prints.push(slowLibrary.key);
  if (!ebooks.length) return !free('ebook', true).length ? '' : prints.length ? 'try' : slowLibrary && shelf === 'ask' ? 'maybe' : '';
  if (prints.some((key) => ebooks.includes(key))) return 'same';
  if (prints.length) return 'apart';
  return slowLibrary && shelf === 'ask' ? 'maybe' : '';
}

const byText = (get) => (a, b) => get(a).localeCompare(get(b));
const wait = (row) => row.onShelf ? 0 : row.editions[0]?.waitDays ?? Infinity;
const ORDERS = {
  wait: (a, b) => wait(a) === wait(b) ? 0 : wait(a) - wait(b),
  title: byText((row) => row.book.title.replace(/^(the|a|an) /i, '')),
  author: byText((row) => row.book.author.split(' ').at(-1)),
};

/** Sorting never drops a row: anything without a wait goes last, and ties keep the shelf's order. */
export const sortRows = (rows, order) => ORDERS[order] ? [...rows].sort(ORDERS[order]) : rows;
