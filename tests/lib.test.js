import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { titleMatches, authorMatches, surname } from '../extension/lib/match.js';
import { parseGoodreadsUser, flipName } from '../extension/lib/goodreads.js';
import { parseLibraryLink, readOverdrive, readBiblioCommons, bestPerFormat, guessWait, upgradeUrl, printSearchUrl } from '../extension/lib/libraries.js';
import { parseList, parseLine, seriesFromTitle, furthestRead } from '../extension/lib/lists.js';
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
