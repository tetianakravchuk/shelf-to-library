const EXTRAS = /\b(summary|study guide|graphic novel|sampler|excerpt|companion|workbook|coloring|preview|analysis|boxed set|box set|collection set)\b/i;

const NUMBERS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];

export const normalize = (text) => (text || '')
  .normalize('NFKD').replace(/\p{M}/gu, '')
  .toLowerCase()
  .replace(/&/g, ' and ')
  .replace(/['’]/g, '')
  .replace(/[^\p{L}\p{N}]+/gu, ' ')
  .trim()
  .replace(/\bvol(?:ume)? (\w+)/g, (_, n) => `volume ${NUMBERS.indexOf(n) + 1 || n}`)
  .replace(/^(the|a|an) (?=.)/, '');

/** "Dune (Dune, #1)" -> "Dune". Goodreads puts the series in trailing brackets. Square ones hold a remark. */
export const stripSeries = (title) => (title || '').replace(/(\S)\s*\[[^\]]*\]\s*$/, '$1').replace(/\s*\([^()]*#[^()]*\)\s*$/, '').replace(/,?\s*#\d+\s*$/, '').trim();

/** "Magic Tree House #1: Dinosaurs Before Dark" -> "Dinosaurs Before Dark": many lists put the series in front. */
export const afterColon = (title) => stripSeries(title).split(/:\s+/).slice(1).join(': ').trim();

/** True for small typing mistakes: one letter off, or two in a long text. Numbers must agree. */
export function nearly(a, b) {
  const allowed = Math.max(a.length, b.length) >= 14 ? 2 : Math.min(a.length, b.length) >= 5 ? 1 : 0;
  if (Math.abs(a.length - b.length) > allowed || a.replace(/\D/g, '') !== b.replace(/\D/g, '')) return false;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length] <= allowed;
}

function split(title, subtitle = '') {
  const at = title.indexOf(':');
  const main = at < 0 ? title : title.slice(0, at);
  const sub = [at < 0 ? '' : title.slice(at + 1), subtitle || ''].join(' ');
  return { main: normalize(main), sub: normalize(sub) };
}

export function titleMatches(wanted, title, subtitle) {
  const w = split(stripSeries(wanted));
  // Boston marks books it has ordered with "(Original)" or "(Special)".
  const bare = stripSeries(title).replace(/\s*\((?:original|special)\)$/i, '');
  const c = split(bare, subtitle);
  // A study guide or graphic novel is a different book, unless that is what was asked for.
  if (EXTRAS.test(`${title} ${subtitle || ''}`) && !EXTRAS.test(wanted)) return false;
  if (!w.main) return false;
  // "Heartstopper: Volume Six" and "Heartstopper, Volume 6"
  if (w.main !== c.main) return /\d/.test(normalize(wanted)) && [normalize(stripSeries(wanted)), w.main].includes(normalize(bare));
  // "Star Wars: Thrawn" must not match "Star Wars: Aftermath", but a missing subtitle is fine.
  return !w.sub || !c.sub || w.sub.startsWith(c.sub) || c.sub.startsWith(w.sub) || sameSubtitle(w.sub, c.sub);
}

const PLAIN_SUBTITLE = /^((a|an|the) )?((\w+ )?(novel|memoir|thriller|story|novella|mystery|romance|biography|autobiography)|(\w+ ){0,3}edition)$/;
/** Publishers reword subtitles: "The Story of the Girl Who Stood Up" is also sold as "The Girl Who Stood Up". */
function sameSubtitle(a, b) {
  if (PLAIN_SUBTITLE.test(a) || PLAIN_SUBTITLE.test(b)) return true;
  const [short, long] = [new Set(a.split(' ')), new Set(b.split(' '))].sort((x, y) => x.size - y.size);
  const shared = [...short].filter((word) => long.has(word)).length;
  return shared >= 3 && shared / short.size >= 0.6;
}

/**
 * The same book under another name: a new subtitle ("Birds Who Hate Winter"), or a shorter title ("The Button Shop"
 * for "The Button Shop of Lisbon"). Less sure than titleMatches, so the found title is shown with the answer.
 */
export function titleRenamed(wanted, title) {
  if (EXTRAS.test(title) || /\d/.test(title)) return false;
  const [w, c] = [split(stripSeries(wanted)).main, split(stripSeries(title)).main];
  if (w === c) return w.split(' ').length >= 3;
  return c.split(' ').length >= 2 && w.startsWith(`${c} `) && /^(of|in|at|from)( \S+){1,2}$/.test(w.slice(c.length + 1));
}

/** Sellers' titles carry extras: "A Short Story of the Moon (Deckle Edge) by Edith Marlow (2005) Hardcover". */
export function tidyTitle(title, author) {
  const by = title.toLowerCase().lastIndexOf(' by ');
  const named = by > 0 && normalize(title.slice(by)).split(' ').includes(surname(author));
  return (named ? title.slice(0, by) : title).replace(/\s*\([^()]*\)/g, '').replace(/,?\s*\b(\w+ )?anniversary edition\b/i, '').replace(/\s+(hardcover|paperback)$/i, '').trim();
}

/** Like the two checks above and below, but one of title and author may hold a typing mistake. */
export const titleNearly = (wanted, title) => !EXTRAS.test(title) && nearly(split(stripSeries(wanted)).main, split(stripSeries(title)).main);
export const authorNearly = (wanted, candidates) => candidates.some((c) => normalize(c).split(' ').some((part) => nearly(surname(wanted), part)));

const SUFFIX = new Set(['jr', 'sr', 'ii', 'iii', 'iv', 'phd', 'md']);

const nameParts = (author) => normalize((author || '').replace(/\([^()]*\)/g, ' ')).split(' ').filter((t) => t && !SUFFIX.has(t));

export const surname = (author) => nameParts(author).at(-1) ?? '';

// Only short names that start with another letter than the full one.
const NICKNAMES = { tony: 'a', sandy: 'a', drew: 'a', bob: 'r', bobby: 'r', dick: 'r', becky: 'r', bill: 'w', billy: 'w', ted: 'e', ned: 'e', liz: 'e', beth: 'e', betty: 'e', peggy: 'm' };
const sameStart = (a, b) => a[0] === b[0] || NICKNAMES[a] === b[0] || NICKNAMES[b] === a[0];

export function authorMatches(wanted, candidates) {
  const names = nameParts(wanted);
  if (!names.length) return true;
  const last = names.at(-1);
  return candidates.some((candidate) => {
    const tokens = normalize(candidate).split(' ');
    if (!tokens.includes(last)) return false;
    const rest = [...tokens];
    rest.splice(rest.indexOf(last), 1);
    return names.length === 1 || !rest.length || rest.some((t) => sameStart(t, names[0]));
  });
}
