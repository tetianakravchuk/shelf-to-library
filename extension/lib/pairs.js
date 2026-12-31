import { addDays, googleCalendarUrl, isoDate } from './calendar.js';
import { LIBBY_SHELF } from './libby.js';

// Plans to have the ebook and the audiobook of a book at the same time. Both holds are placed on the same day, and the
// one that would come first ("fast") is suspended: Libby keeps moving it up the line, and gives it out only after the
// reader unsuspends it. The extension remembers when that is. It never presses anything in Libby.

const PAUSE_YEAR = 365; // Libby drops a hold that is suspended for this many days in a row
export const BEFORE_LAPSE = 14;
const TELL_AGAIN = 3; // days between two alerts about the same step
const TELL_TIMES = 4;

const titleIdOf = (url) => /^https:\/\/libbyapp\.com\/.*\/page-1\/(\d+)$/.exec(url)?.[1] || '';
export const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400e3);
const later = (a, b) => a > b ? a : b;
const DATE = /^\d{4}-\d\d-\d\d$/;

/** A plan from a page's message, or null when something in it is not right. */
export function readPlan({ title, author, slow, fast, lead, pause }, now = Date.now()) {
  const side = (s) => {
    const titleId = titleIdOf(String(s?.url));
    return titleId && ['ebook', 'audiobook'].includes(s.format) && DATE.test(s.ready)
      ? { format: s.format, library: String(s.library).slice(0, 100), url: s.url, titleId, ready: s.ready, ...(s.free ? { free: true } : {}) } : null;
  };
  const [a, b] = [side(slow), side(fast)];
  if (!title || !a || !b || a.format === b.format) return null;
  return { id: `${a.titleId}-${b.titleId}`, title: String(title).slice(0, 300), author: String(author || '').slice(0, 100), made: now, slow: a, fast: b, lead: Math.min(14, Math.max(1, Number(lead) || 7)), pause: Boolean(pause) };
}

/** The plan a book on a page already has. Its number differs from site to site, so the library copies tell. */
export const planFor = (plans, urls) => plans.find((p) => urls.includes(p.slow.url) || urls.includes(p.fast.url));

/** The two holds as Libby showed them last, or nothing when Libby was not read since the plan was made. */
function inLibby(plan, libby) {
  if (!libby || libby.at < plan.made) return { read: false };
  const find = ({ titleId, library }) => {
    const same = libby.items.filter((i) => i.titleId === titleId);
    return same.find((i) => i.library === library) || same[0];
  };
  return { read: true, slow: find(plan.slow), fast: find(plan.fast) };
}

/**
 * What a plan needs next. `due` means now; otherwise `date` is the day of the next step, if there is one.
 * Real holds from the reader's own Libby page count more than the estimates the plan started with.
 */
export function nextStep(plan, libby, today = isoDate(new Date())) {
  let { slow, fast } = plan;
  let { read, slow: s, fast: f } = inLibby(plan, libby);
  // The reader paused the other one of the two: then that is the one to restart.
  if (s?.kind === 'paused' && f && f.kind !== 'paused') [slow, fast, s, f] = [fast, slow, f, s];
  const ready = (side, item) => ['pickup', 'due'].includes(item?.kind) ? today
    : Number.isFinite(item?.waitDays) ? addDays(isoDate(new Date(libby.at)), Math.max(1, item.waitDays)) : item?.kind === 'estimate' ? item.date : side.ready;
  const [slowDay, fastDay] = [ready(slow, s), ready(fast, f)];
  const both = later(today, later(slowDay, fastDay));
  const step = (kind, more = {}) => ({ kind, slow, fast, both, due: false, date: '', ...more });
  const now = (kind, more) => step(kind, { due: true, date: today, ...more });

  const have = (item) => item?.kind === 'due';
  const here = (item) => item?.kind === 'pickup';
  if (plan.done || (have(s) && have(f))) return step('done');
  if (here(s) && (here(f) || have(f)) || (have(s) && here(f))) return now('borrow', { until: [s, f].filter(here).map((i) => i.date).sort()[0] });

  if (plan.placed && read && libby.at > plan.placed && !s && !f) return step('gone');
  if (!plan.placed && !(s && (f || fast.free))) return now('place', { missing: [...(s ? [] : [slow]), ...(f || fast.free ? [] : [fast])] });

  if (have(f)) return step('wait');
  const tooEarly = daysBetween(later(today, fastDay), slowDay) > plan.lead;
  if (here(f)) return tooEarly ? now('hold-back', { until: f.date, side: fast, other: slow }) : now('borrow', { until: f.date, side: fast });
  if (s?.kind === 'paused' && f?.kind === 'paused') return now('restart-slow');
  // The reader said it is paused, and Libby was not read since.
  if (f?.kind === 'estimate' && plan.paused > libby.at) f = { ...f, kind: 'paused', date: addDays(isoDate(new Date(plan.paused)), PAUSE_YEAR) };
  if (f?.kind === 'estimate') {
    if (here(s)) return daysBetween(today, fastDay) > plan.lead ? now('hold-back', { until: s.date, side: slow, other: fast }) : now('borrow', { until: s.date, side: slow });
    return tooEarly && !plan.restarted ? now('pause', { early: daysBetween(later(today, fastDay), slowDay) }) : step('wait');
  }
  const waiting = f?.kind === 'paused';
  const saidDone = plan.restarted && !(waiting && libby.at > plan.restarted);
  if (saidDone || (!waiting && !plan.pause && !fast.free)) return step('wait');

  // Time to restart: shortly before the slow one comes, or at once when the paused one still has a line before it.
  const drop = waiting ? f.date : addDays(isoDate(new Date(plan.placed || plan.made)), PAUSE_YEAR);
  let date = addDays(slowDay, -plan.lead);
  if (fastDay > date && !fast.free) date = today;
  const lapse = !fast.free && addDays(drop, -BEFORE_LAPSE) < date;
  if (lapse) date = addDays(drop, -BEFORE_LAPSE);
  return { ...step(fast.free && !f ? 'take' : 'restart'), date, due: date <= today, lapse, slowHere: here(s) || have(s), until: here(s) ? s.date : '' };
}

export const dayText = (iso, today) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'long', day: 'numeric', ...(iso.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }) });
};
export const around = (iso, today) => daysBetween(today, iso) > 60 ? new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) : dayText(iso, today);
/** What to press in Libby, in the words its own buttons have (help.libbyapp.com, 6007 and 6149). */
export const HOW = {
  place: 'Libby opens on this book. Press “Place Hold” there, then come back here.',
  suspend: 'In Libby, open Shelf, then Holds. Press “Manage Hold” on this book, then “Suspend Hold”, and “Suspend Hold” once more.',
  unsuspend: 'In Libby, open Shelf, then Holds. Press “Unsuspend” on this book, then “Unsuspend Hold”.',
  borrow: 'Libby opens on this book. Press “Borrow” there.',
  ready: 'In Libby, open Shelf, then Holds, and press “Borrow” on this book.',
  early: 'In Libby, open Shelf, then Holds. Press “Suspend” on this book, then “Suspend Hold”.',
};
/** The steps of a plan one after the other, the finished ones marked. Empty when nothing is due. */
function stepsOf(plan, step) {
  const { kind, slow, fast, due } = step;
  if (!due) return [];
  const did = plan.did || [];
  const holds = `${LIBBY_SHELF}/holds`;
  const place = (side, key) => ({ key, do: `Place the ${side.format} hold at ${side.library}`, how: HOW.place, url: side.url, open: 'Open it in Libby', done: 'I placed it', ticked: did.includes(key) || (step.missing ? !step.missing.includes(side) : true) });
  const pause = { key: 'pause', do: `Pause the ${fast.format} hold`, how: `${HOW.suspend} It keeps moving up the line, and does not come too early.`, url: holds, open: 'Open my Libby holds', done: 'I paused it', ticked: false };
  const one = (text, how, more = {}) => [{ key: kind, do: text, how, url: holds, open: 'Open my Libby holds', done: '', ticked: false, ...more }];
  const done = { key: 'restarted', done: 'I did this' };
  return {
    place: () => [place(slow, 'slow'), ...(fast.free ? [] : [place(fast, 'fast')]), ...(plan.pause ? [pause] : [])],
    pause: () => [place(slow, 'slow'), place(fast, 'fast'), pause],
    'restart-slow': () => one(`Restart the ${slow.format} hold`, HOW.unsuspend),
    'hold-back': () => one(`Pause the ${step.side?.format} hold`, HOW.early),
    borrow: () => one(step.side ? `Borrow the ${step.side.format}` : 'Borrow both', HOW.ready),
    restart: () => one(`Restart the ${fast.format} hold`, step.lapse ? `${HOW.unsuspend} Then “Manage Hold” and “Suspend Hold” to pause it again.` : HOW.unsuspend, done),
    take: () => one(`Borrow the ${fast.format}`, HOW.borrow, { ...done, url: fast.url, open: 'Open it in Libby' }),
  }[kind]?.() || [];
}

const time = (days) => days > 60 ? `${Math.round(days / 7)} weeks` : days === 1 ? '1 day' : `${Math.max(1, days)} days`;

/** The entry for a calendar, on the day of the next thing to do. */
function calendarEntry(plan, step, today) {
  if (!step.date || step.due) return null;
  const { slow, fast } = step;
  return {
    id: `pair-${plan.id}`, kind: step.kind === 'take' ? 'take' : 'resume', date: step.date, title: plan.title, author: plan.author, format: fast.format, library: fast.library, url: `${LIBBY_SHELF}/holds`,
    note: step.kind === 'take' ? `Borrow the ${fast.format}, or place a hold if it is out. The ${slow.format} should come around ${dayText(slow.ready, today)}.`
      : `Press Unsuspend on the ${fast.format} hold in Libby, so that it comes together with the ${slow.format}. The date is an estimate: Libby shows your place in line.`,
  };
}

/** Everything a page needs to show a plan: what comes when, the next step in words, and its links. */
export function viewPlan(plan, libby, today = isoDate(new Date())) {
  const step = nextStep(plan, libby, today);
  const { kind, slow, fast, due, until } = step;
  const shelf = { url: `${LIBBY_SHELF}/holds`, text: 'Open my Libby holds' };
  const hold = (side) => ({ url: side.url, text: `Place the ${side.format} hold` });
  const by = until ? ` by ${dayText(until, today)}` : '';
  // The step after placing depends on the same dates as the step itself once the holds are placed.
  const next = kind === 'place' ? nextStep({ ...plan, placed: plan.made }, null, today) : step;
  const pauseToo = kind === 'place' && plan.pause;
  const say = {
    place: () => [step.missing.length === 2 ? 'Today: place both holds' : `Today: place the ${step.missing[0].format} hold`,
      pauseToo ? `, then press Suspend on the ${fast.format} hold. It keeps moving up the line while it is paused.` : fast.free ? `. The ${fast.format} is free now, so it can wait.` : '.'].join(''),
    pause: () => `Press Suspend on the ${fast.format} hold. It would come about ${time(step.early)} too early, and it keeps moving up the line while it is paused.`,
    'restart-slow': () => `Both holds are paused. Press Unsuspend on the ${slow.format} and leave the ${fast.format} paused.`,
    'hold-back': () => `The ${step.side.format} is ready too early. Press Suspend on it${by}, and it waits for the ${step.other.format}.`,
    borrow: () => step.side ? `The ${step.side.format} is ready and the ${step.side === fast ? slow.format : fast.format} is close. Borrow the ${step.side.format}${by}.` : `Both are here. Borrow them${by}.`,
    restart: () => !due ? `Nothing to do until ${dayText(step.date, today)}. Then restart the ${fast.format} hold${step.lapse ? ', because Libby drops a hold after a year of pause' : ''}.`
      : step.lapse ? `Press Unsuspend on the ${fast.format} hold, then Suspend again. Libby drops a hold after a year of pause.`
        : step.slowHere ? `The ${slow.format} is here. Press Unsuspend on the ${fast.format} hold now${until ? `, and borrow the ${slow.format}${by}` : ''}.`
          : `Press Unsuspend on the ${fast.format} hold now. The ${slow.format} should come around ${dayText(step.both, today)}.`,
    take: () => due ? `Borrow the ${fast.format} now, or place a hold if it is out.` : `Nothing to do until ${dayText(step.date, today)}. Then borrow the ${fast.format}.`,
    wait: () => 'Nothing to do. Both are on their way, and Libby tells you when each is ready.',
    gone: () => 'These holds are no longer in your Libby.',
    done: () => 'You have both.',
  }[kind]();
  const entry = calendarEntry(plan, next, today);
  const moved = entry && plan.calendar && Math.abs(daysBetween(plan.calendar, entry.date)) > 3;
  return {
    id: plan.id, title: plan.title, author: plan.author, kind, due, date: step.date,
    when: ['done', 'gone'].includes(kind) ? '' : `Your plan: ebook and audiobook together ${step.both <= today ? 'now' : `around ${around(step.both, today)}`}`,
    text: say, steps: stepsOf(plan, step), back: kind === 'place' && Boolean(plan.did?.length), then: kind === 'place' && next.date ? `I’ll remind you around ${dayText(next.date, today)} to ${next.kind === 'take' ? 'borrow' : 'restart'} the ${fast.format}${next.kind === 'take' ? '' : ' hold'}.` : '',
    links: kind === 'place' ? [...step.missing.map(hold), ...(pauseToo ? [shelf] : [])] : kind === 'take' ? [{ url: fast.url, text: `Open the ${fast.format} in Libby` }] : due || kind === 'wait' ? [shelf] : [],
    calendar: entry && { url: googleCalendarUrl(entry), date: entry.date, entry, note: moved ? `The date moved from ${dayText(plan.calendar, today)}. Change it in your calendar.` : '', added: Boolean(plan.calendar) && !moved },
  };
}

/** The reader said a step is done. A restart that only avoided the one-year limit begins a new pause. */
export function markDone(plan, flag, libby, now = Date.now()) {
  if (flag === 'restarted' && nextStep(plan, libby, isoDate(new Date(now))).lapse) return { ...plan, placed: now };
  if (flag === 'back') return { ...plan, did: (plan.did || []).slice(0, -1) };
  if (['slow', 'fast', 'pause'].includes(flag)) {
    const did = [...new Set([...(plan.did || []), flag])];
    const next = { ...plan, did, ...(flag === 'pause' ? { paused: now } : {}) };
    const step = nextStep(plan, libby, isoDate(new Date(now)));
    return step.kind !== 'place' || stepsOf(next, step).every((s) => s.ticked || did.includes(s.key)) ? { ...next, placed: now } : next;
  }
  return ['placed', 'restarted'].includes(flag) ? { ...plan, [flag]: now } : plan;
}

/** Keeps in mind what Libby showed: loans that go back would otherwise look like holds that were never placed. */
export function learn(plan, libby, today = isoDate(new Date())) {
  const { slow, fast } = inLibby(plan, libby);
  const placed = plan.placed || (slow && (fast || plan.fast.free) ? libby.at : undefined);
  const done = plan.done || (nextStep(plan, libby, today).kind === 'done' ? libby.at : undefined);
  return { ...plan, ...(placed ? { placed } : {}), ...(done ? { done } : {}) };
}

/** Plans to alert about today. Each step is told again after a few days, but not for ever. */
export function toTell(plans, libby, today = isoDate(new Date())) {
  const news = [];
  const next = plans.map((plan) => {
    const view = viewPlan(plan, libby, today);
    if (!view.due || (view.kind === 'place' && isoDate(new Date(plan.made)) === today)) return plan;
    const told = plan.told?.kind === view.kind ? plan.told : { kind: view.kind, times: 0 };
    if (told.times >= TELL_TIMES || (told.on && daysBetween(told.on, today) < TELL_AGAIN)) return plan;
    news.push(view);
    return { ...plan, told: { kind: view.kind, times: told.times + 1, on: today } };
  });
  return { plans: next, news };
}

export const pairAlert = (news) => news.length === 1 ? { title: news[0].title, message: news[0].text }
  : { title: `${news.length} ebook and audiobook plans need you`, message: news.map((v) => v.title).slice(0, 4).join(', ') };
