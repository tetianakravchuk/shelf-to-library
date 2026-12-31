import { combine } from './answers.js';
import { addDays, googleCalendarUrl, isoDate } from './calendar.js';
import { LIBBY_ACCESS, LIBBY_SHELF } from './libby.js';
import { guessWait, HttpError, lookUpBook } from './libraries.js';
import { authorMatches, normalize, stripSeries, surname, titleMatches } from './match.js';
import { seriesFromTitle } from './lists.js';
import { around, BEFORE_LAPSE, HOW, dayText, daysBetween, planFor, viewPlan } from './pairs.js';
import { loadState, lookupKey } from './store.js';

// A reading year: a few ebooks and audiobooks for every month, and the day each hold has to be placed so that the book
// comes in its month. Holds the reader already has come first. Lines move, so only the month of a book is saved; the
// steps are worked out again each time from the newest waits and from what Libby showed. Every press in Libby is the reader's.

export const MONTHS = 12;
const RESTART_LEAD = 10; // a restarted hold still waits for a copy to come back
const AFTER_RELEASE = 90; // the first weeks of a new book have the longest lines
const SHORT = 14;
const TOO_LONG = 365;
const TELL_AGAIN = 3;
const TELL_TIMES = 4;

export const monthOf = (iso) => iso.slice(0, 7);
export function addMonths(month, n) {
  const [y, m] = month.split('-').map(Number);
  return isoDate(new Date(y, m - 1 + n, 1)).slice(0, 7);
}
/** In the last days of a month there is no time left to read for it. */
export const firstMonth = (today) => Number(today.slice(8)) >= 25 ? addMonths(monthOf(today), 1) : monthOf(today);
export const monthName = (month) => new Date(`${month}-15T12:00:00`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

/** Room for the line to move more slowly than Libby thinks. */
const margin = (wait) => 7 + Math.round(wait * 0.15);

/** Days until a copy may come. A free copy that others may be waiting for counts with its line. */
export const waitOf = (e) => e.available && !e.maybe ? 0 : e.maybe ? Math.max(1, e.lineDays ?? guessWait(e.holds, e.copies)) : e.waitDays;

/** The copy to get: one in English when there is one, in the wanted format unless the other comes a month sooner, and the shortest wait. */
export function bestCopy(editions, format) {
  const listed = editions.filter((e) => ['ebook', 'audiobook'].includes(e.format));
  const english = listed.filter((e) => !e.language || e.language === 'en');
  const sorted = (english.length ? english : listed).sort((a, b) => waitOf(a) - waitOf(b));
  const wanted = sorted.find((e) => e.format === format);
  return wanted && waitOf(wanted) <= waitOf(sorted[0]) + 30 ? wanted : sorted[0];
}

/** The day a book comes out, if it is not out yet. Goodreads may know only the date of a later edition, so the libraries' copies count more. */
export function releaseOf(book, today) {
  if (book.editions.length) return book.editions.every((e) => e.release > today) ? book.editions.map((e) => e.release).sort()[0] : '';
  return book.date > today ? book.date : '';
}

const sameBook = (item, found) => titleMatches(item.title, found.title, '') && (!found.author || authorMatches(item.author, [found.author]));
const inLibby = (item, libby) => {
  const same = (libby?.items || []).filter((i) => i.titleId === item.titleId || sameBook(item, i));
  // A loan counts before a hold that is ready, and that before one that waits.
  return ['due', 'pickup', 'estimate', 'paused'].map((kind) => same.find((i) => i.kind === kind)).find(Boolean);
};

/**
 * Chooses books for the months. `books` stand in the reader's own order, each with the editions the libraries have.
 * `keep` holds what stays from an earlier plan.
 */
export function makeYear({ books, libby, pairs = [], perMonth, format = '', skipped = [], keep = [], today, start = firstMonth(today) }) {
  const months = Array.from({ length: MONTHS }, (_, n) => addMonths(start, n));
  const plan = new Map(months.map((m) => [m, []]));
  const taken = [];
  const clamp = (month) => month < start ? start : month;
  const has = (book) => taken.some((t) => t.id === book.id || sameBook(t, book));
  const put = (month, item) => { const x = { ...item, month }; plan.get(month).push(x); taken.push(x); return x; };
  const size = (m) => plan.get(m).length;
  const entry = (book, wanted, more = {}) => ({ id: book.id, title: stripSeries(book.title), author: book.author || '', cover: book.cover || '', format: wanted, ...more });
  for (const item of keep) if (plan.has(clamp(item.month)) && !has(item)) put(clamp(item.month), item);

  const usable = books.filter((b) => !skipped.includes(b.id));
  const own = (found) => usable.find((b) => sameBook(b, found));
  for (const pair of pairs.filter((p) => !p.done)) {
    const book = own(pair) || { id: `pair-${pair.id}`, title: pair.title, author: pair.author };
    const month = clamp(monthOf([pair.slow.ready, pair.fast.ready].sort()[1]));
    if (plan.has(month) && !has(book)) put(month, entry(book, pair.slow.format));
  }

  const holds = (libby?.items || []).filter((i) => !format || i.format === format)
    .map((i) => ({ ...i, book: own(i) || { id: `libby-${i.titleId}`, title: i.title, author: i.author } })).filter((i) => !skipped.includes(i.book.id));
  const held = (i) => entry(i.book, i.format, { titleId: i.titleId });
  for (const i of holds.filter((h) => h.kind !== 'paused')) {
    const month = i.kind === 'estimate' ? clamp(monthOf(i.date)) : start;
    if (plan.has(month) && !has(i.book)) put(month, held(i));
  }
  // Paused holds before Libby drops them, two a month where that is early enough. A restarted one can come at once.
  const paused = holds.filter((h) => h.kind === 'paused').sort((a, b) => a.date.localeCompare(b.date));
  const restarts = new Map();
  for (const i of paused) {
    if (has(i.book)) continue;
    // Losing the place of a book that is free anyway costs nothing, so it can wait among the free ones.
    if (books.some((b) => b.id === i.book.id && b.editions.some((e) => (!format || e.format === format) && waitOf(e) === 0))) continue;
    const last = clamp(monthOf(addDays(i.date, -BEFORE_LAPSE)));
    const inTime = months.filter((m) => m <= last);
    const month = inTime.find((m) => size(m) < perMonth && (restarts.get(m) || 0) < 2) || inTime.find((m) => size(m) < perMonth) || [...inTime].sort((a, b) => size(a) - size(b))[0];
    if (!month) continue;
    restarts.set(month, (restarts.get(month) || 0) + 1);
    put(month, held(i));
  }

  // New books, one a month at most, some time after they come out
  const upcoming = usable.map((book) => ({ book, release: releaseOf(book, today) })).filter((x) => x.release).sort((a, b) => a.release.localeCompare(b.release));
  for (const { book, release } of upcoming) {
    const from = monthOf(addDays(release, AFTER_RELEASE));
    const month = months.find((m) => m >= from && size(m) < perMonth && !plan.get(m).some((x) => x.isNew));
    if (month && !has(book)) put(month, entry(book, bestCopy(book.editions, format)?.format || format || 'ebook', { isNew: true, release }));
  }

  const laterInSeries = (book) => {
    const s = seriesFromTitle(book.title);
    return s && usable.some((b) => { const o = seriesFromTitle(b.title); return o && b !== book && normalize(o.name) === normalize(s.name) && o.order < s.order && !has(b); });
  };
  const count = { ebook: 0, audiobook: 0 };
  taken.forEach((t) => { count[t.format]++; });
  const choose = (book) => bestCopy(book.editions.filter((e) => !format || e.format === format), count.audiobook < count.ebook ? 'audiobook' : 'ebook');
  const onHold = new Set(paused.map((i) => i.book.id));
  const open = usable.filter((b) => !releaseOf(b, today) && b.editions.length && !laterInSeries(b)).sort((a, b) => onHold.has(b.id) - onHold.has(a.id));
  const fits = (m, book, limit) => size(m) < limit && !(book.author && plan.get(m).some((x) => surname(x.author) === surname(book.author)));
  const add = (book, copy, month) => { put(month, entry(book, copy.format)); count[copy.format]++; };
  // Books with a line fill about half of each month, from the month they can come in. The rest is free today, so a late hold leaves no gap.
  for (const book of open) {
    if (has(book)) continue;
    const copy = choose(book);
    const wait = copy && waitOf(copy);
    if (!copy || wait <= SHORT || wait > TOO_LONG) continue;
    const from = addDays(today, wait + 7);
    const month = months.find((m) => `${m}-28` >= from && fits(m, book, Math.ceil(perMonth / 2)));
    if (month) add(book, copy, month);
  }
  for (const most of [SHORT, TOO_LONG]) {
    for (const book of open) {
      if (has(book)) continue;
      const copy = choose(book);
      if (!copy || waitOf(copy) > most) continue;
      const from = addDays(today, waitOf(copy));
      const month = months.find((m) => `${m}-28` >= from && fits(m, book, perMonth));
      if (month) add(book, copy, month);
    }
  }
  return months.flatMap((m) => plan.get(m));
}

/** Another book for the same month, in place of one the reader does not want. */
export function swapItem(items, id, options) {
  const old = items.find((i) => i.id === id);
  const rest = items.filter((i) => i.id !== id);
  const skipped = [...options.skipped, id];
  const usable = options.books.filter((b) => !skipped.includes(b.id) && !releaseOf(b, options.today) && !rest.some((i) => i.id === b.id || sameBook(i, b)));
  const end = `${old.month}-28`;
  for (const book of usable) {
    const copy = bestCopy(book.editions.filter((e) => !options.format || e.format === options.format), old.format);
    if (copy && addDays(options.today, waitOf(copy)) <= end) {
      return { skipped, items: items.map((i) => i.id === id ? { id: book.id, title: stripSeries(book.title), author: book.author || '', cover: book.cover || '', format: copy.format, month: old.month } : i) };
    }
  }
  return { skipped, items: rest };
}

/**
 * Unfinished books of past months move into this one. A month that gets too full hands its last books on, but never
 * one that is borrowed or on hold.
 */
export function rollOn(year, libby, today) {
  const now = monthOf(today);
  if (!year.items.some((i) => !i.finished && i.month < now)) return year;
  let items = year.items.map((i) => !i.finished && i.month < now ? { ...i, month: now, late: true } : i);
  const fixed = (i) => i.borrowed || i.placed || i.finished || inLibby(i, libby);
  const last = items.reduce((m, i) => i.month > m ? i.month : m, now);
  for (let m = now; m <= last; m = addMonths(m, 1)) {
    const here = items.filter((i) => i.month === m && !i.finished);
    const free = here.filter((i) => !fixed(i)).reverse();
    // Late ones have waited long enough, so the others go first.
    const move = [...free.filter((i) => !i.late), ...free.filter((i) => i.late)].slice(0, Math.max(0, here.length - year.perMonth));
    items = items.map((i) => move.includes(i) ? { ...i, month: addMonths(m, 1) } : i);
  }
  return { ...year, items };
}

/** The day a book is wanted: the books of a month are spread over it. */
export function wantedDay({ items, made }, item) {
  const mates = items.filter((i) => i.month === item.month);
  const first = made && monthOf(made) === item.month ? Math.min(28, Number(made.slice(8))) : 1;
  return `${item.month}-${String(first + Math.floor((mates.indexOf(item) * (29 - first)) / Math.max(1, mates.length))).padStart(2, '0')}`;
}

/** What a book of the plan needs next. `due` means now, `date` is the day of a step that is still ahead. */
export function nextFor(item, { wanted, editions, libby, today }) {
  const step = (kind, more) => ({ kind, due: false, date: '', wanted, ...more });
  const on = (kind, date, more) => step(kind, { date: date < today ? today : date, due: date <= today, ...more });
  if (item.finished) return step('finished');
  const found = inLibby(item, libby);
  const early = daysBetween(today, wanted) > SHORT;
  if (found?.kind === 'due') return step('reading', { until: found.date, found });
  if (item.borrowed && !(found && libby.at > item.borrowed)) return step('reading');
  if (found?.kind === 'pickup') return on(early ? 'hold-back' : 'take', today, { until: found.date, found });
  if (found?.kind === 'estimate') return step('wait', { comes: found.date, found });
  const copy = bestCopy(editions, item.format);
  // A paused hold for a book that is free anyway is not needed.
  if (found?.kind === 'paused' && copy && !waitOf(copy)) return on('borrow', wanted, { copy });
  if (found?.kind === 'paused') {
    if (item.restarted > libby.at) return step('wait', { comes: addDays(today, RESTART_LEAD), found });
    const keepBy = addDays(found.date, -BEFORE_LAPSE);
    const restart = addDays(wanted, -Math.max(RESTART_LEAD, found.waitDays || 0));
    // Wanted long after Libby drops it: a short restart begins a new year of pause.
    return keepBy < restart && daysBetween(keepBy, restart) > SHORT ? on('renew', keepBy, { found }) : on('restart', keepBy < restart ? keepBy : restart, { found, until: found.date });
  }
  // Libby was read after the press and does not have the hold: then it was not placed.
  if (item.placed && !(libby && libby.at > item.placed + 60e3)) return step('wait', { comes: item.comes || wanted });

  if (!copy) return step('watch');
  const wait = waitOf(copy);
  if (!wait) return on('borrow', wanted, { copy });
  const comes = addDays(today, wait);
  if (copy.release > today) return on('place', today, { copy, isNew: true });
  if (copy.maybe) return on('try', addDays(wanted, -wait - margin(wait)), { copy, comes });
  return on('place', addDays(wanted, -wait - margin(wait)), { copy, comes: comes > addDays(wanted, SHORT) ? comes : '' });
}

const CALENDAR = { place: 'hold', try: 'take', borrow: 'take', restart: 'resume', renew: 'resume' };

/** The next step of one book, ready to be shown the same way as a plan for two formats. */
export function viewItem(item, context) {
  const { today, pairs = [], libby } = context;
  const pair = pairs.find((p) => !p.done && sameBook(item, p)) || planFor(pairs.filter((p) => !p.done), context.editions.map((e) => e.url));
  if (pair && !item.finished) return { ...viewPlan(pair, libby, today), item: item.id };
  const step = nextFor(item, context);
  const { kind, due, date, copy, found, until, comes } = step;
  const format = found?.format || copy?.format || item.format;
  const at = found?.library || copy?.library.name;
  const by = until ? ` by ${dayText(until, today)}` : '';
  const day = date && dayText(date, today);
  const late = comes ? ` It may come around ${around(comes, today)}.` : '';
  const text = {
    place: () => step.isNew ? `Place the ${format} hold at ${at} now. New books have the longest lines, so an early place counts.` : due ? `Place the ${format} hold at ${at} now.${late}` : `Place the ${format} hold at ${at} on ${day}.`,
    try: () => `${due ? 'Try' : `On ${day}, try`} to borrow the ${format} at ${at}. It is listed as free, but others are waiting.`,
    borrow: () => due ? `Borrow the ${format} now. It is free at ${at}.` : `Free at ${at}, so no hold needed. Borrow the ${format} on ${day}.`,
    restart: () => due ? `Press Unsuspend on your ${format} hold (${at}) now. It can come quickly, and then you have 3 days to borrow it.` : `You have a paused ${format} hold (${at}). Restart it on ${day}.`,
    renew: () => `${due ? 'Press' : `On ${day}, press`} Unsuspend on your ${format} hold (${at}), then Suspend again. Libby drops a hold after a year of pause.`,
    'hold-back': () => `The ${format} is ready early. Press Suspend on it${by} to keep it for ${monthName(item.month).split(' ')[0]}, or borrow it now.`,
    take: () => `The ${format} is ready at ${at}. Borrow it${by}.`,
    wait: () => `Your ${format} hold is on its way${comes ? `, around ${around(comes < today ? today : comes, today)}` : ''}. Nothing to do.`,
    reading: () => `You have the ${format}${until ? `, until ${dayText(until, today)}` : ''}. Enjoy!`,
    watch: () => item.release > today ? `Out ${dayText(item.release, today)}. No library of yours takes holds yet. I’ll tell you when one does.` : 'Not at your libraries now. I keep looking.',
    finished: () => 'Finished.',
  }[kind]();
  const shelf = { url: `${LIBBY_SHELF}/holds`, text: 'Open my Libby holds' };
  const button = due && ['place', 'borrow', 'try', 'take', 'restart'].includes(kind) ? { place: { flag: 'placed', text: 'I placed it' }, restart: { flag: 'restarted', text: 'I restarted it' } }[kind] || { flag: 'borrowed', text: 'I borrowed it' }
    : kind === 'reading' ? { flag: 'finished', text: 'Finished it' } : null;
  const [heading, how] = {
    place: [`Place the ${format} hold`, HOW.place], try: [`Try to borrow the ${format}`, `${HOW.borrow} If that does not work, press “Place Hold”.`], borrow: [`Borrow the ${format}`, HOW.borrow], restart: [`Restart the ${format} hold`, HOW.unsuspend],
    renew: ['Keep this hold alive', `${HOW.unsuspend} Then “Manage Hold” and “Suspend Hold” to pause it again.`], 'hold-back': [`Pause the ${format} hold`, HOW.early], take: [`Borrow the ${format}`, HOW.ready],
  }[kind] || [];
  const entry = date && !due && CALENDAR[kind] ? {
    id: `year-${item.id}`, kind: CALENDAR[kind], date, title: item.title, author: item.author, format, library: at, url: copy?.url || shelf.url,
    note: `${text} Lines move, so the extension may name another day later.`,
  } : null;
  const moved = entry && item.calendar && Math.abs(daysBetween(item.calendar, date)) > 3;
  return {
    of: 'year', id: item.id, item: item.id, title: item.title, author: item.author, kind, due, date, when: '', text, then: '', format,
    links: due && copy ? [{ url: copy.url, text: kind === 'place' ? 'Place the hold' : kind === 'try' ? 'Try in Libby' : 'Borrow in Libby' }] : due ? [shelf] : [],
    button,
    steps: due ? [{ key: button?.flag, do: heading, how, url: copy?.url || shelf.url, open: copy ? 'Open it in Libby' : 'Open my Libby holds', done: button?.text || '', ticked: false }] : [],
    ...(kind === 'try' && due ? { other: { flag: 'placed', text: 'I placed a hold instead' } } : {}),
    calendar: entry && { url: googleCalendarUrl(entry), date, entry, note: moved ? `The date moved from ${dayText(item.calendar, today)}. Change it in your calendar.` : '', added: Boolean(item.calendar) && !moved },
    comes: comes || (copy ? addDays(today, waitOf(copy)) : ''),
  };
}

/** Every book of the plan with its next step. `editionsOf` finds what the libraries have of a book. */
export const viewYear = (year, { editionsOf, libby, pairs, today = isoDate(new Date()) }) => (year?.items || []).map((item) => ({
  item, view: viewItem(item, { wanted: wantedDay(year, item), editions: editionsOf(item), libby, pairs, today }),
}));

const SHORTLY = { place: 'place a hold', restart: 'restart the hold', renew: 'restart and pause again', borrow: 'borrow it', take: 'ready to borrow', try: 'try to borrow it', 'hold-back': 'ready early' };

/** Steps that need the reader now, the ones with a last day first. A book with a plan for both formats is told by that plan. */
export const dueSteps = (views) => views.filter(({ view }) => view.due && view.of === 'year').map(({ view }) => view)
  .sort((a, b) => ['take', 'hold-back', 'renew', 'restart', 'place', 'try', 'borrow'].indexOf(a.kind) - ['take', 'hold-back', 'renew', 'restart', 'place', 'try', 'borrow'].indexOf(b.kind));

/** Marks a step as done. `comes` keeps the day a new hold was expected, since later waits are about new holds. */
export const markItem = (year, id, flag, comes, now = Date.now()) => ['placed', 'borrowed', 'restarted', 'finished'].includes(flag)
  ? { ...year, items: year.items.map((i) => i.id === id ? { ...i, [flag]: now, ...(flag === 'placed' && comes ? { comes } : {}) } : i) } : year;

/** What a visit to Libby tells: a book that was on loan and is gone went back. */
export function learnYear(year, libby) {
  return { ...year, items: year.items.map((i) => {
    if (i.finished) return i;
    const loan = inLibby(i, libby);
    if (loan?.kind === 'due') return i.seen ? i : { ...i, seen: libby.at };
    return i.seen && !loan ? { ...i, finished: libby.at } : i;
  }) };
}

/** Books of the plan whose waits should be asked again: the next weeks, and those no library had. */
export function toRefresh(views, ageOf, now = Date.now(), most = 12) {
  const soon = isoDate(new Date(now + 45 * 86400e3));
  return views.filter(({ view }) => view.of === 'year' && (view.kind === 'watch' || (['place', 'borrow', 'try'].includes(view.kind) && view.date <= soon)))
    .map(({ item }) => item).filter((item) => now - ageOf(item) > 2 * 86400e3).sort((a, b) => ageOf(a) - ageOf(b)).slice(0, most);
}

/** The alert of the day, or null. A step is told again after a few days, but not for ever. */
export function tellYear(year, views, today = isoDate(new Date())) {
  const due = dueSteps(views);
  const fresh = due.filter((view) => {
    const { told } = year.items.find((i) => i.id === view.item);
    return told?.kind !== view.kind || (told.times < TELL_TIMES && daysBetween(told.on, today) >= TELL_AGAIN);
  });
  if (!fresh.length) return { year, note: null };
  const items = year.items.map((i) => {
    const view = fresh.find((v) => v.item === i.id);
    return view ? { ...i, told: { kind: view.kind, on: today, times: i.told?.kind === view.kind ? i.told.times + 1 : 1 } } : i;
  });
  const [first] = fresh;
  return { year: { ...year, items }, note: fresh.length === 1 ? { title: first.title, message: first.text }
    : { title: `${fresh.length} things to do for your reading year`, message: fresh.slice(0, 3).map((v) => `${v.title}: ${SHORTLY[v.kind]}`).join('\n') } };
}

// The saved plan. Pages and the background work both change it, one after the other.

/** Everything the steps depend on. */
export async function yearContext(items) {
  const state = await loadState();
  const keys = items.flatMap((i) => state.libraries.map((l) => lookupKey(l, i)));
  const [saved, { libby = null, pairs = [] }, on] = await Promise.all([chrome.storage.local.get(keys), chrome.storage.local.get(['libby', 'pairs']), chrome.permissions.contains(LIBBY_ACCESS)]);
  return { state, saved, libby: on ? libby : null, pairs, editionsOf: (item) => combine(item, ['ebook', 'audiobook'], state, saved).editions };
}

const current = (year, libby, today) => rollOn(libby ? learnYear(year, libby) : year, libby, today);

/** The plan as it stands today, with every book's step; null when there is none. */
export async function loadYear(today = isoDate(new Date())) {
  const { year } = await chrome.storage.local.get('year');
  if (!year) return null;
  const context = await yearContext(year.items);
  const now = current(year, context.libby, today);
  return { year: now, views: viewYear(now, { ...context, today }), context };
}

export function changeYear(change = (year) => year) {
  return navigator.locks.request('year', async () => {
    const { year = null } = await chrome.storage.local.get('year');
    const { libby } = await yearContext([]);
    const after = await change(year && current(year, libby, isoDate(new Date())));
    if (after && JSON.stringify(after) !== JSON.stringify(year)) await chrome.storage.local.set({ year: after });
    return after;
  });
}

/** A press on a step's button, on any page. Returns the step as it is now. */
export async function pressYear({ type, id, flag, date }) {
  const before = (await loadYear())?.views.find((v) => v.item.id === id);
  await changeYear((year) => year && (type === 'year-done' ? markItem(year, id, flag, before?.view.comes)
    : { ...year, items: year.items.map((i) => i.id === id ? { ...i, calendar: String(date).slice(0, 10) } : i) }));
  return (await loadYear())?.views.find((v) => v.item.id === id)?.view || null;
}

/** Once a day: asks again about the books whose turn comes near, and returns the alert to show, or null. */
export async function yearDaily(alerts) {
  const known = await loadYear();
  if (!known) return null;
  const { state, saved } = known.context;
  const ageOf = (item) => Math.min(...state.libraries.map((l) => saved[lookupKey(l, item)]?.at || 0));
  try {
    for (const item of toRefresh(known.views, ageOf)) {
      for (const library of state.libraries) {
        const key = lookupKey(library, item);
        await chrome.storage.local.set({ [key]: await lookUpBook({ id: item.id, title: item.title, author: item.author }, library) });
      }
    }
  } catch (error) { if (!(error instanceof HttpError)) console.warn(error); /* the rest is asked tomorrow */ }
  const { views } = await loadYear();
  let note = null;
  await changeYear((year) => { if (!alerts) return year; const told = tellYear(year, views); note = told.note; return told.year; });
  return note;
}

/** One line for the note on Libby's page: the step itself, or how many there are. */
export function yearStep(views) {
  const due = dueSteps(views);
  if (due.length < 2) return due[0] || null;
  return { id: 'year', kind: due.map((v) => `${v.id}${v.kind}`).join(), title: `${due.length} things to do for your reading year`, text: due.slice(0, 4).map((v) => `${v.title}: ${SHORTLY[v.kind]}`).join('. '), links: [], year: true };
}
