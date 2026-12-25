// Invented books only. This repo is public: never put real reading data here.
import { GENRES } from "./lib/genres.ts"
import { currentYear, today } from "./lib/sky.ts"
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
		pageId: `mock-${i + 1}`,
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
