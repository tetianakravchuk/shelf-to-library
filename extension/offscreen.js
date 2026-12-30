// The background script has no HTML parser, so it hands catalog pages to this hidden page. Nothing here asks the network.
import { parsePrint } from './lib/print.js';

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id === chrome.runtime.id && message.type === 'parse-print') reply({ answer: parsePrint(message.html, message.book) });
});
