// Finds the books on any Goodreads page. Goodreads has several generations of page layouts, so this knows a few shapes.
globalThis.stlPage = (() => {
  const bookId = (href) => href?.match(/\/book\/show\/(\d+)/)?.[1];
  const clean = (text) => (text || '').replace(/\s+/g, ' ').trim();
  /** "Sadeqa Johnson (Author & Narrator)" -> "Sadeqa Johnson" */
  const person = (text) => clean(text).replace(/\s*\([^()]*\)$/, '');
  const flip = (name) => name.replace(/^([^,]+),\s*(.+)$/, '$2 $1');
  const TITLE = 'a.bookTitle, a.gr-book__titleLink, a.gcaBookTitle, [data-testid="book-item-title"] a, td.title .value a, a[itemprop="url"]';
  const AUTHOR = 'a.authorName, .ContributorLink__name, .gr-book__authorLink, td.author .value a, [itemprop="author"] [itemprop="name"], a[href*="/author/show/"]';

  /** The author named closest to a link, without walking into a neighbouring book. */
  function authorNear(link, id) {
    for (let box = link.parentElement, i = 0; box && i < 7; box = box.parentElement, i++) {
      if ([...box.querySelectorAll('a[href*="/book/show/"]')].some((a) => bookId(a.getAttribute('href')) !== id)) return '';
      const name = person(box.querySelector(AUTHOR)?.textContent);
      if (name) return box.matches('tr.bookalike') ? flip(name) : name;
    }
    return '';
  }

  /** Cover-only pages keep the author in the script of each cover's tooltip. */
  function tooltipAuthors(root) {
    const authors = new Map();
    for (const { textContent: text } of root.querySelectorAll('script')) {
      if (!text.includes('authorName')) continue;
      const id = bookId(text);
      const name = text.match(/authorName[^>]*>([^<]+)</)?.[1];
      if (id && name) authors.set(id, clean(name.replace(/\\(.)/g, '$1')));
    }
    return authors;
  }

  /** The awards overview shows covers without a link or an author; only the shelf button names the book. */
  function namelessBooks(root) {
    return [...root.querySelectorAll('.category__winnerImageContainer')].flatMap((place) => {
      const title = clean(place.querySelector('img')?.alt);
      const id = place.parentElement?.querySelector('.wtrButtonContainer')?.id.match(/_book_(\d+)$/)?.[1];
      return title && id ? [{ id, title, place }] : [];
    });
  }

  /** Every book whose title and author can be read, once each: { book, place, cover, over, row }. The badge goes at the end of `place`, or over the bottom of the cover. */
  function findBooks(root) {
    const found = new Map();
    let tips;
    for (const link of root.querySelectorAll('a[href*="/book/show/"]')) {
      const id = bookId(link.getAttribute('href'));
      if (!id || (found.has(id) && !found.get(id).cover)) continue;
      const image = link.querySelector('img');
      const label = clean(image?.alt || image?.title);
      const card = link.closest('.BookCard__clickCardTarget');
      const row = link.closest('tr, ul.Books > li');
      if (link.matches(TITLE) && clean(link.textContent)) {
        const title = clean((row?.matches('.bookalike') && link.title) || link.textContent);
        const author = authorNear(link, id);
        if (author) found.set(id, { book: { id, title, author }, place: link.parentElement, cover: false, row });
      } else if (found.has(id)) {
        continue;
      } else if (card) {
        const title = clean(card.querySelector('[data-testid="title"], .BookCard__title')?.textContent);
        const author = clean(card.querySelector('[data-testid="author"], .BookCard__authorName')?.textContent);
        if (title && author) found.set(id, { book: { id, title, author }, place: card.querySelector('.BookCard__content') || card, cover: true, row: null });
      } else if (label && !/^book cover/i.test(label)) {
        const named = authorNear(link, id) || (tips ||= tooltipAuthors(root)).get(id) || '';
        const at = label.lastIndexOf(' by ');
        // "Death by Chocolate" is a title; "Dune by Frank Herbert" is a title and an author.
        const split = at > 0 && (!named || clean(label.slice(at + 4)).toLowerCase() === named.toLowerCase());
        const author = named || (split ? label.slice(at + 4) : '');
        if (author) found.set(id, { book: { id, title: split ? label.slice(0, at) : label, author }, place: link.parentElement, cover: true, over: true, row: null });
      }
    }
    return [...found.values()];
  }

  /** The book this page is about, and the part of the page that names it. */
  function mainBook() {
    const heading = document.querySelector('.BookPageTitleSection');
    const title = document.querySelector('h1[data-testid="bookTitle"]');
    const id = bookId(location.pathname);
    return heading && title && id ? { heading, book: { id, title: clean(title.textContent), author: clean(document.querySelector('.ContributorLink__name')?.textContent) } } : null;
  }

  /** The newer pages need a moment to start up; changing them before that can confuse them. */
  const ready = () => Boolean(document.querySelector('.BookPageTitleSection, ul.Books, [data-reactid], [data-react-class]'));

  return { mainBook, findBooks, namelessBooks, ready };
})();
