import { parseGoodreadsUser, fetchShelf, findOwnId, SignInNeeded } from './lib/goodreads.js';
import { findLibraries, checkBook, lookUpBook, fetchSeries, libbySearchUrl, settleLibrary, hasPrintCatalog, PRINT_PARTNERS, printSearchUrl, toddlerUrl, catalogOrdersUrl, HttpError } from './lib/libraries.js';
import { normalize, stripSeries } from './lib/match.js';
import { bothWays, combine, isFresh, PRINT_FRESH_MS, sortRows } from './lib/answers.js';
import { addDays, dayName, googleCalendarUrl, icsFile, isoDate, thisWeek, whatToDo } from './lib/calendar.js';
import { endingPauses, FAMILY, guessPerson, LIBBY_ACCESS, LIBBY_SHELF, newItems, resumeId, resumeReminder, skipKey } from './lib/libby.js';
import { furthestRead, listText, parseList } from './lib/lists.js';
import { atCatalogPace, BATCH, branchExists, CatalogRefused, checkPrint, PACE_MS } from './lib/print.js';
import { digitalFits, digitalOrders, groupOrders, orderCatalog, printOrders, printOrdersUrl, sortOrders } from './lib/onorder.js';
import { planFor, viewPlan } from './lib/pairs.js';
import { NOVELIST, STORES } from './lib/sites.js';
import { addMonths, changeYear, dueSteps, firstMonth, loadYear, makeYear, monthName as yearMonth, monthOf, swapItem, yearContext } from './lib/year.js';
import { favoriteAuthors, MAX_AUTHORS, monthName, nextMonth, perCopy, shortestLines } from './lib/soon.js';
import { BRANCHES } from './lib/branches.js';
import { BOOKS, FORMATS, LOOKUP, PRINT, dropOldAnswers, libraryId, loadState, lookupKey, newId, printKey } from './lib/store.js';

const PRINT_HOLD_DAYS = 14; // only a starting date: the print catalog gives no wait time
const LOAN_DAYS = 21;
const PARALLEL = 6;
const MAX_LIBRARIES = 5;
const MAX_SERIES = 60;
const $ = (id) => document.getElementById(id);

/** Builds an element. Text is always set as text, never as HTML. */
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.flat().filter((c) => c != null));
  return node;
}
const link = (href, textContent) => el('a', { href, target: '_blank', rel: 'noreferrer', textContent });
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const save = (values) => chrome.storage.local.set(values);
const state = {
  ...await loadState(), books: {}, answers: {}, filter: 'available', order: 'wait', find: '', run: 0, printRun: 0, printing: false, editing: null, openSeries: {},
};

function status(text, isError = false) {
  $('status').textContent = text;
  $('status').className = isError ? 'error' : '';
}

// Pages. The address keeps the page, so that Back, reload and links from the popup work.

const VIEWS = { books: 'My books', year: 'My year', toddler: 'Toddler', soon: 'Coming soon', orders: 'On order', dates: 'Holds and dates', settings: 'Settings' };
const viewNow = () => Object.keys(VIEWS).find((v) => location.hash === `#/${v}`) || 'books';

function showView() {
  const view = viewNow();
  for (const box of document.querySelectorAll('[data-view]')) box.hidden = box.dataset.view !== view;
  for (const a of document.querySelectorAll('#views a')) if (a.dataset.go === view) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  document.title = `${VIEWS[view]}, Shelf to Library`;
  scrollTo(0, 0);
  if (view === 'orders') openOrders();
}
addEventListener('hashchange', () => {
  if (!$('check').disabled && !state.printing) status('');
  showView();
});
function go(view) {
  if (viewNow() !== view) history.pushState(null, '', `#/${view}`);
  showView();
}

/** A small number beside a page's name: something there is new or due. */
function badge(view, n, meaning) {
  const a = document.querySelector(`#views [data-go="${view}"]`);
  a.replaceChildren(VIEWS[view], ...(n ? [' ', el('span', { className: 'count', textContent: n, title: `${n} ${meaning}`, ariaLabel: `${n} ${meaning}` })] : []));
}

// People

const everyone = () => state.active === 'all';
const person = (id = state.active) => state.profiles.find((p) => p.id === id);
const whose = (p) => p.name === 'Me' ? 'My' : `${p.name}’s`;
const activePeople = () => everyone() ? state.profiles : [person()];
const saveProfiles = () => save({ profiles: state.profiles.filter((p) => !p.guest) });

function activate(id) {
  state.active = id;
  state.run++; // an earlier check must not write into this view's status line
  state.editing = null;
  if (!person(id)?.guest) save({ active: id });
  status('');
  $('series-section').hidden = true;
  $('picks').replaceChildren();
  render();
}

function showPeople() {
  const tab = (id, label) => el('button', { textContent: label, ariaPressed: String(state.active === id && state.editing !== 'new'), onclick: () => activate(id) });
  $('people').replaceChildren(
    ...(state.profiles.length > 1 ? [tab('all', 'Everyone')] : []),
    ...(state.profiles.length > 1 ? state.profiles.map((p) => tab(p.id, p.name)) : []),
    el('button', { className: 'quiet', textContent: '+ Add person', onclick: () => editPerson('new') }));
  $('people').classList.toggle('one', state.profiles.length < 2);
  $('edit-person').hidden = everyone();
  $('edit-person').textContent = everyone() || person().name === 'Me' ? 'Edit my list' : `Edit ${person().name}`;
  $('check').textContent = everyone() ? 'Check everyone’s books' : 'Check books';
  $('next-series').hidden = everyone() || person().source !== 'goodreads' || !state.libraries.some((l) => l.system === 'overdrive');
  $('loan-person').replaceChildren(...state.profiles.filter((p) => !p.guest).map((p) => el('option', { value: p.id, textContent: p.name })));
  if (!everyone() && !person().guest) $('loan-person').value = state.active;
}

function showSource() {
  for (const box of document.querySelectorAll('[data-source]')) box.hidden = box.dataset.source !== $('source').value;
}
$('source').onchange = showSource;

function editPerson(id) {
  state.editing = id;
  const p = id === 'new' ? { name: '', source: 'list', user: '', shelf: 'to-read', formats: FORMATS } : person(id);
  $('name').value = p.name;
  $('source').value = p.source;
  $('user').value = p.user || '';
  $('shelf').value = p.shelf || 'to-read';
  $('list').value = p.source === 'list' ? listText(state.books[p.id] || []) : '';
  for (const box of document.querySelectorAll('.formats input')) box.checked = p.formats.includes(box.value);
  $('remove-person').hidden = id === 'new' || state.profiles.length < 2;
  $('remove-person').textContent = 'Remove this person';
  $('person').hidden = false;
  showSource();
  showPeople();
  $('name').focus();
}
$('edit-person').onclick = () => editPerson(state.active);
$('cancel-person').onclick = () => { state.editing = null; render(); };

$('remove-person').onclick = async () => {
  if ($('remove-person').textContent === 'Remove this person') {
    $('remove-person').textContent = 'Really remove? Their holds stay';
    return;
  }
  const gone = state.editing;
  state.profiles = state.profiles.filter((p) => p.id !== gone);
  state.active = state.profiles.length > 1 ? 'all' : state.profiles[0].id;
  const heir = state.profiles.find((p) => !p.guest);
  if (heir) setHolds(state.holds.map((h) => h.profile === gone ? { ...h, profile: heir.id } : h));
  await saveProfiles();
  await chrome.storage.local.remove(BOOKS + gone);
  delete state.books[gone];
  activate(state.active);
};

$('person-form').onsubmit = async (event) => {
  event.preventDefault();
  const formats = [...document.querySelectorAll('.formats input:checked')].map((i) => i.value);
  const user = $('user').value.trim();
  if (!formats.length) return status('Choose at least one format.', true);
  if ($('source').value === 'goodreads' && user && !parseGoodreadsUser(user)) return status('Paste a link to a Goodreads profile, such as goodreads.com/user/show/12345.', true);
  const values = { name: $('name').value.trim() || 'Someone', source: $('source').value, user, shelf: $('shelf').value.trim() || 'to-read', formats };
  let p = state.editing === 'new' ? null : person(state.editing);
  if (p) Object.assign(p, values);
  else state.profiles.push(p = { id: newId(), ...values });
  delete p.guest;
  if (p.source === 'list') {
    const books = parseList($('list').value);
    if (!books.length) return status('Add at least one book to the list.', true);
    await setBooks(p, books);
  }
  await saveProfiles();
  activate(p.id);
  checkPeople([p]);
};

async function setBooks(p, books) {
  state.books[p.id] = books;
  if (!p.guest) await save({ [BOOKS + p.id]: { at: Date.now(), books } });
}

// Checking ebooks, audiobooks and BiblioCommons print

$('check').onclick = () => checkPeople(activePeople());

async function checkPeople(people) {
  if (!state.libraries.length) {
    go('settings');
    return status('Add at least one library first.', true);
  }
  const run = ++state.run;
  $('check').disabled = true;
  try {
    for (const p of people) {
      if (p.source !== 'goodreads') continue;
      status(`Reading ${whose(p).replace('My', 'my')} “${p.shelf}” shelf…`);
      const user = parseGoodreadsUser(p.user) || await findOwnId();
      const books = new Map();
      for (const shelf of p.shelf.split(',').map((name) => name.trim()).filter(Boolean)) {
        for (const book of await fetchShelf(user, shelf)) books.set(book.id, book);
        if (run !== state.run) return;
      }
      await setBooks(p, [...books.values()]);
    }
    const books = [...new Map(people.flatMap((p) => state.books[p.id] || []).map((b) => [b.id, b])).values()];
    if (!books.length) { render(); return status('There are no books here.'); }
    await lookUp(books, run);
  } catch (error) {
    if (run !== state.run) return;
    if (error instanceof SignInNeeded) {
      status('Goodreads only shows shelves to signed-in readers. ', true);
      $('status').append(link('https://www.goodreads.com/user/sign_in', 'Sign in to Goodreads'), ', then check again.');
    } else {
      status(error instanceof TypeError ? 'Could not reach Goodreads. Check your connection and try again.' : error.message, true);
    }
  } finally {
    $('check').disabled = false;
  }
}

async function lookUp(books, run) {
  const jobs = state.libraries.flatMap((library) => books.map((book) => ({ book, key: lookupKey(library, book), library })));
  const todo = jobs.filter((job) => !isFresh(state.answers[job.key]));
  let done = jobs.length - todo.length;
  let failed = 0;
  let stopped = false;
  let drawn = Date.now();
  status(`Checked ${done} of ${jobs.length}…`);
  showBooks();
  const work = async () => {
    while (todo.length && !stopped && run === state.run) {
      const job = todo.shift();
      try {
        const answer = await lookUpBook(job.book, job.library);
        if (answer.partial) failed++;
        if (answer.refused) stopped = true;
        state.answers[job.key] = answer;
        save({ [job.key]: answer });
      } catch (error) {
        failed++;
        // The library asked us to slow down: stop instead of sending hundreds more requests.
        if (error instanceof HttpError && [403, 429].includes(error.status)) stopped = true;
      }
      done++;
      if (run !== state.run) return;
      status(`Checked ${done} of ${jobs.length}…`);
      // Drawing hundreds of books after every answer takes longer than asking the libraries.
      if (Date.now() - drawn > 700) { drawn = Date.now(); showBooks(); }
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, work));
  if (run !== state.run) return;
  showBooks();
  if (stopped) status('The library asked for a pause, so some books are not checked yet. Try again in a few minutes.', true);
  else if (failed) status(`Done, but ${plural(failed, 'lookup')} failed. Check again to retry.`, true);
  else status(`Checked ${plural(books.length, 'book')} at ${state.libraries.length === 1 ? state.libraries[0].name : `${state.libraries.length} libraries`}.`);
}

// Print books from a catalog that may only be read slowly

const printLibrary = () => state.libraries.find(hasPrintCatalog);
const printAnswer = (book) => printLibrary() && state.answers[printKey(printLibrary(), state.branch, book)];
const needsPrint = (row) => row.formats.has('print') && !row.elsewhere && !(Date.now() - printAnswer(row.book)?.at < PRINT_FRESH_MS);
const duration = (ms) => ms < 90000 ? `${Math.ceil(ms / 1000)} seconds` : ms < 90 * 60000 ? `${Math.ceil(ms / 60000)} minutes` : `${(ms / 3600000).toFixed(1)} hours`;

const clock = (time) => new Date(time).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

async function checkPrintFor(books) {
  const library = printLibrary();
  const { branch } = state;
  const run = ++state.printRun;
  const left = [...books];
  let failed = 0;
  state.printing = true;
  try {
    while (left.length && run === state.printRun) {
      const book = left[0];
      const say = () => status(`Checking print: ${plural(left.length, 'book')} left, about ${duration(left.length * PACE_MS)}. Keep this tab open.`);
      say();
      try {
        await atCatalogPace(async () => {
          if (run !== state.printRun) return;
          const answer = { at: Date.now(), ...await checkPrint(book, library, branch) };
          const key = printKey(library, branch, book);
          state.answers[key] = answer;
          await save({ [key]: answer });
        });
      } catch (error) {
        if (error instanceof CatalogRefused) return status(`The print catalog asked for a pause. The extension will not ask it again before ${clock(error.until)}. “Open library catalog” may still work.`, true);
        failed++;
      }
      left.shift();
      if (run === state.printRun) showBooks();
    }
    if (run === state.printRun) status(failed ? `Print check done, but ${plural(failed, 'book')} could not be read.` : 'Print check done.', failed > 0);
  } finally {
    if (run === state.printRun) { state.printing = false; showBooks(); }
  }
}

function showPrintActions(rows, any) {
  const library = printLibrary();
  const todo = library ? rows.filter(needsPrint).map((r) => r.book) : [];
  $('print-actions').replaceChildren(...!library || !(state.printing ? any : rows.length) ? [] : state.printing
    ? [el('button', { textContent: 'Stop print check', onclick: () => { state.printRun++; state.printing = false; status('Print check stopped. Finished books are saved.'); showBooks(); } })]
    : todo.length
      ? [el('button', { textContent: `Check print for ${todo.length > BATCH ? `the next ${BATCH} of ${todo.length} books` : plural(todo.length, 'book')} (about ${duration(Math.min(todo.length, BATCH) * PACE_MS)})`, onclick: () => checkPrintFor(todo.slice(0, BATCH)) }),
        el('small', { textContent: state.branch ? `On the shelf at ${state.branch}` : 'Choose your branch in Settings to check its shelf' })]
      : []);
}

// Books

/** With a format or a library chosen, a book counts as available only if it is available that way. */
function rowsFor(people, { format = '', library = '', formats: wanted } = {}) {
  const libraries = state.libraries.filter((l) => !library || libraryId(l) === library);
  const rows = new Map();
  for (const p of people) {
    for (const book of state.books[p.id] || []) {
      const row = rows.get(book.id) || { book, people: [], formats: new Set() };
      row.people.push(p);
      (wanted || p.formats).forEach((f) => row.formats.add(f));
      rows.set(book.id, row);
    }
  }
  return [...rows.values()].map((row) => {
    const formats = new Set([...row.formats].filter((f) => !format || f === format));
    return { ...row, formats, elsewhere: !libraries.some(hasPrintCatalog), ...combine(row.book, formats, { ...state, libraries }, state.answers) };
  });
}

const coversPrint = (l) => l.system !== 'overdrive' || hasPrintCatalog(l) || l.key in PRINT_PARTNERS;

const FILTERS = { available: 'Available now', both: 'Ebook + print', listen: 'Ebook + audiobook', waitlist: 'Waitlist', missing: 'Not found', unchecked: 'Not checked', all: 'All' };

/** Books to have as an ebook and in print at the same time, whatever formats a person's list asks for. */
const BOTH = ['ebook', 'print'];
const BOTH_GROUPS = { same: 'Ebook and print at the same library', apart: 'Ebook at one library, print at another', try: 'Print is there, the ebook may be free', maybe: 'Ebook free now, print still to check' };

function bothRows(people, library) {
  return rowsFor(people, { library, formats: BOTH }).flatMap((row) => {
    const slow = row.elsewhere ? null : printLibrary();
    const both = bothWays(row, slow, slow && needsPrint(row) ? 'ask' : row.onShelf ? 'yes' : 'no');
    return both ? [{ ...row, both, editions: row.editions.filter((e) => e.available).sort((a, b) => a.format.localeCompare(b.format)) }] : [];
  });
}

/** Books with an ebook and an audiobook at the libraries: free together now, or when that may be. */
const LISTEN = ['ebook', 'audiobook'];
const LISTEN_GROUPS = { same: 'Both free now at the same library', apart: 'Both free now, at two libraries', try: 'May both be free now: try in Libby', later: 'Together later, soonest first', unknown: 'Can’t predict yet' };

function listenRows(people, library) {
  return rowsFor(people, { library, formats: LISTEN }).flatMap((row) => {
    const pair = stlUi.together(row.editions);
    if (!pair) return [];
    const both = pair.unknown ? 'unknown' : pair.try ? 'try' : !pair.now ? 'later' : pair.one ? 'same' : 'apart';
    return [{ ...row, both, pair, editions: pair.unknown ? row.editions : pair.try ? [pair.try.ebook.e, pair.try.audiobook.e] : [pair.ebook.e, pair.audiobook.e] }];
  });
}

function showListen(rows, all) {
  const groups = Object.keys(LISTEN_GROUPS).map((id) => [id, rows.filter((r) => r.both === id)]);
  const later = groups.find(([id]) => id === 'later')[1];
  if (state.order === 'wait') later.sort((a, b) => a.pair.day - b.pair.day);
  $('books').replaceChildren(
    ...(later.length ? [el('p', { className: 'lead', textContent: 'Dates are estimates from Libby’s wait times when you last checked. Lines move, so check again before you plan around one. Holds you already have are not counted.' })] : []),
    ...groups.filter(([, group]) => group.length).flatMap(([id, group]) => [
      el('li', { className: 'month' }, el('h3', { textContent: LISTEN_GROUPS[id] }), el('small', { textContent: plural(group.length, 'book') })),
      ...group.map((row) => bookRow(row))]),
    ...(rows.length ? [] : [el('p', { textContent: state.find ? 'No book here matches that.' : 'No book has both an ebook and an audiobook here yet.' })]),
    el('p', {}, el('small', { textContent: `${plural(all, 'other book')} ${all === 1 ? 'is' : 'are'} not listed: not checked, or your libraries lack the ebook or the audiobook.`, hidden: !all })));
}

function togetherLine(row) {
  const pair = LISTEN.every((f) => row.formats.has(f)) && (row.pair || stlUi.together(row.editions));
  const text = pair && (row.pair ? ['try', 'later', 'unknown'].includes(row.both) : !pair.now && !pair.unknown) && stlUi.togetherText(pair);
  const plan = planFor(pairs, row.editions.map((e) => e.url));
  if (plan && !plan.done) return stlUi.planBox(viewPlan(plan, libby.on ? libby.found : null));
  return text ? el('div', { className: 'together' }, el('b', { textContent: text.when }), el('small', { textContent: text.how }), stlUi.planButton(row.book, pair)) : null;
}

function showBoth(rows, library) {
  const groups = Object.keys(BOTH_GROUPS).map((id) => [id, rows.filter((r) => r.both === id)]);
  if (state.order === 'wait') for (const [, group] of groups) group.sort((a, b) => b.onShelf - a.onShelf); // print in the own catalog is closer
  const blind = state.libraries.filter((l) => (!library || libraryId(l) === library) && !coversPrint(l)).map((l) => l.name);
  $('books').replaceChildren(
    ...groups.filter(([, group]) => group.length).flatMap(([id, group]) => [
      el('li', { className: 'month' }, el('h3', { textContent: BOTH_GROUPS[id] }), el('small', { textContent: plural(group.length, 'book') })),
      ...group.map((row) => bookRow(row))]),
    ...(rows.length ? [] : [el('p', { textContent: state.find ? 'No book here matches that.' : 'No book is free as an ebook and in print right now.' })]),
    ...(blind.length ? [el('p', {}, el('small', { textContent: `Print at ${blind.join(' and ')} can’t be checked here, so a print copy there does not show.` }))] : []));
}

function showBooks() {
  showQuick();
  const choice = { format: $('only-format').value, library: $('only-library').value };
  const rows = rowsFor(activePeople(), choice);
  const both = bothRows(activePeople(), choice.library);
  const listen = listenRows(activePeople(), choice.library);
  const pairs = { both, listen }[state.filter];
  $('only-format').hidden = Boolean(pairs);
  $('books-section').hidden = !rows.length;
  const count = (f) => f === 'listen' ? listen.filter((r) => r.pair.now).length : f === 'both' ? both.filter((r) => ['same', 'apart'].includes(r.both)).length : f === 'all' ? rows.length : rows.filter((r) => r.kind === f).length;
  $('books-title').textContent = everyone() ? 'Everyone’s books' : `${whose(person())} books`;
  $('filters').replaceChildren(...Object.entries(FILTERS)
    .filter(([f]) => f !== 'unchecked' || count(f) || state.filter === f)
    .map(([f, label]) => el('button', {
      textContent: `${label} (${count(f)})`, ariaPressed: String(state.filter === f),
      onclick: () => { state.filter = f; showBooks(); },
    })));
  const words = normalize(state.find);
  const visible = sortRows((pairs || rows).filter((r) => (pairs || state.filter === 'all' || r.kind === state.filter)
    && (!words || normalize(`x ${r.book.title} ${r.book.author}`).includes(words))), state.order);
  showPrintActions(state.filter === 'both' ? [...visible].sort((a, b) => (b.both === 'maybe') - (a.both === 'maybe')) : visible, rows.length);
  if (state.filter === 'both') return showBoth(visible, choice.library);
  if (state.filter === 'listen') return showListen(visible, rows.length - listen.length);
  $('books').replaceChildren(...visible.map((row) => bookRow(row)));
  const chosen = state.libraries.find((l) => libraryId(l) === choice.library);
  if (choice.format === 'print' && chosen && !coversPrint(chosen)) {
    $('books').replaceChildren(el('p', { textContent: `Print books at ${chosen.name} can’t be checked here, only its ebooks and audiobooks.` }));
  } else if (rows.length && !visible.length) $('books').append(el('p', { textContent: words ? 'No book here matches that.' : 'No books here yet.' }));
}

$('only-format').onchange = $('only-library').onchange = () => showBooks();
$('sort').onchange = () => { state.order = $('sort').value; showBooks(); };
$('find').oninput = () => { state.find = $('find').value; showBooks(); };

/** The one thing to do in a line, drawn as a button. */
const action = (href, text) => Object.assign(link(href, text), { className: 'act' });

function noteFor(e) {
  const length = e.minutes ? `${e.minutes >= 60 ? `${Math.floor(e.minutes / 60)} h ` : ''}${e.minutes % 60} min` : '';
  return [e.as && `found as “${e.as}”`, !e.available && stlUi.waitText(e), !e.available && e.waitIsGuess && 'rough guess', stlUi.stock(e), length, e.maybe && stlUi.MAYBE].filter(Boolean).join(', ');
}

function editionLine(book, e, owner) {
  return el('div', { className: 'edition' },
    el('span', { className: `pill ${e.available && !e.maybe ? 'yes' : 'wait'}`, textContent: `${e.format}: ${e.maybe ? 'maybe free' : e.available ? 'available' : 'waitlist'}` }),
    el('span', {}, e.library.name, noteFor(e) ? el('small', { textContent: noteFor(e) }) : null),
    el('span', { className: 'do' }, e.available ? null : dateButton(book, e, owner, 'estimate'),
      action(e.url, (e.format === 'print' ? 'Open library catalog' : e.maybe ? 'Try' : e.available ? 'Borrow' : 'Place hold') + (e.library.system === 'overdrive' && e.format !== 'print' ? ' in Libby' : ''))));
}

function printLine(row) {
  const library = printLibrary();
  if (!library || !row.formats.has('print') || row.elsewhere) return null;
  const { book, print, onShelf } = row;
  const url = printSearchUrl(book, library, onShelf ? state.branch : '');
  const place = state.branch || library.name;
  const everywhere = print?.found ? [print.copies && `${print.copies === 1 ? '1 copy' : `${print.copies} copies`} in ${library.name}`, print.holds && plural(print.holds, 'hold')].filter(Boolean).join(', ') : '';
  const [label, look, note] = !print ? ['print', '', 'not checked yet']
    : row.both === 'maybe' ? ['print', '', `${print.found ? onShelf ? 'on the shelf' : 'checked out' : 'not on the shelf'} on ${new Date(print.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}, check again`]
    : onShelf ? ['print: on the shelf', 'yes', everywhere]
      : print.found ? ['print: checked out', 'wait', everywhere]
        : ['print', '', state.branch ? 'not on the shelf there; other branches may have it' : 'not found'];
  const edition = { format: 'print', library, url, waitDays: PRINT_HOLD_DAYS };
  return el('div', { className: 'edition' },
    el('span', { className: `pill ${look}`, textContent: label }),
    el('span', {}, place, note ? el('small', { textContent: note }) : null),
    el('span', { className: 'do' }, dateButton(book, edition, row.people[0], onShelf ? 'due' : 'estimate'),
      print ? null : el('button', { className: 'quiet', textContent: 'Check print', disabled: state.printing, ariaLabel: `Check print for ${book.title}`, onclick: () => checkPrintFor([book]) }),
      action(url, 'Open library catalog')));
}

const libbySearches = (book) => state.libraries.filter((l) => l.system === 'overdrive').map((l) => ({ name: l.name, url: libbySearchUrl(l.key, book) }));

function bookRow(row) {
  const { book, people, editions, kind } = row;
  const cover = book.cover.startsWith('https://') ? el('img', { src: book.cover, alt: '', loading: 'lazy' }) : el('div', { className: 'blank' });
  const page = /^\d+$/.test(book.id)
    ? `https://www.goodreads.com/book/show/${book.id}`
    : `https://www.goodreads.com/search?${new URLSearchParams({ q: `${book.title} ${book.author}`.trim() })}`;
  const print = printLine(row);
  const inSeries = editions.find((e) => e.series);
  const note = { missing: print ? 'No ebook or audiobook found' : 'Not found in the chosen formats', unchecked: 'Not checked yet' }[kind];
  return el('li', {}, cover, el('div', {},
    link(page, book.title),
    everyone() ? people.map((p) => el('span', { className: 'who', textContent: p.name })) : null,
    el('small', { textContent: book.author }),
    togetherLine(row), editions.map((e) => editionLine(book, e, people[0])), print,
    note ? el('small', { textContent: note }) : null,
    el('div', { className: 'foot' }, kind === 'missing' ? stlUi.askToBuy(book, libbySearches(book)) : null, inSeries ? seriesBox(book, inSeries) : null, stlUi.hoopla(book))));
}

// Quick check: any title, typed here or highlighted on another website

let quick = null;

async function quickCheck(text) {
  const [book] = parseList(text);
  if (!book) return;
  $('quick').value = text;
  if (!state.libraries.length) { go('settings'); return status('Add your library first. Then check this book again.', true); }
  quick = null;
  $('quick-result').replaceChildren(el('li', {}, el('div', { className: 'blank' }), el('p', { textContent: 'Checking…' })));
  let failed = 0;
  await Promise.all(state.libraries.map(async (library) => {
    try {
      const answer = await lookUpBook(book, library);
      state.answers[lookupKey(library, book)] = answer;
      await save({ [lookupKey(library, book)]: answer });
    } catch { failed++; }
  }));
  quick = book;
  showBooks();
  if (failed) status(`${plural(failed, 'library', 'libraries')} did not answer. Try again in a minute.`, true);
}

function showQuick() {
  if (!quick) return;
  const book = quick;
  const item = bookRow({ book, people: [state.profiles[0]], formats: new Set(FORMATS), ...combine(book, FORMATS, state, state.answers) });
  item.lastChild.append(el('div', { className: 'actions' },
    state.profiles.filter((p) => p.source === 'list').map((p) => {
      const there = (state.books[p.id] || []).some((b) => b.id === book.id);
      return el('button', {
        textContent: there ? `On ${p.name}’s list` : `Add to ${p.name}’s list`, disabled: there,
        onclick: async () => {
          await setBooks(p, [...(state.books[p.id] || []), book]);
          showBooks();
          status(`Added “${book.title}” to ${p.name}’s list.`);
        },
      });
    }),
    el('button', { textContent: 'Clear', onclick: () => { quick = null; $('quick-result').replaceChildren(); $('quick').value = ''; } })));
  $('quick-result').replaceChildren(item);
}
$('quick-form').onsubmit = (event) => { event.preventDefault(); quickCheck($('quick').value.trim()); };

// Series

function volumeLines(volumes, library, owner) {
  return volumes.map((v) => el('div', { className: v.here ? 'here' : '' }, `${v.order}. ${v.title}`,
    v.editions.map((e) => editionLine({ id: `series-${v.order}-${v.title}`, title: v.title, author: v.author }, { ...e, library }, owner))));
}

function seriesBox(book, edition) {
  const open = state.openSeries[book.id];
  const label = `${edition.series.name}${edition.series.order ? `, book ${edition.series.order}` : ''}`;
  return el('div', { className: open ? 'wide' : '' },
    el('div', { className: 'name' }, el('small', { textContent: label }),
      el('button', {
        textContent: open ? 'Hide series' : 'Show series', ariaExpanded: String(Boolean(open)),
        onclick: async () => {
          if (open) { delete state.openSeries[book.id]; return showBooks(); }
          try {
            state.openSeries[book.id] = await fetchSeries(edition.series, edition.library, edition.language);
          } catch {
            return status('The library did not answer. Try again in a minute.', true);
          }
          showBooks();
        },
      })),
    open ? el('div', { className: 'volumes' }, open.length
      ? volumeLines(open.map((v) => ({ ...v, here: v.order === edition.series.order })), edition.library, state.profiles[0])
      : el('small', { textContent: 'The library lists no numbered books for this series.' })) : null);
}

$('next-series').onclick = async () => {
  const p = person();
  const library = state.libraries.find((l) => l.system === 'overdrive');
  $('next-series').disabled = true;
  try {
    status(`Reading ${whose(p).replace('My', 'my')} “read” shelf…`);
    const read = await fetchShelf(parseGoodreadsUser(p.user) || await findOwnId(), 'read');
    const started = furthestRead(read);
    const todo = started.slice(0, MAX_SERIES);
    const total = todo.length;
    const found = [];
    let failed = 0;
    await Promise.all(Array.from({ length: PARALLEL }, async () => {
      while (todo.length) {
        const { name, order, book } = todo.shift();
        try {
          const edition = (await checkBook(book, library)).find((e) => e.series);
          const next = edition && (await fetchSeries(edition.series, library, edition.language))
            .find((v) => v.order > order && v.order < order + 2);
          const editions = next?.editions.filter((e) => p.formats.includes(e.format));
          if (editions?.length) found.push({ name, order, next: { ...next, editions } });
        } catch {
          failed++;
        }
        status(`Checking series: ${todo.length} of ${total} left…`);
      }
    }));
    found.sort((a, b) => a.next.editions[0].waitDays - b.next.editions[0].waitDays);
    $('series').replaceChildren(...found.map((f) => el('li', {}, el('div', { className: 'blank' }), el('div', {},
      el('strong', { textContent: f.next.title }), el('small', { textContent: `${f.name}, book ${f.next.order}. You have read book ${f.order}.` }),
      f.next.editions.map((e) => editionLine({ id: `series-${f.next.order}-${f.next.title}`, title: f.next.title, author: f.next.author }, { ...e, library }, p))))));
    $('series-section').hidden = false;
    status([
      found.length ? `Found the next book for ${found.length} of ${total} series.` : `Checked ${total} series and found no next book at ${library.name}.`,
      started.length > MAX_SERIES && `Only the first ${MAX_SERIES} of ${started.length} series were checked.`,
      failed && `${plural(failed, 'lookup')} failed.`,
    ].filter(Boolean).join(' '), failed > 0);
  } catch (error) {
    status(error instanceof SignInNeeded ? 'Sign in to Goodreads in this browser first.' : error.message, true);
  } finally {
    $('next-series').disabled = false;
  }
};
$('close-series').onclick = () => { $('series-section').hidden = true; };

// What can we get today?

$('open-picker').onclick = () => {
  $('picker').hidden = !$('picker').hidden;
  $('open-picker').ariaExpanded = String(!$('picker').hidden);
};

function pickFrom(rows, { age, format, hours }) {
  const fits = (e) => (!format || e.format === format)
    && (!hours || (e.format === 'audiobook' && e.minutes && e.minutes <= hours * 60));
  const candidates = rows.flatMap((row) => {
    const audience = state.libraries.flatMap((l) => state.answers[lookupKey(l, row.book)]?.editions || [])[0]?.audience;
    if (age && audience !== age) return [];
    const editions = row.editions.filter(fits);
    const print = row.onShelf && !hours && (!format || format === 'print');
    if (!editions.length && !print) return [];
    return [{ row: { ...row, editions, formats: new Set(print ? ['print'] : []) }, now: print || editions.some((e) => e.available && !e.maybe), wait: print ? 0 : editions[0].waitDays }];
  });
  const now = candidates.filter((c) => c.now).map((c) => ({ c, at: Math.random() })).sort((a, b) => a.at - b.at).map(({ c }) => c);
  const later = candidates.filter((c) => !c.now).sort((a, b) => a.wait - b.wait);
  return { now: now.slice(0, 5), later: later.slice(0, Math.max(0, 5 - now.length)) };
}

$('pick').onclick = () => {
  const { now, later } = pickFrom(rowsFor(activePeople(), { library: $('pick-library').value }), { age: $('pick-age').value, format: $('pick-format').value, hours: Number($('pick-hours').value) });
  $('picks').replaceChildren(
    ...now.map((c) => bookRow(c.row)),
    ...(later.length ? [el('p', { textContent: now.length ? 'Shortest waits after that:' : 'Nothing fits today. Shortest waits:' }), ...later.map((c) => bookRow(c.row))] : []),
    ...(!now.length && !later.length ? [el('p', { textContent: 'Nothing fits. Check your books first, or loosen the choices.' })] : []));
};

// Holds and due dates

const holdId = (book, e) => [book.id, e.library.key, e.format].join('-');

function setHolds(holds) {
  state.holds = holds;
  save({ holds });
  showHolds();
}

function dateButton(book, e, owner, kind) {
  const id = holdId(book, e);
  const tracked = state.holds.some((h) => h.id === id || (h.titleId && e.url.endsWith(`/page-1/${h.titleId}`)));
  return el('button', {
    className: 'quiet',
    textContent: tracked ? 'In my dates' : kind === 'due' ? 'Add due date' : 'Add hold date', disabled: tracked,
    ariaLabel: `${kind === 'due' ? 'Add due date' : 'Add hold date'} for ${book.title} (${e.format})`,
    onclick: () => {
      setHolds([...state.holds, {
        id, title: stripSeries(book.title), author: book.author, format: e.format, library: e.library.name, url: e.url, kind,
        profile: (owner?.guest ? null : owner?.id) || state.profiles[0].id,
        date: addDays(isoDate(new Date()), kind === 'due' ? LOAN_DAYS : Math.max(1, e.waitDays)),
      }]);
      showBooks();
      status(`Added “${stripSeries(book.title)}”. Set the date your library shows, then add it to your calendar.`);
    },
  });
}

const forCalendar = (hold) => ({ ...hold, person: state.profiles.length > 1 ? person(hold.profile)?.name : '' });

function showHolds() {
  const holds = [...state.holds].sort((a, b) => a.date.localeCompare(b.date));
  $('ics').hidden = !holds.length && !viewPairs().some((v) => v.calendar);
  countDates();
  const today = isoDate(new Date());
  $('holds').replaceChildren(...holds.map((hold) => {
    const update = (change) => setHolds(state.holds.map((h) => h.id === hold.id ? { ...h, ...change } : h));
    const kind = el('select', { ariaLabel: `What the date means for ${hold.title}`, onchange: () => update({ kind: kind.value }) },
      [['estimate', 'May be ready'], ['pickup', 'Pick up or borrow by'], ['due', 'Due back']].map(([value, textContent]) => el('option', { value, textContent })));
    kind.value = hold.kind;
    kind.hidden = hold.kind === 'resume';
    const date = el('input', {
      type: 'date', value: hold.date, ariaLabel: `Date for ${hold.title}`,
      onchange: () => date.value ? update({ date: date.value }) : showHolds(),
    });
    const late = hold.kind !== 'estimate' && hold.date < today ? (hold.libby ? 'ended' : 'overdue') : '';
    const moved = hold.was ? `was ${dayName(hold.was, '')}, changed in Libby: add it to your calendar again` : '';
    return el('li', {},
      el('div', {}, hold.url ? link(hold.url, hold.title) : el('span', { textContent: hold.title }),
        state.profiles.length > 1 ? el('span', { className: 'who', textContent: person(hold.profile)?.name || 'Family' }) : null,
        el('small', { className: late === 'overdue' ? 'error' : '', textContent: [hold.format, hold.library, hold.kind === 'resume' && `reminder to restart this hold${hold.ends ? `, which ends ${longDate(hold.ends)}` : ''}`, late, moved].filter(Boolean).join(', ') })),
      el('div', { className: 'controls' }, kind, date,
        googleLink(hold),
        el('button', {
          textContent: 'Remove', ariaLabel: `Remove ${hold.title} from my dates`,
          onclick: () => { if (hold.libby) skip([hold]); setHolds(state.holds.filter((h) => h.id !== hold.id)); showBooks(); showLibby(); },
        })));
  }));
  if (!holds.length) $('holds').append(el('p', { textContent: 'No dates yet. Add one from a book in My books, or type one in below.' }));
}

$('loan-form').onsubmit = (event) => {
  event.preventDefault();
  setHolds([...state.holds, {
    id: `typed-${newId()}`, title: $('loan-title').value.trim(), author: '', format: '', library: state.branch, url: '',
    kind: $('loan-kind').value, date: $('loan-date').value, profile: $('loan-person').value,
  }]);
  $('loan-title').value = '';
};

/** Once a changed date is on its way to the calendar, the reminder about it goes. */
const sent = (holds) => { if (holds.some((h) => h.was)) setHolds(state.holds.map((h) => holds.some((x) => x.id === h.id) ? { ...h, was: undefined } : h)); };
const googleLink = (hold) => Object.assign(link(googleCalendarUrl(forCalendar(hold)), 'Add to Google Calendar'), { onclick: () => setTimeout(() => sent([hold])) });

function download(holds) {
  const url = URL.createObjectURL(new Blob([icsFile(holds.map(forCalendar))], { type: 'text/calendar' }));
  el('a', { href: url, download: 'library-dates.ics' }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  sent(holds);
}
$('ics').onclick = () => download([...state.holds, ...viewPairs().flatMap((v) => v.calendar ? [v.calendar.entry] : [])]);

// Plans for an ebook and an audiobook together

let pairs = [];
const viewPairs = () => pairs.map((p) => viewPlan(p, libby.on ? libby.found : null)).sort((a, b) => b.due - a.due || (a.date || '9').localeCompare(b.date || '9'));
async function loadPairs() { ({ pairs = [] } = await chrome.storage.local.get('pairs')); }

const countDates = () => badge('dates', thisWeek(state.holds).length + viewPairs().filter((v) => v.due).length, 'due this week');

function showPairs() {
  const views = viewPairs();
  countDates();
  $('pairs').hidden = !views.length;
  $('pairs-note').textContent = libby.on ? 'Dates follow your real place in line each time you open Libby in this browser. Pausing and restarting happen in Libby, by you.'
    : 'Dates are estimates from the day you made the plan. Turn on Libby dates below and they follow your real place in line.';
  $('pair-list').replaceChildren(...views.map((v) => el('li', {}, el('div', {}, el('strong', { textContent: v.title }), el('small', { textContent: v.author }), stlUi.planBox(v)),
    el('button', { className: 'quiet', textContent: ['done', 'gone'].includes(v.kind) ? 'Remove' : 'Stop this plan', ariaLabel: `Remove the plan for ${v.title}`, onclick: () => chrome.runtime.sendMessage({ type: 'pair-stop', id: v.id }) }))));
}

// My year: a reading plan, and the day each hold has to be placed

const YEAR_AGE = 2 * 86400e3; // waits older than this are asked again before planning
let year = null; // { year, views, context }
let yearSays = '';

async function loadMyYear() { year = await loadYear(); }
const yearPeople = () => state.profiles.filter((p) => !p.guest);
const yearDue = () => dueSteps(year?.views || []);

/** The shelf in its own order, each book with what the libraries have. Books they lack stay in, since a new one may still come out. */
async function yearBooks(p) {
  const { libby: found, pairs: plans } = await yearContext([]);
  const books = (state.books[p.id] || []).map((book) => ({ ...book, editions: combine(book, ['ebook', 'audiobook'], state, state.answers).editions }));
  return { books, libby: found, pairs: plans };
}

async function planYear() {
  const p = person($('year-person').value) || yearPeople()[0];
  const [perMonth, format] = [Number($('year-count').value), $('year-format').value];
  $('year-make').disabled = true;
  try {
    const old = (book) => state.libraries.some((l) => !(Date.now() - state.answers[lookupKey(l, book)]?.at < YEAR_AGE));
    const shelf = state.books[p.id];
    if (!shelf || shelf.some(old)) {
      yearSays = 'Checking your shelf at your libraries first. This can take a few minutes.';
      showYear();
      await checkPeople([p]);
    }
    const { books, libby: found, pairs: plans } = await yearBooks(p);
    if (!books.length && !found?.items.length) { yearSays = 'There are no books to plan yet.'; return; }
    const today = isoDate(new Date());
    await changeYear((before) => {
      const same = before?.person === p.id ? before : null;
      const now = monthOf(today);
      const past = (same?.items || []).filter((i) => i.month < now);
      const start = same?.items.some((i) => i.month === now) ? now : firstMonth(today);
      const held = (i) => found?.items.some((x) => x.titleId === i.titleId && x.kind !== 'paused');
      const keep = (same?.items || []).filter((i) => i.month >= now && (i.finished || i.placed || i.borrowed || i.restarted || i.pinned || held(i)));
      const skipped = same?.skipped || [];
      const items = makeYear({ books, libby: found, pairs: plans, perMonth, format, skipped: [...skipped, ...past.map((i) => i.id)], keep, today, start });
      return { person: p.id, perMonth, format, skipped, made: today, items: [...past, ...items] };
    });
    await loadMyYear();
    const unknown = books.filter((b) => !state.libraries.every((l) => state.answers[lookupKey(l, b)])).length;
    yearSays = unknown ? `${plural(unknown, 'book')} on this shelf could not be checked yet. Press “Plan again” later to count them too.` : '';
  } finally {
    $('year-make').disabled = false;
    showYear();
    showHelpers();
  }
}
$('year-form').onsubmit = (event) => { event.preventDefault(); planYear(); };
$('year-count').append(...Array.from({ length: 10 }, (_, i) => el('option', { value: i + 1, textContent: i + 1 })));

async function editYear(change) {
  await changeYear(change);
  await loadMyYear();
  showYear();
}

async function swapYear(item) {
  const p = person(year.year.person) || yearPeople()[0];
  const { books } = await yearBooks(p);
  let gone = false;
  await changeYear((y) => {
    const after = swapItem(y.items, item.id, { books, skipped: y.skipped, format: y.format, today: isoDate(new Date()) });
    gone = after.items.length < y.items.length;
    return { ...y, ...after };
  });
  yearSays = gone ? `No other book on this shelf can come in ${yearMonth(item.month)}, so “${item.title}” was only taken out.` : '';
  await loadMyYear();
  showYear();
}

function yearRow({ item, view }, months) {
  const cover = item.cover.startsWith('https://') ? el('img', { src: item.cover, alt: '', loading: 'lazy' }) : el('div', { className: 'blank' });
  const move = el('select', { ariaLabel: `Month for ${item.title}`, onchange: () => editYear((y) => {
    const rest = y.items.filter((i) => i.id !== item.id);
    return { ...y, items: [...rest, { ...item, month: move.value, pinned: true, late: false, told: undefined }] };
  }) }, months.map((m) => el('option', { value: m, textContent: yearMonth(m) })));
  move.value = item.month;
  return el('li', {}, cover, el('div', {},
    link(`https://www.goodreads.com/search?${new URLSearchParams({ q: `${item.title} ${item.author}`.trim() })}`, item.title),
    el('small', { textContent: [item.author, view.format, item.late && !item.finished && 'moved here from an earlier month'].filter(Boolean).join(', ') }),
    stlUi.planBox(view, async () => { await loadMyYear(); showYear(); }),
    item.finished ? null : el('div', { className: 'foot year-foot' }, move,
      el('button', { type: 'button', textContent: 'Another book', ariaLabel: `Another book instead of ${item.title}`, onclick: () => swapYear(item) }),
      el('button', { type: 'button', textContent: 'Take out', ariaLabel: `Take ${item.title} out of the year`, onclick: () => editYear((y) => ({ ...y, skipped: [...y.skipped, item.id], items: y.items.filter((i) => i.id !== item.id) })) }))));
}

function showYear() {
  const plan = year?.year;
  const people = yearPeople();
  const chosen = $('year-person').value || plan?.person || person()?.id;
  $('year-person').replaceChildren(...people.map((p) => el('option', { value: p.id, textContent: p.name })));
  $('year-person').value = people.some((p) => p.id === chosen) ? chosen : people[0]?.id;
  $('year-who').hidden = people.length < 2;
  if (!$('year-form').dataset.set) {
    $('year-form').dataset.set = '1';
    $('year-count').value = plan?.perMonth || 4;
    $('year-format').value = plan?.format || '';
  }
  $('year-make').textContent = plan ? 'Plan again' : 'Plan my year';
  $('year-note').textContent = [yearSays, plan ? '“Plan again” keeps books you have placed, borrowed or moved.' : 'Your own Libby holds come first, then your shelf from the top.',
    !libby.on && 'Turn on Libby dates under Holds and dates, and your holds are counted too.'].filter(Boolean).join(' ');

  const due = yearDue();
  const now = [...due, ...(year?.views || []).map(({ view }) => view).filter((v) => v.due && v.of !== 'year')]; // a plan for both formats counts on Holds and dates
  badge('year', due.length, 'to do now');
  $('year-ics').hidden = !year?.views.some(({ view }) => view.of === 'year' && view.calendar);
  $('year-now').hidden = !plan?.items.length;
  const ahead = (year?.views || []).map(({ view }) => view).filter((v) => !v.due && v.date).sort((a, b) => a.date.localeCompare(b.date))[0];
  $('year-now').replaceChildren(el('h3', { textContent: now.length ? `Now: ${plural(now.length, 'thing')} to do` : 'Nothing to do now' }),
    ...now.map((v) => el('div', { className: 'next' }, el('strong', { textContent: v.title }), stlUi.planBox(v, async () => { await loadMyYear(); showYear(); }))),
    ...(!now.length && ahead ? [el('p', { textContent: `Next on ${dayName(ahead.date)}: ${ahead.title}. I’ll remind you.` })] : []));

  const strip = $('year-strip');
  strip.hidden = !due.length;
  if (due.length) strip.replaceChildren(el('div', {}, el('strong', { textContent: due.length === 1 ? due[0].title : `${due.length} things to do for your reading year` }), el('small', { textContent: due.length === 1 ? due[0].text : due.slice(0, 3).map((v) => v.title).join(', ') })), Object.assign(link('#/year', 'Open My year'), { className: 'act', target: '' }));

  const months = [...new Set((year?.views || []).map(({ item }) => item.month))].sort();
  const choices = months.length ? Array.from({ length: 12 }, (_, n) => addMonths(monthOf(isoDate(new Date())), n)) : [];
  if (months.length && !choices.includes(months.at(-1))) choices.push(months.at(-1));
  $('year-books').replaceChildren(...months.flatMap((m) => {
    const rows = year.views.filter(({ item }) => item.month === m);
    const read = rows.filter(({ item }) => item.finished).length;
    return [el('li', { className: 'month' }, el('h3', { textContent: yearMonth(m) }), el('small', { textContent: `${plural(rows.length, 'book')}${read ? `, ${read} finished` : ''}` })), ...rows.map((r) => yearRow(r, choices))];
  }));
}
$('year-ics').onclick = () => download(year.views.flatMap(({ view }) => view.of === 'year' && view.calendar ? [view.calendar.entry] : []));

// Dates from Libby

const libby = { on: false, found: null, skipped: [], cards: {}, saved: null };

async function loadLibby() {
  const saved = await chrome.storage.local.get({ libby: null, libbySkipped: [], cardPeople: {} });
  Object.assign(libby, { found: saved.libby, skipped: saved.libbySkipped, cards: saved.cardPeople, on: await chrome.permissions.contains(LIBBY_ACCESS) });
}

function skip(items) {
  libby.skipped = [...new Set([...libby.skipped, ...items.map(skipKey)])];
  save({ libbySkipped: libby.skipped });
}

const openLibby = () => chrome.tabs.create({ url: LIBBY_SHELF });

async function turnOnLibby() {
  // Chrome shows its question only right after a click, so nothing may come before this line.
  if (!(await chrome.permissions.request(LIBBY_ACCESS))) return status('Libby was not turned on. You can still type dates in below.');
  await chrome.runtime.sendMessage({ type: 'watch-pages' });
  await loadLibby();
  showLibby();
  showHelpers();
  openLibby();
}

async function turnOffLibby() {
  await chrome.permissions.remove(LIBBY_ACCESS);
  await chrome.scripting.unregisterContentScripts({ ids: ['libby'] }).catch(() => { /* Chrome removed it already */ });
  await chrome.storage.local.remove(['libby', 'libbySkipped', 'cardPeople']);
  await loadLibby();
  showLibby();
  showHelpers();
  status('Libby is no longer read. Your saved dates stay.');
}

const ordinal = (n) => `${n}${{ one: 'st', two: 'nd', few: 'rd', other: 'th' }[new Intl.PluralRules('en', { type: 'ordinal' }).select(n)]}`;

/** Holds that wait in Libby until the reader restarts them, with the day Libby gives them up. */
function showPauses() {
  const today = isoDate(new Date());
  const paused = (libby.on && libby.found?.items || []).filter((i) => i.kind === 'paused' && i.date >= today).sort((a, b) => a.date.localeCompare(b.date));
  $('pauses').hidden = !paused.length;
  if (!paused.length) return;
  const ending = endingPauses(paused, today).length;
  $('pauses-note').textContent = `A paused hold keeps moving up the line, but the book only comes after you press Unsuspend in Libby. Libby drops the hold after a year of pause.${ending ? ` ${plural(ending, 'hold ends', 'holds end')} within two weeks.` : ''}`;
  $('paused-holds').replaceChildren(...paused.map((item) => {
    const saved = state.holds.find((h) => h.id === resumeId(item));
    const early = addDays(item.date, -14);
    const date = el('input', { type: 'date', min: today, max: item.date, value: saved?.date || (early > today ? early : today), ariaLabel: `When to restart ${item.title}` });
    const remind = () => {
      if (!date.value) return;
      const profile = saved?.profile || guessPerson(item, realPeople(), state.books, libby.cards) || realPeople()[0].id;
      setHolds([...state.holds.filter((h) => h.id !== resumeId(item)), { ...resumeReminder(item, date.value), profile }]);
      showPauses();
    };
    if (saved) date.onchange = remind;
    const line = [item.position && `${ordinal(item.position)} in line`, item.waitDays != null && `about ${plural(Math.max(1, item.waitDays), 'day')} once restarted`].filter(Boolean).join(', ');
    return el('li', {},
      el('div', {}, link(`${LIBBY_SHELF}/holds`, item.title),
        el('small', { className: item.date <= addDays(today, 14) ? 'error' : '', textContent: `ends ${longDate(item.date)}` }),
        el('small', { textContent: [line, item.format, item.library].filter(Boolean).join(', ') })),
      el('div', { className: 'controls' }, date, saved ? googleLink(saved) : el('button', { textContent: 'Remind me', ariaLabel: `Remind me to restart ${item.title}`, onclick: remind }),
        saved ? el('button', { textContent: 'No reminder', onclick: () => { setHolds(state.holds.filter((h) => h.id !== saved.id)); showPauses(); } }) : null));
  }));
}

const realPeople = () => state.profiles.filter((p) => !p.guest);

function showLibby() {
  showPauses();
  showPairs();
  const card = $('libby');
  if (!libby.on) {
    return card.replaceChildren(
      el('strong', { textContent: 'Get your due dates from Libby' }),
      el('p', { textContent: 'No typing: loans and holds come from your own Libby page, and you see them before anything is saved.' }),
      el('div', { className: 'actions' }, el('button', { className: 'primary', textContent: 'Read my dates from Libby', onclick: turnOnLibby })),
      el('small', { textContent: 'Chrome will ask for access to libbyapp.com. The dates stay in this browser. Nothing is borrowed, returned or changed.' }));
  }
  const foot = () => el('div', { className: 'actions' }, el('button', { textContent: 'Open Libby', onclick: openLibby }), el('button', { textContent: 'Stop reading Libby', onclick: turnOffLibby }));
  if (!libby.found) return card.replaceChildren(el('strong', { textContent: 'Open Libby once, signed in' }), el('p', { textContent: 'Your dates appear here a few seconds later.' }), foot());

  const news = newItems(libby.found.items, state.holds, libby.skipped);
  const unread = libby.found.unread ? el('p', { className: 'error', textContent: `${plural(libby.found.unread, 'loan')} had no date the extension could read. Look at your shelf in Libby.` }) : null;
  const when = el('small', { textContent: `Last read from Libby: ${new Date(libby.found.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}. Dates update each time you open Libby in this browser.` });
  if (!news.length) {
    const saved = libby.saved?.map((id) => state.holds.find((h) => h.id === id)).filter(Boolean);
    return card.replaceChildren(...(saved?.length ? [
      el('strong', { textContent: `${plural(saved.length, 'date')} saved. Now put ${saved.length === 1 ? 'it' : 'them'} on your calendar` }),
      el('div', { className: 'actions' }, el('button', { className: 'primary', textContent: 'Download for my calendar (.ics)', onclick: () => download(saved) })),
      el('small', { textContent: 'Or press “Add to Google Calendar” beside each date below.' }),
    ] : [el('strong', { textContent: 'Your Libby dates are up to date' })]), ...(unread ? [unread] : []), when, foot());
  }

  const people = realPeople();
  const rows = news.map((item) => {
    const box = el('input', { type: 'checkbox', checked: item.kind !== 'estimate', onchange: () => count() });
    const who = el('select', { ariaLabel: `Whose book is ${item.title}?` },
      el('option', { value: '', textContent: 'Whose book?' }), people.map((p) => el('option', { value: p.id, textContent: p.name })), el('option', { value: FAMILY, textContent: 'Whole family' }));
    who.value = guessPerson(item, people, state.books, libby.cards);
    const line = el('li', {}, el('label', {}, box, el('span', {}, item.title,
      el('small', { textContent: `${whatToDo(item)} ${dayName(item.date).replace(/^T(?=o)/, 't')}, ${item.library}` }))), people.length > 1 ? who : null);
    return { item, box, who, line };
  });
  const saveButton = el('button', { className: 'primary', onclick: () => keep(rows) });
  const count = () => { const n = rows.filter((r) => r.box.checked).length; saveButton.textContent = n ? `Save ${plural(n, 'date')}` : 'Save none of these'; };
  const waiting = rows.filter((r) => r.item.kind === 'estimate');
  const firm = rows.filter((r) => r.item.kind !== 'estimate');
  const all = el('button', { type: 'button', textContent: 'Tick all', onclick: () => { waiting.forEach((r) => { r.box.checked = true; }); count(); } });
  count();
  card.replaceChildren(
    el('strong', { textContent: firm.length ? `Add ${plural(firm.length, 'date')} to your calendar?` : 'Nothing is due in Libby' }),
    ...(firm.length ? [el('ul', {}, firm.map((r) => r.line))] : []),
    ...(waiting.length ? [el('h3', { textContent: 'Waiting holds, with Libby’s estimate' }), all, el('ul', {}, waiting.map((r) => r.line))] : []),
    ...(unread ? [unread] : []), el('div', { className: 'actions' }, saveButton), when, foot());
}

function keep(rows) {
  const chosen = rows.filter((r) => r.box.checked);
  const undecided = realPeople().length > 1 && chosen.find((r) => !r.who.value);
  if (undecided) { undecided.who.focus(); return status(`Choose whose book “${undecided.item.title}” is, or “Whole family”.`, true); }
  status('');
  skip(rows.filter((r) => !r.box.checked).map((r) => r.item));
  for (const { item, who } of chosen) if (who.value) libby.cards[item.card] = who.value;
  save({ cardPeople: libby.cards });
  libby.saved = chosen.map((r) => r.item.id);
  setHolds([...state.holds, ...chosen.map(({ item: { card, ...item }, who }) => ({ ...item, profile: who.value || realPeople()[0].id }))]);
  showLibby();
  showBooks();
}

// Toddler books: links to one catalog page each. The extension does not read those pages.

const TOPICS = { Trucks: 'trucks', Trains: 'trains', Animals: 'animals', Farm: 'farm', Dinosaurs: 'dinosaurs', Bedtime: 'bedtime', Colors: 'colors', Counting: 'counting', Feelings: 'feelings', Potty: 'potty training' };
const HOME_BRANCH = 'Grafton Public Library'; // until a branch is saved in the settings
const toddlerBranch = () => state.branch || HOME_BRANCH;

function showToddler() {
  const library = printLibrary();
  document.querySelector('[data-go="toddler"]').hidden = !library;
  if (!library) { if (viewNow() === 'toddler') go('books'); return; }
  $('toddler-title').textContent = `On the shelf now at ${toddlerBranch()}`;
  $('toddler-orders').replaceChildren(action(catalogOrdersUrl(library, { who: 'little' }), `Picture books on order at ${library.name}`),
    ...(state.libraries.some(orderCatalog) ? [el('button', { textContent: `Toddler books on order at ${state.libraries.find(orderCatalog).name}`, onclick: () => {
      fillOrderLibraries();
      $('orders-library').value = libraryId(state.libraries.find(orderCatalog)); $('orders-who').value = 'little'; $('orders-format').value = '';
      orders.shown = false;
      go('orders');
    } })] : []));
  $('topics').replaceChildren(...Object.entries(TOPICS).map(([name, words]) => link(toddlerUrl(words, library, toddlerBranch()), name)));
  $('toddler-note').textContent = `Each button opens the ${library.name} catalog. If the page asks you to wait, try again in an hour.`;
}
$('topic-form').onsubmit = (event) => {
  event.preventDefault();
  const words = $('topic').value.trim();
  if (words) chrome.tabs.create({ url: toddlerUrl(words, printLibrary(), toddlerBranch()) });
};

// Coming soon

const soon = { data: null, authors: [], held: [], ignored: [], busy: false, message: '' };

async function loadSoon() {
  const { soon: data = null, soonAuthors = [], soonHeld = [], soonIgnored = [] } = await chrome.storage.local.get(['soon', 'soonAuthors', 'soonHeld', 'soonIgnored']);
  Object.assign(soon, { data, authors: soonAuthors, held: soonHeld, ignored: soonIgnored });
}

const longDate = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
const lineText = (e) => perCopy(e) == null || !e.holds ? '' : perCopy(e) < 1 ? 'less than 1 hold per copy' : `about ${plural(Math.round(perCopy(e)), 'hold')} per copy`;
const holdsText = (e) => [e.copies && plural(e.copies, 'copy', 'copies'), e.holds != null && (e.holds ? plural(e.holds, 'hold') : 'nobody waiting'), lineText(e)].filter(Boolean).join(', ');

async function lookForSoon() {
  soon.busy = true;
  soon.message = '';
  showSoon();
  const reply = await chrome.runtime.sendMessage({ type: 'check-soon' }).catch(() => null);
  soon.busy = false;
  soon.message = !reply ? 'The check did not finish. Try again in a minute.'
    : [reply.shelfFailed && 'Goodreads could not be read, so sign in there first. Your shelf’s coming books are from the last check.', reply.failed && `${plural(reply.failed, 'lookup')} failed. Those will be tried again tomorrow.`].filter(Boolean).join(' ');
  await loadSoon();
  showSoon();
}
$('check-soon').onclick = lookForSoon;

function setAuthors(authors) {
  soon.authors = authors;
  save({ soonAuthors: authors });
  showSoon();
}
function addAuthor(name) {
  if (soon.authors.some((a) => normalize(a) === normalize(name))) return;
  if (soon.authors.length >= MAX_AUTHORS) { soon.message = `You can follow up to ${MAX_AUTHORS} authors. Remove one first.`; return showSoon(); }
  soon.message = '';
  setAuthors([...soon.authors, name].sort((a, b) => a.split(' ').at(-1).localeCompare(b.split(' ').at(-1))));
}
$('author-form').onsubmit = (event) => {
  event.preventDefault();
  const name = $('author').value.replace(/\s+/g, ' ').trim();
  if (name.split(' ').length < 2) { soon.message = 'Write the first and last name.'; return showSoon(); }
  $('author').value = '';
  addAuthor(name);
};

/** A hold that Libby showed on the last visit. */
const onHold = (e) => libby.found?.items.some((i) => e.url.endsWith(`/page-1/${i.titleId}`));

/** Holds seen in Libby, or marked by hand: print catalogs do not tell. */
const heldAt = (item) => item.editions.find(onHold);
const isHeld = (item) => soon.held.includes(item.key) || Boolean(heldAt(item));
function markHeld(item, held) {
  soon.held = held ? [...soon.held, item.key] : soon.held.filter((k) => k !== item.key);
  if (held && soon.data?.fresh) soon.data.fresh = soon.data.fresh.filter((k) => k !== item.key);
  save({ soonHeld: soon.held, ...(soon.data ? { soon: soon.data } : {}) });
  showSoon();
  showOrders();
}

/** The day a book comes out, as a calendar event that also says where its hold stands. */
function releaseDay(item) {
  const place = heldAt(item);
  const best = shortestLines(item.editions)[0] || item.editions.find((e) => !e.noHolds);
  const note = place ? `Your hold is placed at ${place.library} (${place.format}).` : soon.held.includes(item.key) ? 'You marked your hold as placed.'
    : best ? `No hold yet. You can place one at ${best.library} (${best.format}).` : 'No library of yours takes holds on it yet.';
  return { id: `release-${item.key.replace(/[^a-z0-9]+/gi, '-')}`, kind: 'release', title: item.title, author: item.author, date: item.date, note, url: (place || best)?.url || (item.id ? `https://www.goodreads.com/book/show/${item.id}` : '') };
}
const releaseDays = () => (soon.data?.items || []).filter((i) => i.date).map(releaseDay);
$('soon-ics').onclick = () => download(releaseDays());

function ignoreSeries(name, ignored) {
  soon.ignored = ignored ? [...soon.ignored, name] : soon.ignored.filter((n) => n !== name);
  if (ignored) soon.data.items = soon.data.items.filter((i) => i.next?.name !== name || i.id);
  save({ soonIgnored: soon.ignored, soon: soon.data });
  showSoon();
}

function soonRow(item) {
  const catalog = printLibrary() && printSearchUrl(item, printLibrary(), '');
  return comingRow(item, {
    isNew: soon.data.fresh?.includes(item.key),
    end: [item.editions.length ? null : el('small', { textContent: 'No library of yours lists it yet. You get an alert when one does.' }),
      catalog ? el('div', { className: 'edition' }, el('span', {}, `Print at ${printLibrary().name}: not watched`), el('span', { className: 'do' }, action(catalog, 'Look in its catalog'))) : null,
      item.editions.length ? null : stlUi.askToBuy(item, libbySearches(item))],
  });
}

/** The library's own picture of the book. A catalog without one sends a single dot, or nothing. */
function coverOf({ cover }) {
  const blank = el('div', { className: 'blank' });
  if (!cover?.startsWith('https://')) return blank;
  const picture = el('img', { alt: '', loading: 'lazy', referrerPolicy: 'no-referrer', src: cover });
  picture.onload = () => { if (picture.naturalWidth < 10) picture.replaceWith(blank); };
  picture.onerror = () => picture.replaceWith(blank);
  return picture;
}

/** A book that is not out yet, with the places that take holds on it. */
function comingRow(item, { isNew = false, end = [] } = {}) {
  const order = { print: 0, ebook: 1, audiobook: 2 };
  const editions = [...item.editions].sort((a, b) => order[a.format] - order[b.format] || Boolean(a.noHolds) - Boolean(b.noHolds) || (perCopy(a) ?? 1e9) - (perCopy(b) ?? 1e9));
  const best = shortestLines(editions);
  const marked = soon.held.includes(item.key);
  // Two editions at one library are told apart by their ISBN.
  const twin = (e) => editions.some((o) => o !== e && o.library === e.library && o.format === e.format);
  const about = (e) => [e.kind, twin(e) && e.isbn && `ISBN ${e.isbn}`, holdsText(e)].filter(Boolean).join(', ');
  return el('li', {}, coverOf(item), el('div', {},
    item.id ? link(`https://www.goodreads.com/book/show/${item.id}`, item.title) : el('strong', { textContent: item.title }),
    isNew ? el('span', { className: 'new', textContent: 'New' }) : null,
    isHeld(item) ? el('span', { className: 'who', textContent: 'Hold placed' }) : null,
    el('small', { textContent: `${item.author}${item.date ? `, out ${longDate(item.date)}` : ''}` }),
    item.next ? el('small', {}, `${item.next.name}, book ${item.next.order}. You have read book ${item.next.read}. `,
      el('button', { className: 'plain', textContent: 'Stop watching this series', onclick: () => ignoreSeries(item.next.name, true) })) : null,
    editions.map((e) => el('div', { className: 'edition' },
      el('span', { className: `pill ${e.noHolds ? '' : 'yes'}`, textContent: `${e.format}: ${onHold(e) ? 'you have a hold' : e.noHolds ? 'ordered, no holds yet' : 'hold open'}` }),
      el('span', {}, e.library, best.includes(e) ? el('b', { className: 'best', textContent: 'Shortest line' }) : null, about(e) ? el('small', { textContent: about(e) }) : null),
      onHold(e) ? null : el('span', { className: 'do' }, action(e.url, e.noHolds ? 'Open library catalog' : e.format === 'print' ? 'Place hold in catalog' : 'Place hold in Libby')))),
    end,
    el('div', { className: 'foot' }, item.date > isoDate(new Date()) ? link(googleCalendarUrl(releaseDay(item)), 'Add release day to Google Calendar') : null,
      heldAt(item) ? null : el('button', { textContent: marked ? 'Hold not placed after all' : 'I placed a hold', onclick: () => markHeld(item, !marked) }))));
}

function showSoon() {
  const { data, authors } = soon;
  $('check-soon').disabled = soon.busy;
  badge('soon', data?.fresh?.length, 'new');
  $('authors').replaceChildren(...authors.map((name) => el('button', { textContent: `${name} ×`, ariaLabel: `Remove ${name}`, onclick: () => setAuthors(authors.filter((a) => a !== name)) })));
  const ideas = favoriteAuthors([...new Map(Object.values(state.books).flat().map((b) => [b.id, b])).values()], authors);
  $('author-ideas').replaceChildren(...(ideas.length ? [el('small', { textContent: 'Often on your shelf:' }), ...ideas.map((name) => el('button', { textContent: `+ ${name}`, onclick: () => addAuthor(name) }))] : []));
  const added = authors.some((a) => !data?.seen?.includes(`author:${normalize(a)}`));
  $('soon-status').textContent = soon.busy ? 'Looking at your shelf and libraries. This takes about half a minute…'
    : [soon.message, added && 'Press “Look now” to include the authors you just added.',
      data ? `Last looked ${new Date(data.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}. This repeats once a day while Chrome is open.` : 'Press “Look now” for the first check. After that it repeats once a day while Chrome is open.'].filter(Boolean).join(' ');
  $('soon-ignored').replaceChildren(...(soon.ignored.length ? [el('small', { textContent: 'Series not watched:' }), ...soon.ignored.map((name) => el('button', { textContent: `${name} ×`, ariaLabel: `Watch ${name} again`, onclick: () => ignoreSeries(name, false) }))] : []));
  $('soon-ics').hidden = !releaseDays().length;
  const items = data?.items || [];
  const isNew = (i) => data.fresh?.includes(i.key);
  const months = new Map(items.some(isNew) ? [['New', []]] : []);
  for (const item of items) {
    const month = isNew(item) ? 'New' : item.date.slice(0, 7);
    months.set(month, [...(months.get(month) || []), item]);
  }
  const ahead = nextMonth(items, isoDate(new Date())).month;
  $('soon-books').replaceChildren(...[...months].flatMap(([month, list]) => [
    el('li', { className: 'month' }, el('h3', { textContent: month === 'New' ? 'New since you last looked' : !month ? 'No date yet' : `${month === ahead ? 'Next month: ' : ''}${monthName(month)}` }), el('small', { textContent: plural(list.length, 'book') })),
    ...list.map(soonRow)]));
  if (data && !items.length) $('soon-books').append(el('p', { textContent: 'Nothing on your shelf or by these authors is announced yet.' }));
  if (data?.fresh?.length) $('soon-books').prepend(el('p', {}, el('button', { textContent: 'Mark new ones as seen', onclick: () => { data.fresh = []; save({ soon: data }); showSoon(); } })));
}

// On order: everything the libraries have bought that is not there yet. Asked only while this list is open.

const orders = { digital: new Map(), print: [], page: 0, count: 0, more: false, run: 0, busy: false, failed: [], shown: false };
const orderChoice = () => ({ who: $('orders-who').value, format: $('orders-format').value, week: $('orders-week').checked, text: $('orders-text').value.trim() });
/** The chosen library, or all of them. */
const orderLibraries = () => state.libraries.filter((l) => !$('orders-library').value || libraryId(l) === $('orders-library').value);
const orderPlace = () => orderLibraries().find(orderCatalog);

function fillOrderLibraries() {
  const chosen = $('orders-library').value;
  $('orders-library').replaceChildren(el('option', { value: '', textContent: 'All my libraries' }), ...state.libraries.map((l) => el('option', { value: libraryId(l), textContent: l.name })));
  if (state.libraries.some((l) => libraryId(l) === chosen)) $('orders-library').value = chosen;
}

/** CW MARS lists its orders only on its own pages, and refuses many questions, so the reader opens them. */
function showCatalogOrders({ who, format, text }) {
  const library = ['', 'print'].includes(format) && orderLibraries().find(hasPrintCatalog);
  $('orders-catalog').hidden = !library;
  if (!library) return;
  const branch = toddlerBranch();
  const kind = { little: 'Picture books', kids: 'Children’s books', teens: 'Teen books', adults: 'Adult books' }[who] || 'All books';
  $('orders-catalog-title').textContent = `Print on order at ${library.name}`;
  // One library has few books on order, so its list is not narrowed by age.
  $('orders-catalog-links').replaceChildren(action(catalogOrdersUrl(library, { text }, branch), `${branch}, all ages`), action(catalogOrdersUrl(library, { who, text }), `${kind} at all ${library.name} libraries`));
  $('orders-catalog-note').textContent = `Opens the ${library.name} catalog, the last ordered first. Place the hold there and choose your own library for pickup.`;
}

/** What a list leaves out, so that an empty one is not taken for "nothing is on order". */
function orderGaps({ who, format }) {
  if (['ebook', 'audiobook'].includes(format)) return '';
  const names = orderLibraries().filter((l) => !orderCatalog(l) && !hasPrintCatalog(l)).map((l) => l.name);
  const missing = names.length ? `No list of print books on order was found for ${names.join(' and ')}.` : '';
  const elsewhere = orderLibraries().find(hasPrintCatalog);
  return [elsewhere && `For ${elsewhere.name} print, use the buttons above.`, missing, $('orders-library').value && !orderPlace() && who === 'little' && 'Libby does not mark picture and board books.'].filter(Boolean).join(' ');
}

/** Reads the first page, or the next one. Ebook lists are short, so they are read whole and kept while this tab is open. */
async function readOrders(next = false) {
  const run = ++orders.run;
  const choice = orderChoice();
  if (!next) Object.assign(orders, { print: [], page: 0, count: 0, more: false, failed: [] });
  orders.busy = true;
  showOrders();
  const attempt = async (name, work) => { try { await work(); } catch { if (run === orders.run && !orders.failed.includes(name)) orders.failed.push(name); } };
  const place = orderPlace();
  await Promise.all([
    ...(next || choice.format === 'print' || choice.who === 'little' ? [] : orderLibraries().filter((l) => l.system === 'overdrive').map((library) => attempt(library.name, async () => {
      const key = `${library.key}|${choice.week}`;
      if (!orders.digital.has(key)) orders.digital.set(key, await digitalOrders(library, choice));
    }))),
    ...(place && ['', 'print'].includes(choice.format) ? [attempt(`${place.name} print`, async () => {
      const found = await printOrders(place, { ...choice, page: orders.page + 1 });
      if (run === orders.run) Object.assign(orders, { print: [...orders.print, ...found.books], page: orders.page + 1, count: found.count, more: found.more });
    })] : []),
  ]);
  if (run !== orders.run) return;
  orders.busy = false;
  showOrders();
}

function showOrders() {
  if (!orders.shown) return;
  const choice = orderChoice();
  const digital = choice.format === 'print' ? [] : orderLibraries().flatMap((l) => orders.digital.get(`${l.key}|${choice.week}`) || []).filter(digitalFits(choice));
  const rows = sortOrders(groupOrders([...digital, ...orders.print]), $('orders-sort').value);
  const place = orderPlace();
  const gaps = orderGaps(choice);
  showCatalogOrders(choice);
  $('orders-status').textContent = orders.busy && !rows.length ? 'Asking your libraries…' : [
    digital.length && `${plural(digital.length, 'ebook or audiobook', 'ebooks and audiobooks')}.`,
    orders.page && `${orders.print.length} of ${orders.count.toLocaleString('en-US')} print books at ${place.name}${orders.more ? ', in groups of 25. The order below is only among the books shown' : ''}.`,
    orders.failed.length && `No answer from ${orders.failed.join(', ')}. Try again in a minute.`,
    !orders.busy && !rows.length && !orders.failed.length && (!place && (choice.who === 'little' || choice.format === 'print') ? '' : 'Nothing on order matches that.'),
    gaps,
  ].filter(Boolean).join(' ');
  $('orders-books').replaceChildren(...rows.map((row) => comingRow(row)));
  $('orders-more').replaceChildren(...(orders.more ? [el('button', { textContent: orders.busy ? 'Loading…' : 'Show 25 more print books', disabled: orders.busy, onclick: () => readOrders(true) })] : []),
    ...(place && orders.page ? [link(printOrdersUrl(place, choice), `Open this list at ${place.name}`)] : []));
}

/** The list is read when its page is opened, and not again until a choice changes. */
function openOrders() {
  if (orders.shown) return;
  orders.shown = true;
  readOrders();
}
const ORDER_CHOICES = ['orders-library', 'orders-who', 'orders-format', 'orders-sort'];
const keepOrderChoice = () => save({ ordersChoice: Object.fromEntries(ORDER_CHOICES.map((id) => [id, $(id).value])) });
async function loadOrderChoice() {
  const { ordersChoice = {} } = await chrome.storage.local.get('ordersChoice');
  fillOrderLibraries();
  for (const id of ORDER_CHOICES) if ([...$(id).options].some((o) => o.value === ordersChoice[id])) $(id).value = ordersChoice[id];
}
for (const id of ['orders-library', 'orders-who', 'orders-format', 'orders-week']) $(id).onchange = () => { keepOrderChoice(); readOrders(); };
$('orders-sort').onchange = () => { keepOrderChoice(); showOrders(); };
$('orders-form').onsubmit = (event) => { event.preventDefault(); readOrders(); };

// Bookstore pages

async function siteSwitch(id, { name, origins }, label, next) {
  const box = el('input', { type: 'checkbox', checked: await chrome.permissions.contains({ origins }) });
  box.onchange = async () => {
    // Chrome shows its question only right after a click, so nothing may come before this.
    if (box.checked) {
      box.checked = await chrome.permissions.request({ origins });
      if (box.checked) { await chrome.runtime.sendMessage({ type: 'watch-pages' }); status(`${name} is on. ${next}`); }
    } else {
      await chrome.permissions.remove({ origins });
      await chrome.scripting.unregisterContentScripts({ ids: [id] }).catch(() => { /* Chrome removed it already */ });
      status(`${name} is off.`);
    }
    showHelpers();
  };
  return el('label', { className: 'check' }, box, ` ${label}`);
}
const NOVELIST_NEXT = 'Open NoveList to see what your libraries have.';
async function showStores() {
  $('stores').replaceChildren(...await Promise.all(Object.entries(STORES).map(([id, store]) => siteSwitch(id, store, store.name, 'Open or reload a book there.'))));
  $('novelist').replaceChildren(await siteSwitch('novelist', NOVELIST, 'Show answers on NoveList too (research.ebsco.com). Chrome asks you to allow it', NOVELIST_NEXT));
}
async function turnOnNoveList() {
  if (!await chrome.permissions.request({ origins: NOVELIST.origins })) return;
  await chrome.runtime.sendMessage({ type: 'watch-pages' });
  status(`NoveList is on. ${NOVELIST_NEXT}`);
  showStores();
  showHelpers();
}

// Settings

function setLibraries(libraries) {
  state.libraries = libraries;
  save({ libraries });
  render();
}

function showLibraries() {
  for (const select of [$('only-library'), $('pick-library')]) {
    const { value } = select;
    select.replaceChildren(el('option', { value: '', textContent: 'Any library' }), ...state.libraries.map((l) => el('option', { value: libraryId(l), textContent: l.name })));
    select.value = state.libraries.some((l) => libraryId(l) === value) ? value : '';
  }
  $('libraries').replaceChildren(...state.libraries.map((library) => el('li', {},
    el('span', {}, library.name, el('small', { textContent: library.place })),
    el('button', {
      textContent: 'Remove', ariaLabel: `Remove ${library.name}`,
      onclick: () => setLibraries(state.libraries.filter((l) => l !== library)),
    }))));
  fillOrderLibraries();
  $('branch-box').hidden = !printLibrary();
}

$('library-form').onsubmit = async (event) => {
  event.preventDefault();
  const query = $('library').value.trim();
  if (!query) return;
  $('matches').replaceChildren(el('li', { textContent: 'Searching…' }));
  try {
    const found = await findLibraries(query);
    $('matches').replaceChildren(...found.map((library) => el('li', {},
      el('span', {}, library.name, el('small', { textContent: library.place })),
      el('button', {
        textContent: 'Add', ariaLabel: `Add ${library.name}`,
        onclick: async () => {
          try {
            library = await settleLibrary(library);
          } catch {
            return status('The library did not answer. Try again in a minute.', true);
          }
          $('matches').replaceChildren();
          $('library').value = '';
          if (state.libraries.some((l) => libraryId(l) === libraryId(library))) return;
          if (state.libraries.length >= MAX_LIBRARIES) return status(`You can check up to ${MAX_LIBRARIES} libraries. Remove one first.`, true);
          setLibraries([...state.libraries, library]);
        },
      }))));
    if (!found.length) $('matches').replaceChildren(el('li', { textContent: 'No library found. Try pasting a link from Libby or from your library’s catalog.' }));
  } catch (error) {
    $('matches').replaceChildren(el('li', {
      className: 'error',
      textContent: error instanceof HttpError && error.status === 404
        ? 'That link does not lead to a library this extension can read.'
        : 'The library search did not answer. Try again in a minute.',
    }));
  }
};

function useBranch(value) {
  state.branch = $('branch').value = value;
  save({ branch: value });
  showBooks();
  showToddler();
  showHelpers();
}

$('branch-form').onsubmit = async (event) => {
  event.preventDefault();
  const branch = $('branch').value.trim();
  const say = (text) => { $('branch-status').textContent = text; };
  if (!branch) { useBranch(''); return say('No branch: print is checked across the whole network.'); }
  say('Checking the name with the catalog…');
  try {
    const known = await atCatalogPace(() => branchExists(printLibrary(), branch), (wait) => say(`The catalog can be asked again in ${duration(wait)}. Waiting…`));
    if (!known) return say('The catalog lists no print books on the shelf under that name. Pick a name from the list.');
    useBranch(branch);
    say(`Saved. Print is checked on the shelf at ${branch}.`);
  } catch (error) {
    if (error instanceof CatalogRefused && BRANCHES.includes(branch)) {
      useBranch(branch);
      return say(`Saved, but not confirmed: the catalog asked for a pause until ${clock(error.until)}. Press Save again after that.`);
    }
    say('The catalog did not answer. Try again later.');
  }
};

$('auto').onchange = () => { state.auto = $('auto').checked; save({ auto: state.auto }); };
$('corner').onchange = () => { state.corner = $('corner').checked; save({ corner: state.corner }); };
$('alerts').onchange = () => { state.alerts = $('alerts').checked; save({ alerts: state.alerts }); };
$('check-alerts').onclick = async () => {
  if (!state.alerts) return status('Turn alerts on first.', true);
  status('Looking again at waitlisted books…');
  const count = await chrome.runtime.sendMessage({ type: 'check-alerts' });
  if (count == null) return status('The check did not finish. Try again in a minute.', true);
  await loadAnswers();
  render();
  await showNews();
  status(count ? `${plural(count, 'book')} became available.` : 'No waitlisted book has become available since the last check.');
};

async function showNews() {
  const { news } = await chrome.storage.local.get('news');
  $('news').hidden = !news;
  if (!news) return;
  $('news').replaceChildren(el('h2', { textContent: 'Newly available' }),
    el('ul', {}, news.items.map((n) => el('li', {}, link(n.url, n.title), ` ${n.format}`, state.profiles.length > 1 ? el('span', { className: 'who', textContent: n.person }) : null))),
    el('button', { textContent: 'Dismiss', onclick: async () => { await chrome.storage.local.remove('news'); showNews(); } }));
}

// What is worth turning on. Each line goes once it is on, or when the reader does not want it.

async function showHelpers() {
  const { helpersHidden = [] } = await chrome.storage.local.get('helpersHidden');
  const stores = await Promise.all(Object.values(STORES).map(({ origins }) => chrome.permissions.contains({ origins })));
  const novelist = await chrome.permissions.contains({ origins: NOVELIST.origins });
  const branch = printLibrary() && !state.branch;
  const lines = [
    !year && ['year', 'A reading year, planned for you', 'Which ebooks and audiobooks to read each month, and when to place each hold.', 'Plan my year', () => go('year')],
    !libby.on && ['libby', 'Due dates and holds from Libby', 'No typing, and a warning before a paused hold ends.', 'Turn on', turnOnLibby],
    !stores.includes(true) && ['stores', 'Library answers in online bookstores', 'See if your library has a book before you buy it.', 'Choose stores', () => { go('settings'); $('store-box').scrollIntoView({ block: 'center' }); $('stores').querySelector('input')?.focus(); }],
    !novelist && ['novelist', 'Library answers on NoveList', 'See what your libraries have on its book pages, lists and read-alikes.', 'Turn on', turnOnNoveList],
    branch && ['branch', `Print on the shelf at ${HOME_BRANCH}`, 'Now a print book counts as available when any CW MARS library has it.', 'Use this branch', () => { useBranch(HOME_BRANCH); status(`Print is now checked on the shelf at ${HOME_BRANCH}.`); }],
  ].filter((l) => l && !helpersHidden.includes(l[0]));
  $('helpers').hidden = !lines.length || !state.libraries.length;
  $('helpers').replaceChildren(el('h3', { textContent: 'Finish setting up' }), el('ul', {}, lines.map(([id, title, why, label, onclick]) => el('li', {},
    el('span', {}, title, el('small', { textContent: why })),
    el('span', { className: 'do' }, el('button', { className: 'quiet', textContent: 'No thanks', ariaLabel: `No thanks: ${title}`, onclick: async () => { await save({ helpersHidden: [...helpersHidden, id] }); showHelpers(); } }),
      el('button', { textContent: label, onclick }))))));
}

// Welcome: a new reader chooses a library and adds books, and only then meets the rest of the page

let from = 'goodreads';
function showFrom(value) {
  from = value;
  for (const b of document.querySelectorAll('[data-from]')) b.ariaPressed = String(b.dataset.from === from);
  for (const b of document.querySelectorAll('[data-welcome]')) b.hidden = b.dataset.welcome !== from;
}
for (const b of document.querySelectorAll('[data-from]')) b.onclick = () => showFrom(b.dataset.from);

const added = []; // people added on the welcome page

function showWelcome() {
  const isNew = state.setup === 'new';
  $('welcome').hidden = !isNew;
  $('everything').hidden = $('top').hidden = isNew;
  $('welcome-title').hidden = !isNew;
  if (!isNew) return;
  $('welcome-libraries').replaceChildren(...state.libraries.map((library) => el('li', {}, el('span', {}, `✓ ${library.name}`, el('small', { textContent: library.place })),
    el('button', { textContent: 'Remove', ariaLabel: `Remove ${library.name}`, onclick: () => setLibraries(state.libraries.filter((l) => l !== library)) }))));
  $('welcome-people').textContent = added.map((p) => `✓ ${p.name}: ${p.source === 'list' ? plural(state.books[p.id].length, 'book') : 'Goodreads shelf'}`).join('   ');
}

function finishWelcome() {
  state.setup = 'done';
  if (!state.libraries.length) go('settings');
  save({ setup: 'done' });
  showWelcome();
}

$('welcome-form').onsubmit = async (event) => {
  event.preventDefault();
  const more = event.submitter?.value === 'more';
  const problem = (text) => { $('welcome-problem').textContent = text; };
  problem('');
  const books = from === 'list' ? parseList($('welcome-list').value) : [];
  const nothingTyped = from === 'list' && !$('welcome-list').value.trim();
  if (!(added.length && !more && nothingTyped)) {
    if (from === 'list' && !books.length) return problem('Paste at least one book, such as “Wonder by R.J. Palacio”.');
    const p = { id: newId(), name: from === 'list' ? $('welcome-name').value.trim() || 'My list' : 'Me', source: from, user: '', shelf: from === 'list' ? 'to-read' : $('welcome-shelf').value, formats: FORMATS };
    if (!(from === 'goodreads' && added.some((x) => x.source === 'goodreads'))) {
      added.push(p);
      if (from === 'list') await setBooks(p, books);
    }
    state.profiles = [...added]; // in place of the empty “Me” that every new copy starts with
    state.active = added.length > 1 ? 'all' : added[0].id;
    await saveProfiles();
    await save({ active: state.active });
    $('welcome-name').value = $('welcome-list').value = '';
  }
  if (more) { showFrom('list'); showWelcome(); return $('welcome-name').focus(); }
  if (!state.libraries.length) { showWelcome(); $('welcome-find').querySelector('input').focus(); return problem('Choose your library first, in step 1.'); }
  finishWelcome();
  render();
  checkPeople(activePeople());
};
$('welcome-skip').onclick = () => { finishWelcome(); render(); };

// Start

async function loadAnswers() {
  const all = await chrome.storage.local.get(null);
  for (const [key, value] of Object.entries(all)) {
    if (key.startsWith(LOOKUP) || key.startsWith(PRINT)) state.answers[key] = value;
    if (key.startsWith(BOOKS)) state.books[key.slice(BOOKS.length)] = value.books;
  }
}

function render() {
  $('person').hidden = !state.editing;
  showWelcome();
  showPeople();
  showLibraries();
  showToddler();
  showBooks();
  showHolds();
  showLibby();
  showSoon();
  showYear();
  showHelpers();
}

await dropOldAnswers();
await loadAnswers();
await loadLibby();
await loadPairs();
await changeYear();
await loadMyYear();
await loadSoon();

// Opened from someone's Goodreads page: show that person without saving them.
const params = new URLSearchParams(location.search);
if (params.has('user')) {
  const user = params.get('user');
  const known = state.profiles.find((p) => p.source === 'goodreads' && parseGoodreadsUser(p.user) === user);
  if (known) state.active = known.id;
  else {
    state.profiles.push({ id: 'guest', guest: true, name: 'This Goodreads profile', source: 'goodreads', user, shelf: params.get('shelf') || 'to-read', formats: FORMATS });
    state.active = 'guest';
  }
}
if (!everyone() && !person()) state.active = state.profiles.length > 1 ? 'all' : state.profiles[0].id;

showFrom('goodreads');
$('branches').append(...BRANCHES.map((value) => el('option', { value })));
$('branch').value = state.branch;
$('alerts').checked = state.alerts;
$('auto').checked = state.auto;
$('corner').checked = state.corner;
$('loan-date').value = addDays(isoDate(new Date()), LOAN_DAYS);
$('welcome-find').append(stlUi.chooser(() => { $('welcome-problem').textContent = ''; }));
await loadOrderChoice();
render();
showNews();
showStores();
const wanted = params.has('pauses') ? 'dates' : Object.keys(VIEWS).find((v) => params.has(v));
if (state.setup !== 'new' && !state.libraries.length) go('settings');
else if (wanted && !location.hash) go(wanted);
else showView();
if (params.has('pauses')) $('pauses').scrollIntoView();
if (params.get('find')) quickCheck(params.get('find'));

// Books checked on Goodreads pages in other tabs show up here too.
chrome.storage.onChanged.addListener((changes) => {
  for (const [key, { newValue }] of Object.entries(changes)) {
    if (key.startsWith(LOOKUP) && newValue) state.answers[key] = newValue;
    // A library chosen on a Goodreads page or in the popup.
    if (key === 'libraries' && JSON.stringify(newValue) !== JSON.stringify(state.libraries)) { state.libraries = newValue || []; render(); }
    // Libby was opened in another tab.
    if (key === 'holds' && JSON.stringify(newValue) !== JSON.stringify(state.holds)) { state.holds = newValue || []; showHolds(); showLibby(); }
    if (key === 'pairs') loadPairs().then(() => { showPairs(); showHolds(); showBooks(); });
    if (key === 'year' || (key === 'pairs' && year) || (key === 'libby' && year)) loadMyYear().then(showYear);
    if (key === 'soon' && !soon.busy) loadSoon().then(showSoon);
    if (key === 'libby' && JSON.stringify(newValue?.items) !== JSON.stringify(libby.found?.items)) loadLibby().then(showLibby);
  }
});
document.addEventListener('visibilitychange', () => { if (!document.hidden) showBooks(); });
