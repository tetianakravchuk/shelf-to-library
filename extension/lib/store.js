import { upgradeUrl } from './libraries.js';

export const newId = () => crypto.randomUUID().slice(0, 8);
export const FORMATS = ['print', 'ebook', 'audiobook'];
export const libraryId = (l) => `${l.system}:${l.key}`;

// Change a prefix when its saved answers change shape, so that old ones are dropped.
export const LOOKUP = 'lookup7:';
export const PRINT = 'print1:';
export const BOOKS = 'books:';
const KEEP_MS = 30 * 86400e3;

export const lookupKey = (library, book) => `${LOOKUP}${libraryId(library)}:${book.id}`;
export const printKey = (library, branch, book) => `${PRINT}${library.key}:${branch || '*'}:${book.id}`;

/**
 * The libraries for a copy with nothing saved yet: the ones kept with the Chrome profile from an earlier install,
 * or else the ones that came with this copy. An emptied list stays empty.
 */
async function firstLibraries() {
  try {
    const { libraries, branch } = await chrome.storage.sync.get(['libraries', 'branch']);
    if (libraries?.length) return { libraries, branch: branch || '' };
  } catch { /* sync is off or full */ }
  const response = await fetch(chrome.runtime.getURL('starting-libraries.json'));
  return { libraries: await response.json(), branch: '' };
}

/** Loads everything, and turns data saved by versions before 0.2 into the family layout. */
export async function loadState() {
  const saved = await chrome.storage.local.get({
    libraries: null, holds: [], profiles: null, branch: '', alerts: true, auto: true, corner: true, active: 'all', user: '', shelf: 'to-read',
  });
  if (!saved.libraries) {
    // Not saved here until the list is changed: the Chrome profile's own list may arrive a little later.
    Object.assign(saved, await firstLibraries());
  }
  const state = {
    libraries: saved.libraries, branch: saved.branch, alerts: saved.alerts, auto: saved.auto, corner: saved.corner, active: saved.active,
    profiles: saved.profiles || [{ id: 'me', name: 'Me', source: 'goodreads', user: saved.user, shelf: saved.shelf || 'to-read', formats: FORMATS }],
  };
  if (!saved.profiles) state.active = 'me';
  state.holds = saved.holds.map((hold) => ({ ...hold, url: upgradeUrl(hold.url || ''), profile: hold.profile || 'me' }));
  if (!saved.profiles) await chrome.storage.local.set({ profiles: state.profiles, holds: state.holds, active: state.active });
  return state;
}

export async function dropOldAnswers() {
  const all = await chrome.storage.local.get(null);
  const old = Object.keys(all).filter((key) => {
    if (!/^(lookup|print)\d*:/.test(key)) return false;
    return !(key.startsWith(LOOKUP) || key.startsWith(PRINT)) || Date.now() - all[key].at > KEEP_MS;
  });
  if (old.length) await chrome.storage.local.remove(old);
}
