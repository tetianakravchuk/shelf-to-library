import { flipName } from './goodreads.js';
import { HttpError, PRINT_PARTNERS, readBiblioCommons, readOverdrive } from './libraries.js';
import { normalize } from './match.js';
import { fullKey, perCopy } from './soon.js';

const THUNDER = 'https://thunder.api.overdrive.com/v2/libraries';
const GATEWAY = 'https://gateway.bibliocommons.com/v2/libraries';
const BOOKS = 'BK|GRAPHIC_NOVEL|PICTURE_BOOK|BOARD_BK|EASY_READER|LPRINT';
const LITTLE = 'PICTURE_BOOK|BOARD_BK';
const AUDIENCE = { kids: 'juvenile', teens: 'teen', adults: 'adult' };
const EVERYTHING = '(audience:"juvenile" OR audience:"teen" OR audience:"adult")';
const KINDS = { PICTURE_BOOK: 'picture book', BOARD_BK: 'board book', GRAPHIC_NOVEL: 'graphic novel', EASY_READER: 'easy reader', LPRINT: 'large print' };
const MAX_DIGITAL_PAGES = 5; // a hundred each; the lists seen so far had fewer than a hundred

async function getJson(url) {
  const response = await fetch(url, { headers: { accept: 'application/json' }, credentials: 'omit', signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new HttpError(response.status);
  return response.json();
}

/** The catalog that lists a library's print books on order, or null. */
export const orderCatalog = (library) => (library.system === 'overdrive' ? PRINT_PARTNERS[library.key] : library.key) || null;

/** Every ebook and audiobook a Libby library has bought that is not out yet. `week` keeps those added in the last seven days. */
export async function digitalOrders(library, { week = false } = {}) {
  const found = [];
  for (let page = 1; page <= MAX_DIGITAL_PAGES; page++) {
    const params = new URLSearchParams({ showOnlyPrerelease: true, sortBy: 'releasedate', perPage: 100, page });
    params.append('mediaTypes', 'ebook');
    params.append('mediaTypes', 'audiobook');
    if (week) params.set('addedDate', 'days-0-7');
    const { items = [], totalItems = 0 } = await getJson(`${THUNDER}/${library.key}/media?${params}`);
    found.push(...items);
    if (!items.length || found.length >= totalItems) break;
  }
  // An unknown filter is ignored by the service, so what is out already is left out here once more.
  return found.filter((i) => i.isPreReleaseTitle).flatMap((i) => readOverdrive({ items: [i] }, { title: i.title, author: '' }, library)
    .map((edition) => ({ title: i.title, author: i.firstCreatorName || '', cover: i.covers?.cover150Wide?.href || '', edition: { ...edition, library: library.name } })));
}

export function printOrdersQuery({ who = '', week = false, text = '', page = 1 }) {
  return new URLSearchParams({
    ...(text ? { query: text, searchType: 'smart' } : { query: EVERYTHING, searchType: 'bl' }),
    f_ON_ORDER: true, f_FORMAT: who === 'little' ? LITTLE : BOOKS,
    ...(AUDIENCE[who] ? { f_AUDIENCE: AUDIENCE[who] } : {}), ...(week ? { f_NEWLY_ACQUIRED: 'PAST_7_DAYS' } : {}), page,
  });
}

/** One page of the print books a BiblioCommons library has on order, in the catalog's own order. */
export async function printOrders(library, choice) {
  const catalog = orderCatalog(library);
  const data = await getJson(`${GATEWAY}/${catalog}/bibs/search?${printOrdersQuery(choice)}`);
  const { count = 0, pages = 1, page = 1 } = data.catalogSearch?.pagination || {};
  const books = Object.entries(data.entities?.bibs || {}).flatMap(([id, bib]) => {
    const { title } = bib.briefInfo;
    return readBiblioCommons({ entities: { bibs: { [id]: bib } } }, { title, author: '' }, { system: 'bibliocommons', key: catalog })
      .filter((e) => e.format === 'print' && e.onOrder)
      .map((edition) => ({
        title, author: flipName(bib.briefInfo.authors?.[0] || ''), cover: bib.briefInfo.jacket?.medium || '',
        edition: { ...edition, library: library.name, kind: KINDS[bib.briefInfo.format] || '', isbn: bib.briefInfo.isbns?.[0] || '' },
      }));
  });
  return { books, count, more: page < pages };
}

/** The same list in the library's own catalog. */
export const printOrdersUrl = (library, choice) => `https://${orderCatalog(library)}.bibliocommons.com/v2/search?${printOrdersQuery({ ...choice, page: 1 })}`;

/** One row per book, with every place that has it on order. Two editions at one library stay apart. */
export function groupOrders(books) {
  const rows = new Map();
  for (const { title, author, cover = '', edition } of books) {
    const key = fullKey({ title, author });
    const row = rows.get(key) || { key, title, author, cover: '', date: '', editions: [] };
    row.cover ||= cover;
    if (!row.editions.some((e) => e.url === edition.url)) row.editions.push(edition);
    if (edition.release && (!row.date || edition.release < row.date)) row.date = edition.release;
    rows.set(key, row);
  }
  return [...rows.values()];
}

/** Ebooks and audiobooks come whole, so their choices are made here. */
export const digitalFits = ({ who = '', format = '', text = '' }) => ({ title, author, edition }) =>
  who !== 'little' && (!who || edition.audience === who) && (!format || edition.format === format)
  && normalize(text).split(' ').every((word) => normalize(`x ${title} ${author}`).includes(word));

const line = (row) => Math.min(...row.editions.map((e) => e.noHolds ? 1e9 : perCopy(e) ?? 1e6));
const mostCopies = (row) => Math.max(...row.editions.map((e) => e.copies || 0));
/** Shortest line first; where nobody waits yet, the book with more copies first. */
export const sortOrders = (rows, by = 'line') => [...rows].sort((a, b) => (by === 'date' ? (a.date || '9').localeCompare(b.date || '9') : 0)
  || line(a) - line(b) || mostCopies(b) - mostCopies(a) || a.title.localeCompare(b.title));
