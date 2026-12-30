import { fetchUpcomingBy, HttpError, lookUpBook } from './libraries.js';
import { normalize, stripSeries, surname } from './match.js';
import { libraryId } from './store.js';

const PARALLEL = 4;
const MAX_BOOKS = 40;
export const MAX_AUTHORS = 25;

/** One name for a book, whichever library or shelf it came from. */
export const soonKey = ({ title, author }) => `${normalize(stripSeries(title).split(':')[0])}|${normalize(surname(author))}`;
export const listingKey = (key, edition) => `${key}|${edition.library}|${edition.format}`;

export const isUpcoming = (book, today) => Boolean(book.date) && book.date > today;

/**
 * Looks up books that are not out yet: the shelf's own, and everything the libraries list by the chosen authors.
 * `before` is the last result. A book or author met for the first time is shown but makes no alert,
 * and a library that does not answer keeps what it said last time.
 */
export async function findComing({ shelf, authors, libraries, before = {}, today, look = lookUpBook, by = fetchUpcomingBy }) {
  const seen = new Set(before.seen);
  const old = new Map((before.items || []).map((item) => [item.key, item]));
  const items = new Map();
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
  for (const book of shelf.filter((b) => isUpcoming(b, today)).slice(0, MAX_BOOKS)) {
    const key = soonKey(book);
    if (!seen.has(`book:${book.id}`)) newSources.add(key);
    seen.add(`book:${book.id}`);
    add(key, book, { id: book.id });
    for (const library of libraries) {
      jobs.push({ library, run: async () => {
        for (const e of (await look(book, library)).editions) put(items.get(key), plain(e, library));
      }, fail: () => old.get(key)?.editions.filter((e) => e.library === library.name).forEach((e) => put(items.get(key), e)) });
    }
  }
  for (const author of authors.slice(0, MAX_AUTHORS)) {
    const source = `author:${normalize(author)}`;
    const isNew = !seen.has(source);
    seen.add(source);
    for (const library of libraries) {
      jobs.push({ library, run: async () => {
        for (const { title, author: name, edition } of await by(author, library)) {
          const key = soonKey({ title, author: name });
          if (isNew) newSources.add(key);
          put(add(key, { title, author: name, date: edition.release }), plain(edition, library));
        }
      }, fail: () => {
        for (const item of old.values()) {
          const kept = normalize(item.author) === normalize(author) ? item.editions.filter((e) => e.library === library.name) : [];
          kept.forEach((e) => put(add(item.key, item), e));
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
    items: list, news, failed, seen: [...seen],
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
