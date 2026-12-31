import { titleMatches, authorMatches, titleNearly, authorNearly, afterColon, normalize, stripSeries, surname, titleRenamed, tidyTitle } from './match.js';

const THUNDER = 'https://thunder.api.overdrive.com/v2/libraries';
const LOCATE = 'https://locate.libbyapp.com/autocomplete';
const GATEWAY = 'https://gateway.bibliocommons.com/v2/libraries';
const LOAN_DAYS = 21;

/** kids, teens or adults, from what the library says about the book. */
function audienceOf(text) {
  if (/juvenile|children|preschool|\bkids?\b/i.test(text)) return 'kids';
  if (/young ?adult|teen/i.test(text)) return 'teens';
  return 'adults';
}

const minutesOf = (formats = []) => Math.max(0, ...formats.map((f) => {
  const [h, m] = (f.duration || '').split(':').map(Number);
  return h * 60 + m || 0;
})) || null;

export class HttpError extends Error {
  constructor(status) { super(`HTTP ${status}`); this.status = status; }
}

async function getJson(url) {
  const response = await fetch(url, { headers: { accept: 'application/json' }, credentials: 'omit', signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new HttpError(response.status);
  return response.json();
}

/** Recognises a pasted library link. Returns null when the text is a name to search for. */
export function parseLibraryLink(input) {
  const text = (input || '').trim().toLowerCase();
  let m = text.match(/(?:^|\/\/)([a-z0-9-]+)\.bibliocommons\.com/);
  if (m && !['www', 'gateway'].includes(m[1])) return { system: 'bibliocommons', key: m[1] };
  m = text.match(/libbyapp\.com\/(?:library|search)\/([a-z0-9-]+)/) || text.match(/(?:^|\/\/)([a-z0-9-]+)\.overdrive\.com/);
  if (m && m[1] !== 'www') return { system: 'overdrive', key: m[1] };
  return null;
}

export async function findLibraries(input) {
  const link = parseLibraryLink(input);
  if (link?.system === 'bibliocommons') {
    await getJson(`${GATEWAY}/${link.key}/bibs/search?query=a&searchType=smart&limit=1`);
    return [{ ...link, name: `${link.key} (BiblioCommons)`, place: 'print, ebooks and audiobooks' }];
  }
  if (link) {
    const info = await getJson(`${THUNDER}/${link.key}`);
    return [{ ...link, name: info.name || link.key, place: 'Libby' }];
  }
  const locate = async (text) => (await getJson(`${LOCATE}/${encodeURIComponent(text)}`)).branches || [];
  let branches = await locate(input.trim());
  // The search knows "Austin" but answers nothing to "Austin, TX", which is how people write it.
  const town = input.trim().match(/^(.+?)(?:\s*,\s*([a-z .]+)|\s+([a-z]{2}))$/i);
  if (!branches.length && town) {
    const region = (town[2] || town[3]).replace(/\./g, '').trim().toLowerCase();
    branches = (await locate(town[1])).filter((b) => [b.regionCode, b.region].some((r) => r?.toLowerCase() === region));
  }
  const found = new Map();
  for (const branch of branches) {
    for (const system of branch.systems || []) {
      if (!system.fulfillmentId || found.has(system.fulfillmentId)) continue;
      found.set(system.fulfillmentId, {
        system: 'overdrive', key: system.fulfillmentId, name: system.name,
        place: [branch.city, branch.regionCode].filter(Boolean).join(', '),
      });
    }
  }
  return [...found.values()].slice(0, 12);
}

/** The search gives a lending id ("boston"), but Libby links only open with the library's web name ("bpl"). */
export async function settleLibrary(library) {
  if (library.system !== 'overdrive') return library;
  return { ...library, key: (await getJson(`${THUNDER}/${library.key}`)).preferredKey || library.key };
}

/** Opens this exact book in Libby. The overdrive.com page loses the book behind a sign-in and a Libby promotion. */
export const libbyUrl = (key, id) => `https://libbyapp.com/library/${key}/everything/page-1/${id}`;

/** A Libby search, for books this extension did not recognise in the results. */
export const libbySearchUrl = (key, book) =>
  `https://libbyapp.com/search/${key}/search/query-${encodeURIComponent(`${stripSeries(book.title).split(':')[0]} ${surname(book.author)}`.trim())}/page-1`;

/** Moves links saved by versions before 0.1.2 to Libby. */
export const upgradeUrl = (url) => {
  const m = url.match(/^https:\/\/([a-z0-9-]+)\.overdrive\.com\/media\/(\d+)$/);
  return m ? libbyUrl(m[1], m[2]) : url;
};

/**
 * Print catalogs of libraries whose Libby collection has no print, by Libby key. These run on Aspen Discovery.
 * CW MARS closes its data API to outsiders and asks automated readers to wait 20 seconds between
 * pages, so print.js reads one search page at a time, at that pace.
 */
const PRINT_CATALOGS = { cwmars: 'https://catalog.cwmars.org' };

export const hasPrintCatalog = (library) => library.system === 'overdrive' && Boolean(PRINT_CATALOGS[library.key]);

/** A search for the print book in the library's own catalog, or null if we know no catalog. */
export function printSearchUrl(book, library, branch) {
  if (!hasPrintCatalog(library)) return null;
  const params = new URLSearchParams({
    view: 'list', searchIndex: 'Keyword', searchSource: 'local',
    lookfor: `${stripSeries(book.title).split(':')[0]} ${surname(book.author)}`.trim(),
    'filter[]': 'format_category:"Books"',
  });
  if (branch) params.append('filter[]', `available_at:"${branch}"`);
  return `${PRINT_CATALOGS[library.key]}/Union/Search?${params}`;
}

/** One catalog page with the picture and board books about a topic that are on a branch's shelf now. For the reader to open. */
export function toddlerUrl(topic, library, branch) {
  const params = new URLSearchParams({ view: 'list', searchIndex: 'Keyword', searchSource: 'local', lookfor: topic });
  for (const filter of ['format:"Picture Book"', 'format:"Board Book"', `available_at:"${branch}"`]) params.append('filter[]', filter);
  return `${PRINT_CATALOGS[library.key]}/Union/Search?${params}`;
}

const ORDER_SHELVES = {
  little: ['Juvenile Picture Books', 'Picture Books'],
  kids: ['Children\'s', 'Children\'s Room', 'Juvenile', 'Juvenile Fiction', 'Juvenile NonFiction', 'Juvenile Picture Books', 'Picture Books'],
  teens: ['Teen Room', 'Young Adult'],
  adults: ['Adult', 'Nonfiction', 'Fiction'],
};
/**
 * The catalog's own list of print books on order, the last ordered first. For the reader to open.
 * Ages go by the shelf a book is meant for, because most records of ordered books name no age and no kind yet.
 */
export function catalogOrdersUrl(library, { who = '', text = '' }, branch) {
  const params = new URLSearchParams({ view: 'list', searchIndex: 'Keyword', searchSource: 'local', lookfor: text, sort: 'days_since_added asc' });
  const filters = ['format_category:"Books"', 'local_time_since_added_cwmars:"On Order"', ...(branch ? [`owning_location:"${branch}"`] : []), ...(ORDER_SHELVES[who] || []).map((s) => `shelf_location:"${s}"`)];
  for (const filter of filters) params.append('filter[]', filter);
  return `${PRINT_CATALOGS[library.key]}/Union/Search?${params}`;
}

/** Rough wait when the library gives none: everyone ahead of you keeps a copy for a full loan. */
export const guessWait = (holds, copies) => Math.ceil(((holds || 0) + 1) / Math.max(copies || 1, 1)) * LOAN_DAYS;

const describe = (item) => ({
  audience: audienceOf(`${item.ratings?.maturityLevel?.id} ${(item.subjects || []).map((s) => s.name).join(' ')}`),
  minutes: minutesOf(item.formats),
  language: item.languages?.[0]?.id ?? null,
  series: item.detailedSeries?.seriesId
    ? { id: item.detailedSeries.seriesId, name: item.detailedSeries.seriesName, order: Number(item.detailedSeries.readingOrder) || null }
    : null,
});

/** `typo` says which of the two may be misspelled in a typed list, or that the title may be a 'renamed' one. */
const isBook = ({ title, author, typo }, foundTitle, subtitle, authors) =>
  (typo === 'title' ? titleNearly(title, foundTitle) : typo === 'renamed' ? titleRenamed(title, foundTitle) : titleMatches(title, foundTitle, subtitle))
  && (typo === 'author' ? authorNearly(author, authors) : authorMatches(author, authors));

const fullTitle = ({ title, subtitle }) => (subtitle ? `${title}: ${subtitle}` : title);

export function readOverdrive(data, book, library) {
  return (data.items || [])
    .filter((item) => ['ebook', 'audiobook'].includes(item.type?.id))
    .filter((item) => item.isOwned !== false)
    .filter((item) => isBook(book, item.title, item.subtitle, [item.firstCreatorName, ...(item.creators || []).map((c) => c.name)].filter(Boolean)))
    .map((item) => {
      const available = Boolean(item.isAvailable);
      const exact = Number.isFinite(item.estimatedWaitDays);
      return {
        format: item.type.id, available, ...(book.typo ? { as: `${fullTitle(item)} by ${item.firstCreatorName}` } : {}),
        holds: item.holdsCount ?? null, copies: item.ownedCopies ?? null, free: item.availableCopies ?? null,
        waitDays: available ? 0 : exact ? item.estimatedWaitDays : guessWait(item.holdsCount, item.ownedCopies),
        waitIsGuess: !available && !exact, ...(available && exact ? { lineDays: item.estimatedWaitDays } : {}),
        url: libbyUrl(library.key, item.id),
        ...(item.isPreReleaseTitle && item.estimatedReleaseDate ? { release: item.estimatedReleaseDate.slice(0, 10) } : {}),
        ...describe(item),
      };
    });
}

function bibFormat(info) {
  const all = [info.format, ...(info.superFormats || [])].join(' ');
  if (/AUDIO|AB_|BOOK_CD|SPOKEN/.test(all)) return 'audiobook';
  if (/EBOOK/.test(info.format)) return 'ebook';
  if ((info.superFormats || []).includes('BOOKS')) return 'print';
  return null;
}

export function readBiblioCommons(data, book, library) {
  return Object.values(data.entities?.bibs || {}).flatMap(({ id, briefInfo: info, availability }) => {
    const format = info && bibFormat(info);
    if (!format || !availability) return [];
    if (!isBook(book, info.title, info.subtitle, info.authors || [])) return [];
    const available = availability.statusType === 'AVAILABLE' || availability.status === 'AVAILABLE';
    return [{
      format, available, ...(book.typo ? { as: `${fullTitle(info)} by ${info.authors?.[0]}` } : {}),
      holds: availability.heldCopies ?? null, copies: availability.totalCopies ?? null, free: availability.availableCopies ?? null,
      waitDays: available ? 0 : guessWait(availability.heldCopies, availability.totalCopies),
      waitIsGuess: !available,
      url: `https://${library.key}.bibliocommons.com/v2/record/${id}`,
      ...(/^\d{8}$/.test(info.publicationDate) ? { release: info.publicationDate.replace(/(....)(..)(..)/, '$1-$2-$3') } : {}),
      ...(availability.statusType === 'ON_ORDER' ? { onOrder: true, noHolds: /NOT_HOLDABLE/.test(availability.localisedStatus) } : {}),
      audience: audienceOf((info.audiences || []).join(' ')), minutes: null, language: info.primaryLanguage || null, series: null,
    }];
  });
}

/** Keeps the best edition of each format: available first, then the shortest wait. */
export function bestPerFormat(editions) {
  const best = {};
  for (const e of editions) {
    const current = best[e.format];
    if (!current || e.waitDays < current.waitDays) best[e.format] = e;
  }
  return ['print', 'ebook', 'audiobook'].flatMap((f) => best[f] || []);
}

/** BiblioCommons print catalogs of libraries that lend their ebooks through Libby, by Libby key. */
export const PRINT_PARTNERS = { bpl: 'bostonpl' };

/** What gets saved about a book at a library: ebooks and audiobooks, and print where the library's catalog can be asked. */
export async function lookUpBook(book, library) {
  const partner = library.system === 'overdrive' && PRINT_PARTNERS[library.key];
  const [digital, print] = await Promise.allSettled([
    checkBook(book, library),
    partner ? checkBook(book, { system: 'bibliocommons', key: partner }) : [],
  ]);
  if (digital.status === 'rejected') throw digital.reason;
  const editions = [...(print.value || []).filter((e) => e.format === 'print'), ...digital.value];
  // Without the print answer, the rest is shown but asked again next time.
  return { at: Date.now(), editions, ...(print.status === 'rejected' ? { partial: true, refused: [403, 429].includes(print.reason?.status) } : {}) };
}

/** What a library already lists by an author before it is out. One page of the newest books is enough for that. */
export async function fetchUpcomingBy(author, library, today = new Date().toISOString().slice(0, 10)) {
  const readAs = (title, name, read) => read({ title, author: name }).filter((e) => e.release > today).map((edition) => ({ title, author, edition }));
  const isTheirs = (names) => names.length > 0 && authorMatches(author, names);
  const partner = library.system === 'overdrive' ? PRINT_PARTNERS[library.key] : library.key;
  const digital = async () => {
    if (library.system !== 'overdrive') return [];
    const query = new URLSearchParams({ query: author, sortBy: 'releasedate', perPage: 24 });
    query.append('mediaTypes', 'ebook');
    query.append('mediaTypes', 'audiobook');
    const { items = [] } = await getJson(`${THUNDER}/${library.key}/media?${query}`);
    return items.filter((i) => i.isPreReleaseTitle && isTheirs([i.firstCreatorName].filter(Boolean)))
      .flatMap((i) => readAs(i.title, i.firstCreatorName, (book) => readOverdrive({ items: [i] }, book, library)));
  };
  const print = async () => {
    if (!partner) return [];
    const data = await getJson(`${GATEWAY}/${partner}/bibs/search?${new URLSearchParams({ query: author, searchType: 'author', sort: 'NEWLY_ACQUIRED' })}`);
    return Object.entries(data.entities?.bibs || {}).filter(([, bib]) => isTheirs(bib.briefInfo?.authors || []))
      .flatMap(([id, bib]) => readAs(bib.briefInfo.title, bib.briefInfo.authors[0], (book) => readBiblioCommons({ entities: { bibs: { [id]: bib } } }, book, { key: partner })))
      .filter(({ edition }) => library.system !== 'overdrive' || edition.format === 'print');
  };
  return (await Promise.all([print(), digital()])).flat();
}

/** A renamed book has one name in a library. Several different ones are the volumes of a series, so none is certain. */
function choose(book, editions) {
  if (book.typo !== 'renamed') return bestPerFormat(editions);
  const names = new Set(editions.map((e) => normalize(e.as.replace(/ by [^:]*$/, '')).split(' ').slice(0, normalize(book.title.split(':')[0]).split(' ').length + 2).join(' ')));
  const numbered = editions.some((e) => /\b(bk|book|vol|volume|part|no)\.? ?\d/i.test(e.as));
  return names.size > 1 || numbered ? [] : bestPerFormat(editions);
}

/** Asks a library once, and returns a reader that picks a book out of the answer. */
async function ask(library, query) {
  if (library.system === 'bibliocommons') {
    const data = await getJson(`${GATEWAY}/${library.key}/bibs/search?${new URLSearchParams({ query, searchType: 'smart' })}`);
    return (book) => choose(book, readBiblioCommons(data, book, library));
  }
  const data = await getJson(`${THUNDER}/${library.key}/media?${new URLSearchParams({ query, perPage: 24 })}`);
  return (book) => choose(book, readOverdrive(data, book, library));
}
const search = async (book, library, query) => (await ask(library, query))(book);

export async function checkBook(book, library) {
  // "Vol. 1" finds nothing where the catalog says "Volume 1"; the match is made afterwards.
  const main = stripSeries(book.title).split(':')[0].replace(/,?\s+vol(ume)?\.?\s+\w+$/i, '');
  const last = surname(book.author);
  // Only the surname: with initials ("R.F. Kuang") the catalogs miss books they have.
  const read = await ask(library, `${main} ${last}`.trim());
  const found = read(book);
  if (found.length || !last) return found;
  const inner = afterColon(book.title);
  if (inner) {
    const again = await search({ ...book, title: inner }, library, `${inner.split(':')[0]} ${last}`);
    if (again.length) return again;
  }
  // Only typed lists have typing mistakes; Goodreads titles do not.
  if (!book.id?.startsWith('list-')) {
    const tidy = tidyTitle(stripSeries(book.title), book.author);
    if (tidy && tidy !== stripSeries(book.title)) {
      const again = await search({ ...book, title: tidy }, library, `${tidy.split(':')[0]} ${last}`);
      if (again.length) return again;
    }
    return read({ ...book, title: tidy || book.title, typo: 'renamed' });
  }
  const byTitle = await search({ ...book, typo: 'author' }, library, main);
  if (byTitle.length) return byTitle;
  const start = normalize(main).split(' ').slice(0, 2).join(' ');
  return search({ ...book, typo: 'title' }, library, `${start} ${last}`);
}

/** Every book of a series the library has, in reading order. Libby libraries only. */
export async function fetchSeries(series, library, language) {
  const data = await getJson(`${THUNDER}/${library.key}/media?${new URLSearchParams({ seriesId: series.id, perPage: 100 })}`);
  const volumes = new Map();
  for (const item of data.items || []) {
    const { series: found, language: spoken } = describe(item);
    if (!found?.order || (language && spoken && spoken !== language)) continue;
    if (!['ebook', 'audiobook'].includes(item.type?.id) || item.isOwned === false) continue;
    const volume = volumes.get(found.order) || { order: found.order, title: item.title, author: item.firstCreatorName || '', editions: [] };
    volume.editions.push(...readOverdrive({ items: [item] }, { title: item.title, author: '' }, library));
    volumes.set(found.order, volume);
  }
  return [...volumes.values()]
    .map((v) => ({ ...v, editions: bestPerFormat(v.editions) }))
    .sort((a, b) => a.order - b.order);
}
