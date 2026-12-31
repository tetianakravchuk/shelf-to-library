/** Websites that are read only after the reader turns each one on. Chrome asks for the access then. */
export const STORES = {
  amazon: { name: 'Amazon', origins: ['https://www.amazon.com/*'] },
  barnesandnoble: { name: 'Barnes & Noble', origins: ['https://www.barnesandnoble.com/*'] },
  bookshop: { name: 'Bookshop.org', origins: ['https://bookshop.org/*'] },
};
/** Reading advice from the library. Its pages get the same answers and badges as Goodreads. */
export const NOVELIST = { name: 'NoveList', origins: ['https://research.ebsco.com/*'], files: ['novelist-page.js', 'ui.js', 'content.js'] };
export const isNoveList = (url = '') => url.startsWith('https://research.ebsco.com/');
export const isStore = (url = '') => Object.values(STORES).some((s) => url.startsWith(s.origins[0].slice(0, -1)));
