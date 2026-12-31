import { fetchUpcomingBy, HttpError, lookUpBook } from './libraries.js';
import { seriesFromTitle } from './lists.js';
import { authorMatches, normalize, stripSeries, surname, titleMatches } from './match.js';
import { libraryId } from './store.js';

const PARALLEL = 4;
const MAX_BOOKS = 40;
export const MAX_AUTHORS = 25;
const SERIES_AUTHORS = 15; // looked up per day, the longest waiting first

/** One name for a book, whichever library or shelf it came from. */
export const soonKey = ({ title, author }) => `${normalize(stripSeries(title).split(':')[0])}|${normalize(surname(author))}`;
/** The same with the whole title, for "Star Wars: Thrawn" beside "Star Wars: Aftermath". */
export const fullKey = ({ title, author }) => `${normalize(stripSeries(title))}|${normalize(surname(author))}`;
export const listingKey = (key, edition) => `${key}|${edition.library}|${edition.format}`;

export const isUpcoming = (book, today) => Boolean(book.date) && book.date > today;

/** "The Ruth Galloway Mysteries" and "Ruth Galloway" are one series. */
function seriesCore(name) {
  let core = normalize(name).replace(/^the /, '');
  for (let shorter = core; (shorter = core.replace(/ (series|trilogy|saga|chronicles|novels?|myster(y|ies)|books?|thrillers?)$/, '')) !== core;) core = shorter;
  return core;
}

/** Tells whether a book is a later volume of a series the reader has started. */
export function nextIn(started, { title, author, series }) {
  const found = series?.order ? series : seriesFromTitle(title);
  if (!found?.order) return null;
  const mine = started.find((s) => s.author && seriesCore(s.name) === seriesCore(found.name) && authorMatches(s.author, [author]));
  return mine && found.order > mine.order ? { name: mine.name, order: found.order, read: mine.order } : null;
}

/** People in line for each copy, or null when the library does not say how many copies there will be. */
export const perCopy = (e) => e.copies > 0 && e.holds != null ? e.holds / e.copies : null;

/** The place with the shortest line for each format that several libraries take holds on. */
export function shortestLines(editions) {
  return ['print', 'ebook', 'audiobook'].flatMap((format) => {
    const open = editions.filter((e) => e.format === format && !e.noHolds && perCopy(e) != null).sort((a, b) => perCopy(a) - perCopy(b));
    return open.length > 1 && perCopy(open[0]) < perCopy(open[1]) ? [open[0]] : [];
  });
}

/** What comes out next month, for the reader's monthly preview. */
export function nextMonth(items, today) {
  const [y, m] = today.split('-').map(Number);
  const month = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  return { month, items: items.filter((i) => i.date.startsWith(month)) };
}
export const monthName = (month) => new Date(`${month}-15T12:00:00`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
export const monthAlert = ({ month, items }) => ({
  title: `${items.length === 1 ? '1 book comes' : `${items.length} books come`} out in ${monthName(month)}`,
  message: `${items.slice(0, 4).map((i) => i.title).join(', ')}${items.length > 4 ? ` and ${items.length - 4} more` : ''}. Place your holds early.`,
});

/**
 * Looks up books that are not out yet: the shelf's own, and everything the libraries list by the chosen authors.
 * `before` is the last result. A book or author met for the first time is shown but makes no alert,
 * and a library that does not answer keeps what it said last time.
 * `started` are the series the reader is in. Their authors take turns, so that a long list does not mean many questions a day.
 */
export async function findComing({ shelf, authors, started = [], libraries, before = {}, today, look = lookUpBook, by = fetchUpcomingBy }) {
  const seen = new Set(before.seen);
  const old = new Map((before.items || []).map((item) => [item.key, item]));
  const items = new Map();
  // The short name goes to the first book that has it; another book with the same start gets its whole title.
  const names = new Map([...old.values()].map((i) => [i.key, i.title]));
  const keyOf = (book) => {
    const keys = [soonKey(book), fullKey(book)];
    const key = keys.find((k) => !names.has(k) || titleMatches(names.get(k), book.title)) || keys[1];
    if (!names.has(key)) names.set(key, stripSeries(book.title));
    return key;
  };
  const newSources = new Set();
  const add = (key, book, from) => {
    const item = items.get(key) || { key, title: stripSeries(book.title), author: book.author, date: book.date || '', editions: [] };
    if (from) Object.assign(item, from);
    if (book.date && (!item.date || !item.id)) item.date = book.date;
    items.set(key, item);
    return item;
  };
  const put = (item, edition) => {
    if (!item.editions.some((e) => e.library === edition.library && e.format === edition.format)) item.editions.push(edition);
  };
  const plain = ({ format, url, holds, copies, release, noHolds, onOrder }, library) => ({ format, url, holds, copies, release, noHolds, onOrder, library: library.name });
  const jobs = [];
  const followed = new Set(authors.slice(0, MAX_AUTHORS).map(normalize));
  const looked = {};
  const writers = [...new Map(started.map((s) => [normalize(s.author), s.author]))].filter(([name]) => !followed.has(name));
  for (const [name] of writers) looked[name] = before.looked?.[name] || 0;
  const turn = writers.sort(([a], [b]) => looked[a] - looked[b]).slice(0, SERIES_AUTHORS);
  for (const [name] of turn) looked[name] = Date.now();
  const inTurn = new Set(turn.map(([name]) => name));
  const onShelf = shelf.filter((b) => isUpcoming(b, today)).map((book) => ({ key: keyOf(book), book, more: { id: book.id, next: nextIn(started, book) } }));
  // Books found through a series earlier are asked about by name until it is their author's turn again.
  const waiting = [...old.values()].filter((i) => i.next && isUpcoming(i, today) && !onShelf.some((s) => s.key === i.key)
    && !inTurn.has(normalize(i.author)) && nextIn(started, { ...i, series: i.next })).map((i) => ({ key: i.key, book: i, more: { next: i.next } }));
  for (const { key, book, more } of [...onShelf, ...waiting].slice(0, MAX_BOOKS)) {
    if (more.id) {
      if (!seen.has(`book:${book.id}`)) newSources.add(key);
      seen.add(`book:${book.id}`);
    }
    add(key, book, more);
    for (const library of libraries) {
      jobs.push({ library, run: async () => {
        for (const e of (await look(book, library)).editions) {
          put(items.get(key), plain(e, library));
          items.get(key).next ||= nextIn(started, { ...book, series: e.series });
        }
      }, fail: () => old.get(key)?.editions.filter((e) => e.library === library.name).forEach((e) => put(items.get(key), e)) });
    }
  }
  const loose = []; // print records do not name their series
  for (const [author, all] of [...authors.slice(0, MAX_AUTHORS).map((a) => [a, true]), ...turn.map(([, a]) => [a, false])]) {
    const source = `${all ? 'author' : 'series'}:${normalize(author)}`;
    const isNew = !seen.has(source);
    seen.add(source);
    for (const library of libraries) {
      jobs.push({ library, run: async () => {
        for (const { title, author: name, edition } of await by(author, library)) {
          const key = keyOf({ title, author: name });
          const next = nextIn(started, { title, author: name, series: edition.series });
          if (!all && (!next || !['en', 'eng', null, undefined].includes(edition.language))) { loose.push({ key, edition: plain(edition, library) }); continue; }
          if (isNew) newSources.add(key);
          put(add(key, { title, author: name, date: edition.release }, next && { next }), plain(edition, library));
        }
      }, fail: () => {
        for (const item of old.values()) {
          const kept = normalize(item.author) === normalize(author) && (all || item.next) ? item.editions.filter((e) => e.library === library.name) : [];
          kept.forEach((e) => put(add(item.key, item, item.next && { next: item.next }), e));
        }
      } });
    }
  }
  let failed = 0;
  const refused = new Set();
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    while (jobs.length) {
      const job = jobs.shift();
      const id = libraryId(job.library);
      if (refused.has(id)) { failed++; job.fail(); continue; }
      try { await job.run(); } catch (error) {
        failed++;
        job.fail();
        if (error instanceof HttpError && [403, 429].includes(error.status)) refused.add(id);
      }
    }
  }));
  for (const { key, edition } of loose) if (items.has(key)) put(items.get(key), edition);
  const known = new Set(before.known);
  const list = [...items.values()].filter((item) => !item.date || item.date > today)
    .sort((a, b) => (a.date || '9').localeCompare(b.date || '9') || a.title.localeCompare(b.title));
  const news = [];
  for (const item of list) {
    const opened = item.editions.filter((e) => !e.noHolds && !known.has(listingKey(item.key, e)));
    opened.forEach((e) => known.add(listingKey(item.key, e)));
    if (opened.length && !newSources.has(item.key)) news.push({ key: item.key, title: item.title, places: [...new Set(opened.map((e) => e.library))] });
  }
  const keys = new Set(list.map((item) => item.key));
  return {
    items: list, news, failed, looked, seen: [...seen],
    known: [...known].filter((k) => keys.has(k.split('|').slice(0, 2).join('|'))),
    fresh: [...new Set([...(before.fresh || []), ...news.map((n) => n.key)])].filter((k) => keys.has(k)),
  };
}

export const soonAlert = (news) => ({
  title: news.length === 1 ? 'You can place a hold on a coming book' : `You can place holds on ${news.length} coming books`,
  message: news.slice(0, 3).map((n) => `${n.title} (${n.places.join(', ')})`).join(', ') + (news.length > 3 ? ` and ${news.length - 3} more` : ''),
});

/** Authors who stand on the shelf more than once, the most frequent first. */
export function favoriteAuthors(books, chosen) {
  const have = new Set(chosen.map(normalize));
  const count = new Map();
  for (const { author } of books) if (author && !have.has(normalize(author))) count.set(author, (count.get(author) || 0) + 1);
  return [...count].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([name]) => name);
}
