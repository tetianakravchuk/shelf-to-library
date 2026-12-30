import { isoDate, addDays } from './calendar.js';
import { authorMatches, titleMatches } from './match.js';

export const LIBBY_ACCESS = { origins: ['https://libbyapp.com/*'] };
export const LIBBY_SHELF = 'https://libbyapp.com/shelf';
export const FAMILY = 'family'; // a date that belongs to nobody in particular

/** A short stand-in for a card's number, so that the number itself is not kept or put on a calendar. */
function stamp(text) {
  let n = 5381;
  for (const char of String(text)) n = (n * 33 + char.charCodeAt(0)) >>> 0;
  return n.toString(36);
}

/** Libby keeps times in milliseconds. Texts and seconds are read too, in case that changes. */
function timeOf(value) {
  const time = typeof value === 'number' ? (value < 1e11 ? value * 1000 : value) : Date.parse(value);
  return time > 0 ? time : null;
}

/**
 * Turns what the Libby page keeps in the browser into dates.
 * `unread` counts loans whose date was not found, so that nobody takes a missing date for "nothing due".
 */
export function readShelf({ loans = [], holds = [], titles = [], libraries = [] }, now = Date.now()) {
  const today = isoDate(new Date(now));
  const titleOf = new Map(titles.map((t) => [String(t.titleId), t]));
  const libraryOf = new Map(libraries.map((l) => [String(l.websiteId), l]));
  let unread = 0;
  const item = (entry, kind, date, extra) => {
    const title = titleOf.get(String(entry.titleId)) || {};
    const card = stamp(entry.cardId);
    return {
      id: `libby-${entry.titleId}-${card}`, titleId: String(entry.titleId), card, kind, date, libby: true,
      title: String(title.title || 'A Libby book'), author: String(title.author || ''),
      format: title.format === 'audiobook' ? 'audiobook' : 'ebook',
      library: String(libraryOf.get(String(entry.websiteId))?.name || 'Libby'),
      url: `${LIBBY_SHELF}/${kind === 'due' ? 'loans' : 'holds'}`, ...extra,
    };
  };
  const items = [];
  const magazine = (entry) => titleOf.get(String(entry.titleId))?.format === 'magazine';
  for (const loan of loans) {
    if (!loan.titleId || magazine(loan)) continue;
    const time = timeOf(loan.expireTime);
    if (!time) unread++;
    else if (time > now) items.push(item(loan, 'due', isoDate(new Date(time))));
  }
  for (const hold of holds) {
    if (!hold.titleId || magazine(hold)) continue;
    const until = timeOf(hold.expireTime);
    if (hold.isAvailable) { items.push(item(hold, 'pickup', until ? isoDate(new Date(until)) : today)); continue; }
    const known = { ...(Number.isFinite(hold.position) ? { position: hold.position } : {}), ...(Number.isFinite(hold.waitDays) ? { waitDays: hold.waitDays } : {}) };
    // A suspended hold moves up the line but is never delivered. `suspendTime` is the day Libby drops it, a year after the pause began.
    const lapses = timeOf(hold.suspendTime);
    if (lapses > now) items.push(item(hold, 'paused', isoDate(new Date(lapses)), known));
    // Without a wait there is no date to show, and an invented one would only mislead.
    else if (Number.isFinite(hold.waitDays)) items.push(item(hold, 'estimate', addDays(today, Math.max(1, hold.waitDays))));
  }
  // The same title on hold and on loan with one card: the loan is what counts.
  const byId = new Map();
  for (const found of items) if (!byId.has(found.id)) byId.set(found.id, found);
  return { items: [...byId.values()].sort((a, b) => a.date.localeCompare(b.date)), unread };
}

/** The reader's own reminder to restart a paused hold. */
export const resumeId = (item) => `resume-${item.id}`;
export const resumeReminder = (item, date) => ({ id: resumeId(item), kind: 'resume', date, title: item.title, author: item.author, format: item.format, library: item.library, url: `${LIBBY_SHELF}/holds`, ends: item.date });

/** Paused holds that Libby will drop within `days`, the soonest first. */
export const endingPauses = (items, today, days = 14) =>
  items.filter((i) => i.kind === 'paused' && i.date >= today && i.date <= addDays(today, days)).sort((a, b) => a.date.localeCompare(b.date));

/** A date saved from Libby, or one added by hand for the same Libby book. */
const isSame = (hold, item) => (hold.libbyId || hold.id) === item.id || (!hold.libby && (hold.url || '').endsWith(`/page-1/${item.titleId}`));

/**
 * Brings saved dates up to date with Libby. Loans that went back and holds that were cancelled leave the list,
 * unless some loans could not be read: then a missing one may only be unread.
 */
export function mergeShelf(items, holds, unread = 0) {
  let changed = 0;
  const used = new Set();
  const kept = holds.flatMap((hold) => {
    if (hold.kind === 'resume') return items.some((i) => i.kind === 'paused' && resumeId(i) === hold.id) ? [hold] : [];
    const item = items.find((i) => !used.has(i.id) && isSame(hold, i));
    if (!item) return hold.libby && !unread ? [] : [hold];
    used.add(item.id);
    if (item.kind === 'paused') return hold.libby ? [] : [hold]; // paused holds have a list of their own
    const { id: _, card: __, ...news } = item;
    const next = { ...hold, ...news, ...(hold.id === item.id ? {} : { libbyId: item.id }) };
    if (hold.kind !== item.kind || (hold.date !== item.date && item.kind !== 'estimate')) {
      changed++;
      if (hold.kind === item.kind) next.was = hold.was || hold.date;
      else delete next.was;
    }
    return [next];
  });
  return { holds: kept, changed, removed: holds.length - kept.length };
}

export const skipKey = (item) => `${item.libbyId || item.id}:${item.kind}`;

/** Dates that are neither saved nor turned down. A hold that was turned down is offered again once it is ready. */
export const newItems = (items, holds, skipped) =>
  items.filter((item) => item.kind !== 'paused' && !skipped.includes(skipKey(item)) && !holds.some((hold) => isSame(hold, item)));

/** Whose book it is, when the lists or an earlier choice for the same card tell. Empty when they do not. */
export function guessPerson(item, profiles, books, cardPeople) {
  if (profiles.length === 1) return profiles[0].id;
  const listed = profiles.filter((p) => (books[p.id] || []).some((b) => titleMatches(b.title, item.title, '') && authorMatches(b.author, [item.author])));
  if (listed.length === 1) return listed[0].id;
  const usual = cardPeople[item.card];
  return usual === FAMILY || profiles.some((p) => p.id === usual) ? usual : '';
}
