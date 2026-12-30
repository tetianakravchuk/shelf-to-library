/** Websites that are read only after the reader turns each one on. Chrome asks for the access then. */
export const STORES = {
  amazon: { name: 'Amazon', origins: ['https://www.amazon.com/*'] },
  barnesandnoble: { name: 'Barnes & Noble', origins: ['https://www.barnesandnoble.com/*'] },
  bookshop: { name: 'Bookshop.org', origins: ['https://bookshop.org/*'] },
};
export const isStore = (url = '') => Object.values(STORES).some((s) => url.startsWith(s.origins[0].slice(0, -1)));
