const pad = (n) => String(n).padStart(2, '0');

/** Local calendar date, "2027-01-20". */
export const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export function addDays(iso, days) {
  const [y, m, d] = iso.split('-').map(Number);
  return isoDate(new Date(y, m - 1, d + days));
}

const compact = (iso) => iso.replaceAll('-', '');

const TITLES = { estimate: 'Library hold may be ready', pickup: 'Pick up or borrow by today', due: 'Due back today', resume: 'Restart your paused Libby hold', take: 'Borrow in Libby', hold: 'Place this library hold', release: 'Out today' };

export const eventTitle = (hold) => `${hold.libby && hold.kind === 'due' ? 'Libby loan ends today' : TITLES[hold.kind]}: ${hold.title}${hold.person ? ` (${hold.person})` : ''}`;

const details = (hold) => [
  hold.author ? `${hold.title} by ${hold.author}` : hold.title,
  [hold.format, hold.library].filter(Boolean).join(' at '),
  hold.note || '',
  hold.ends ? `Libby drops this hold if it is still suspended on ${hold.ends}. Press Unsuspend to get the book when it is your turn.` : '',
  hold.kind !== 'estimate' ? '' : 'The date is an estimate. Check your library account for the real status.',
  hold.libby && hold.kind === 'due' ? 'Libby takes the book back by itself. Renew it there before this day to keep reading.' : '',
  hold.url,
].filter(Boolean).join('\n');

/** Opens Google Calendar with the event filled in; the user presses Save there. */
export function googleCalendarUrl(hold) {
  return 'https://calendar.google.com/calendar/render?' + new URLSearchParams({
    action: 'TEMPLATE',
    text: eventTitle(hold),
    dates: `${compact(hold.date)}/${compact(addDays(hold.date, 1))}`, // the end day is exclusive
    details: details(hold),
  });
}

const escapeText = (s) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

/** iCalendar lines may hold at most 75 bytes; longer ones continue after a space. */
function fold(line) {
  const out = [];
  let current = '';
  let size = 0;
  for (const char of line) {
    const bytes = new TextEncoder().encode(char).length;
    if (size + bytes > 74) { out.push(current); current = ' '; size = 1; }
    current += char;
    size += bytes;
  }
  return [...out, current].join('\r\n');
}

/** The UID stays the same per hold, so importing the file again can update the event. */
export function icsFile(holds, now = new Date()) {
  const stamp = now.toISOString().replace(/[-:]|\.\d{3}/g, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Shelf to Library//EN', 'CALSCALE:GREGORIAN'];
  for (const hold of holds) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${hold.id}@shelf-to-library`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${compact(hold.date)}`,
      `DTEND;VALUE=DATE:${compact(addDays(hold.date, 1))}`,
      `SUMMARY:${escapeText(eventTitle(hold))}`,
      `DESCRIPTION:${escapeText(details(hold))}`,
      'TRANSP:TRANSPARENT',
      // A real deadline gets a reminder at 9:00 the day before.
      ...(['estimate', 'release'].includes(hold.kind) ? [] : ['BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escapeText(eventTitle(hold))}`, 'TRIGGER:-PT15H', 'END:VALARM']),
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

/** What to do about a date, in a few words. Libby books go back by themselves, so nobody has to return them. */
export const whatToDo = (hold) => hold.kind === 'due' ? (hold.libby ? 'Loan ends' : 'Take back') : hold.kind === 'resume' ? 'Restart hold in Libby' : hold.kind === 'take' ? 'Borrow in Libby' : hold.kind === 'hold' ? 'Place the hold' : hold.kind === 'pickup' ? (hold.libby ? 'Borrow in Libby by' : 'Pick up by') : 'May be ready';

/** The coming seven days, and anything overdue. Past guesses and ended Libby loans need nothing, so they are left out. */
export function thisWeek(holds, today = isoDate(new Date())) {
  const last = addDays(today, 6);
  return holds
    .filter((h) => h.date <= last && (h.date >= today || (h.kind !== 'estimate' && !h.libby)))
    .sort((a, b) => a.date.localeCompare(b.date));
}

export function dayName(iso, today = isoDate(new Date())) {
  if (iso < today) return 'Overdue';
  if (iso === today) return 'Today';
  if (iso === addDays(today, 1)) return 'Tomorrow';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
}
