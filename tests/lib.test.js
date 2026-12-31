import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { titleMatches, authorMatches, surname } from '../extension/lib/match.js';
import { parseGoodreadsUser, flipName } from '../extension/lib/goodreads.js';
import { parseLibraryLink, readOverdrive, readBiblioCommons, bestPerFormat, guessWait, upgradeUrl, printSearchUrl } from '../extension/lib/libraries.js';
import { parseList, parseLine, seriesFromTitle, furthestRead } from '../extension/lib/lists.js';
import { bothWays, maybeFree } from '../extension/lib/answers.js';
import { alertText } from '../extension/lib/alerts.js';
import { googleCalendarUrl, icsFile, addDays } from '../extension/lib/calendar.js';

test('titles: same book matches, neighbours do not', () => {
  assert.ok(titleMatches('Dune (Dune, #1)', 'Dune'));
  assert.ok(titleMatches('Sapiens: A Brief History of Humankind', 'Sapiens'));
  assert.ok(titleMatches('Sapiens', 'Sapiens', 'A Brief History of Humankind'));
  assert.ok(titleMatches('Pride & Prejudice', 'Pride and Prejudice'));
  assert.ok(titleMatches('The Hobbit', 'Hobbit'));
  assert.ok(titleMatches('Les Misérables', 'Les Miserables'));
  assert.ok(!titleMatches('Dune', 'Heretics of Dune'));
  assert.ok(!titleMatches('Children of Time (Children of Time, #1)', 'Children of Strife'));
  assert.ok(!titleMatches('Star Wars: Thrawn', 'Star Wars: Aftermath'));
  assert.ok(!titleMatches('Dune', 'Dune: The Graphic Novel'));
  assert.ok(titleMatches('I Am Marigold: The Story of the Girl Who Stood Up for Books and Was Sent Home by the Mayor', 'I Am Marigold', 'The Girl Who Stood Up for Books and Was Sent Home by the Mayor'));
  assert.ok(titleMatches('Shoe Dog: A Memoir by the Creator of Nike', 'Shoe Dog', 'A Memoir'));
  assert.ok(titleMatches('Yesteryear: A Novel', 'Yesteryear', 'A GMA Book Club Pick'));
  assert.ok(!titleMatches('Magic Tree House: Dinosaurs Before Dark', 'Magic Tree House', 'The Knight at Dawn'));
  assert.ok(!titleMatches('Star Wars: The Rise of the Empire', 'Star Wars', 'The Rise of Skywalker'));
});

test('authors: name order and initials do not matter', () => {
  assert.ok(authorMatches('Frank Herbert', ['Herbert, Frank']));
  assert.ok(authorMatches('J.R.R. Tolkien', ['J. R. R. Tolkien']));
  assert.ok(authorMatches('Kurt Vonnegut Jr.', ['Kurt Vonnegut']));
  assert.ok(!authorMatches('Frank Herbert', ['Brian Herbert']));
  assert.ok(!authorMatches('Frank Herbert', []));
});

test('links', () => {
  assert.equal(parseGoodreadsUser('https://www.goodreads.com/user/show/123-ann'), '123');
  assert.equal(parseGoodreadsUser('https://www.goodreads.com/review/list/45?shelf=read'), '45');
  assert.equal(parseGoodreadsUser('https://www.goodreads.com/book/show/9'), null);
  assert.deepEqual(parseLibraryLink('https://libbyapp.com/library/nypl'), { system: 'overdrive', key: 'nypl' });
  assert.deepEqual(parseLibraryLink('https://kcls.bibliocommons.com/v2/search'), { system: 'bibliocommons', key: 'kcls' });
  assert.equal(parseLibraryLink('Brooklyn Public Library'), null);
});

const dune = { id: '1', title: 'Dune (Dune, #1)', author: 'Frank Herbert' };

test('OverDrive: waits, guesses and wrong books', () => {
  const item = (o) => ({ id: '7', title: 'Dune', firstCreatorName: 'Frank Herbert', type: { id: 'ebook' }, ownedCopies: 2, holdsCount: 5, isAvailable: false, ...o });
  const read = (items) => bestPerFormat(readOverdrive({ items }, dune, { key: 'nypl' }));
  assert.equal(read([item({ estimatedWaitDays: 30 })])[0].waitDays, 30);
  assert.equal(read([item({})])[0].waitIsGuess, true);
  assert.equal(guessWait(5, 2), 63);
  assert.equal(read([item({ estimatedWaitDays: 30 }), item({ isAvailable: true })])[0].available, true);
  assert.deepEqual(read([item({ title: 'Dune Messiah' }), item({ isOwned: false }), item({ type: { id: 'magazine' } })]), []);
});

test('BiblioCommons: a recorded search for Dune at King County', () => {
  const data = JSON.parse(readFileSync(new URL('./fixtures/bibliocommons-search.json', import.meta.url)));
  const found = bestPerFormat(readBiblioCommons(data, dune, { key: 'kcls' }));
  assert.ok(found.length);
  assert.ok(found.every((e) => ['ebook', 'audiobook', 'print'].includes(e.format) && e.url.startsWith('https://kcls.bibliocommons.com/v2/record/S82C')));
});

test('calendar', () => {
  const hold = { id: '1-nypl-ebook', title: 'Eats, Shoots; Leaves — a très long title that has to be folded somewhere', author: 'L. Truss', format: 'ebook', library: 'NYPL', url: 'https://x.test/1', kind: 'estimate', date: '2026-12-31' };
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(new URL(googleCalendarUrl(hold)).searchParams.get('dates'), '20261231/20270101');
  const ics = icsFile([hold], new Date('2026-12-30T10:00:00.000Z'));
  assert.ok(ics.split('\r\n').every((l) => Buffer.byteLength(l) <= 75));
  const unfolded = ics.replaceAll('\r\n ', '');
  assert.match(unfolded, /DTSTAMP:20261230T100000Z\r\nDTSTART;VALUE=DATE:20261231\r\nDTEND;VALUE=DATE:20270101/);
  assert.match(unfolded, /Eats\\, Shoots\\; Leaves/);
});

test('author names from the shelf page', () => {
  assert.equal(flipName('Wallace, David Foster'), 'David Foster Wallace');
  assert.equal(flipName('Voltaire'), 'Voltaire');
});

test('the search uses the surname only', () => {
  assert.equal(surname('R.F. Kuang'), 'kuang');
  assert.equal(surname('Kurt Vonnegut Jr.'), 'vonnegut');
  assert.equal(surname(''), '');
});

test('links open the exact book in Libby, including links saved earlier', () => {
  const libby = 'https://libbyapp.com/library/cwmars/everything/page-1/117767';
  assert.equal(upgradeUrl('https://cwmars.overdrive.com/media/117767'), libby);
  assert.equal(upgradeUrl(libby), libby);
  assert.equal(upgradeUrl('https://seattle.bibliocommons.com/v2/record/S30C1'), 'https://seattle.bibliocommons.com/v2/record/S30C1');
});

test('print links go to the library catalog, only where we know one', () => {
  const url = new URL(printSearchUrl({ title: 'Babel: An Arcane History', author: 'R.F. Kuang' }, { system: 'overdrive', key: 'cwmars' }));
  assert.equal(url.host, 'catalog.cwmars.org');
  assert.equal(url.searchParams.get('lookfor'), 'Babel kuang');
  assert.equal(printSearchUrl(dune, { system: 'overdrive', key: 'nypl' }), null);
});

test('pasted lists', () => {
  const read = (line) => { const b = parseLine(line); return [b.title, b.author]; };
  assert.deepEqual(read('Wonder by R.J. Palacio'), ['Wonder', 'R.J. Palacio']);
  assert.deepEqual(read('1. Goodnight Moon, Margaret Wise Brown'), ['Goodnight Moon', 'Margaret Wise Brown']);
  assert.deepEqual(read('• "Holes" - Louis Sachar'), ['Holes', 'Louis Sachar']);
  assert.deepEqual(read('Thinking, Fast and Slow'), ['Thinking, Fast and Slow', '']);
  assert.deepEqual(read('The Lion, the Witch and the Wardrobe'), ['The Lion, the Witch and the Wardrobe', '']);
  assert.deepEqual(read('Hatchet\tGary Paulsen'), ['Hatchet', 'Gary Paulsen']);
  assert.deepEqual(read('1984'), ['1984', '']);
  assert.equal(parseList('Holes by Louis Sachar\n\nHoles by Louis Sachar\nMatilda').length, 2);
});

test('series', () => {
  assert.deepEqual(seriesFromTitle('Dune Messiah (Dune, #2)'), { name: 'Dune', order: 2 });
  assert.equal(seriesFromTitle('Educated'), null);
  const [found] = furthestRead([{ title: 'A (Dune, #2)', author: 'F H' }, { title: 'B (Dune, #1)', author: 'F H' }]);
  assert.equal(found.order, 2);
});

test('audience, length and series come from the library', () => {
  const [e] = readOverdrive({ items: [{ id: '1', title: 'Dune', firstCreatorName: 'Frank Herbert', type: { id: 'audiobook' }, isAvailable: true, ratings: { maturityLevel: { id: 'juvenile' } }, formats: [{ duration: '08:25:30' }], detailedSeries: { seriesId: 5, seriesName: 'Dune', readingOrder: '1' }, languages: [{ id: 'en' }] }] }, dune, { key: 'x' });
  assert.deepEqual([e.audience, e.minutes, e.series.order, e.language], ['kids', 505, 1, 'en']);
});

test('due dates carry a reminder and a name; estimates do not', () => {
  const base = { id: 'a', title: 'Holes', author: '', format: '', library: '', url: '', date: '2027-01-05' };
  assert.match(icsFile([{ ...base, kind: 'due', person: 'Mia' }]), /SUMMARY:Due back today: Holes \(Mia\)[\s\S]*TRIGGER:-PT15H/);
  assert.doesNotMatch(icsFile([{ ...base, kind: 'estimate' }]), /VALARM/);
});

test('alert text', () => {
  assert.match(alertText([{ title: 'Dune (Dune, #1)', person: 'Mia', format: 'ebook' }], true).message, /^Dune \(Mia, ebook\)$/);
});

test('answers: combined and sorted without losing books', async () => {
  const { combine, sortRows, isFresh } = await import('../extension/lib/answers.js');
  const a = { system: 'overdrive', key: 'a', name: 'A' }; const b = { system: 'overdrive', key: 'b', name: 'B' };
  const book = { id: '1', title: 'Dune', author: 'Frank Herbert' };
  const wait = (days) => ({ format: 'ebook', available: days === 0, waitDays: days });
  const state = { libraries: [a, b], branch: '' };
  const saved = { 'lookup7:overdrive:a:1': { at: 1, editions: [wait(30)] }, 'lookup7:overdrive:b:1': { at: 1, editions: [wait(7)] } };
  const found = combine(book, ['ebook'], state, saved);
  assert.equal(found.kind, 'waitlist');
  assert.equal(found.editions[0].library.name, 'B');
  assert.equal(combine(book, ['audiobook'], state, saved).kind, 'missing');
  assert.equal(combine(book, ['ebook'], state, {}).kind, 'unchecked');
  assert.equal(combine(book, ['ebook'], { libraries: [], branch: '' }, {}).kind, 'unchecked');
  const row = (title, author, days) => ({ book: { title, author }, editions: days == null ? [] : [wait(days)] });
  const rows = [row('The Zoo', 'Ann Zed', null), row('Apple', 'Bo Young', 9), row('Moon', 'Cy Abe', 0), row('Pear', 'Di Old', null)];
  const titles = (order) => sortRows(rows, order).map((r) => r.book.title);
  assert.deepEqual(titles('wait'), ['Moon', 'Apple', 'The Zoo', 'Pear']);
  assert.deepEqual(titles('title'), ['Apple', 'Moon', 'Pear', 'The Zoo']);
  assert.deepEqual(titles('author'), ['Moon', 'Pear', 'Apple', 'The Zoo']);
  assert.deepEqual(titles('shelf'), ['The Zoo', 'Apple', 'Moon', 'Pear']);
  assert.equal(isFresh(undefined), false);
});

test('school lists: the ways people really write them', () => {
  const read = (line) => { const b = parseLine(line); return `${b.title}|${b.author}`; };
  assert.equal(read('Matilda (Roald Dahl)'), 'Matilda|Roald Dahl');
  assert.equal(read('☐ Holes, by Louis Sachar'), 'Holes|Louis Sachar');
  assert.equal(read('wonder by r.j. palacio'), 'wonder|r.j. palacio');
  assert.equal(read('"Bridge to Terabithia" Katherine Paterson'), 'Bridge to Terabithia|Katherine Paterson');
  assert.equal(read('Frog and Toad Are Friends by Arnold Lobel (K-2)'), 'Frog and Toad Are Friends|Arnold Lobel');
  assert.equal(read('The Very Hungry Caterpillar, Carle, Eric'), 'The Very Hungry Caterpillar|Eric Carle');
  assert.equal(read('Good Omens by Terry Pratchett and Neil Gaiman'), 'Good Omens|Terry Pratchett');
  assert.equal(read('The Hobbit   J.R.R. Tolkien'), 'The Hobbit|J.R.R. Tolkien');
  assert.equal(read('Tomorrow, and Tomorrow, and Tomorrow'), 'Tomorrow, and Tomorrow, and Tomorrow|');
  assert.equal(read('Eats, Shoots & Leaves'), 'Eats, Shoots & Leaves|');
  assert.equal(read('Dune (Dune, #1)'), 'Dune (Dune, #1)|');
  assert.equal(parseList('Summer Reading - Grade 3\nGrade 4:\nChapter Books\nReading Lolita in Tehran by Azar Nafisi\nFiction\nMy Book About Me by Dr. Seuss').length, 2);
});

test('typing mistakes: near titles match, other books do not', async () => {
  assert.ok(authorMatches('Anthony Rowan', ['Tony Rowan']));
  assert.ok(!authorMatches('Anthony Rowan', ['Harold Rowan']));
  assert.ok(titleMatches('The Edge of Anything [Scientifically Speaking]', 'The Edge of Anything', '(Scientifically Speaking)'));
  assert.ok(titleMatches('[Untitled]', '[Untitled]'));
  const { titleNearly, authorNearly, afterColon, stripSeries } = await import('../extension/lib/match.js');
  assert.ok(titleNearly("Harry Potter and the Sorceror's Stone", "Harry Potter and the Sorcerer's Stone"));
  assert.ok(authorNearly('Kate DiCamilo', ['Kate DiCamillo']));
  assert.ok(!titleNearly('Dune', 'Done'));
  assert.ok(!titleNearly('Diary of a Wimpy Kid 1', 'Diary of a Wimpy Kid 2'));
  assert.ok(!titleNearly('The Hunger Games', 'The Hunger Gap'));
  assert.ok(!authorNearly('Ann Lee', ['Ann Leo']));
  assert.equal(afterColon('Magic Tree House #1: Dinosaurs Before Dark'), 'Dinosaurs Before Dark');
  assert.equal(stripSeries('Diary of a Wimpy Kid #1'), 'Diary of a Wimpy Kid');
});

test('the same book under another name', async () => {
  const { titleRenamed, tidyTitle } = await import('../extension/lib/match.js');
  assert.ok(titleMatches('Heartstopper: Volume Six (Heartstopper, #6)', 'Heartstopper, Volume 6', 'Flowers Bloom'));
  assert.ok(!titleMatches('Heartstopper: Volume Six (Heartstopper, #6)', 'Heartstopper, Volume 5'));
  assert.ok(!titleMatches('Heartstopper: Volume Six (Heartstopper, #6)', 'Heartstopper', 'Volume 1'));
  assert.ok(titleMatches('The Unselected Journals of Nora P. Wolf, Vol. 1 (The Unselected Journals of Nora P. Wolf, #1)', 'The Unselected Journals of Nora P. Wolf, Volume 1'));
  assert.ok(!titleMatches('The Unselected Journals of Nora P. Wolf: Vol. 2', 'The Unselected Journals of Nora P. Wolf, Volume 1'));
  assert.ok(titleMatches('They Never Saw It: A Novel', 'They Never Saw It (Original)'));
  assert.ok(authorMatches('(Historian) Stephen Cole', ['Cole, Stephen']));
  assert.ok(titleRenamed('Birds Who Hate Winter: The Migration Nobody Talks About', 'Birds Who Hate Winter'));
  assert.ok(titleRenamed('The Button Shop of Lisbon', 'The Button Shop'));
  assert.ok(!titleRenamed('House of Salt and Smoke', 'House'));
  assert.ok(!titleRenamed('Star Wars: Thrawn', 'Star Wars'));
  assert.equal(tidyTitle('A Short Story of the Moon (Deckle Edge) by Edith Marlow (2-Sep-2005) Hardcover', 'E.T. Marlow'), 'A Short Story of the Moon');
  assert.equal(tidyTitle('The Quiet Garden, 25th anniversary edition: Growing Things Slowly', 'Dan Sato'), 'The Quiet Garden: Growing Things Slowly');
  assert.equal(tidyTitle('Death by Chocolate', 'Sally Berneathy'), 'Death by Chocolate');
});

// Libby: made-up titles in the layout its page keeps in the browser
const NOW = new Date(2026, 11, 30, 12).getTime();
const at = (days) => NOW + days * 86400e3;
const SHELF = {
  loans: [{ titleId: '1', cardId: '900', websiteId: '82', expireTime: at(3) }, { titleId: '2', cardId: '901', websiteId: '82', expireTime: null }, { titleId: '9', cardId: '900', websiteId: '82', expireTime: at(2) }],
  holds: [
    { titleId: '3', cardId: '900', websiteId: '75', isAvailable: true, expireTime: at(2), waitDays: 0 },
    { titleId: '4', cardId: '900', websiteId: '75', isAvailable: false, suspendTime: 0, waitDays: 14 },
    { titleId: '5', cardId: '900', websiteId: '75', isAvailable: false, suspendTime: at(40), waitDays: 2, position: 1 },
    { titleId: '6', cardId: '900', websiteId: '75', isAvailable: false },
  ],
  titles: [['1', 'The Paper Lantern', 'Ada Finch'], ['3', 'Moon Soup', 'Lee Park'], ['4', 'Quiet Rivers', 'Dan Sato'], ['5', 'Tall Grass', 'Ada Finch'], ['9', 'Some Magazine', '', 'magazine']]
    .map(([titleId, title, author, format = 'book']) => ({ titleId, title, author, format })),
  libraries: [{ websiteId: '82', name: 'CW MARS' }, { websiteId: '75', name: 'Boston Public Library' }],
};

test('Libby loans and holds become dates, and a missing date is counted', async () => {
  const { readShelf } = await import('../extension/lib/libby.js');
  const { items, unread } = readShelf(SHELF, NOW);
  assert.equal(unread, 1);
  assert.deepEqual(items.map((i) => [i.title, i.kind, i.date, i.position]), [
    ['Moon Soup', 'pickup', '2027-01-01', undefined], ['The Paper Lantern', 'due', '2027-01-02', undefined],
    ['Quiet Rivers', 'estimate', '2027-01-13', undefined], ['Tall Grass', 'paused', '2027-02-08', 1],
  ]);
  assert.equal(items[1].library, 'CW MARS');
  assert.ok(!JSON.stringify(items).includes('"900"'), 'card numbers are not kept');
  assert.deepEqual(readShelf({}, NOW), { items: [], unread: 0 });
});

test('another visit to Libby updates saved dates', async () => {
  const { readShelf, mergeShelf, newItems, skipKey } = await import('../extension/lib/libby.js');
  const { items } = readShelf(SHELF, NOW);
  const saved = items.filter((i) => i.kind !== 'paused').map((i) => ({ ...i, libby: true, profile: 'kid' }));
  const typed = { id: 'typed-1', title: '12 picture books', kind: 'due', date: '2027-01-05', url: '' };
  assert.deepEqual(mergeShelf(items, [...saved, typed]).changed, 0);
  // Renewed, borrowed, cancelled
  const later = readShelf({ ...SHELF,
    loans: [{ ...SHELF.loans[0], expireTime: at(20) }, { titleId: '3', cardId: '900', websiteId: '75', expireTime: at(21) }],
    holds: SHELF.holds.filter((h) => h.titleId !== '3' && h.titleId !== '5') }, NOW);
  const { holds, changed, removed } = mergeShelf(later.items, [...saved, typed]);
  assert.deepEqual([changed, removed], [2, 0]);
  const lantern = holds.find((h) => h.title === 'The Paper Lantern');
  assert.deepEqual([lantern.date, lantern.was, lantern.profile], ['2027-01-19', '2027-01-02', 'kid']);
  const soup = holds.find((h) => h.title === 'Moon Soup');
  assert.deepEqual([soup.kind, soup.was, soup.id], ['due', undefined, items[0].id]);
  assert.ok(holds.includes(typed));
  assert.equal(mergeShelf([], saved, 1).holds.length, 3, 'nothing is dropped while some loans are unreadable');
  // A date added by hand for the same Libby book is taken over, not doubled, and stays on the next visits
  const byHand = { id: '10-cwmars-ebook', title: 'Quiet Rivers', kind: 'estimate', date: '2027-01-20', url: 'https://libbyapp.com/library/bpl/everything/page-1/4', profile: 'kid' };
  const once = mergeShelf(items, [byHand]);
  assert.equal(once.holds[0].id, '10-cwmars-ebook');
  assert.equal(mergeShelf(items, once.holds).holds.length, 1);
  assert.equal(newItems(items, once.holds, []).length, 2);
  // Turned down while waiting, offered again when ready
  const waiting = items[2];
  assert.equal(newItems([waiting], [], [skipKey(waiting)]).length, 0);
  assert.equal(newItems([{ ...waiting, kind: 'pickup' }], [], [skipKey(waiting)]).length, 1);
});

test('whose book it is comes from one child’s list, or the card', async () => {
  const { guessPerson } = await import('../extension/lib/libby.js');
  const kids = [{ id: 'a' }, { id: 'b' }];
  const book = { title: 'Moon Soup', author: 'Lee Park' };
  const item = { title: 'Moon Soup', author: 'Lee Park', card: 'x' };
  assert.equal(guessPerson(item, kids, { a: [book] }, { x: 'b' }), 'a');
  assert.equal(guessPerson(item, kids, { a: [book], b: [book] }, {}), '');
  assert.equal(guessPerson(item, kids, {}, { x: 'b' }), 'b');
  assert.equal(guessPerson(item, kids, {}, { x: 'gone' }), '');
});

test('this week leaves out what needs nothing', async () => {
  const { thisWeek, dayName, eventTitle } = await import('../extension/lib/calendar.js');
  const h = (title, kind, date, libby) => ({ title, kind, date, libby });
  const list = [h('late', 'due', '2026-12-28'), h('ended', 'due', '2026-12-28', true), h('old guess', 'estimate', '2026-12-28'), h('sixth day', 'pickup', '2027-01-05'), h('next week', 'due', '2027-01-06'), h('now', 'due', '2026-12-30', true)];
  assert.deepEqual(thisWeek(list, '2026-12-30').map((x) => x.title), ['late', 'now', 'sixth day']);
  assert.deepEqual(['2026-12-28', '2026-12-30', '2026-12-31', '2027-01-01'].map((d) => dayName(d, '2026-12-30')), ['Overdue', 'Today', 'Tomorrow', 'Friday, Jan 1']);
  assert.equal(eventTitle(list[1]), 'Libby loan ends today: ended');
});

test('a town with its state is found', async () => {
  const { findLibraries } = await import('../extension/lib/libraries.js');
  const real = globalThis.fetch;
  const branch = (regionCode, region, id) => ({ city: 'Austin', regionCode, region, systems: [{ fulfillmentId: id, name: id }] });
  globalThis.fetch = async (url) => new Response(JSON.stringify({ branches: /\/austin$/i.test(decodeURIComponent(url)) ? [branch('MN', 'Minnesota', 'selco'), branch('TX', 'Texas', 'austin')] : [] }));
  try {
    for (const text of ['Austin, TX', 'Austin TX', 'austin, texas']) assert.deepEqual((await findLibraries(text)).map((l) => l.key), ['austin'], text);
  } finally { globalThis.fetch = real; }
});

test('only a full date makes a shelf book upcoming', async () => {
  const { publicationDate } = await import('../extension/lib/goodreads.js');
  assert.deepEqual(['Aug 17, 2027', 'Jan 5, 2027', '2027', 'May 2027', 'unknown', ''].map(publicationDate), ['2027-08-17', '2027-01-05', '', '', '', '']);
});

test('coming books: first sight is quiet, a new listing is news, silence keeps the last answer', async () => {
  const { findComing, soonAlert, favoriteAuthors } = await import('../extension/lib/soon.js');
  const libraries = [{ system: 'overdrive', key: 'a', name: 'A' }, { system: 'overdrive', key: 'b', name: 'B' }];
  const hold = { format: 'ebook', url: 'u', holds: 3, copies: 1, release: '2027-03-01' };
  const shelf = [{ id: '1', title: 'Night Garden (Garden, #2)', author: 'Ada Finch', date: '2027-03-01' }, { id: '2', title: 'Long Out', author: 'Lee Park', date: '2020-01-01' }];
  let listed = {}; let theirs = []; let broken = '';
  const look = async (book, library) => { if (library.key === broken) throw new Error('x'); return { editions: listed[library.key] || [] }; };
  const by = async (author, library) => { if (library.key === broken) throw new Error('x'); return library.key === 'a' ? theirs : []; };
  const run = (before, today = '2026-12-30') => findComing({ shelf, authors: ['Dan Sato'], libraries, before, today, look, by });
  theirs = [{ title: 'Quiet Rivers', author: 'Dan Sato', edition: hold }];
  const one = await run();
  assert.deepEqual(one.items.map((i) => [i.title, i.editions.length]), [['Night Garden', 0], ['Quiet Rivers', 1]]);
  assert.equal(one.news.length, 0);
  listed = { b: [hold], a: [{ ...hold, format: 'print', noHolds: true }] };
  theirs = [...theirs, { title: 'Tall Grass', author: 'Dan Sato', edition: hold }];
  const two = await run(one);
  assert.deepEqual(two.news.map((n) => [n.title, n.places]), [['Night Garden', ['B']], ['Tall Grass', ['A']]]);
  assert.match(soonAlert(two.news).message, /Night Garden \(B\), Tall Grass \(A\)/);
  assert.equal((await run(two)).news.length, 0, 'told once');
  broken = 'b';
  const three = await run(two);
  assert.deepEqual([three.failed, three.items[0].editions.length], [2, 2]);
  broken = '';
  listed.a[0].noHolds = false;
  assert.deepEqual((await run(two)).news.map((n) => n.places), [['A']], 'holds opened');
  assert.equal((await run(two, '2027-03-01')).items.length, 0, 'books that are out leave the list');
  assert.deepEqual(favoriteAuthors([...shelf, ...shelf, { author: 'Lee Park' }], ['ada finch']), ['Lee Park']);
});

test('what a library lists by an author before release', async () => {
  const { fetchUpcomingBy } = await import('../extension/lib/libraries.js');
  const real = globalThis.fetch;
  const item = (title, name, extra) => ({ id: '1', title, firstCreatorName: name, type: { id: 'ebook' }, isOwned: true, isPreReleaseTitle: true, estimatedReleaseDate: '2027-05-04T04:00:00Z', ...extra });
  const bib = (title, name, date, more) => ({ briefInfo: { title, authors: [name], format: 'BK', superFormats: ['BOOKS'], publicationDate: date }, availability: { statusType: 'ON_ORDER', localisedStatus: 'ON_ORDER', ...more } });
  globalThis.fetch = async (url) => new Response(JSON.stringify(url.includes('bibliocommons')
    ? { entities: { bibs: { S1: bib('Next Year', 'Finch, Ada', '20270504'), S2: bib('Cannot Hold', 'Finch, Ada', '20270601', { localisedStatus: 'ON_ORDER_NOT_HOLDABLE' }), S3: bib('Old One', 'Finch, Ada', '2019'), S4: bib('Other', 'Park, Lee', '20270504') } } }
    : { items: [item('Next Year', 'Ada Finch'), item('Out Already', 'Ada Finch', { isPreReleaseTitle: false }), item('About Ada Finch', 'Lee Park')] }));
  try {
    const found = await fetchUpcomingBy('Ada Finch', { system: 'overdrive', key: 'bpl' }, '2026-12-30');
    assert.deepEqual(found.map((f) => [f.title, f.edition.format, f.edition.release, Boolean(f.edition.noHolds)]), [['Next Year', 'print', '2027-05-04', false], ['Cannot Hold', 'print', '2027-06-01', true], ['Next Year', 'ebook', '2027-05-04', false]]);
    assert.equal((await fetchUpcomingBy('Ada Finch', { system: 'overdrive', key: 'cwmars' }, '2026-12-30')).length, 1);
  } finally { globalThis.fetch = real; }
});

test('a toddler topic opens picture and board books on one branch shelf', async () => {
  const { toddlerUrl } = await import('../extension/lib/libraries.js');
  const url = new URL(toddlerUrl('potty training', { key: 'cwmars' }, 'Grafton Public Library'));
  assert.equal(url.host, 'catalog.cwmars.org');
  assert.equal(url.searchParams.get('lookfor'), 'potty training');
  assert.deepEqual(url.searchParams.getAll('filter[]'), ['format:"Picture Book"', 'format:"Board Book"', 'available_at:"Grafton Public Library"']);
});

test('a paused hold ends a year after the pause, and its reminder goes once it runs again', async () => {
  const { endingPauses, mergeShelf, newItems, readShelf, resumeReminder } = await import('../extension/lib/libby.js');
  const { items } = readShelf(SHELF, NOW);
  const grass = items.find((i) => i.title === 'Tall Grass');
  assert.deepEqual(newItems(items, [], []).filter((i) => i.kind === 'paused'), []);
  assert.equal(endingPauses(items, '2026-12-30').length, 0);
  assert.equal(endingPauses(items, '2027-01-26').length, 1);
  const reminder = resumeReminder(grass, '2027-01-25');
  // Versions before 0.8 saved a paused hold as "may be ready" on the day it really ends.
  const wrong = { ...grass, kind: 'estimate', paused: true };
  assert.deepEqual(mergeShelf(items, [reminder, wrong]).holds, [reminder]);
  assert.deepEqual(mergeShelf(items.filter((i) => i !== grass), [reminder]).holds, []);
  assert.match(icsFile([reminder]), /SUMMARY:Restart your paused Libby hold: Tall Grass/);
});

test('coming soon: series, shortest line and next month', async () => {
  const { findComing, monthAlert, nextIn, nextMonth, shortestLines } = await import('../extension/lib/soon.js');
  const started = [{ name: 'Marsh Lane', order: 3, author: 'Ada Finch' }, { name: 'Tin Boats', order: 1, author: 'Lee Park' }];
  assert.deepEqual(nextIn(started, { title: 'Reeds', author: 'Ada Finch', series: { name: 'The Marsh Lane Mysteries', order: 4 } }), { name: 'Marsh Lane', order: 4, read: 3 });
  assert.equal(nextIn(started, { title: 'Mud', author: 'Ada Finch', series: { name: 'Marsh Lane', order: 2 } }), null, 'a new edition of a book already read');
  assert.equal(nextIn(started, { title: 'Reeds', author: 'Dan Sato', series: { name: 'Marsh Lane', order: 4 } }), null);
  assert.equal(nextIn(started, { title: 'Sails (Tin Boats, #2)', author: 'Lee Park' }).order, 2);

  const at = (library, format, holds, copies, more) => ({ library, format, holds, copies, ...more });
  const best = shortestLines([at('A', 'print', 105, 106), at('B', 'ebook', 50, 5), at('C', 'ebook', 9, 3), at('D', 'ebook', 1, 9, { noHolds: true }), at('E', 'ebook', 0)]);
  assert.deepEqual(best.map((e) => e.library), ['C']);

  const libraries = [{ system: 'overdrive', key: 'a', name: 'A' }];
  const edition = (order, format = 'ebook') => ({ format, url: 'u', holds: 1, copies: 1, release: '2027-01-09', ...(order ? { series: { name: 'Marsh Lane', order }, language: 'en' } : {}) });
  const asked = [];
  const by = async (author) => { asked.push(author); return author === 'Ada Finch' ? [
    { title: 'Reeds', author, edition: edition(0, 'print') }, { title: 'Reeds', author, edition: edition(4) }, { title: 'Mud', author, edition: edition(2) }, { title: 'Essays', author, edition: edition(0) }] : []; };
  const run = (before, series = started) => findComing({ shelf: [], authors: [], started: series, libraries, before, today: '2026-12-30', look: async () => ({ editions: [edition(4)] }), by });
  const one = await run();
  assert.deepEqual(one.items.map((i) => [i.title, i.next.order, i.editions.map((e) => e.format).sort()]), [['Reeds', 4, ['ebook', 'print']]]);
  assert.equal(one.news.length, 0);
  assert.deepEqual(asked.sort(), ['Ada Finch', 'Lee Park']);
  assert.equal((await run(one, [])).items.length, 0, 'a series no longer watched leaves the list');
  // Many series: authors take turns, and what was found stays meanwhile.
  const many = [...started, ...Array.from({ length: 20 }, (_, i) => ({ name: `S${i}`, order: 1, author: `Pat Writer${String.fromCharCode(97 + i)}` }))];
  asked.length = 0;
  const two = await run(one, many);
  assert.equal(asked.length, 15);
  assert.ok(!asked.includes('Ada Finch'));
  assert.deepEqual(two.items.map((i) => i.title), ['Reeds']);

  const ahead = nextMonth([...two.items, { title: 'Later', date: '2027-02-01' }], '2026-12-30');
  assert.deepEqual([ahead.month, ahead.items.length], ['2027-01', 1]);
  assert.deepEqual(monthAlert(ahead), { title: '1 book comes out in January 2027', message: 'Reeds. Place your holds early.' });
});

test('on order: what is asked, and how books are grouped and sorted', async () => {
  const { groupOrders, orderCatalog, printOrdersQuery, sortOrders, digitalFits } = await import('../extension/lib/onorder.js');
  assert.equal(orderCatalog({ system: 'overdrive', key: 'bpl' }), 'bostonpl');
  assert.equal(orderCatalog({ system: 'overdrive', key: 'cwmars' }), null);
  const little = printOrdersQuery({ who: 'little', week: true, page: 2 });
  assert.deepEqual([little.get('f_ON_ORDER'), little.get('f_FORMAT'), little.get('f_NEWLY_ACQUIRED'), little.get('page')], ['true', 'PICTURE_BOOK|BOARD_BK', 'PAST_7_DAYS', '2']);
  assert.deepEqual([printOrdersQuery({ who: 'kids', text: 'reeds' }).get('f_AUDIENCE'), printOrdersQuery({ text: 'reeds' }).get('query')], ['juvenile', 'reeds']);
  const book = (title, holds, copies, release, more) => ({ title, author: 'Ada Finch', edition: { url: `${title}${more?.format}`, format: 'print', audience: 'kids', holds, copies, release, ...more } });
  const rows = groupOrders([book('Reeds', 30, 3, '2027-03-01'), book('Reeds', 1, 1, '2027-02-01', { format: 'ebook' }), book('Mud', 0, 2), book('Sand', 0, 9), book('Clay', 0, 9, '', { noHolds: true })]);
  assert.deepEqual([rows.length, rows[0].date, rows[0].editions.length], [4, '2027-02-01', 2]);
  assert.deepEqual(sortOrders(rows).map((r) => r.title), ['Sand', 'Mud', 'Reeds', 'Clay']);
  assert.equal(sortOrders(rows, 'date')[0].title, 'Reeds');
  const start = groupOrders([book('Otter: Boats', 0, 2), book('Otter: Trains', 0, 2, '', { format: 'print2' })]);
  assert.equal(start.length, 2, 'two books of one series are two rows');
  const { catalogOrdersUrl } = await import('../extension/lib/libraries.js');
  const url = new URL(catalogOrdersUrl({ key: 'cwmars' }, { who: 'little', text: 'boats' }, 'Hill Library'));
  assert.deepEqual([url.searchParams.get('lookfor'), url.searchParams.getAll('filter[]')], ['boats', ['format_category:"Books"', 'local_time_since_added_cwmars:"On Order"', 'owning_location:"Hill Library"', 'shelf_location:"Juvenile Picture Books"', 'shelf_location:"Picture Books"']]);
  assert.ok(digitalFits({ who: 'kids', text: 'finch ree' })(book('Reeds', 1, 1)) && !digitalFits({ who: 'adults' })(book('Reeds', 1, 1)) && !digitalFits({ format: 'ebook' })(book('Reeds', 1, 1)));
});

test('coming soon: books of one series that share the words before a colon stay apart', async () => {
  const { findComing } = await import('../extension/lib/soon.js');
  const edition = (n) => ({ format: 'ebook', url: `u${n}`, holds: 1, copies: 1, release: '2027-03-01' });
  const by = async () => ['Otter: Boats', 'Otter: Trains', 'Reeds: A Novel', 'Reeds'].map((title, n) => ({ title, author: 'Ada Finch', edition: { ...edition(n), format: n === 3 ? 'audiobook' : 'ebook' } }));
  const ask = { shelf: [], authors: ['Ada Finch'], libraries: [{ system: 'overdrive', key: 'one', name: 'One' }], today: '2026-12-30', look: async () => ({ editions: [] }), by };
  const first = await findComing(ask);
  assert.deepEqual(first.items.map((i) => [i.title, i.editions.length]), [['Otter: Boats', 1], ['Otter: Trains', 1], ['Reeds: A Novel', 2]]);
  const again = await findComing({ ...ask, before: { ...first, items: first.items.map((i) => ({ ...i })) } });
  assert.deepEqual([again.items.map((i) => i.key), again.news.length], [first.items.map((i) => i.key), 0]);
});

test('ebook and print at the same time', () => {
  const [a, b] = [{ key: 'a' }, { key: 'b' }];
  const e = (format, library, available = true) => ({ format, library, available });
  assert.equal(bothWays({ editions: [e('ebook', a), e('print', a)] }), 'same');
  assert.equal(bothWays({ editions: [e('ebook', a), e('print', b)] }), 'apart');
  assert.equal(bothWays({ editions: [e('ebook', b), e('ebook', a), e('print', b)] }, a, 'no'), 'same');
  assert.equal(bothWays({ editions: [e('ebook', a), e('print', b)] }, a, 'yes'), 'same');
  assert.equal(bothWays({ editions: [e('ebook', b)] }, a, 'yes'), 'apart');
  assert.equal(bothWays({ editions: [e('ebook', a)] }, a, 'ask'), 'maybe');
  assert.equal(bothWays({ editions: [e('ebook', a)] }, a, 'no'), '');
  assert.equal(bothWays({ editions: [e('ebook', a, false), e('print', a)] }, a, 'yes'), '');
  assert.equal(bothWays({ editions: [e('audiobook', a), e('print', a)] }), '');
  assert.equal(bothWays({ editions: [{ ...e('ebook', a), maybe: true }, e('print', a)] }), 'try');
  assert.equal(bothWays({ editions: [{ ...e('ebook', a), maybe: true }, e('ebook', b), e('print', a)] }), 'apart');
});

test('ebook and audiobook together: day, libraries and what to do', async () => {
  await import('../extension/ui.js');
  const { together, togetherText } = globalThis.stlUi;
  const now = Date.parse('2030-01-01T12:00:00Z');
  const e = (format, library, waitDays, more) => ({ format, library, waitDays, available: waitDays === 0, waitIsGuess: false, ...more });
  const say = (...editions) => { const t = togetherText(together(editions, now, now), now); return t && `${t.when}. ${t.how}`; };
  assert.equal(say(e('ebook', 'A', 0)), null);
  assert.match(say(e('ebook', 'A', 0), e('audiobook', 'B', 0), e('audiobook', 'A', 0)), /both free now: both at A/);
  assert.match(say(e('ebook', 'A', 0), e('audiobook', 'B', 0)), /both free now: ebook at A, audiobook at B/);
  assert.match(say(e('ebook', 'A', 27), e('audiobook', 'A', 0)), /^Estimate: .*around Jan 28. Place the ebook hold at A now. The audiobook is free today at A: borrow it when the ebook arrives/);
  assert.match(say(e('ebook', 'A', 30), e('audiobook', 'A', 28)), /Jan 31. Place both holds at A now/);
  assert.match(say(e('ebook', 'A', 30), e('audiobook', 'B', 10), e('audiobook', 'A', 40)), /Jan 31. Place both holds today: ebook at A, audiobook at B. Pause the audiobook hold, which would come about 20 days too early. .*Both at A: around Feb 10/);
  assert.match(say(e('ebook', 'A', 30), e('audiobook', 'B', 5), e('audiobook', 'A', 25)), /Place both holds at A now/); // one library when it costs no time
  assert.match(say(e('ebook', 'A', 206), e('audiobook', 'B', 2)), /around July 2030/);
  assert.match(say(e('ebook', 'A', 210, { waitIsGuess: true }), e('audiobook', 'B', 2)), /Can’t predict.*no wait estimate for the ebook\./);
  assert.match(say(e('ebook', 'A', 21, { waitIsGuess: true }), e('ebook', 'B', 30), e('audiobook', 'B', 2)), /Jan 31/); // a guess never beats an estimate
  assert.match(say(e('ebook', 'A', 5, { release: '2030-02-15' }), e('audiobook', 'A', 0)), /around Feb 1[45]/);
  // a copy listed as free with a line behind it
  const line = { maybe: true, holds: 28, free: 1 };
  assert.match(say(e('ebook', 'A', 0, { ...line, lineDays: 30 }), e('audiobook', 'A', 0)), /may both be free now: both at A. Try the ebook in Libby first: 28 people are waiting.*together around Jan 31/);
  assert.match(say(e('ebook', 'A', 0, { ...line, lineDays: 30 }), e('ebook', 'B', 0), e('audiobook', 'A', 0)), /are both free now: ebook at B/);
  assert.doesNotMatch(say(e('ebook', 'A', 0, line), e('audiobook', 'A', 0)), /together around/);
  assert.match(say(e('ebook', 'A', 0, { ...line, lineDays: 30 }), e('audiobook', 'A', 9)), /^Estimate.*Jan 31/);
  assert.ok(maybeFree({ format: 'ebook', available: true, free: 1, holds: 28 }) && !maybeFree({ format: 'ebook', available: true, free: 27, holds: 1 }) && !maybeFree({ format: 'ebook', available: false, free: 0, holds: 5 }) && !maybeFree({ format: 'ebook', available: true, free: null, holds: 0 }));
  assert.equal(say(e('ebook', 'A', 0, { language: 'en' }), e('audiobook', 'A', 0, { language: 'es' })), null);
  assert.match(say(e('ebook', 'A', 10, { at: now - 30 * 864e5 }), e('audiobook', 'A', 0)), /around Jan 2\./); // an old answer never gives a past day
});

// Ebook and audiobook together: plans

const { readPlan, nextStep, viewPlan, markDone, learn, toTell } = await import('../extension/lib/pairs.js');
const T0 = new Date(2027, 0, 4, 10).getTime();
const day = (n) => { const d = new Date(2027, 0, 4 + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const libbyAt = (n, items) => ({ at: new Date(2027, 0, 4 + n, 12).getTime(), items });
const lib = (id) => `https://libbyapp.com/library/x/everything/page-1/${id}`;
const pairPlan = (more = {}) => readPlan({ title: 'Moon Soup', author: 'Maren Lark', slow: { format: 'audiobook', library: 'Town', url: lib(1), ready: day(203) }, fast: { format: 'ebook', library: 'Town', url: lib(2), ready: day(105) }, lead: 7, pause: true, ...more }, T0);
const audio = (o) => ({ titleId: '1', library: 'Town', ...o });
const ebook = (o) => ({ titleId: '2', library: 'Town', ...o });

test('plan: from placing to restarting, without reading Libby', () => {
  const plan = pairPlan();
  const first = viewPlan(plan, null, day(0));
  assert.equal(first.kind, 'place');
  assert.match(first.text, /place both holds, then press Suspend on the ebook hold/);
  assert.match(first.then, /to restart the ebook hold/);
  assert.equal(first.calendar.date, day(196));
  const placed = markDone(plan, 'placed', null, T0);
  assert.deepEqual([nextStep(placed, null, day(10)).due, nextStep(placed, null, day(10)).date], [false, day(196)]);
  assert.equal(nextStep(placed, null, day(196)).kind, 'restart');
  assert.equal(nextStep(placed, null, day(196)).due, true);
  assert.equal(nextStep(markDone(placed, 'restarted', null, new Date(2027, 6, 20).getTime()), null, day(198)).kind, 'wait');
});

test('plan: follows the real holds in Libby', () => {
  const plan = pairPlan();
  const kind = (n, items, p = { ...plan, placed: T0 }) => { const s = nextStep(p, libbyAt(n, items), day(n)); return `${s.kind}${s.due ? '!' : ''} ${s.date}`.trim(); };
  assert.match(kind(1, [audio({ kind: 'estimate', date: day(201), waitDays: 200 }), ebook({ kind: 'estimate', date: day(101), waitDays: 100 })], plan), /^pause!/);
  assert.equal(kind(1, [audio({ kind: 'estimate', date: day(151), waitDays: 150 }), ebook({ kind: 'paused', date: day(366), waitDays: 100 })]), `restart ${day(144)}`);
  assert.match(kind(9, [audio({ kind: 'estimate', date: day(20), waitDays: 11 }), ebook({ kind: 'paused', date: day(366), waitDays: 30 })]), /^restart!/, 'the paused one still has a line before it');
  assert.match(kind(9, [audio({ kind: 'pickup', date: day(12) }), ebook({ kind: 'paused', date: day(366), waitDays: 0 })]), /^restart!/);
  assert.match(kind(9, [audio({ kind: 'estimate', date: day(80), waitDays: 71 }), ebook({ kind: 'pickup', date: day(12) })]), /^hold-back!/);
  assert.match(kind(9, [audio({ kind: 'paused', date: day(366) }), ebook({ kind: 'paused', date: day(366) })]), /^restart-slow!/);
  assert.match(kind(9, [audio({ kind: 'pickup', date: day(12) }), ebook({ kind: 'pickup', date: day(11) })]), /^borrow!/);
  assert.equal(kind(9, [audio({ kind: 'due', date: day(20) }), ebook({ kind: 'due', date: day(20) })]), 'done');
  assert.equal(kind(9, []), 'gone');
  assert.match(kind(1, [audio({ kind: 'estimate', date: day(201), waitDays: 200 })], plan), /^place!/);
  // the other one was paused: that one is restarted
  const swapped = nextStep({ ...plan, placed: T0 }, libbyAt(1, [audio({ kind: 'paused', date: day(366), waitDays: 20 }), ebook({ kind: 'estimate', date: day(101), waitDays: 100 })]), day(1));
  assert.deepEqual([swapped.fast.format, swapped.date], ['audiobook', day(94)]);
});

test('plan: a free one is borrowed later, and a year of pause is not overrun', () => {
  const free = pairPlan({ fast: { format: 'ebook', library: 'Town', url: lib(2), ready: day(0), free: true }, pause: false });
  assert.match(viewPlan(free, null, day(0)).text, /^Today: place the audiobook hold/);
  assert.equal(viewPlan({ ...free, placed: T0 }, null, day(196)).kind, 'take');
  const long = { ...pairPlan({ slow: { format: 'audiobook', library: 'Town', url: lib(1), ready: day(500) } }), placed: T0 };
  const step = nextStep(long, null, day(351));
  assert.deepEqual([step.date, step.lapse], [day(351), true]);
  assert.equal(nextStep(markDone(long, 'restarted', null, new Date(2027, 0, 4 + 351).getTime()), null, day(352)).date, day(493));
});

test('plan: Libby is remembered, alerts repeat a little, and odd messages are refused', () => {
  const plan = pairPlan();
  const both = learn(plan, libbyAt(1, [audio({ kind: 'due', date: day(20) }), ebook({ kind: 'due', date: day(20) })]), day(1));
  assert.ok(both.placed && both.done);
  assert.equal(nextStep(both, libbyAt(40, []), day(40)).kind, 'done');
  let plans = [plan];
  const told = [];
  for (let n = 0; n < 40; n++) { const r = toTell(plans, null, day(n)); plans = r.plans; if (r.news.length) told.push(n); }
  assert.deepEqual(told, [1, 4, 7, 10]);
  assert.equal(readPlan({ title: 'X', slow: { format: 'ebook', url: 'https://evil.test/page-1/2', ready: day(1) }, fast: {} }), null);
});

// My year

const Y = await import('../extension/lib/year.js');
const TODAY = '2026-12-31';
const lib2 = { system: 'overdrive', key: 'town', name: 'Town' };
const yEd = (format, waitDays, more = {}) => ({ format, available: waitDays === 0, waitDays, copies: 3, holds: 0, url: `https://libbyapp.com/library/town/everything/page-1/${format}${waitDays}`, library: lib2, ...more });
const yBook = (id, author, editions, more = {}) => ({ id, title: `Lantern ${id}`, author, cover: '', editions, ...more });
const NAMES = ['Ash', 'Birch', 'Cedar', 'Dale', 'Elm', 'Fern', 'Grove', 'Hazel', 'Iris', 'Jade', 'Kelp', 'Linden', 'Maple', 'Nettle', 'Oak', 'Pine', 'Quince', 'Reed', 'Sage', 'Thorn'];
const yShelf = (n, wait) => Array.from({ length: n }, (_, i) => yBook(`b${wait}-${i}`, `Ann ${NAMES[i % 20]}`, [yEd('ebook', wait), yEd('audiobook', wait)]));
const yHold = (n, kind, date, more = {}) => ({ id: `h${n}`, titleId: `t${n}`, kind, date, title: `Harbor ${n}`, author: `Bo ${NAMES[n]}`, format: 'audiobook', library: 'Town', ...more });

test('a year fills every month, half with books that have a line, and nothing twice', () => {
  const items = Y.makeYear({ books: [...yShelf(60, 0), ...yShelf(40, 60)], libby: null, perMonth: 4, today: TODAY });
  const by = Object.groupBy(items, (i) => i.month);
  assert.deepEqual(Object.keys(by).sort(), Array.from({ length: 12 }, (_, n) => `2027-${String(n + 1).padStart(2, '0')}`));
  assert.ok(Object.values(by).every((m) => m.length === 4 && new Set(m.map((i) => i.author)).size === 4));
  assert.equal(new Set(items.map((i) => i.id)).size, 48);
  assert.ok(by['2027-01'].every((i) => i.id.startsWith('b0')), 'a two-month line cannot come in January');
  assert.equal(by['2027-04'].filter((i) => i.id.startsWith('b60')).length, 2);
  const audio = items.filter((i) => i.format === 'audiobook').length;
  assert.ok(audio >= 20 && audio <= 28);
});

test('paused holds come before Libby drops them, spread out', () => {
  const holds = [...[1, 2, 3, 4].map((n) => yHold(n, 'paused', '2027-02-05')), ...[5, 6, 7, 8, 9].map((n) => yHold(n, 'paused', '2027-10-20'))];
  const items = Y.makeYear({ books: yShelf(60, 0), libby: { at: 1, items: holds }, perMonth: 4, today: TODAY });
  const month = (n) => items.find((i) => i.title === `Harbor ${n}`).month;
  assert.deepEqual([1, 2, 3, 4].map(month), Array(4).fill('2027-01'));
  assert.deepEqual([5, 6, 7, 8, 9].map(month), ['2027-02', '2027-02', '2027-03', '2027-03', '2027-04']);
  const year = { items, made: TODAY, perMonth: 4, skipped: [] };
  const views = Y.viewYear(year, { editionsOf: () => [], libby: { at: 1, items: holds }, pairs: [], today: TODAY });
  for (const { item, view } of views.filter((v) => /Harbor/.test(v.item.title))) {
    assert.ok(view.date <= holds.find((h) => h.title === item.title).date && ['restart', 'renew'].includes(view.kind), view.text);
  }
});

test('the day of a step follows the line', () => {
  const at = (editions, more = {}) => Y.nextFor({ id: 'x', title: 'Lantern', author: 'A B', format: 'ebook', month: '2027-06', ...more }, { wanted: '2027-06-01', editions, libby: more.libby || null, today: TODAY });
  assert.deepEqual([at([yEd('ebook', 60)]).kind, at([yEd('ebook', 60)]).date], ['place', '2027-03-17']);
  assert.ok(at([yEd('ebook', 200)]).due, 'a long line is joined today');
  assert.deepEqual([at([yEd('ebook', 0)]).kind, at([yEd('ebook', 0)]).date], ['borrow', '2027-06-01']);
  assert.ok(at([yEd('ebook', 20, { release: '2027-02-01' })]).due, 'a book that is not out yet is held at once');
  assert.equal(at([]).kind, 'watch');
  assert.equal(at([yEd('ebook', 0, { maybe: true, lineDays: 30 })]).kind, 'try');
  assert.equal(at([yEd('ebook', 60)], { placed: 5 }).kind, 'wait');
  assert.equal(at([yEd('ebook', 200)], { placed: 5, libby: { at: 5 + 3600e3, items: [] } }).kind, 'place', 'Libby has no such hold');
  const hold = (kind, more) => ({ at: 9, items: [{ titleId: '1', title: 'Lantern', author: 'A B', format: 'ebook', library: 'Town', kind, date: '2027-01-03', ...more }] });
  assert.equal(at([], { libby: hold('pickup') }).kind, 'hold-back');
  assert.equal(at([], { libby: hold('due') }).kind, 'reading');
  assert.equal(at([yEd('ebook', 0)], { libby: hold('paused', { date: '2027-02-05' }) }).kind, 'borrow', 'free anyway');
  assert.deepEqual([at([], { libby: hold('paused', { date: '2027-02-05' }) }).kind, at([], { libby: hold('paused', { date: '2027-02-05' }) }).date], ['renew', '2027-01-22']);
});

test('new books wait for their first lines to pass, and a later edition is not a new book', () => {
  const books = [yBook('new', 'New Writer', [], { date: '2027-03-10' }), yBook('old', 'Old Writer', [yEd('ebook', 0)], { date: '2027-08-01' }), ...yShelf(50, 0)];
  const items = Y.makeYear({ books, libby: null, perMonth: 4, today: TODAY });
  assert.equal(items.find((i) => i.id === 'new').month, '2027-06');
  assert.equal(items.find((i) => i.id === 'old').month, '2027-01');
});

test('unfinished books move on, swaps stay in the month, alerts do not repeat for ever', () => {
  const books = yShelf(30, 0);
  const items = Y.makeYear({ books, libby: null, perMonth: 2, today: TODAY });
  const year = { items, made: TODAY, perMonth: 2, skipped: [], format: '' };
  const rolled = Y.rollOn({ ...year, items: items.map((i, n) => n ? i : { ...i, finished: 1 }) }, null, '2027-02-01');
  assert.equal(rolled.items[0].month, '2027-01');
  assert.equal(rolled.items[1].month, '2027-02');
  assert.ok(Object.values(Object.groupBy(rolled.items, (i) => i.month)).every((m) => m.length <= 2));
  assert.equal(rolled.items.length, items.length);
  const swapped = Y.swapItem(items, items[2].id, { books, skipped: [], format: '', today: TODAY });
  assert.equal(swapped.items[2].month, items[2].month);
  assert.ok(!swapped.items.some((i) => i.id === items[2].id) && swapped.items.length === items.length);
  let now = year;
  let told = 0;
  for (let d = 0; d < 30; d++) {
    const today = `2027-01-${String(d + 1).padStart(2, '0')}`;
    const { year: after, note } = Y.tellYear(now, Y.viewYear(now, { editionsOf: (i) => books.find((b) => b.id === i.id).editions, libby: null, pairs: [], today }), today);
    now = after; if (note) told++;
  }
  assert.equal(told, 8, 'two books, four times each');
  const loan = { at: 50, items: [{ titleId: '1', title: items[0].title, author: items[0].author, kind: 'due', date: '2027-01-20' }] };
  const seen = Y.learnYear(year, loan);
  assert.ok(Y.learnYear(seen, { at: 60, items: [] }).items[0].finished);
});
