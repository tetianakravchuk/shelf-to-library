import { lookUpBook, HttpError } from './libraries.js';
import { maybeFree } from './answers.js';
import { BOOKS, lookupKey } from './store.js';

const readable = (titles) => titles.length <= 3 ? titles.join(', ') : `${titles.slice(0, 3).join(', ')} and ${titles.length - 3} more`;

/** Looks again at every waitlisted book, and returns the ones that can be borrowed now. */
export async function findNewlyAvailable(state) {
  const saved = await chrome.storage.local.get(null);
  const news = new Map();
  const seen = new Set();
  for (const profile of state.profiles) {
    for (const book of saved[BOOKS + profile.id]?.books || []) {
      for (const library of state.libraries) {
        const key = lookupKey(library, book);
        const before = saved[key]?.editions;
        const waiting = before?.filter((e) => (!e.available || maybeFree(e)) && profile.formats.includes(e.format)) || [];
        if (!waiting.length) continue;
        let after = saved[key].fresh;
        if (!seen.has(key)) {
          seen.add(key);
          try {
            const now = await lookUpBook(book, library);
            after = saved[key].fresh = now.editions;
            await chrome.storage.local.set({ [key]: now });
          } catch (error) {
            if (error instanceof HttpError && [403, 429].includes(error.status)) return [...news.values()];
            continue;
          }
        }
        const opened = after?.find((e) => e.available && !maybeFree(e) && waiting.some((w) => w.format === e.format));
        if (opened) news.set(`${profile.id}:${book.id}`, { title: book.title, person: profile.name, format: opened.format, url: opened.url });
      }
    }
  }
  return [...news.values()];
}

export function alertText(news, showNames) {
  const titles = news.map((n) => `${n.title.replace(/\s*\([^()]*#[^()]*\)$/, '')} (${showNames ? `${n.person}, ` : ''}${n.format})`);
  return {
    title: news.length === 1 ? 'A book you were waiting for is available' : `${news.length} books you were waiting for are available`,
    message: readable(titles),
  };
}
