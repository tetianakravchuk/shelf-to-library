// The background script has no HTML parser, so it hands pages to this hidden page. Nothing here asks the network.
import { parseShelf } from './lib/goodreads.js';
import { parsePrint } from './lib/print.js';

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return;
  if (message.type === 'parse-print') reply({ answer: parsePrint(message.html, message.book) });
  if (message.type === 'parse-shelf') reply({ answer: parseShelf(message.html) });
});
