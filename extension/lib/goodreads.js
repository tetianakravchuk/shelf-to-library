const MAX_PAGES = 30;

/** Takes a profile link, a shelf link or a bare number, and returns the Goodreads user id. */
export function parseGoodreadsUser(input) {
  const text = (input || '').trim();
  if (/^\d+$/.test(text)) return text;
  return text.match(/goodreads\.com\/(?:user\/show|review\/list|review\/list_rss)\/(\d+)/)?.[1] ?? null;
}

export class SignInNeeded extends Error {}

const shelfUrl = (user, shelf, page) =>
  `https://www.goodreads.com/review/list/${user}?${new URLSearchParams({ shelf, per_page: 100, page, view: 'table' })}`;

/** "Wallace, David Foster" -> "David Foster Wallace" */
export const flipName = (name) => name.replace(/^([^,]+),\s*(.+)$/, '$2 $1');

/** "Aug 17, 2027" -> "2027-08-17". A bare year or month says too little to call a book upcoming on a certain day. */
export function publicationDate(text) {
  const m = text.trim().match(/^([A-Z][a-z]{2}) (\d{1,2}), (\d{4})$/);
  const month = m ? 'JanFebMarAprMayJunJulAugSepOctNovDec'.indexOf(m[1]) / 3 + 1 : 0;
  return month >= 1 ? `${m[3]}-${String(month).padStart(2, '0')}-${m[2].padStart(2, '0')}` : '';
}

/** Reads one shelf page. Returns null when the page is not a shelf. */
export function parseShelf(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const shelfLinks = [...doc.querySelectorAll('#shelvesSection a[href*="shelf="]')];
  if (!shelfLinks.length) return null;
  const shelves = shelfLinks
    .map((a) => new URL(a.getAttribute('href'), 'https://www.goodreads.com').searchParams.get('shelf'))
    .filter((name) => name && !name.includes(','));
  const books = [...doc.querySelectorAll('tr.bookalike')].map((row) => {
    const link = row.querySelector('td.title .value a');
    return {
      id: link?.getAttribute('href').match(/\/book\/show\/(\d+)/)?.[1],
      title: (link?.getAttribute('title') || link?.textContent || '').replace(/\s+/g, ' ').trim(),
      author: flipName((row.querySelector('td.author .value a')?.textContent || '').replace(/\s+/g, ' ').trim()),
      cover: row.querySelector('td.cover img')?.getAttribute('src') || '',
      date: publicationDate(row.querySelector('td.date_pub .value')?.textContent || ''),
    };
  }).filter((book) => book.id && book.title);
  return { books, shelves: [...new Set(shelves)] };
}

/** Goodreads only shows shelves to people who are signed in, so this uses the browser's own session. */
async function open(url) {
  const response = await fetch(url, { credentials: 'include' });
  // Signed out, Goodreads redirects to its sign-in page; 202 is its "is this a browser?" check.
  if (response.url.includes('/user/sign_in') || response.status === 202) throw new SignInNeeded();
  if (response.status === 404) throw new Error('Goodreads has no such person.');
  if (!response.ok) throw new Error(`Goodreads answered with an error (${response.status}). Try again in a few minutes.`);
  return response;
}

/** The signed-in person's own id. */
export async function findOwnId() {
  const id = parseGoodreadsUser((await open('https://www.goodreads.com/review/list')).url);
  if (!id) throw new SignInNeeded();
  return id;
}

/** Reads every page of a shelf, 100 books at a time. */
export async function fetchShelf(user, shelf, parse = parseShelf) {
  const books = new Map();
  for (let page = 1; page <= MAX_PAGES; page++) {
    const found = await parse(await (await open(shelfUrl(user, shelf, page))).text());
    if (!found) throw new Error('Goodreads did not show this shelf. The profile may be private.');
    // For an unknown shelf, Goodreads quietly lists every book instead.
    if (!found.shelves.includes(shelf)) throw new Error(`There is no shelf called “${shelf}”. This person has: ${found.shelves.filter((s) => s !== '#ALL#').join(', ')}.`);
    const before = books.size;
    for (const book of found.books) books.set(book.id, book);
    if (books.size === before || found.books.length < 100) break;
  }
  return [...books.values()];
}

/** The newest hundred books of a shelf, which hold every book that is not out yet. `parse` reads the page's HTML. */
export async function fetchNewest(user, shelf, parse = parseShelf) {
  const found = await parse(await (await open(`${shelfUrl(user, shelf, 1)}&sort=date_pub&order=d`)).text());
  if (!found?.shelves.includes(shelf)) throw new Error('Goodreads did not show this shelf.');
  return found.books;
}
