import type { ReadingBook } from '@/types/reading';
import { GENRES, type Genre } from '@/lib/genres';

export { GENRES, type Genre };

/** The worker writes finish dates as Singapore calendar dates and resolves each book's genre, so both are read as they are. */
export const finishDate = (value: string | null | undefined) => value || null;
export const genreOf = (book: ReadingBook) => book.genre;

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const finishYear = (b: ReadingBook) => Number(finishDate(b.finished_reading_at)?.slice(0, 4));
const finishMonth = (b: ReadingBook) => Number(finishDate(b.finished_reading_at)?.slice(5, 7));

/** Every year with a finished book, plus the selected one, oldest first. */
export function finishYears(books: ReadingBook[], year: number) {
  return [...new Set([year, ...books.filter(b => b.status === 'finished' && finishDate(b.finished_reading_at)).map(finishYear)])].sort((a, b) => a - b);
}

/** A finish date as "Dec 19", or "19 December" in the long style. */
export function finishLabel(value: string | null, style: 'short' | 'long' = 'short') {
  const date = finishDate(value);
  if (!date) return null;
  const month = MONTHS[Number(date.slice(5, 7)) - 1];
  const day = Number(date.slice(8, 10));
  return style === 'long' ? `${day} ${month}` : `${month.slice(0, 3)} ${day}`;
}

export function finishedInYear(books: ReadingBook[], year: number) {
  return books.filter(b => b.status === 'finished' && finishYear(b) === year);
}

/** The books finished in a year, first to last. Books finished on the same day keep a fixed order. */
export function inFinishOrder(books: ReadingBook[], year: number) {
  return finishedInYear(books, year).sort((a, b) =>
    finishDate(a.finished_reading_at)!.localeCompare(finishDate(b.finished_reading_at)!) || a.id - b.id);
}

/** Pages read by the end of each book, in the order given. */
export function runningPages(books: ReadingBook[]) {
  let total = 0;
  return books.map(book => total += sumPages([book]));
}

export function pagesInFinishedBooks(books: ReadingBook[], year: number) {
  return sumPages(finishedInYear(books, year));
}

function sumPages(books: ReadingBook[]) {
  return books.reduce((total, book) =>
    total + (book.pages !== null && Number.isFinite(book.pages) && book.pages > 0 ? book.pages : 0), 0);
}

export function monthlyPagesRead(books: ReadingBook[], year: number) {
  const current = finishedInYear(books, year);
  const previous = finishedInYear(books, year - 1);
  return Array.from({ length: 12 }, (_, month) => ({
    name: MONTHS[month].slice(0, 3),
    pages: sumPages(current.filter(b => finishMonth(b) === month + 1)),
    previous: sumPages(previous.filter(b => finishMonth(b) === month + 1)),
  }));
}

export function yearlyPagesRead(books: ReadingBook[], year: number) {
  return finishYears(books, year).map(y => ({ name: String(y), pages: pagesInFinishedBooks(books, y) }));
}

export function monthlyCompletions(books: ReadingBook[], year: number) {
  const finished = finishedInYear(books, year);
  return Array.from({ length: 12 }, (_, month) => ({
    name: MONTHS[month].slice(0, 3),
    books: finished.filter(b => finishMonth(b) === month + 1).length,
    previous: finishedInYear(books, year - 1).filter(b => finishMonth(b) === month + 1).length,
  }));
}

/** Finished books for each month of the year, in the order they were finished. */
export function finishedByMonth(books: ReadingBook[], year: number) {
  const finished = finishedInYear(books, year).sort((a, b) => a.finished_reading_at!.localeCompare(b.finished_reading_at!));
  return MONTHS.map((_, month) => finished.filter(b => finishMonth(b) === month + 1));
}

export function yearlyCompletions(books: ReadingBook[], year: number) {
  return finishYears(books, year).map(y => ({ name: String(y), books: finishedInYear(books, y).length }));
}

/** One shelf per genre in the order they were finished, longest shelf first, with unclassified books last. */
export function genreShelves(books: ReadingBook[]) {
  const ordered = [...books].sort((a, b) => (a.finished_reading_at || '').localeCompare(b.finished_reading_at || ''));
  const shelf = (genre: Genre | null) => {
    const shelved = ordered.filter(b => genreOf(b) === genre);
    return { genre, books: shelved, pages: sumPages(shelved) };
  };
  return [...GENRES.map(shelf).sort((a, b) => b.pages - a.pages || b.books.length - a.books.length), shelf(null)].filter(s => s.books.length);
}

export function readingBreakdown(books: ReadingBook[], mode: 'length' | 'rating') {
  const counts = new Map<string, number>();
  for (const b of books) {
    const label = mode === 'length'
      ? b.pages == null ? 'Unknown' : b.pages < 200 ? 'Under 200 pages' : b.pages <= 400 ? '200–400 pages' : 'Over 400 pages'
      : b.rating == null ? 'Unrated' : b.rating === 5 ? '5 stars' : `${Math.floor(b.rating)}–<${Math.floor(b.rating) + 1} stars`;
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  return [...counts].map(([name, books]) => ({ name, books })).sort((a, b) => b.books - a.books);
}
const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];

/** "Two to go to 100" while the year is open, the plain result once it is over. */
export function goalText(finished: number, goal: number, yearOver: boolean) {
  const left = goal - finished;
  if (left <= 0) return `Goal of ${goal} reached`;
  return yearOver ? `${finished} of ${goal} planned` : `${WORDS[left] ?? left} to go to ${goal}`;
}
