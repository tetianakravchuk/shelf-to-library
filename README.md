# Shelf to Library

A Chrome extension for families: which books on everyone's lists does the library have, and when are they due?

## Install or update
1. Unzip `shelf-to-library.zip`.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. First time, or coming from a version before 0.4: press **Remove** on the old copy if there is one, then **Load unpacked** and choose the `extension` folder. This starts a new copy once: people, dates and settings from before 0.4 do not come along.
4. Later updates: replace the contents of the `extension` folder and press the reload arrow, or load the new folder. The extension keeps the same identity, so everything saved stays.

## First time
A new copy opens a welcome page: type your town or ZIP code, choose your library, then use your Goodreads shelf or paste a school list. It starts without any library of its own.

## Libraries stay saved
- The list is saved in the browser and also with the Chrome profile, when Chrome's sync is on.
- Copies from before 0.6 came with three libraries. After the update they keep them.

## Use
- **People:** each person has a Goodreads shelf or a pasted list, and their own formats. **Everyone** shows all books together.
- **Pasted lists** can be as schools write them: "Title by Author", "Title (Author)", "Last, First", bullets, headings, small spelling mistakes. A corrected title says "found as …" so you can check it.
- **Check books** looks up ebooks and audiobooks, and print at Boston Public Library and other BiblioCommons libraries. Narrow the list by format or library.
- **Print at CW MARS:** a Goodreads book page checks it by itself for the book you open, as long as the catalog allows. For your list, choose your branch in **Settings**, then press **Check print**.
- **What can we get today?** picks up to five available books by age, format and audiobook length.
- **Show series** lists a series in order. **Next in series** compares your Goodreads "read" shelf with the library.
- **Dates from Libby:** press **Read my dates from Libby** and allow libbyapp.com. When you open Libby, signed in, a note there offers its due dates and ready holds. You tick the ones to keep and say whose book each is. Later visits update renewals and drop returned loans. **Stop reading Libby** takes the access back.
- **Ebook and audiobook together:** where both have a line, the answer says when they may come together. **Remind me what to do and when** saves a plan: place both holds the same day, and press Suspend in Libby on the one that would come first (it keeps moving up the line). The plan shows one step at a time, with what to press in Libby. Chrome’s side panel opens with it and stays open beside Libby until you close it; **Keep this open beside the page** in the toolbar window does the same for everything else. **Holds and dates** lists each plan with its next step; an alert, the toolbar window, the note on Libby and a calendar entry say when to restart. With Libby dates turned on, the plan follows your real place in line and notices a forgotten pause. You do every step in Libby yourself.
- **My year:** choose how many books a month (1 to 10), and the extension plans twelve months of ebooks and audiobooks. Your own Libby holds come first, and paused ones before Libby drops them. Then it takes your shelf from the top: about half are books with a line, the rest are free now, so a late hold leaves no gap. New books get a place three months after they come out, with a hold as soon as a library lists them. Every book shows its next step and the day for it: place, restart, borrow. What is due stands on top of **My year** and **My books**, in the toolbar window, on the Libby note and in a daily alert, and the days can go to your calendar. Swap, move or take out any book; **Plan again** keeps what you placed, borrowed or moved. Unread books move on to the next month. Lines change, so the days are worked out again from the newest waits.
- **Holds and due dates:** open each date in Google Calendar or download them all. Deadlines in the download carry a reminder the day before. Dates for print books are typed in.
- **Alerts** look once a day, while Chrome is open, for waitlisted books that became available, except CW MARS print.
- **Ebook + print** on My books shows the books you can borrow right now both ways, at one library or at two, and says which library has which. Books whose print copy at CW MARS is not checked yet stand apart, with a button to check them 10 at a time.
- **Ebook + audiobook** shows the books free both ways now, and estimates when the others will be: the day, which library to use for each, and when to place each hold. A Goodreads book page says the same. The dates come only from Libby's own wait estimates; without one, it says it can't predict. Holds you already have are not counted.
- **Pages:** the menu on top opens My books, Toddler, Coming soon, On order, Holds and dates, and Settings. "Finish setting up" on My books lists what is still off; **No thanks** hides a line for good.
- **Toddler books** opens one CW MARS catalog page per topic (Trucks, Animals, Bedtime, or your own words) with the picture and board books on the shelf at your branch now, or at Grafton until you save a branch. These are links; the extension does not read those pages.
- **Coming soon** lists the books on your shelf that are not out yet, and new ones by the authors you add. Once a day, while Chrome is open, it asks your libraries (Libby, and Boston's print catalog) whether they list them, and alerts you when a hold becomes possible. **Look now** asks at once. You place the hold yourself, in Libby or the catalog. It also:
  - marks the **shortest line** where several libraries take holds on the same format (holds divided by copies);
  - watches for **later books in series you have started**, from your "read" and "currently reading" shelves. Authors take turns, 15 a day, so a long list may take some days to go round. "Stop watching this series" leaves one out;
  - puts **release days** on your calendar, with a note on where your hold stands. Libby holds are known once you turn on reading Libby; mark print holds with "I placed a hold";
  - groups books by month, and sends one **preview of next month** from the 20th on.
- **On order** lists what your libraries have bought that is not there yet: all ebooks and audiobooks in Libby, and Boston's print books, 25 at a time. Choose one library or all of them, toddler, children's, teen or adult books, a format, or "Only added in the last 7 days" (your choices are remembered). The shortest line comes first, among the books shown. The libraries are asked only while you use the list. CW MARS print opens in its own catalog, with one link for your branch and one for all its libraries. No such list was found for Old Colony print, and the page says so.
- **Ask my library to buy it**, on books your libraries lack in some format, opens Grafton's suggestion form with the title, author, format and Goodreads link filled in. The audience and your contact details stay empty, and you press Submit yourself. For Boston's suggestion page the title and author are copied for you to paste. For ebooks it opens Libby, where "deep search" has "Notify Me".
- **Paused in Libby** lists your suspended holds by the day Libby drops them (a year after the pause began), with your place in line. Set a reminder to restart one; two weeks before the end you are warned anyway. The extension never pauses or restarts a hold.
- **Search hoopla** opens hoopla with the book filled in. The extension does not know what hoopla has.
- **Bookstore pages:** turn on Amazon, Barnes & Noble or Bookshop.org in **Settings**. A button on a book's page there then says what your libraries have.
- **The toolbar icon** opens a small window: **This week** (what to borrow, pick up or take back, and for whom), the books on the Goodreads or NoveList page you are on, your libraries, and a box for any other book. Its number shows how many books on the page are available.
- **On Goodreads:** book pages show the answer under the title. Other books get a badge as you scroll to them: shelves, lists, search, awards, genres, authors, series, the home page and "Readers also enjoyed". The button in the corner opens the whole list. Both can be switched off under "On Goodreads and NoveList" in the settings.
- **On NoveList** (research.ebsco.com), once you turn it on in **Settings**: the same answer under the title of a book page, and badges on search results, curated lists, read-alikes and the rows of covers. Only books on your screen are looked up. Series, authors and other EBSCO databases are left alone.
- **On any other website:** highlight a title, right-click, and choose **Check at my library**. "Title by Author" gives the best match.
- **Check any book** at the top does the same for a typed title, and can add the book to a pasted list.
- **Several shelves:** separate their names with commas.

- **Maybe free:** Libby can show a free copy while many people are waiting. That copy may be kept for them, so it is not counted as available. Try to borrow it in Libby to find out.

## Limits
- It does not sign in to a library and cannot borrow, return, renew or place holds. Libby dates are as fresh as your last visit to Libby in this browser.
- An event that is already on your calendar does not change by itself. When Libby moves a date, the extension says so and you add it again.
- Libby gives no date for a waiting hold, only an estimate. Magazines are left out.
- The Libby page is undocumented. If it changes, the note there says the dates could not be read.
- CW MARS refuses visitors who read many catalog pages. Print is checked slowly and stops for at least an hour if refused, which can happen after one or two books. Alerts and the badges on lists do not cover CW MARS print.
- Print at Old Colony Library Network is not covered.
- Coming soon does not watch CW MARS print, because that catalog refuses frequent questions. It links to it instead. A shelf book with only a year as its date is not seen as upcoming.
- A new edition of an older book, such as a new audiobook, can show up under Coming soon as a later book of your series. Series are recognised where Libby or the Goodreads title names them.
- Bookstore pages are read by their layout, which can change. The Amazon part was tested only with a made-up page.
- A line with only an ISBN is not recognised.
- "On the shelf" is what the catalog says for the title at your branch. A copy in another format there could count too, so open the catalog before a special trip.
- Age, audiobook length and series come from Libby, so print-only books have none of them.
- Waits marked "rough guess" assume a 21-day loan for everyone ahead of you.
- Goodreads shows shelves only to signed-in readers. Private profiles are not readable.
- The library services are public but undocumented, and can change.
- A book link without a title and author beside it gets no badge.
- Goodreads redraws its pages now and then. If badges vanish there, the extension's own page and the right-click check still work.
- Everything is stored in your browser. From Libby it keeps titles, dates and library names, not your sign-in or card number. Titles and authors go to the libraries you chose.

## Develop
`npm test` runs the unit tests (Node 22). `tests/browser/newuser.cjs`, `family.cjs` and `heavy.cjs` drive the whole extension in Chromium with sample data. No build step or dependencies.
