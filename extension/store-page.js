// Runs on a bookstore's pages, only after the reader turned that store on. It reads the title and author of the one book
// a page is about, and shows a small button with what the libraries have. Lists and other goods are left alone.
(() => {
  if (globalThis.stlStore) return;
  globalThis.stlStore = true;
  const { el, STYLE, lines, waitText } = stlUi;
  const tidy = (node) => (node?.textContent || '').replace(/\s+/g, ' ').trim();

  const READERS = {
    'www.amazon.com': () => {
      // Every product has a title there; only books name an author.
      const person = [...document.querySelectorAll('#bylineInfo .author')].find((n) => /author/i.test(tidy(n.querySelector('.contribution'))));
      return { title: tidy(document.querySelector('#productTitle')), author: tidy(person?.querySelector('a')) };
    },
    'www.barnesandnoble.com': () => {
      if (!location.pathname.startsWith('/w/')) return {};
      return { title: tidy(document.querySelector('h1.product__title')), author: tidy(document.querySelector('.product__contributor a[href*="/authors/"]')).replace(/\s*\([^()]*\)$/, '') };
    },
    'bookshop.org': () => {
      if (!location.pathname.startsWith('/p/books/')) return {};
      return { title: tidy(document.querySelector('h1[data-testid="pdp-title"], h1')), author: tidy(document.querySelector('a[aria-label$="contributor page"]')) };
    },
  };

  /** "Goodnight Moon (Board Book)" and "The Fire: A Novel (Signed Edition)" are named without the edition. */
  const bare = (title) => title.replace(/(\s*\([^()]*\))+$/, '').trim() || title;

  const root = el('div', { id: 'shelf-to-library-store' });
  root.style.cssText = 'position: fixed; left: 16px; bottom: 16px; z-index: 2147483000;';
  const shadow = root.attachShadow({ mode: 'open' });
  let shown = '';
  let open = false;

  function draw(answer) {
    const now = answer.kind === 'available';
    const label = now ? 'Library: available now' : answer.kind === 'waitlist' ? `Library: ${answer.editions[0] ? waitText(answer.editions[0]) : 'checked out'}` : answer.kind === 'missing' ? 'Not at my libraries' : 'Library: no answer';
    const toggle = () => { open = !open; draw(answer); };
    shadow.replaceChildren(el('style', { textContent: `${STYLE}
      .panel { width: 340px; max-width: calc(100vw - 32px); max-height: 60vh; overflow: auto; background: #fff; border: 1px solid #aebbb3; border-radius: 10px; box-shadow: 0 6px 24px #0004; padding: 12px; }
      .top { display: flex; gap: 6px; align-items: center; margin-bottom: 8px; } .top b { flex: 1; }
      .pill { box-shadow: 0 3px 12px #0004; font-weight: 600; padding: 8px 14px; border-radius: 20px; }` }),
    open ? el('div', { className: 'panel' }, el('div', { className: 'top' }, el('b', { textContent: answer.title }), el('button', { textContent: 'Close', onclick: toggle })),
      ...(answer.kind === 'unchecked' ? [el('p', { textContent: 'The library did not answer. Reload the page in a minute.' })] : lines(answer)))
      : el('button', { className: `pill${now ? ' main' : ''}`, ariaExpanded: 'false', textContent: label, onclick: toggle }));
    if (!root.isConnected) document.body.append(root);
  }

  async function look() {
    if (!chrome.runtime?.id) { clearInterval(timer); root.remove(); return; } // the extension was updated or removed
    const { title, author } = READERS[location.host]?.() || {};
    const key = title && author ? `${title}|${author}` : '';
    if (key === shown) return;
    shown = key;
    open = false;
    root.remove();
    if (!key) return;
    try {
      const reply = await chrome.runtime.sendMessage({ type: 'check-store', title: bare(title), author });
      if (shown === key && reply?.libraries) draw(reply.books[0]);
    } catch { /* updated meanwhile */ }
  }
  // Two of the stores change the page without loading it again.
  const timer = setInterval(look, 2000);
  look();
})();
