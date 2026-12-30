// On Goodreads: the answer under a book page's title, a badge on every other book, and a corner button with the whole list.
(() => {
  // After an update this file runs again in tabs that are already open; the earlier copy has to let go first.
  globalThis.stlStop?.();
  const { bookId, clean, findBooks, namelessBooks } = stlPage;
  const { el, link, waitText, send, STYLE, chooser, lines, Checker } = stlUi;
  const HOST = 'shelf-to-library-check';
  const CORNER = 'shelf-to-library-corner';
  document.querySelectorAll(`#${HOST}, #${CORNER}, #shelf-to-library-bar, [data-shelf-to-library]`).forEach((n) => n.remove());

  let entries = [];
  let main = null; // the book this page is about
  let only = false;
  let open = false;
  let hidden = false;
  const checker = new Checker(() => draw());

  // Under the title of a book page

  function bookPage() {
    const heading = document.querySelector('.BookPageTitleSection');
    const title = document.querySelector('h1[data-testid="bookTitle"]');
    const id = bookId(location.pathname);
    if (!heading || !title || !id) { main = null; return; }
    if (main?.id !== id) printNote = '';
    if (main?.id !== id) main = { id, title: clean(title.textContent), author: clean(document.querySelector('.ContributorLink__name')?.textContent) };
    const old = document.getElementById(HOST);
    if (old?.dataset.book === id) return;
    old?.remove();
    const host = el('div', { id: HOST });
    host.dataset.book = id;
    host.style.cssText = 'display: block; margin: 8px 0;';
    host.attachShadow({ mode: 'open' });
    heading.after(host);
  }

  function drawMain() {
    const root = document.getElementById(HOST)?.shadowRoot;
    if (!main || !root) return;
    const answer = checker.known.get(main.id);
    if (!checker.libraries) {
      if (checker.libraries === 0 && !root.querySelector('.find')) root.replaceChildren(el('style', { textContent: STYLE }), el('p', { textContent: 'Choose your library to see if it has this book:' }), chooser());
      return;
    }
    const waiting = !answer || (checker.busy > 0 && !answer.fresh);
    root.replaceChildren(el('style', { textContent: STYLE }), ...(waiting ? [el('p', { textContent: 'Checking your library…' })] : [
      ...lines(answer, printNote), checker.message && !answer.fresh ? el('p', { textContent: checker.message }) : null,
      el('button', { textContent: answer.kind === 'unchecked' ? 'Check my library' : 'Check again', onclick: () => { checker.check([main], true); checkPrint(true); } })].filter(Boolean)));
  }

  // Print at a catalog that must be asked slowly: only for the book whose page is open.

  let printNote = '';
  let printFor = null;
  async function checkPrint(asked = false) {
    const book = main;
    const answer = book && checker.known.get(book.id);
    if (!answer?.printUrl || (answer.print && !answer.print.stale) || (!asked && (printFor === book.id || !checker.auto))) return;
    printFor = book.id;
    printNote = 'Checking the shelf…';
    drawMain();
    const { state, until } = await send({ type: 'check-print', book, asked });
    if (main !== book) return;
    printNote = state === 'paused' ? `The catalog asked for a pause until ${new Date(until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
      : state === 'later' ? 'Not checked, to go easy on the catalog. “Check again” asks it now' : state === 'failed' ? 'The catalog did not answer' : '';
    if (state === 'done') await checker.refresh(book);
    draw();
  }

  // Badges

  const LOOK = { available: ['#dcf1e5', '#14512f'], waitlist: ['#fbeccb', '#674700'], missing: ['#e9ecea', '#4d5852'] };
  function badge(answer, cover, over) {
    const now = [...(answer.onShelf ? ['print'] : []), ...new Set(answer.editions.filter((e) => e.available).map((e) => e.format))];
    const best = answer.editions[0];
    const wait = best ? waitText(best) : '';
    const text = answer.kind === 'available' ? (cover ? (now.join() === 'print' ? 'Print available' : 'Available') : `Available: ${now.join(', ')}`)
      : answer.kind === 'waitlist' ? (!best ? 'Print: checked out' : cover ? wait.replace('about ', 'Wait ') : `Waitlist: ${wait}`)
        : cover ? 'Not found' : 'Not found at my library';
    const href = answer.onShelf && !best?.available ? answer.printUrl : best?.url || answer.printUrl;
    const node = href && answer.kind !== 'missing' ? link(href, text) : el('span', { textContent: text });
    const hours = Math.round((Date.now() - answer.at) / 3600e3);
    node.title = [...answer.editions.map((e) => `${e.library}, ${e.format}: ${e.available ? 'available now' : waitText(e)}`),
      hours < 1 ? 'Checked within the last hour' : hours < 48 ? `Checked ${hours} hours ago` : `Checked ${Math.round(hours / 24)} days ago`].join('\n');
    const [background, color] = LOOK[answer.kind];
    // Goodreads styles every link and span, so start from nothing. Its book cards lie under one big link, so stay above that.
    node.style.cssText = `all: initial; display: table; position: relative; z-index: 3; margin-top: 4px; padding: 1px 7px; border-radius: 5px; font: 600 12px/1.5 system-ui, sans-serif; background: ${background}; color: ${color}; cursor: ${node.href ? 'pointer' : 'default'};`;
    // Covers often sit in boxes of a fixed height, so the badge lies on the cover instead of pushing things down.
    if (over) node.style.cssText += 'margin: -29px 0 7px 4px; box-shadow: 0 1px 4px rgb(0 0 0 / .45);';
    node.dataset.shelfToLibrary = `${answer.id}:${answer.at}`;
    return node;
  }

  function drawBadges() {
    for (const { book, place, cover, over, row } of entries) {
      const answer = checker.known.get(book.id);
      const old = place.querySelector(':scope > [data-shelf-to-library]');
      if (!answer || answer.kind === 'unchecked') old?.remove();
      else if (old?.dataset.shelfToLibrary !== `${book.id}:${answer.at}`) {
        old?.remove();
        place.append(badge(answer, cover, over));
      }
      if (!row) continue;
      const hide = only && answer?.kind !== 'available';
      if (hide !== Boolean(row.dataset.stlHidden)) {
        row.style.display = hide ? 'none' : '';
        if (hide) row.dataset.stlHidden = '1'; else delete row.dataset.stlHidden;
      }
    }
  }

  // The corner button and its list

  let corner;
  let lastCount;
  function drawCorner() {
    const total = checker.books.size;
    const now = checker.count('available');
    const rest = checker.unchecked();
    if (total && checker.libraries !== null) {
      const text = checker.libraries ? String(now || '') : '!';
      if (text !== lastCount) { lastCount = text; send({ type: 'count', text }).catch(() => {}); }
    }
    if (!total || hidden || !checker.corner || checker.libraries === null) { corner?.remove(); return; }
    if (!corner) {
      corner = el('div', { id: CORNER });
      corner.style.cssText = 'position: fixed; left: 16px; bottom: 16px; z-index: 2147483000;';
      corner.attachShadow({ mode: 'open' });
    }
    if (!corner.isConnected) document.body.append(corner);
    const root = corner.shadowRoot;
    if (!checker.libraries && open && root.querySelector('.find')) return; // someone is typing here
    const scroll = root.querySelector('.panel')?.scrollTop || 0;
    const rows = entries.some((e) => e.row);
    const box = el('input', { type: 'checkbox', checked: only, onchange: () => { only = box.checked; drawBadges(); } });
    const toggle = (value) => { open = value; root.replaceChildren(); drawCorner(); root.querySelector('button')?.focus(); };
    root.replaceChildren(el('style', { textContent: `${STYLE}
      .panel { width: 340px; max-width: calc(100vw - 32px); max-height: min(70vh, 560px); overflow: auto; background: #fff; border: 1px solid #aebbb3; border-radius: 10px; box-shadow: 0 6px 24px rgb(0 0 0 / .22); padding: 12px; }
      .top { display: flex; gap: 6px; align-items: center; margin-bottom: 8px; } .top b { flex: 1; }
      .pill { box-shadow: 0 3px 12px rgb(0 0 0 / .25); font-weight: 600; padding: 8px 14px; border-radius: 20px; }` }),
    ...(open ? [el('div', { className: 'panel' },
      el('div', { className: 'top' }, el('b', { textContent: 'At my library' }),
        el('button', { textContent: 'Full list', onclick: () => send({ type: 'open-app' }) }),
        el('button', { textContent: 'Close', onclick: () => toggle(false) })),
      ...(checker.libraries ? [rows ? el('p', {}, el('label', {}, box, ' Show only available books on the page')) : null, ...checker.draw()].filter(Boolean)
        : [el('p', { textContent: 'Choose your library to see which of these books it has:' }), chooser()]),
      el('p', {}, el('button', { textContent: 'Hide until I reload', onclick: () => { hidden = true; drawCorner(); } })))]
      : [el('button', { className: 'main pill', ariaExpanded: 'false', onclick: () => toggle(true),
        textContent: !checker.libraries ? 'Choose my library' : checker.busy > 0 ? `Library: checking, ${now} available` : rest === total ? `Library: ${total} book${total === 1 ? '' : 's'} here`
          : rest ? `Library: ${now} available, ${rest} not checked` : `Library: ${now} of ${total} available` })]));
    if (open) root.querySelector('.panel').scrollTop = scroll;
  }

  const draw = () => { drawMain(); drawBadges(); drawCorner(); };

  // Only books that are on the screen are looked up, so a long page does not send hundreds of requests at once.

  const seen = new Set();
  let working = false;
  async function work() {
    if (working || !checker.auto || checker.refused || !checker.libraries) return;
    working = true;
    while (seen.size && !checker.refused) {
      // The newest come first: after a jump down a long shelf, those are the ones on the screen.
      const books = [...seen].slice(-8);
      books.forEach((id) => seen.delete(id));
      await checker.check(books.map((id) => checker.books.get(id)).filter((b) => b && !checker.known.get(b.id)?.fresh));
    }
    working = false;
  }
  const watcher = new IntersectionObserver((changes) => {
    for (const { target, isIntersecting } of changes) {
      if (isIntersecting) { seen.add(target.dataset.stlBook); watcher.unobserve(target); }
    }
    work();
  });

  // Some covers come without an author. Goodreads' own search box knows it.
  const authors = new Map();
  let naming = false;
  async function nameBooks(books) {
    if (naming) return;
    naming = true;
    for (const { id, title } of books.slice(0, 30)) {
      try {
        const response = await fetch(`/book/auto_complete?${new URLSearchParams({ format: 'json', q: title })}`);
        if (!response.ok) break;
        const found = await response.json();
        const bare = (text) => clean(text).replace(/\s*\([^()]*\)$/, '').toLowerCase();
        // Another edition has another number. "Volume Six" may be "Volume 6" there, so the part before a colon will do.
        const same = found.find((b) => b.bookId === id) || found.find((b) => bare(b.bookTitleBare) === bare(title))
          || found.find((b) => bare(b.bookTitleBare).split(':')[0] === bare(title).split(':')[0]);
        authors.set(id, clean(same?.author?.name));
      } catch { authors.set(id, ''); }
    }
    naming = false;
    if (!stopped) update();
  }

  async function update() {
    bookPage();
    entries = findBooks(document).filter((e) => e.book.id !== main?.id);
    // The same book can win twice, or stand in the side column with its author.
    const nameless = namelessBooks(document);
    for (const { id } of nameless) {
      const named = entries.find((e) => e.book.id === id);
      if (named) authors.set(id, named.book.author);
    }
    for (const { id, title, place } of nameless) {
      if (authors.get(id)) entries.push({ book: { id, title, author: authors.get(id) }, place, cover: true, over: true, row: null });
    }
    const unknown = nameless.filter(({ id }) => !authors.has(id));
    if (unknown.length) nameBooks(unknown);
    try {
      await checker.add([...(main ? [main] : []), ...entries.map((e) => e.book)]);
    } catch { return; /* the extension was updated while this page was open */ }
    if (main && !checker.known.get(main.id)?.fresh && !tried.has(main.id)) { tried.add(main.id); seen.add(main.id); }
    for (const { place, book } of entries) {
      if (place.dataset.stlBook === book.id) continue;
      place.dataset.stlBook = book.id;
      watcher.observe(place);
    }
    draw();
    work();
    checkPrint().catch(() => {});
  }
  const tried = new Set();

  // Goodreads draws and swaps pages without reloading, and long shelves load more books while you scroll.
  let queued = false;
  const later = (ms) => {
    if (queued) return;
    queued = true;
    setTimeout(() => { queued = false; if (!stopped) update(); }, ms);
  };
  let stopped = false;
  const redraws = new MutationObserver(() => later(500));
  const settingsChanged = (changes, area) => {
    if (area !== 'local' || !(changes.libraries || changes.corner || changes.auto)) return;
    checker.reload().then(() => {
      if (changes.libraries) checker.todo().slice(0, 20).forEach((b) => seen.add(b.id));
      work();
    }, () => {});
  };
  const asked = (message, sender, reply) => { if (message.type === 'page-books') reply([...(main ? [main] : []), ...entries.map((e) => e.book)]); };

  globalThis.stlStop = () => {
    stopped = true;
    redraws.disconnect();
    watcher.disconnect();
    try { chrome.storage.onChanged.removeListener(settingsChanged); chrome.runtime.onMessage.removeListener(asked); } catch { /* already cut off */ }
    document.querySelectorAll('[data-stl-book]').forEach((n) => delete n.dataset.stlBook);
  };

  chrome.storage.onChanged.addListener(settingsChanged);
  chrome.runtime.onMessage.addListener(asked);
  redraws.observe(document.body, { childList: true, subtree: true });
  // The newer pages need a moment to start up; changing them before that can confuse them.
  later(document.querySelector('.BookPageTitleSection, ul.Books, [data-reactid], [data-react-class]') ? 1500 : 0);
})();
