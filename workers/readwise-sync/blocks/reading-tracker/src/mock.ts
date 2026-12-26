// Invented books only. This repo is public: never put real reading data here.
import { GENRES } from "./lib/genres.ts"
import { currentYear, today } from "./lib/sky.ts"
import type { BookHighlight } from "./lib/highlights.ts"
import type { ReadingBook } from "./types/reading.ts"

const FIRST = ["The Quiet", "A Field Guide to", "Beyond the", "Notes from the", "The Last", "Small", "How to Build", "The Glass", "Letters to a", "An Uncommon"]
const SECOND = ["Lighthouse", "Orchard", "Machine", "Harbour", "Cartographer", "Winter", "Engine", "Archive", "Tide", "Republic", "Beekeeper"]
const AUTHORS = ["Mara Ellwood", "Tobias Renn", "Ines Calloway", "Jun Okabe", "Priya Lindqvist", "Owen Farrow", "Sela Marchetti"]

const svg = (title: string, hue: number) =>
	`data:image/svg+xml,${encodeURIComponent(
		`<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300"><rect width="200" height="300" fill="hsl(${hue} 45% 38%)"/><circle cx="100" cy="190" r="58" fill="hsl(${(hue + 40) % 360} 70% 68%)"/>${title
			.split(" ")
			.map((w, i) => `<text x="16" y="${38 + i * 25}" font-family="Georgia" font-size="22" fill="#fff8ec">${w}</text>`)
			.join("")}</svg>`,
	)}`

function mockBook(i: number, finished: string | null): ReadingBook {
	const title = `${FIRST[(i * 7) % FIRST.length]} ${SECOND[(i * 5) % SECOND.length]}`
	return {
		id: i + 1,
		// Every sixth book has no highlights.
		readwiseId: i % 6 === 5 ? "" : String(i + 1),
		title,
		author: AUTHORS[(i * 3) % AUTHORS.length],
		status: finished ? "finished" : "currently_reading",
		progress: finished ? 1 : ((i * 37) % 80) / 100 + 0.1,
		finished_reading_at: finished,
		rating: i % 9 === 4 ? null : 3 + ((i * 5) % 9) / 4,
		review: i % 11 === 0 ? "An invented review.\n\nIt has a second paragraph, to check the spacing." : null,
		pages: i % 23 === 7 ? null : 120 + ((i * 97) % 460),
		// Every seventeenth book has no cover, to show the placeholder.
		cover: i % 17 === 9 ? null : svg(title, (i * 47) % 360),
		genre: i % 19 === 11 ? null : GENRES[Math.floor(Math.abs(Math.sin(i * 12.9)) * 997) % GENRES.length],
	}
}

export function mockData(): { books: ReadingBook[]; goals: Map<number, number> } {
	const now = today()
	const year = currentYear()
	const books: ReadingBook[] = []
	for (let i = 0; i < 3; i++) books.push(mockBook(i + 500, null))
	const perYear = [96, 104, 61, 38, 26, 31, 18, 12]
	perYear.forEach((count, back) => {
		for (let i = 0; i < count; i++) {
			const day = Math.floor((i * 361) / count + ((i * 7) % 4))
			const date = new Date(Date.UTC(year - back, 0, 1 + day)).toISOString().slice(0, 10)
			if (date <= now) books.push(mockBook(books.length, date))
		}
	})
	const newestFirst = books.sort((a, b) => (b.finished_reading_at ?? "9").localeCompare(a.finished_reading_at ?? "9"))
	return { books: newestFirst, goals: new Map([[year, 100]]) }
}

const PASSAGES = [
	"The harbour kept its own hours, and nobody who arrived by the clock ever found it open.",
	"She had learned that a map is mostly a list of the things its maker was willing to leave out. The coast was exact because ships paid for it. The hills behind were a guess, and the villages in them were three dots and an apology.",
	"“You can mend a net or you can mend a boat,” he said, “but only one of them will wait for you.”",
	"What the engine wanted was simple: to be warm, to be oiled, and to be listened to twice a day. Everything the manual added after that was there to comfort the reader. The old hands knew it. They would stand with one palm flat on the casing, the way you might steady a horse, and tell you within a week when the next bearing would go. The new hands wrote down the temperature. Both were right often enough to go on arguing, and the argument was the only part of the machine that never needed a spare.",
	"Winter was not a season there. It was a neighbour.",
	"An archive is a promise made by people who will not be around to keep it.",
	"Nobody had asked the bees, which was, as it turned out, the whole of the problem.",
	"He counted the lamps along the front, lost his place at forty, and began again. It was the closest thing to prayer he had.",
]

const HIGHLIGHTS = new Map<string, BookHighlight[]>()

/** Bunched, as they are in a book that gets good halfway through. */
export function mockHighlights(readwiseId: string): BookHighlight[] {
	if (!readwiseId) return []
	const known = HIGHLIGHTS.get(readwiseId)
	if (known) return known
	const n = Number(readwiseId)
	const count = n % 7 === 0 ? 1 : n % 11 === 0 ? 420 : 8 + ((n * 13) % 40)
	const made = Array.from({ length: count }, (_, i) => ({
		id: `${n}-${i}`,
		text: i % 9 === 4 ? "Part of the Map" : PASSAGES[(i * 3 + n) % PASSAGES.length],
		heading: i % 9 === 4,
		note: i % 5 === 2 && i % 9 !== 4 ? "An invented note, about why this one mattered." : null,
		location: Math.round(4000 * ((i + 1) / count + 0.11 * Math.sin((i / count) * 14 + n))) + 500,
	})).sort((a, b) => a.location - b.location)
	HIGHLIGHTS.set(readwiseId, made)
	return made
}
