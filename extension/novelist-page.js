// Finds the books on NoveList, the reading advice many libraries offer at research.ebsco.com. It answers the same
// questions as page-books.js does for Goodreads. The site holds other databases too; those pages are left alone.
globalThis.stlPage = (() => {
  const clean = (text) => (text || '').replace(/\s+/g, ' ').trim();
  const isNoveList = () => /novelist/i.test(document.title);
  /** Series, authors and curated lists look the same as books, except for this word. */
  const isBook = (node) => /^(e-?|audio)?book$/i.test(clean(node?.textContent));

  /** "Lark, Maren E., 1980-" and "Lark, Maren, (Illustrator)" -> "Maren E. Lark" */
  function person(text) {
    const [last, ...rest] = clean(text).split(',').map((part) => part.trim());
    const first = rest.find((part) => part && !/\d|^\(/.test(part));
    return clean(`${first || ''} ${last}`).replace(/\s*\([^()]*\)$/, '');
  }

  /** NoveList has no number that is the same on every page, so a book is known by its title and author. */
  function named(title, author) {
    const book = { title: clean(title).replace(/\s+:/g, ':'), author: person(author) };
    const id = `${book.title} ${book.author}`.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').slice(0, 180);
    return book.title ? { id: `nl-${id}`, ...book } : null;
  }

  /** The book this page is about, and the part of the page that names it. */
  function mainBook() {
    const heading = document.querySelector('.novelist-hero__title-container');
    if (!heading || !isNoveList() || !isBook(heading.querySelector('.novelist-hero__publicationtype'))) return null;
    const book = named(heading.querySelector('.novelist-hero__title')?.textContent, heading.querySelector('a')?.textContent);
    return book && { book, heading };
  }

  const LAYOUTS = [
    // Search results
    { box: '[data-auto="search-result-item"]', type: '[data-auto="article-type"]', title: '[data-auto="result-item-title"]', author: '[data-auto="result-item-metadata-content--contributors"] a', row: true },
    // Books in a curated list
    { box: '.novelist-individual-result-block', type: '.novelist-individual-result-block__publication-type', title: '.novelist-individual-result-block__title', author: '[data-testid$="-author-names"]', row: true },
    // Covers in the rows on the home page
    { box: '[data-auto="title-record-card"]', title: 'h3', author: '[data-auto="title-record-card-author"]' },
    // Read-alikes: covers that show title and author when the mouse is on them
    { box: '[data-testid="novelist-cover-hover"]', title: '.novelist-alikes__cover-hover-text > :first-child', author: '.novelist-alikes__cover-hover-author', cover: '[data-testid="novelist-cover-hover-image"]' },
  ];

  /** Every place that shows a book. The rows of covers repeat some books, and each copy gets its badge. */
  function findBooks(root) {
    if (!isNoveList()) return [];
    return LAYOUTS.flatMap(({ box, type, title, author, cover, row }) => [...root.querySelectorAll(box)].flatMap((node) => {
      if (type && !isBook(node.querySelector(type))) return [];
      const heading = node.querySelector(title);
      // The badge may stand inside the heading, so read the link where there is one.
      const name = row ? (heading?.querySelector('a') || heading?.closest('a') || heading)?.textContent : heading?.getAttribute('aria-label') || heading?.textContent;
      const book = named(name, node.querySelector(author)?.textContent.replace(/^\s*Author:/, ''));
      const place = cover ? node.querySelector(cover) : row ? (heading?.closest('a')?.parentElement || heading) : node;
      return book?.author && place ? [{ book, place, cover: !row, over: Boolean(cover), under: Boolean(cover), row: row ? node : null }] : [];
    }));
  }

  return { mainBook, findBooks, namelessBooks: () => [], changesPages: true, ready: () => true };
})();
