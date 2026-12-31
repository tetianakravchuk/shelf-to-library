// Runs on libbyapp.com, only after the reader turned it on. It reads the loans and holds that the page itself keeps
// in the browser, and shows a small note. It never reads the sign-in, and never presses anything in Libby.
(() => {
  if (globalThis.stlLibby) return;
  globalThis.stlLibby = true;
  const { el, link, STYLE, count } = stlUi;

  /** The page's own list, or null when it is not there or no longer looks like a list. */
  function list(name) {
    try {
      const { all } = JSON.parse(localStorage.getItem(`dewey:${name}:all`));
      return Array.isArray(all) ? all : null;
    } catch { return null; }
  }

  function readShelf() {
    const [loans, holds, cards] = [list('patron:loan'), list('patron:hold'), list('patron:card')];
    const wanted = new Set([...loans || [], ...holds || []].map((x) => String(x.titleId)));
    return {
      signedIn: Boolean(cards?.length), readable: Boolean(loans && holds),
      loans: (loans || []).map(({ titleId, cardId, websiteId, expireTime }) => ({ titleId, cardId, websiteId, expireTime })),
      holds: (holds || []).map(({ titleId, cardId, websiteId, expireTime, suspendTime, isAvailable, holding }) => ({
        titleId, cardId, websiteId, expireTime, suspendTime,
        // `holding.isAvailable` is about the library's copies. Only the hold's own mark, there when true, means it is ready.
        isAvailable: Boolean(isAvailable), waitDays: holding?.estimatedWaitDays, position: holding?.estimatedPosition,
      })),
      titles: (list('title') || []).filter((t) => wanted.has(String(t.titleId)))
        .map(({ titleId, title, format, creators }) => ({ titleId, title, format, author: Object.values(creators || {})[0]?.[0]?.name })),
      libraries: (list('library') || []).map(({ websiteId, name }) => ({ websiteId, name })),
    };
  }

  const root = el('div', { id: 'shelf-to-library-dates' });
  const shadow = root.attachShadow({ mode: 'open' });
  const box = el('div', { className: 'note', role: 'status' });
  shadow.append(el('style', { textContent: `${STYLE}
    :host { position: fixed; right: 16px; bottom: 96px; z-index: 2147483000; }
    .note > * { display: block; } .note { width: 280px; background: #fff; border: 1px solid #aebbb3; border-radius: 10px; padding: 12px 14px; box-shadow: 0 4px 18px #0003; }
    .note .row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 8px; }` }), box);

  const hide = () => root.remove();
  function show(title, detail, ...buttons) {
    box.replaceChildren(el('b', { textContent: title }), detail ? el('small', { textContent: detail }) : '', el('div', { className: 'row' }, buttons));
    if (!root.isConnected) document.body.append(root);
  }
  const closed = new Set(); // steps the reader has put away on this page
  const button = (textContent, onclick, className = '') => el('button', { textContent, onclick, className });

  function draw(reply) {
    if (!reply) return hide();
    const { deadlines, waiting, changed, unread, signedIn, readable, paused, steps = [] } = reply;
    const close = button('Close', hide);
    if (!signedIn) return show('Sign in to Libby to get your dates', 'Once your library card is here, your due dates show up by themselves.', close);
    if (!readable) return show('Your dates could not be read', 'Libby may have changed its page. The dates you saved stay as they are.', close);
    // They are in Libby to do just this, so a plan's step comes before anything else.
    const step = steps.find((s) => !closed.has(`${s.id}:${s.kind}`));
    if (step) {
      const { steps: parts = [] } = step;
      const now = parts.find((s) => !s.ticked);
      const how = now ? `${parts.length > 1 ? `Step ${parts.indexOf(now) + 1} of ${parts.length}: ${now.do}.` : step.text} ${now.how}` : step.text;
      return show(step.title, how, now ? button('Show the steps', () => { chrome.runtime.sendMessage({ type: 'open-panel', id: step.id }); hide(); }, 'main') : '',
        now && !now.url.endsWith('/shelf/holds') ? link(now.url, now.open) : '',
        step.year ? button('Show them', () => { hide(); chrome.runtime.sendMessage({ type: 'open-year' }); }, 'main') : '',
        button('Close', () => { closed.add(`${step.id}:${step.kind}`); draw(reply); }));
    }
    const missing = unread ? ` ${count(unread, 'loan')} had no date the extension could read. Look at your shelf here.` : '';
    const later = button('Not now', () => { hide(); chrome.runtime.sendMessage({ type: 'libby-skip' }); });
    const open = button('Show them', () => { hide(); chrome.runtime.sendMessage({ type: 'open-dates' }); }, 'main');
    if (deadlines) return show(`Add ${count(deadlines, 'date')} to your calendar?`, `Due dates and holds that are ready.${waiting ? ` Also ${count(waiting, 'waiting hold')}.` : ''}${missing}`, open, later);
    if (waiting) return show(`${count(waiting, 'waiting hold')} found`, `Nothing is due. Add a date for when they may be ready?${missing}`, open, later);
    if (changed) return show(`${count(changed, 'date')} updated from Libby`, `If the old date is on your calendar already, add the new one.${missing}`, button('Show', () => { hide(); chrome.runtime.sendMessage({ type: 'open-dates' }); }, 'main'), close);
    if (paused?.ending) {
      const seen = button('Not now', () => { hide(); chrome.runtime.sendMessage({ type: 'libby-pauses-seen' }); });
      const list = button('Show them', () => { hide(); chrome.runtime.sendMessage({ type: 'open-pauses' }); }, 'main');
      return show(`${count(paused.ending, 'paused hold')} will be lost soon`, `Libby drops a hold after a year of pause. The first ends ${new Date(`${paused.first}T12:00:00`).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })}. Press Unsuspend on the books you want now.${missing}`, list, seen);
    }
    if (missing) return show('Some dates are missing', missing.trim(), close);
    hide();
  }

  let last = '';
  async function look() {
    if (!chrome.runtime?.id) { clearInterval(timer); return hide(); } // the extension was updated or removed
    const shelf = readShelf();
    const text = JSON.stringify(shelf);
    if (text === last) return;
    last = text;
    try { draw(await chrome.runtime.sendMessage({ type: 'libby-shelf', shelf })); } catch { last = ''; }
  }
  // Libby refreshes its lists a few seconds after the page opens, and again after a loan or a renewal.
  const timer = setInterval(look, 3000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { last = ''; look(); } });
  look();
})();
