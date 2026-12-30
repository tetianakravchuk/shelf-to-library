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

// Copies from before 0.6 came with these three and kept them unsaved until the list was changed.
const BEFORE_06 = [
  { system: 'overdrive', key: 'cwmars', name: 'CW MARS', place: 'North Grafton, MA' },
  { system: 'overdrive', key: 'bpl', name: 'Boston Public Library', place: 'Boston, MA' },
  { system: 'overdrive', key: 'ocln', name: 'Old Colony Library Network', place: 'Braintree, MA' },
];

/** The list kept with the Chrome profile from an earlier install, if there is one. */
async function syncedLibraries() {
  try {
    const { libraries, branch } = await chrome.storage.sync.get(['libraries', 'branch']);
    if (libraries?.length) return { libraries, branch: branch || '' };
  } catch { /* sync is off or full */ }
  return null;
}

/** Loads everything, and turns data saved by versions before 0.2 into the family layout. */
export async function loadState() {
  const saved = await chrome.storage.local.get({
    libraries: null, holds: [], profiles: null, branch: '', alerts: true, auto: true, corner: true, active: 'all', user: '', shelf: 'to-read', setup: '',
  });
  // `setup` is "new" until the welcome page is done. Copies from before 0.6 have data but no such mark.
  const isOld = !saved.setup && Boolean(saved.profiles || saved.libraries || saved.holds.length || saved.user);
  if (!saved.libraries) {
    const synced = await syncedLibraries();
    if (synced) Object.assign(saved, synced); // not saved here: the Chrome profile's own list may still change
    else if (isOld && saved.profiles) await chrome.storage.local.set({ libraries: saved.libraries = BEFORE_06 });
    else saved.libraries = [];
  }
  if (!saved.setup) await chrome.storage.local.set({ setup: saved.setup = isOld ? 'done' : 'new' });
  const state = {
    libraries: saved.libraries, branch: saved.branch, alerts: saved.alerts, auto: saved.auto, corner: saved.corner, active: saved.active, setup: saved.setup,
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
