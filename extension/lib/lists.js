import { normalize } from './match.js';

// A name is 1 to 5 capitalised words or initials: "Margaret Wise Brown", "J.K. Rowling", "Ursula K. Le Guin".
const NAME = /^(?:\p{Lu}[\p{L}.'’-]*|de|van|von|der|la|le)(?:\s+(?:\p{Lu}[\p{L}.'’-]*|de|van|von|der|la|le)){0,4}$/u;

// Notes and headings that school lists put around the books.
const NOTE = /\s*[([](?:pre-?k|k|ages?|grades?|gr\.?|level|lexile)\b[^)\]]*[)\]]\s*$/i;
const HEADING = /^(?:(?:summer|winter|fall|spring|required|recommended|suggested|optional|school|my|our)\s+)+(?:reading|book)s?\b[^,]*$|^(?:grades?|ages?|kindergarten|picture books|chapter books|fiction|non-?fiction)\b[\s\d\p{P}]*$/iu;

const firstAuthor = (names) => names.trim().split(/\s+(?:and|&|with)\s+|\s*;\s*/i)[0].trim();
const isName = (text) => NAME.test(text) && /[\s.]/.test(text);

/** Splits "Title by Author", "Title (Author)", "Title - Author", "Title, Author", "Title, Last, First" or a pasted spreadsheet row. */
export function parseLine(line) {
  const text = line.replace(/^\s*(?:[-*•▪◦☐☑✓✔]|\[[ x]?\]|\d{1,3}[.)])\s+/i, '').replace(NOTE, '').trim();
  if (!text) return null;
  const clean = (title, author = '') => ({
    title: title.trim().replace(/[\s,;–—-]+$/, '').replace(/^["“'‘](.+)["”'’]$/, '$1').trim(),
    author: firstAuthor(author),
  });
  if (text.includes('\t')) return clean(...text.split('\t'));
  const quoted = text.match(/^["“](.+?)["”][\s,–—-]*(?:by\s+)?(.*)$/i);
  if (quoted) return clean(quoted[1], quoted[2]);
  const columns = text.split(/\s{3,}/);
  if (columns.length === 2 && isName(firstAuthor(columns[1]))) return clean(...columns);
  // Typed in a hurry: no capitals at all, so " by " is the only sign there is.
  if (text === text.toLowerCase()) {
    const at = text.lastIndexOf(' by ');
    const author = text.slice(at + 4).trim();
    if (at > 0 && /^\S+(?:\s\S+){1,4}$/.test(author)) return clean(text.slice(0, at), author);
  }
  for (const separator of [' by ', ' – ', ' — ', ' - ']) {
    const at = text.lastIndexOf(separator);
    const author = firstAuthor(text.slice(at + separator.length));
    if (at > 0 && NAME.test(author)) return clean(text.slice(0, at), author);
  }
  const bracket = text.match(/^(.+?)\s*\(([^()#\d]+)\)$/);
  if (bracket && isName(firstAuthor(bracket[2]))) return clean(bracket[1], bracket[2]);
  const reversed = text.match(/^(.+), (\p{Lu}[\p{L}'’-]+), (\p{Lu}[\p{L}'’-]*\.?(?: \p{Lu}\.?)*)$/u);
  if (reversed) return clean(reversed[1], `${reversed[3]} ${reversed[2]}`);
  const at = text.lastIndexOf(', ');
  const author = firstAuthor(text.slice(at + 2));
  if (at > 0 && isName(author)) return clean(text.slice(0, at), author);
  return clean(text);
}

export function parseList(text) {
  const books = new Map();
  for (const line of text.split(/\r?\n/)) {
    if (HEADING.test(line.trim()) && !/ by /i.test(line)) continue;
    const book = parseLine(line);
    if (!book?.title) continue;
    const id = `list-${normalize(`${book.title} ${book.author}`).replace(/ /g, '-')}`;
    books.set(id, { id, ...book, cover: '' });
  }
  return [...books.values()];
}

/** The text to show when a list is edited again. */
export const listText = (books) => books.map((b) => b.author ? `${b.title} by ${b.author}` : b.title).join('\n');

/** "Dune Messiah (Dune, #2)" -> { name: 'Dune', order: 2 } */
export function seriesFromTitle(title) {
  const m = title.match(/\(([^()]+?),?\s+#(\d+)(?:\.0)?(?:[;,][^()]*)?\)\s*$/);
  return m ? { name: m[1].trim(), order: Number(m[2]) } : null;
}

/** The furthest book read in each series. */
export function furthestRead(books) {
  const series = new Map();
  for (const book of books) {
    const found = seriesFromTitle(book.title);
    if (!found) continue;
    const key = `${normalize(found.name)}|${normalize(book.author)}`;
    if (!series.has(key) || series.get(key).order < found.order) series.set(key, { ...found, book });
  }
  return [...series.values()];
}
