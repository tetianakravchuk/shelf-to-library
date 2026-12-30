import { parseGoodreadsUser } from './lib/goodreads.js';
import { loadState } from './lib/store.js';

const { el, send, STYLE, chooser, lines, Checker } = stlUi;
const FILES = ['page-books.js', 'ui.js', 'content.js'];
const AT_ONCE = 20;
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const onGoodreads = Boolean(tab?.url?.startsWith('https://www.goodreads.com/'));

const root = document.getElementById('root').attachShadow({ mode: 'open' });
const text = el('input', { placeholder: 'Any book: Wonder by R.J. Palacio', ariaLabel: 'Check any book', maxLength: 200 });
const typed = el('div', { role: 'status' });
const libraries = el('div');
const page = el('div');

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
  el('style', { textContent: `${STYLE} header { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; } header b { flex: 1; font-size: 16px; } h2 { font-size: 14px; margin: 12px 0 6px; }` }),
  el('header', {}, el('b', { textContent: 'Shelf to Library' }), el('button', { textContent: 'Open my books', onclick: () => openApp() })),
  libraries,
  el('form', { onsubmit: (event) => { event.preventDefault(); checkText(); } }, text, el('button', { textContent: 'Check' })),
  typed, page);

async function showLibraries() {
  const { libraries: mine } = await loadState();
  libraries.replaceChildren(...(mine.length
    ? [el('p', {}, `Checking at ${mine.map((l) => l.name).join(', ')} `, el('button', { textContent: 'Change', onclick: () => openApp(true) }))]
    : [el('p', {}, el('b', { textContent: 'First, choose your library' })), chooser(async () => { await showLibraries(); showPage(); })]));
  return mine.length;
}

/** Tabs that were open before the extension was installed or updated do not have its script yet. */
async function readPage() {
  const ask = () => chrome.tabs.sendMessage(tab.id, { type: 'page-books' });
  try { return await ask(); } catch { /* not there yet */ }
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: FILES });
  for (let i = 0; i < 6; i++) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    const books = await ask();
    if (books.length) return books;
  }
  return [];
}

async function showPage() {
  if (!onGoodreads) return page.replaceChildren(el('p', {}, el('small', { textContent: 'On other websites, highlight a book’s title and then press this icon.' })));
  page.replaceChildren(el('h2', { textContent: 'On this page' }), el('p', { textContent: 'Reading this page…' }));
  let books = [];
  try { books = await readPage(); } catch { return page.replaceChildren(el('p', { textContent: 'This page could not be read. Reload it and press the icon again.' })); }
  if (!books.length) return page.replaceChildren(el('p', { textContent: 'No book with a title and an author was found on this page. Type one above, or open a book.' }));
  const checker = new Checker(() => { if (checker.libraries) page.replaceChildren(el('h2', { textContent: 'On this page' }), ...checker.draw()); else page.replaceChildren(); });
  await checker.add(books);
  await checker.check(checker.todo().slice(0, AT_ONCE));
}

const ready = await showLibraries();
showPage();
if (!onGoodreads && tab?.id) {
  try {
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => String(getSelection()) });
    text.value = result.replace(/\s+/g, ' ').trim().slice(0, 200);
    if (text.value && ready) checkText();
  } catch { /* Chrome's own pages cannot be read */ }
}
