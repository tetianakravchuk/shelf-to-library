import { parseGoodreadsUser, fetchShelf, findOwnId, SignInNeeded } from './lib/goodreads.js';
import { findLibraries, checkBook, lookUpBook, fetchSeries, libbySearchUrl, settleLibrary, hasPrintCatalog, PRINT_PARTNERS, printSearchUrl, HttpError } from './lib/libraries.js';
import { normalize, stripSeries } from './lib/match.js';
import { combine, isFresh, PRINT_FRESH_MS, sortRows } from './lib/answers.js';
import { addDays, googleCalendarUrl, icsFile, isoDate } from './lib/calendar.js';
import { furthestRead, listText, parseList } from './lib/lists.js';
import { atCatalogPace, BATCH, branchExists, CatalogRefused, checkPrint, PACE_MS } from './lib/print.js';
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

// People

const everyone = () => state.active === 'all';
const person = (id = state.active) => state.profiles.find((p) => p.id === id);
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
    ...state.profiles.map((p) => tab(p.id, p.name)),
    el('button', { textContent: '+ Add person', onclick: () => editPerson('new') }));
  $('edit-person').hidden = everyone();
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
    $('settings').open = true;
    return status('Add at least one library first, under “Libraries, branch and alerts”.', true);
  }
  const run = ++state.run;
  $('check').disabled = true;
  try {
    for (const p of people) {
      if (p.source !== 'goodreads') continue;
      status(`Reading ${p.name}’s “${p.shelf}” shelf…`);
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

function showPrintActions(rows) {
  const library = printLibrary();
  const todo = library ? rows.filter(needsPrint).map((r) => r.book) : [];
  $('print-actions').replaceChildren(...!library || !rows.length ? [] : state.printing
    ? [el('button', { textContent: 'Stop print check', onclick: () => { state.printRun++; state.printing = false; status('Print check stopped. Finished books are saved.'); showBooks(); } })]
    : todo.length
      ? [el('button', { textContent: `Check print for ${todo.length > BATCH ? `the next ${BATCH} of ${todo.length} books` : plural(todo.length, 'book')} (about ${duration(Math.min(todo.length, BATCH) * PACE_MS)})`, onclick: () => checkPrintFor(todo.slice(0, BATCH)) }),
        el('small', { textContent: state.branch ? `On the shelf at ${state.branch}` : 'Choose your branch in the settings below to check its shelf' })]
      : []);
}

// Books

/** With a format or a library chosen, a book counts as available only if it is available that way. */
function rowsFor(people, { format = '', library = '' } = {}) {
  const libraries = state.libraries.filter((l) => !library || libraryId(l) === library);
  const rows = new Map();
  for (const p of people) {
    for (const book of state.books[p.id] || []) {
      const row = rows.get(book.id) || { book, people: [], formats: new Set() };
      row.people.push(p);
      p.formats.forEach((f) => row.formats.add(f));
      rows.set(book.id, row);
    }
  }
  return [...rows.values()].map((row) => {
    const formats = new Set([...row.formats].filter((f) => !format || f === format));
    return { ...row, formats, elsewhere: !libraries.some(hasPrintCatalog), ...combine(row.book, formats, { ...state, libraries }, state.answers) };
  });
}

const coversPrint = (l) => l.system !== 'overdrive' || hasPrintCatalog(l) || l.key in PRINT_PARTNERS;

const FILTERS = { available: 'Available now', waitlist: 'Waitlist', missing: 'Not found', unchecked: 'Not checked', all: 'All' };

function showBooks() {
  showQuick();
  const choice = { format: $('only-format').value, library: $('only-library').value };
  const rows = rowsFor(activePeople(), choice);
  $('books-section').hidden = !rows.length;
  const count = (f) => f === 'all' ? rows.length : rows.filter((r) => r.kind === f).length;
  $('books-title').textContent = everyone() ? 'Everyone’s books' : `${person().name}’s books`;
  $('filters').replaceChildren(...Object.entries(FILTERS)
    .filter(([f]) => f !== 'unchecked' || count(f) || state.filter === f)
    .map(([f, label]) => el('button', {
      textContent: `${label} (${count(f)})`, ariaPressed: String(state.filter === f),
      onclick: () => { state.filter = f; showBooks(); },
    })));
  const words = normalize(state.find);
  const visible = sortRows(rows.filter((r) => (state.filter === 'all' || r.kind === state.filter)
    && (!words || normalize(`x ${r.book.title} ${r.book.author}`).includes(words))), state.order);
  showPrintActions(visible);
  $('books').replaceChildren(...visible.map((row) => bookRow(row)));
  const chosen = state.libraries.find((l) => libraryId(l) === choice.library);
  if (choice.format === 'print' && chosen && !coversPrint(chosen)) {
    $('books').replaceChildren(el('p', { textContent: `Print books at ${chosen.name} can’t be checked here, only its ebooks and audiobooks.` }));
  } else if (rows.length && !visible.length) $('books').append(el('p', { textContent: words ? 'No book here matches that.' : 'No books here yet.' }));
}

$('only-format').onchange = $('only-library').onchange = () => showBooks();
$('sort').onchange = () => { state.order = $('sort').value; showBooks(); };
$('find').oninput = () => { state.find = $('find').value; showBooks(); };

function noteFor(e) {
  const length = e.minutes ? `${Math.floor(e.minutes / 60)} h ${e.minutes % 60} min` : '';
  return [e.as && `found as “${e.as}”`, !e.available && stlUi.waitText(e), !e.available && e.waitIsGuess && 'rough guess', stlUi.stock(e), length].filter(Boolean).join(', ');
}

function editionLine(book, e, owner) {
  return el('div', { className: 'edition' },
    el('span', { className: `pill ${e.available ? 'yes' : 'wait'}`, textContent: `${e.format}: ${e.available ? 'available' : 'waitlist'}` }),
    el('span', {}, e.library.name, noteFor(e) ? el('small', { textContent: noteFor(e) }) : null),
    link(e.url, (e.format === 'print' ? 'Open library catalog' : e.available ? 'Borrow' : 'Place hold') + (e.library.system === 'overdrive' && e.format !== 'print' ? ' in Libby' : '')),
    e.available ? null : dateButton(book, e, owner, 'estimate'));
}

function printLine(row) {
  const library = printLibrary();
  if (!library || !row.formats.has('print') || row.elsewhere) return null;
  const { book, print, onShelf } = row;
  const url = printSearchUrl(book, library, onShelf ? state.branch : '');
  const place = state.branch || library.name;
  const everywhere = print?.found ? [print.copies && `${print.copies === 1 ? '1 copy' : `${print.copies} copies`} in ${library.name}`, print.holds && plural(print.holds, 'hold')].filter(Boolean).join(', ') : '';
  const [label, look, note] = !print ? ['print', '', '']
    : onShelf ? ['print: on the shelf', 'yes', everywhere]
      : print.found ? ['print: checked out', 'wait', everywhere]
        : ['print', '', state.branch ? 'not on the shelf there; other branches may have it' : 'not found'];
  const edition = { format: 'print', library, url, waitDays: PRINT_HOLD_DAYS };
  return el('div', { className: 'edition' },
    el('span', { className: `pill ${look}`, textContent: label }),
    el('span', {}, place, note ? el('small', { textContent: note }) : null),
    link(url, 'Open library catalog'),
    print ? null : el('button', { textContent: 'Check print', disabled: state.printing, ariaLabel: `Check print for ${book.title}`, onclick: () => checkPrintFor([book]) }),
    dateButton(book, edition, row.people[0], onShelf ? 'due' : 'estimate'));
}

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
    editions.map((e) => editionLine(book, e, people[0])), print,
    note ? el('small', { textContent: note }) : null,
    kind === 'missing' ? state.libraries.filter((l) => l.system === 'overdrive').map((l) => el('div', {}, link(libbySearchUrl(l.key, book), `Search ${l.name} in Libby yourself`))) : null,
    inSeries ? seriesBox(book, inSeries) : null));
}

// Quick check: any title, typed here or highlighted on another website

let quick = null;

async function quickCheck(text) {
  const [book] = parseList(text);
  if (!book) return;
  $('quick').value = text;
  if (!state.libraries.length) return status('Add your library first. Then check this book again.', true);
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
  return el('div', {},
    el('div', { className: 'edition' }, el('small', { textContent: label }),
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
    status(`Reading ${p.name}’s “read” shelf…`);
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
    return [{ row: { ...row, editions, formats: new Set(print ? ['print'] : []) }, now: print || editions.some((e) => e.available), wait: print ? 0 : editions[0].waitDays }];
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
  const tracked = state.holds.some((h) => h.id === id);
  return el('button', {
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
  const holds = state.holds.filter((h) => everyone() || person().guest || h.profile === state.active).sort((a, b) => a.date.localeCompare(b.date));
  $('ics').hidden = !holds.length;
  const today = isoDate(new Date());
  $('holds').replaceChildren(...holds.map((hold) => {
    const update = (change) => setHolds(state.holds.map((h) => h.id === hold.id ? { ...h, ...change } : h));
    const kind = el('select', { ariaLabel: `What the date means for ${hold.title}`, onchange: () => update({ kind: kind.value }) },
      [['estimate', 'May be ready'], ['pickup', 'Pick up or borrow by'], ['due', 'Due back']].map(([value, textContent]) => el('option', { value, textContent })));
    kind.value = hold.kind;
    const date = el('input', {
      type: 'date', value: hold.date, ariaLabel: `Date for ${hold.title}`,
      onchange: () => date.value ? update({ date: date.value }) : showHolds(),
    });
    const late = hold.kind !== 'estimate' && hold.date < today ? 'overdue' : '';
    return el('li', {},
      el('div', {}, hold.url ? link(hold.url, hold.title) : el('span', { textContent: hold.title }),
        everyone() ? el('span', { className: 'who', textContent: person(hold.profile)?.name || '' }) : null,
        el('small', { className: late ? 'error' : '', textContent: [hold.format, hold.library, late].filter(Boolean).join(', ') })),
      el('div', { className: 'controls' }, kind, date,
        link(googleCalendarUrl(forCalendar(hold)), 'Add to Google Calendar'),
        el('button', {
          textContent: 'Remove', ariaLabel: `Remove ${hold.title} from my dates`,
          onclick: () => { setHolds(state.holds.filter((h) => h.id !== hold.id)); showBooks(); },
        })));
  }));
  if (!holds.length) $('holds').append(el('p', { textContent: 'No dates yet. Add one from a book above, or type one in below.' }));
}

$('loan-form').onsubmit = (event) => {
  event.preventDefault();
  setHolds([...state.holds, {
    id: `typed-${newId()}`, title: $('loan-title').value.trim(), author: '', format: '', library: state.branch, url: '',
    kind: $('loan-kind').value, date: $('loan-date').value, profile: $('loan-person').value,
  }]);
  $('loan-title').value = '';
};

$('ics').onclick = () => {
  const shown = state.holds.filter((h) => everyone() || person().guest || h.profile === state.active);
  const url = URL.createObjectURL(new Blob([icsFile(shown.map(forCalendar))], { type: 'text/calendar' }));
  el('a', { href: url, download: 'library-dates.ics' }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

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

$('branch-form').onsubmit = async (event) => {
  event.preventDefault();
  const branch = $('branch').value.trim();
  const say = (text) => { $('branch-status').textContent = text; };
  const use = (value) => { state.branch = value; save({ branch: value }); showBooks(); };
  if (!branch) { use(''); return say('No branch: print is checked across the whole network.'); }
  say('Checking the name with the catalog…');
  try {
    const known = await atCatalogPace(() => branchExists(printLibrary(), branch), (wait) => say(`The catalog can be asked again in ${duration(wait)}. Waiting…`));
    if (!known) return say('The catalog lists no print books on the shelf under that name. Pick a name from the list.');
    use(branch);
    say(`Saved. Print is checked on the shelf at ${branch}.`);
  } catch (error) {
    if (error instanceof CatalogRefused && BRANCHES.includes(branch)) {
      use(branch);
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
  showPeople();
  showLibraries();
  showBooks();
  showHolds();
}

await dropOldAnswers();
await loadAnswers();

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

$('branches').append(...BRANCHES.map((value) => el('option', { value })));
$('branch').value = state.branch;
$('alerts').checked = state.alerts;
$('auto').checked = state.auto;
$('corner').checked = state.corner;
$('loan-date').value = addDays(isoDate(new Date()), LOAN_DAYS);
$('settings').open = !state.libraries.length || params.has('settings');
// Without a library nothing works, so a new reader meets that step first.
if (!state.libraries.length) $('people').before($('settings'));
render();
showNews();
if (params.has('settings')) $('settings').scrollIntoView();
if (params.get('find')) quickCheck(params.get('find'));

// Books checked on Goodreads pages in other tabs show up here too.
chrome.storage.onChanged.addListener((changes) => {
  for (const [key, { newValue }] of Object.entries(changes)) {
    if (key.startsWith(LOOKUP) && newValue) state.answers[key] = newValue;
    // A library chosen on a Goodreads page or in the popup.
    if (key === 'libraries' && JSON.stringify(newValue) !== JSON.stringify(state.libraries)) { state.libraries = newValue || []; render(); }
  }
});
document.addEventListener('visibilitychange', () => { if (!document.hidden) showBooks(); });
