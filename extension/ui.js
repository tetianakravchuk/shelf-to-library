// What the Goodreads pages and the popup share: asking for answers, and drawing them.
globalThis.stlUi = (() => {
  const el = (tag, props = {}, ...children) => { const n = Object.assign(document.createElement(tag), props); n.append(...children.flat().filter((c) => c != null)); return n; };
  const link = (href, textContent) => el('a', { href, target: '_blank', rel: 'noreferrer', textContent });
  /** Only a link: hoopla does not let others read what it has. */
  const hoopla = ({ title, author }) => link(`https://www.hoopladigital.com/search?${new URLSearchParams({ q: `${title.replace(/\s*\([^()]*\)\s*$/, '').split(':')[0]} ${(author || '').trim().split(/\s+/).at(-1)}`.trim() })}`, 'Search hoopla');
  const ASK = {
    grafton: 'https://docs.google.com/forms/d/e/1FAIpQLSceZXdHPuPE9DN9te6oqqJyHKqIC7o9c9PMrUNbqKQE6BtO3Q/viewform',
    boston: 'https://bpl.bibliocommons.com/suggested_purchases',
  };
  /** Grafton's form with the book filled in. The numbers are the form's own fields. Audience and contact details stay empty for the reader. */
  const graftonForm = (book, format) => `${ASK.grafton}?${new URLSearchParams({
    usp: 'pp_url', 'entry.1701287182': plainTitle(book), 'entry.1246225463': book.author || '',
    'entry.1758385271': { print: 'Book', ebook: 'eBook', audiobook: 'Electronic Audiobook' }[format],
    ...(/^\d+$/.test(book.id) ? { 'entry.905337895': `https://www.goodreads.com/book/show/${book.id}` } : {}),
  })}`;
  const asking = new Set(); // books whose box is open: pages draw again and again, and it has to stay open
  const plainTitle = (book) => book.title.replace(/\s*\([^()]*#[^()]*\)\s*$/, '');
  /** Opens the libraries' own suggestion pages. Nothing is sent: the reader presses Submit there. `formats` are the ones no library has. */
  function askToBuy(book, libby = [], formats = ['print', 'ebook', 'audiobook']) {
    const words = [plainTitle(book), book.author].filter(Boolean).join(' by ');
    const note = el('small', { role: 'status' });
    const copying = (href, text) => Object.assign(link(href, text), { onclick: () => {
      navigator.clipboard.writeText(words).then(() => { note.textContent = `Copied: ${words}`; }, () => { note.textContent = `Copy this yourself: ${words}`; });
    } });
    const box = el('div', { hidden: !asking.has(words), className: 'ask' },
      el('div', {}, 'Grafton’s form, filled in: ', formats.flatMap((f, i) => [i ? ' or ' : '', link(graftonForm(book, f), { print: 'print book', ebook: 'ebook', audiobook: 'audiobook' }[f])])),
      el('small', { textContent: 'Choose the audience there, add your contact details if you want the hold, and press Submit.' }),
      el('div', {}, copying(ASK.boston, 'Boston’s suggestion page'), ' (sign in, then paste the title: it is copied)'),
      libby.map(({ name, url }) => el('div', {}, link(url, `Search ${name} in Libby`))),
      libby.length ? el('small', { textContent: 'Ebook or audiobook: at the end of Libby’s results tap “deep search”, then “Notify Me”.' }) : null, note);
    const button = el('button', { type: 'button', textContent: 'Ask my library to buy it', ariaExpanded: String(asking.has(words)), onclick: () => { box.hidden = !box.hidden; if (box.hidden) asking.delete(words); else asking.add(words); button.ariaExpanded = String(!box.hidden); } });
    return el('div', {}, button, box);
  }
  const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  /** Days while they are worth counting, then weeks. Our own guesses are never more exact than weeks. */
  const waitText = ({ waitDays, waitIsGuess }) => waitIsGuess || waitDays > 60 ? `about ${count(Math.max(1, Math.round(waitDays / 7)), 'week')}` : `about ${count(Math.max(1, waitDays), 'day')}`;
  /** "1 of 16 copies free, 1 hold" */
  const stock = ({ free, copies, holds }) => [copies && (free == null ? count(copies, 'copy', 'copies') : `${free} of ${count(copies, 'copy', 'copies')} free`), holds ? count(holds, 'hold') : ''].filter(Boolean).join(', ');
  const DAY = 86400e3;
  const at = (e) => e.library.name || e.library;
  /** Said beside a copy that is listed as free while more people wait than copies are free. */
  const MAYBE = 'listed as free, but it may be kept for others';
  /**
   * When could the ebook and the audiobook be had together, and from which libraries? Only Libby's own wait estimates
   * count: a copy without one is never used for a date. Null without both formats; `unknown` names formats nobody can date.
   * `try` is a pair that is listed as free now, with a copy that Libby may not lend; the rest then says what holds if it does not.
   */
  function together(editions, checkedAt, now = Date.now()) {
    const lists = ['ebook', 'audiobook'].map((format) => editions.filter((e) => e.format === format).map((e) => {
      const sure = e.available && !e.maybe;
      const wait = e.maybe ? e.lineDays : e.waitDays;
      return { e, sure, dated: sure || (e.maybe ? Number.isFinite(e.lineDays) : !e.waitIsGuess), day: sure ? now : Math.max(now + DAY, (e.at || checkedAt || now) + (wait || 0) * DAY, !e.available && e.release ? Date.parse(e.release) : 0) };
    }));
    const [ebooks, audiobooks] = lists;
    const sameLanguage = (a, b) => !a.e.language || !b.e.language || a.e.language === b.e.language;
    const all = ebooks.flatMap((ebook) => audiobooks.filter((audiobook) => sameLanguage(ebook, audiobook))
      .map((audiobook) => ({ ebook, audiobook, one: at(ebook.e) === at(audiobook.e), day: Math.max(ebook.day, audiobook.day) })));
    if (!all.length) return null;
    const days = (t) => Math.round((t - now) / DAY);
    // The soonest day, then one library over two, then the shorter line for the other format.
    const pairs = all.filter((p) => p.ebook.dated && p.audiobook.dated)
      .sort((a, b) => days(a.day) - days(b.day) || b.one - a.one || a.ebook.day + a.audiobook.day - b.ebook.day - b.audiobook.day);
    const best = pairs[0];
    if (best?.ebook.sure && best.audiobook.sure) return { ...best, days: 0, now: true };
    const unsure = (p) => Boolean(p.ebook.e.maybe) + Boolean(p.audiobook.e.maybe);
    const chance = all.filter((p) => p.ebook.e.available && p.audiobook.e.available).sort((a, b) => unsure(a) - unsure(b) || b.one - a.one)[0];
    if (!best) {
      const unknown = [['ebook', ebooks], ['audiobook', audiobooks]].filter(([, list]) => !list.some((x) => x.dated)).map(([format]) => format);
      return { ...(chance ? { try: chance } : { unknown: unknown.length ? unknown : ['ebook', 'audiobook'] }), now: false };
    }
    const single = best.one ? null : pairs.find((p) => p.one);
    return { ...best, days: days(best.day), now: false, single: single && { day: single.day, days: days(single.day), library: at(single.ebook.e) }, ...(chance ? { try: chance } : {}) };
  }
  /** A day while it is near, only the month when it is far off: the estimates are not better than that. */
  const around = ({ day, days }) => `around ${new Date(day).toLocaleDateString('en-US', days > 60 ? { month: 'long', year: 'numeric' } : { month: 'short', day: 'numeric' })}`;
  /** How long before the slower one the paused hold is restarted. First in line still means waiting for a copy to come back, and with few copies that takes longer. */
  const leadOf = (e) => Math.min(14, Math.max(7, Math.ceil(21 / (e.copies || 3))));
  const inOrder = (t) => t.ebook.day >= t.audiobook.day ? [t.ebook, t.audiobook] : [t.audiobook, t.ebook];
  /** The prediction in words: when, and what to do with each format. */
  function togetherText(t, now = Date.now()) {
    if (!t) return null;
    const where = (p) => p.one ? `both at ${at(p.ebook.e)}` : `ebook at ${at(p.ebook.e)}, audiobook at ${at(p.audiobook.e)}`;
    if (t.try) {
      const check = [t.try.ebook, t.try.audiobook].filter((x) => x.e.maybe);
      return { when: `Ebook and audiobook may both be free now: ${where(t.try)}`,
        how: `Try the ${check.map((x) => x.e.format).join(' and the ')} in Libby first: ${check.map((x) => count(x.e.holds, 'person is', 'people are')).join(' and ')} waiting, so the free copy may be kept for others.${t.day ? ` If so, estimate: together ${around(t)}.` : ''}` };
    }
    if (t.unknown) return { when: 'Can’t predict when the ebook and audiobook will be free together', how: `Libby gives no wait estimate for the ${t.unknown.join(' or the ')}.` };
    if (t.now) return { when: `Ebook and audiobook are both free now: ${where(t)}`, how: '' };
    const [slow, fast] = inOrder(t);
    const gap = Math.round((slow.day - fast.day) / DAY);
    const how = fast.sure ? `Place the ${slow.e.format} hold at ${at(slow.e)} now. The ${fast.e.format} is free today at ${at(fast.e)}: borrow it when the ${slow.e.format} arrives.`
      : gap <= leadOf(fast.e) ? (t.one ? `Place both holds at ${at(slow.e)} now.` : `Place both holds now: ebook at ${at(t.ebook.e)}, audiobook at ${at(t.audiobook.e)}.`)
        : `${t.one ? `Place both holds at ${at(slow.e)} today` : `Place both holds today: ebook at ${at(t.ebook.e)}, audiobook at ${at(t.audiobook.e)}`}. Pause the ${fast.e.format} hold, which would come about ${waitText({ waitDays: gap }).replace('about ', '')} too early. It keeps its place in line until you restart it.`;
    return { when: `Estimate: ebook and audiobook together ${around(t)}`, how: how + (t.single ? ` Both at ${t.single.library}: ${around(t.single)}.` : '') };
  }
  const send = (message) => chrome.runtime.sendMessage(message);

  /** What the extension should remember about this pair, or null when there is nothing to plan. */
  function planOf(book, t) {
    if (!t?.day || t.now || t.ebook.e.maybe || t.audiobook.e.maybe) return null;
    const [slow, fast] = inOrder(t);
    if (![slow, fast].every(({ e }) => /^https:\/\/libbyapp\.com\/.*\/page-1\/\d+$/.test(e.url))) return null;
    const iso = (day) => { const d = new Date(day); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-'); };
    const side = ({ e, day, sure }) => ({ format: e.format, library: at(e), url: e.url, ready: iso(day), free: sure });
    const lead = leadOf(fast.e);
    return { title: book.title.replace(/\s*\([^()]*#[^()]*\)\s*$/, ''), author: book.author, slow: side(slow), fast: side(fast), lead, pause: !fast.sure && Math.round((slow.day - fast.day) / DAY) > lead };
  }

  /** Opens the side panel, which stays while the reader works in Libby. The toolbar window and the panel put in their own way. */
  const guide = { shown: '', open: (id) => { send({ type: 'open-panel', id }).catch(() => { /* the steps are on the page as well */ }); } };

  /** A saved plan: what to do now, one step at a time. `onChange` hears about each change. */
  function planBox(view, onChange = () => {}) {
    const box = el('div', { className: 'plan', role: 'status' });
    const draw = (v) => {
      if (!v) return box.replaceChildren(el('small', { textContent: 'That did not work. Reload the page and try again.' }));
      const change = async (message) => { let next; try { draw(next = await send(message)); } catch { return draw(null); } onChange(next); };
      const { button, other, calendar, steps = [] } = v;
      const of = v.of || 'pair';
      const press = (flag, text, className = '') => el('button', { type: 'button', className, textContent: text, onclick: () => change({ type: `${of}-done`, id: v.id, flag }) });
      const go = (url, text) => Object.assign(link(url, text), { className: 'go', onclick: () => guide.open(v.id) });
      const add = calendar && !calendar.added ? Object.assign(link(calendar.url, `Add ${calendar.entry.kind === 'resume' ? 'the restart ' : ''}to Google Calendar`), { onclick: () => { setTimeout(() => change({ type: `${of}-calendar`, id: v.id, date: calendar.date }), 300); } }) : null;
      const now = steps.find((s) => !s.ticked);
      const many = steps.length > 1;
      const row = (s, i) => {
        if (s.ticked) return el('li', { className: 'ticked' }, el('span', { textContent: `✓ ${s.do}` }));
        if (s !== now) return el('li', { className: 'later' }, el('span', { textContent: `${i + 1}. ${s.do}` }));
        return el('li', { className: 'now' }, many ? el('small', { textContent: `Step ${i + 1} of ${steps.length}` }) : null, el('strong', { textContent: s.do }), many ? null : el('div', { textContent: v.text }), el('div', { textContent: s.how }),
          el('div', { className: 'do' }, go(s.url, s.open), s.done ? press(s.key, many && i < steps.length - 1 ? `${s.done}. Next step` : s.done) : null, other ? press(other.flag, other.text) : null),
          s.done ? null : el('small', { textContent: 'This goes away by itself once Libby shows it.' }));
      };
      const parts = now ? [el('ol', { className: 'steps' }, steps.map(row)), v.back ? press('back', 'Back one step', 'back') : null, v.then && el('small', { textContent: v.then })]
        : [el('div', { textContent: v.text }), v.then && el('small', { textContent: v.then }), calendar?.note && el('small', { textContent: calendar.note }),
          el('div', { className: 'do' }, v.links.map(({ url, text }) => link(url, text)), add, button ? press(button.flag, button.text) : null)];
      box.replaceChildren(...[v.when && el('b', { textContent: v.when }), ...parts].filter(Boolean));
    };
    draw(view);
    return box;
  }

  /** "Remind me" under a prediction. After the press, the saved plan stands there with today's steps. */
  function planButton(book, t, onChange) {
    const plan = planOf(book, t);
    if (!plan) return null;
    const button = el('button', { type: 'button', textContent: 'Remind me what to do and when', onclick: async () => {
      button.disabled = true;
      const number = (side) => side.url.split('/').at(-1);
      guide.open(`${number(plan.slow)}-${number(plan.fast)}`); // first, since Chrome allows it only straight after the click
      try {
        const view = await send({ type: 'pair-save', plan });
        (button.closest('.together') || button).replaceWith(planBox(view, onChange));
        onChange?.(view);
      } catch { button.disabled = false; }
    } });
    return button;
  }
  const FORMAT = { print: 'Print', ebook: 'Ebook', audiobook: 'Audiobook' };

  const STYLE = `
    :host { all: initial; display: block; font: 14px/1.45 system-ui, sans-serif; color: #1d2521; text-align: left; }
    * { box-sizing: border-box; }
    [hidden] { display: none !important; }
    button, input { font: inherit; border-radius: 6px; border: 1px solid #aebbb3; padding: 5px 10px; background: #fff; color: #1d2521; }
    button { cursor: pointer; border-color: #1f6b4a; color: #1f6b4a; } button:disabled { opacity: .6; cursor: default; }
    button.main { background: #1f6b4a; color: #fff; }
    :focus-visible { outline: 2px solid #1f6b4a; outline-offset: 2px; }
    a { color: #1f6b4a; } p { margin: 0 0 6px; } p small { display: block; } small { color: #5b6760; } ul { list-style: none; margin: 0; padding: 0; }
    form { display: flex; gap: 6px; margin: 0 0 8px; } input:not([type=checkbox]) { flex: 1; min-width: 0; }
    label { cursor: pointer; }
    .find li { display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 4px 0; } .find small { display: block; }
    .find ul { max-height: 220px; overflow: auto; }
    .books li { border-top: 1px solid #dce1dd; padding: 8px 0; } .books b { font-weight: 600; } .books small { display: block; }
    .plan { border-left: 3px solid #1f6b4a; padding: 2px 0 2px 10px; margin: 6px 0; } .plan b, .plan small { display: block; } .plan .do { display: flex; flex-wrap: wrap; gap: 6px 14px; align-items: center; margin: 8px 0 4px; }
    .steps { list-style: none; margin: 6px 0; padding: 0; } .steps li { padding: 3px 0; } .steps .now { padding: 8px 0; } .steps strong { display: block; font-size: 1.1em; } .steps .ticked, .steps .later { color: #5b6760; }
    .plan a.go { background: #1f6b4a; color: #fff; border-radius: 6px; padding: 6px 12px; text-decoration: none; font-weight: 600; } .plan .back { border: 0; padding: 0; background: none; text-decoration: underline; font-size: 13px; }
    .together b { font-weight: 600; }
    .yes, .wait, .no { display: inline-block; border-radius: 5px; padding: 0 6px; font-weight: 600; font-size: 12px; }
    .yes { background: #dcf1e5; color: #14512f; } .wait { background: #fbeccb; color: #674700; } .no { background: #e9ecea; color: #4d5852; }`;

  /** A library search that works right where it stands. */
  function chooser(onAdded) {
    const input = el('input', { placeholder: 'Town, ZIP code or library name', ariaLabel: 'Town, ZIP code or library name' });
    const results = el('ul', { role: 'status' });
    const say = (textContent) => results.replaceChildren(el('li', { textContent }));
    const form = el('form', { onsubmit: async (event) => {
      event.preventDefault();
      if (!input.value.trim()) return;
      say('Searching…');
      try {
        const found = await send({ type: 'find-libraries', text: input.value });
        if (!found) return say('The library search did not answer, or that link is not a library this extension can read.');
        if (!found.length) return say('No library found. Try the town, or paste a link from Libby or your library’s catalog.');
        results.replaceChildren(...found.map((library) => el('li', {}, el('span', {}, library.name, el('small', { textContent: library.place })),
          el('button', { textContent: 'Choose', ariaLabel: `Choose ${library.name}`, onclick: async () => {
            const problem = await send({ type: 'add-library', library });
            if (problem) say(problem); else { results.replaceChildren(); input.value = ''; onAdded?.(); }
          } }))));
      } catch { say('Reload this page and try again.'); }
    } }, input, el('button', { className: 'main', textContent: 'Find' }));
    // Goodreads listens for keys on the whole page.
    for (const type of ['keydown', 'keypress', 'keyup']) form.addEventListener(type, (event) => event.stopPropagation());
    return el('div', { className: 'find' }, form, results);
  }

  /** One line per format and library, in the order they can be had. */
  function lines(answer, printNote = '') {
    const line = (look, label, place, action, note) => el('p', {}, el('span', { className: look, textContent: label }), ` ${place} `, action, note ? el('small', { textContent: note }) : null);
    const list = answer.editions.map((e) => line(e.available && !e.maybe ? 'yes' : 'wait', `${FORMAT[e.format]}: ${e.maybe ? 'maybe free' : e.available ? 'available' : waitText(e)}`, e.library,
      link(e.url, e.format === 'print' ? 'Open catalog' : e.maybe ? 'Try in Libby' : e.available ? 'Borrow' : 'Place hold'), [e.as && `Found as “${e.as}”`, stock(e), !e.available && e.waitIsGuess && 'rough guess', e.maybe && MAYBE].filter(Boolean).join(', ')));
    if (answer.printUrl) {
      const { print, onShelf, branch, printLibrary } = answer;
      const everywhere = print?.found ? [print.copies && `${count(print.copies, 'copy', 'copies')} in ${printLibrary}`, print.holds && count(print.holds, 'hold')].filter(Boolean).join(', ') : '';
      const [look, label, note] = !print ? ['no', 'Print', printNote]
        : onShelf ? ['yes', 'Print: on a shelf', everywhere]
          : print.found ? ['wait', 'Print: checked out', everywhere]
            : ['no', branch ? 'Print: not on the shelf' : 'Print: not found', branch ? 'Other branches may have it' : ''];
      const catalog = line(look, label, branch || printLibrary, link(answer.printUrl, 'Open catalog'), note);
      if (onShelf) list.unshift(catalog); else list.push(catalog);
    }
    const pair = together(answer.editions, answer.at);
    const both = togetherText(pair);
    // The page draws its answers again and again, so the answer itself has to know about a new plan.
    const keep = (view) => { answer.plan = view; };
    if (answer.plan) { if (answer.plan.id !== guide.shown) list.push(planBox(answer.plan, keep)); }
    else if (both) list.push(el('div', { className: 'together' }, el('p', {}, el('b', { textContent: both.when }), both.how ? el('small', { textContent: both.how }) : null), planButton(answer, pair, keep)));
    if (answer.kind === 'missing') list.push(el('p', {}, el('span', { className: 'no', textContent: 'Not found at your libraries' })));
    // Grafton's form is for what the library does not own. Print that was not checked may be missing, so it stays on offer.
    const lacking = answer.kind === 'unchecked' ? [] : ['print', 'ebook', 'audiobook'].filter((f) => f === 'print' ? !answer.print?.found && !answer.onShelf && !answer.editions.some((e) => e.format === f) : !answer.editions.some((e) => e.format === f));
    if (lacking.length) list.push(askToBuy(answer, [], lacking));
    if (answer.title) list.push(el('p', {}, hoopla(answer)));
    return list;
  }

  const ORDER = ['available', 'waitlist', 'unchecked', 'missing'];

  /** Remembers the answers for the books of one page and asks for the missing ones, a few at a time. */
  class Checker {
    constructor(onChange) { Object.assign(this, { onChange, books: new Map(), known: new Map(), libraries: null, auto: false, corner: false, busy: 0, message: '', refused: false }); }

    take(reply) {
      if (!reply) throw new Error('no answer');
      this.libraries = reply.libraries;
      this.auto = reply.auto;
      this.corner = reply.corner;
      reply.books.forEach((b) => this.known.set(b.id, b));
      return reply;
    }

    /** Adds books and shows what is saved about them, without asking a library. */
    async add(books) {
      const fresh = books.filter((b) => !this.books.has(b.id));
      if (!fresh.length && this.libraries) return;
      fresh.forEach((b) => this.books.set(b.id, b));
      for (let i = 0; i < Math.max(1, fresh.length); i += 200) this.take(await send({ type: 'check-books', books: fresh.slice(i, i + 200) }));
      this.onChange();
    }

    async reload() {
      const books = [...this.books.values()];
      this.books.clear();
      this.known.clear();
      this.libraries = null;
      this.refused = false;
      await this.add(books);
    }

    /** Reads one book's saved answer again. */
    async refresh(book) { this.take(await send({ type: 'check-books', books: [book] })); }

    todo() { return [...this.books.values()].filter((b) => !this.known.get(b.id)?.fresh); }
    unchecked() { return [...this.books.keys()].filter((id) => (this.known.get(id)?.kind || 'unchecked') === 'unchecked').length; }
    /** How many can be had now. A copy that is only "maybe free" does not count. */
    countNow() { return [...this.books.keys()].map((id) => this.known.get(id)).filter((a) => a?.kind === 'available' && (a.onShelf || a.editions.some((e) => e.available && !e.maybe))).length; }

    async check(books, again = false) {
      if (!books.length || !this.libraries) return;
      this.refused = false;
      this.message = '';
      let left = this.busy = books.length;
      let failed = 0;
      this.onChange();
      try {
        // Four at a time, each shown as soon as it is known: one slow library should not hold up the others.
        const queue = [...books];
        await Promise.all([1, 2, 3, 4].map(async () => {
          while (queue.length && !this.refused) {
            const reply = this.take(await send({ type: 'check-books', books: [queue.shift()], ask: true, again }));
            failed += reply.failed;
            this.refused ||= reply.refused;
            this.busy = left -= 1;
            this.onChange();
          }
        }));
        if (this.refused) this.message = 'The library asked for a pause. Try the rest in a few minutes.';
        else if (failed) this.message = 'Some books could not be checked. Try again in a minute.';
      } catch {
        this.message = 'Reload this page and try again.';
      }
      this.busy = 0;
      this.onChange();
    }

    /** The list for the popup and the corner panel. */
    draw() {
      const todo = this.todo();
      const books = [...this.books.values()].map((book) => ({ book, answer: this.known.get(book.id) }))
        .sort((a, b) => ORDER.indexOf(a.answer?.kind || 'unchecked') - ORDER.indexOf(b.answer?.kind || 'unchecked'));
      return [
        el('p', { role: 'status', textContent: this.busy > 0 ? `Checking, ${this.busy} to go…` : this.message || `${this.countNow()} of ${books.length} available now${this.unchecked() ? `, ${this.unchecked()} not checked yet` : ''}` }),
        !(this.busy > 0) && todo.length ? el('p', {}, el('button', { className: 'main', textContent: `Check ${todo.length} book${todo.length === 1 ? '' : 's'}`, onclick: () => this.check(todo) })) : null,
        el('ul', { className: 'books' }, books.map(({ book, answer }) => el('li', {}, el('b', { textContent: book.title }), el('small', { textContent: book.author }),
          answer && answer.kind !== 'unchecked' ? lines(answer) : el('small', { textContent: 'Not checked yet' })))),
      ].filter(Boolean);
    }
  }

  return { el, link, hoopla, askToBuy, count, waitText, stock, MAYBE, together, togetherText, planOf, planBox, guide, planButton, send, STYLE, chooser, lines, Checker };
})();
