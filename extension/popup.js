import { parseGoodreadsUser } from './lib/goodreads.js';
import { dayName, thisWeek, whatToDo } from './lib/calendar.js';
import { LIBBY_ACCESS, LIBBY_SHELF, newItems } from './lib/libby.js';
import { viewPlan } from './lib/pairs.js';
import { isNoveList, NOVELIST } from './lib/sites.js';
import { loadState } from './lib/store.js';
import { dueSteps, loadYear } from './lib/year.js';

const { el, send, count, STYLE, chooser, lines, Checker } = stlUi;
const AT_ONCE = 20;
const WEEK_ROWS = 6;
const PANEL = document.body.classList.contains('panel'); // the same window at the side, where it stays open
let tab, onGoodreads, onNoveList;
async function seeTab() {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  onGoodreads = Boolean(tab?.url?.startsWith('https://www.goodreads.com/'));
  onNoveList = isNoveList(tab?.url) && await chrome.permissions.contains({ origins: NOVELIST.origins });
}
await seeTab();

/** Moves over to the side panel with one plan on top. Chrome allows this only straight after a click. */
function keepOpen(id = '') {
  if (!PANEL) chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => { /* stays as it is */ });
  return chrome.storage.local.set({ panelFocus: id });
}
stlUi.guide.open = keepOpen;

const root = document.getElementById('root').attachShadow({ mode: 'open' });
const text = el('input', { placeholder: 'Any book: Wonder by R.J. Palacio', ariaLabel: 'Check any book', maxLength: 200 });
const typed = el('div', { role: 'status' });
const week = el('section');
const libraries = el('div');
const page = el('div');
const pages = el('nav', { ariaLabel: 'Pages', hidden: true });

function openApp(settings) {
  const user = onGoodreads && !settings ? parseGoodreadsUser(tab.url) : null;
  const shelf = user && new URL(tab.url).searchParams.get('shelf');
  const query = settings ? '?settings=1' : user ? `?${new URLSearchParams({ user, ...(shelf ? { shelf } : {}) })}` : '';
  chrome.tabs.create({ url: chrome.runtime.getURL(`app.html${query}`) });
}

async function checkText() {
  if (!text.value.trim()) return;
  typed.replaceChildren(el('p', { textContent: 'Checking…' }));
  const reply = await send({ type: 'check-text', text: text.value.trim() });
  if (reply && !reply.libraries) return typed.replaceChildren(el('p', { textContent: 'Choose your library first.' }));
  const answer = reply?.books[0];
  typed.replaceChildren(...(answer && answer.kind !== 'unchecked' ? [el('p', {}, el('b', { textContent: answer.title }), answer.author ? ` by ${answer.author}` : ''), ...lines(answer)]
    : [el('p', { textContent: 'The library did not answer. Try again in a minute.' })]));
}

root.append(
  el('style', { textContent: `${STYLE} header { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; } header b { flex: 1; font-size: 16px; } h2 { font-size: 14px; margin: 12px 0 6px; }
    nav { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 12px; } nav button { flex: 1 1 auto; padding: 6px 4px; font-size: 13px; }
    section { border-top: 1px solid #dce1dd; margin: 12px 0; padding-top: 12px; } section:empty { display: none; } section h2 { margin-top: 0; }
    .day { font-weight: 600; margin: 8px 0 2px; }   .at { border-top: 1px solid #dce1dd; padding-top: 10px; margin-top: 12px; color: #5b6760; font-size: 13px; } .late { color: #a3261b; } .due { padding: 2px 0; } .keep { width: 100%; margin-bottom: 10px; } .task { display: flex; justify-content: space-between; align-items: center; gap: 10px; border-top: 1px solid #dce1dd; padding: 8px 0; } .task b, .task small { display: block; } .task button { flex: none; } .lead h3 { font-size: 16px; margin: 4px 0; } .who { display: inline-block; border: 1px solid #aebbb3; border-radius: 10px; padding: 0 8px; font-size: 12px; margin-left: 6px; }` }),
  el('header', {}, el('b', { textContent: 'Shelf to Library' }), el('button', { className: 'main', textContent: 'Open my books', onclick: () => openApp() })),
  PANEL ? '' : el('button', { className: 'keep', textContent: 'Keep this open beside the page', onclick: async () => { await keepOpen(); window.close(); } }),
  pages,
  el('form', { onsubmit: (event) => { event.preventDefault(); checkText(); } }, text, el('button', { textContent: 'Check' })),
  typed, week, page, libraries);

const openPage = (url) => chrome.tabs.create({ url });
const PAGES = { year: 'My year', toddler: 'Toddler', soon: 'Coming soon', orders: 'On order', dates: 'Dates' };
const openDates = () => openPage(chrome.runtime.getURL('app.html?dates=1'));

/** What to pick up, borrow or take back in the next seven days, and for whom. */
async function showWeek() {
  const { holds, profiles, libraries: mine } = await loadState();
  const { libby, libbySkipped = [], soon: upcoming, pairs = [] } = await chrome.storage.local.get(['libby', 'libbySkipped', 'soon', 'pairs']);
  const coming = upcoming?.fresh?.length || 0;
  const libbyOn = await chrome.permissions.contains(LIBBY_ACCESS);
  if (!mine.length && !holds.length) return week.replaceChildren(); // a new reader chooses a library first
  const fresh = newItems(libby?.items || [], holds, libbySkipped).filter((item) => item.kind !== 'estimate').length;
  const soon = thisWeek(holds);
  const yearViews = (await loadYear())?.views || [];
  const pairViews = pairs.map((p) => viewPlan(p, libbyOn ? libby : null));
  const due = [...pairViews.filter((v) => v.due), ...dueSteps(yearViews)];
  const { panelFocus } = await chrome.storage.local.get('panelFocus');
  // At the side one plan stands on top with its steps, also just after its last step; the others wait below.
  const lead = PANEL && ([...pairViews, ...yearViews.map((x) => x.view)].find((v) => v.id === panelFocus && !['done', 'gone'].includes(v.kind)) || due[0]);
  stlUi.guide.shown = lead?.id || ''; // the page's part below does not say it again
  const rest = due.filter((v) => v !== lead && v.id !== lead?.id);
  const task = (v) => el('div', { className: 'task' }, el('div', {}, el('b', { textContent: v.title }), el('small', { textContent: v.steps.length > 1 ? v.steps.find((s) => !s.ticked).do : v.text })),
    el('button', { className: 'main', textContent: 'Show me how', ariaLabel: `Show me how: ${v.title}`, onclick: async () => { await keepOpen(v.id); if (!PANEL) window.close(); } }));
  const rows = [...(lead ? [el('div', { className: 'lead' }, el('h3', { textContent: lead.title }), stlUi.planBox(lead))] : []), ...(lead && rest.length ? [el('div', { className: 'day', textContent: lead.due ? 'After this' : 'Next' })] : []), ...rest.slice(0, WEEK_ROWS).map(task)];
  let day = '';
  for (const hold of soon.slice(0, WEEK_ROWS)) {
    const name = dayName(hold.date);
    if (name !== day) rows.push(el('div', { className: `day ${name === 'Overdue' ? 'late' : ''}`, textContent: day = name }));
    const who = profiles.length > 1 && (profiles.find((p) => p.id === hold.profile)?.name || 'Family');
    rows.push(el('div', { className: 'due' }, `${whatToDo(hold).replace(/ by$/, '')}: `,
      hold.url ? el('a', { href: hold.url, target: '_blank', rel: 'noreferrer', textContent: hold.title }) : hold.title, who ? el('span', { className: 'who', textContent: who }) : null));
  }
  if (rest.length > WEEK_ROWS) rows.push(el('p', {}, el('button', { textContent: 'All steps', onclick: () => openPage(chrome.runtime.getURL('app.html#/year')) })));
  const more = soon.length - WEEK_ROWS;
  const read = libbyOn && libby ? `Libby read ${new Date(libby.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}. ` : '';
  week.replaceChildren(el('h2', { textContent: due.length ? 'To do now' : 'This week' }),
    ...(rows.length ? rows : [el('p', { textContent: holds.length ? 'Nothing to pick up or take back.' : 'No dates saved yet.' })]),
    ...(more > 0 ? [el('p', {}, el('small', { textContent: `and ${count(more, 'more date')}` }))] : []),
    ...(fresh ? [el('p', {}, el('b', { textContent: `${count(fresh, 'new date')} from Libby ` }), el('button', { className: 'main', textContent: 'Show', onclick: openDates }))] : []),
    ...(coming ? [el('p', {}, el('b', { textContent: `${count(coming, 'coming book')} to put on hold ` }), el('button', { className: 'main', textContent: 'Show', onclick: () => openPage(chrome.runtime.getURL('app.html?soon=1')) }))] : []),
    el('p', {}, el('small', {}, read,
      libbyOn ? el('a', { href: LIBBY_SHELF, target: '_blank', rel: 'noreferrer', textContent: 'Open Libby to update' }) : el('button', { textContent: 'Get due dates from Libby', onclick: openDates }),
      ' ', holds.length ? el('button', { textContent: 'All dates', onclick: openDates }) : null)));
}

async function showLibraries() {
  const { libraries: mine } = await loadState();
  pages.hidden = !mine.length;
  libraries.replaceChildren(...(mine.length
    ? [el('p', { className: 'at' }, `Checking at ${mine.map((l) => l.name).join(', ')} `, el('button', { textContent: 'Change', onclick: () => openApp(true) }))]
    : [el('p', {}, el('b', { textContent: 'First, choose your library' })), chooser(async () => { await showLibraries(); showPage(); })]));
  return mine.length;
}

/** Tabs that were open before the extension was installed or updated do not have its script yet. */
async function readPage() {
  const ask = () => chrome.tabs.sendMessage(tab.id, { type: 'page-books' });
  try { return await ask(); } catch { /* not there yet */ }
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: onNoveList ? NOVELIST.files : ['page-books.js', 'ui.js', 'content.js'] });
  for (let i = 0; i < 6; i++) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    const books = await ask();
    if (books.length) return books;
  }
  return [];
}

let pageRun = 0;
async function showPage() {
  const run = ++pageRun;
  if (isNoveList(tab?.url) && !onNoveList) {
    // Chrome shows its question only right after a click, so nothing may come before this.
    const turnOn = async () => { if (await chrome.permissions.request({ origins: NOVELIST.origins })) { if (PANEL) { await seeTab(); showPage(); } else window.close(); } }; // the page itself is started by background.js
    return page.replaceChildren(el('h2', { textContent: 'NoveList' }), el('p', { textContent: 'See what your libraries have, next to every book here.' }), el('button', { className: 'main', textContent: 'Turn on for NoveList', onclick: turnOn }));
  }
  if (!onGoodreads && !onNoveList) return page.replaceChildren(el('p', {}, el('small', { textContent: PANEL ? 'Open a book on Goodreads, and your libraries’ answer shows up here.' : 'On other websites, highlight a book’s title and then press this icon.' })));
  page.replaceChildren(el('h2', { textContent: 'On this page' }), el('p', { textContent: 'Reading this page…' }));
  let books = [];
  try { books = await readPage(); if (run !== pageRun) return; } catch { return page.replaceChildren(el('p', { textContent: 'This page could not be read. Reload it and press the icon again.' })); }
  if (!books.length) return page.replaceChildren(el('p', { textContent: 'No book with a title and an author was found on this page. Type one above, or open a book.' }));
  const checker = new Checker(() => { if (run !== pageRun) return; if (checker.libraries) page.replaceChildren(el('h2', { textContent: 'On this page' }), ...checker.draw()); else page.replaceChildren(); });
  await checker.add(books);
  await checker.check(checker.todo().slice(0, AT_ONCE));
}

pages.append(...Object.entries(PAGES).map(([id, name]) => el('button', { textContent: name, onclick: () => openPage(chrome.runtime.getURL(`app.html#/${id}`)) })));
showWeek();
const ready = await showLibraries();
showPage();
if (PANEL) {
  let soon;
  const follow = () => { clearTimeout(soon); soon = setTimeout(async () => { const before = tab?.url; await seeTab(); if (tab?.url !== before) showPage(); }, 400); };
  chrome.tabs.onActivated.addListener(follow);
  chrome.tabs.onUpdated.addListener((id, { status }) => { if (status === 'complete') follow(); });
}
let redraw;
chrome.storage.onChanged.addListener((changes) => {
  if (['pairs', 'year', 'libby', 'holds', 'panelFocus'].some((key) => key in changes)) { clearTimeout(redraw); redraw = setTimeout(showWeek, 150); }
});
if (!PANEL && !onGoodreads && !onNoveList && tab?.id) {
  try {
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => String(getSelection()) });
    text.value = result.replace(/\s+/g, ' ').trim().slice(0, 200);
    if (text.value && ready) checkText();
  } catch { /* Chrome's own pages cannot be read */ }
}
