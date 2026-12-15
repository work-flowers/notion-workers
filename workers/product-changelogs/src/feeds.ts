// Pure feed parsing and body building, ported from the zapier-sdk
// product-changelogs-rss Zap (retired when this worker took over). No I/O here,
// so all of it is unit-tested in feeds.test.ts.

import { Readability } from "@mozilla/readability";
import { escapeMarkdownV2Literals } from "@work-flowers/notion-worker-shared";
import { parseHTML } from "linkedom";
import TurndownService from "turndown";

/**
 * How a feed's page body is obtained:
 * - "mintlify": Mintlify changelogs, one RSS item per date. The body is that
 *   date's section of the page's `.md` twin. Key `<id>:<ISO date>`.
 * - "page": one RSS item per page. The body is the item's link converted to
 *   markdown here (Readability + Turndown), minus lines matching `strip`.
 *   Key `<id>:<link path>`.
 *
 * `since` (page feeds only) is the earliest pubDate written. Older items in the
 * feed are left alone, so the first cycle doesn't backfill history that was
 * deliberately skipped (Claude articles from before 2026-12-09).
 */
export type Feed = {
	url: string;
	id: string;
	product: string;
	icon: string;
	body: { kind: "mintlify"; page: string } | { kind: "page"; since: string; strip?: RegExp[] };
};

export type Item = { title: string; link: string; pubDate: string };

const MONTHS: Record<string, string> = { sept: "09" };
[
	"january", "february", "march", "april", "may", "june",
	"july", "august", "september", "october", "november", "december",
].forEach((name, i) => {
	const mm = String(i + 1).padStart(2, "0");
	MONTHS[name] = mm;
	MONTHS[name.slice(0, 3)] = mm;
});
const MONTH_WORD = new RegExp(`\\b(${Object.keys(MONTHS).join("|")})\\b`, "i");
const iso = (y: string, mon: string, d: string): string | null => {
	const mm = MONTHS[mon.toLowerCase()];
	return mm ? `${y}-${mm}-${d.padStart(2, "0")}` : null;
};

/** "Nov 4, 2026" / "November 4, 2026" → "2026-11-04"; anything else → null. */
export function parseLabelToISO(label: string): string | null {
	const m = /^([A-Za-z]+)\.?\s+(\d{1,2}),\s+(\d{4})$/.exec(label.trim());
	return m ? iso(m[3], m[1], m[2]) : null;
}

/** RSS pubDate → ISO date. RFC 822 ("Wed, 04 Nov 2026 …") or JS-style ("Mon Oct 19 2026 …"). */
export function pubDateToISO(s: string): string | null {
	const rfc = /(\d{1,2}) ([A-Za-z]{3,}) (\d{4})/.exec(s);
	if (rfc) return iso(rfc[3], rfc[2], rfc[1]);
	const js = /([A-Za-z]{3,}) (\d{1,2}) (\d{4})/.exec(s);
	return js ? iso(js[3], js[1], js[2]) : null;
}

/** Bold-only date (or legacy range) line that starts an entry in Mintlify's `.md`. */
function isEntryLabel(line: string): boolean {
	const m = /^\*\*([^*]+)\*\*\s*$/.exec(line);
	if (!m) return false;
	const text = m[1].trim();
	return parseLabelToISO(text) !== null || (/\b(19|20)\d{2}\b/.test(text) && MONTH_WORD.test(text));
}

/** The markdown between `**<label>**` and the next date line; null if absent. */
export function sliceEntry(markdown: string, label: string): string | null {
	const lines = markdown.split("\n");
	const start = lines.findIndex((l) => l.trim() === `**${label}**`);
	if (start === -1) return null;
	let end = start + 1;
	while (end < lines.length && !isEntryLabel(lines[end])) end++;
	return lines.slice(start + 1, end).join("\n");
}

/**
 * Shared cleanup: alerts, `.md` twin links, relative links, `\&`, stray lines.
 * escapeMarkdownV2Literals turns every `<` outside code (bar `<br>`) into `\<`,
 * so no raw HTML ever reaches Notion's markdown parser: one body it rejects
 * fails the whole sync cycle (worker-readme-sync, 2026-10-30).
 */
export function cleanBody(raw: string, origin: string, strip: RegExp[] = []): string {
	const host = origin.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const twin = new RegExp(`\\]\\((${host}/[^)\\s#]*?)\\.md(#[^)\\s]*)?\\)`, "g");
	const kept = raw
		.split("\n")
		.filter((line) => !strip.some((re) => re.test(line)))
		.join("\n");
	return escapeMarkdownV2Literals(kept)
		.replace(/^> \[!([A-Z]+)\][ \t]*\n((?:>.*(?:\n|$))*)/gm, (_m, kind: string, rest: string) => {
			const paragraphs = rest
				.split("\n")
				.map((l) => l.replace(/^>\s?/, ""))
				.join("\n")
				.trim()
				.split(/\n\s*\n/)
				.map((p) => p.split("\n").map((l) => l.trim()).join(" "))
				.filter(Boolean);
			return `> **${kind[0]}${kind.slice(1).toLowerCase()}:** ${paragraphs.join("<br><br>")}\n`;
		})
		.replace(/\\&/g, "&")
		.replace(/\]\(\/(?!\/)/g, `](${origin}/`)
		.replace(twin, (_m, path: string, hash = "") => `](${path}${hash})`)
		.replace(/^[ \t]+$/gm, "")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
}

/** `<item>`s of an RSS 2.0 feed (title, link, pubDate), CDATA unwrapped. */
export function parseRssItems(xml: string): Item[] {
	const text = (block: string, tag: string): string => {
		const m = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`).exec(block);
		return (m?.[1] ?? "")
			.replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, "$1")
			.replace(/&amp;/g, "&")
			.trim();
	};
	return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => ({
		title: text(m[1], "title"),
		link: text(m[1], "link"),
		pubDate: text(m[1], "pubDate"),
	}));
}

/** The Key and Entry Date for an item, or a reason to skip it. */
export function keyFor(feed: Feed, item: Item): { key: string; date: string } | { skip: string } {
	const title = item.title.trim();
	if (feed.body.kind === "mintlify") {
		const date = parseLabelToISO(title);
		return date ? { key: `${feed.id}:${date}`, date } : { skip: `not a single date: "${title}"` };
	}
	const date = pubDateToISO(item.pubDate);
	const path = item.link.replace(/^https?:\/\/[^/]+\/?/, "").replace(/[?#].*$/, "").replace(/\/$/, "");
	if (!date || !path) return { skip: `no date or link: ${item.pubDate} ${item.link}` };
	return { key: `${feed.id}:${path}`, date };
}

const turndown = new TurndownService({ headingStyle: "atx", codeBlockStyle: "fenced", bulletListMarker: "-" });
turndown.remove(["script", "style", "noscript", "iframe", "svg", "video", "button", "form"] as TurndownService.Filter);

/**
 * A web page's article as markdown: Readability picks the main content (what
 * Zapier's Web Parser did for the Zap), Turndown converts it, the lead image
 * goes first unless the article already shows it, then cleanBody.
 */
export function pageToMarkdown(html: string, url: string, strip: RegExp[] = []): string {
	const { document } = parseHTML(html);
	const lead = document.querySelector('meta[property="og:image"]')?.getAttribute("content") ?? "";
	const article = new Readability(document as unknown as Document).parse();
	// Screen-reader suffix some sites put inside link text (claude.com does).
	const content = article?.content ? turndown.turndown(article.content).replace(/ \(opens in new tab\)/g, "") : "";
	if (!content.trim()) return "";
	const withLead = lead && !content.includes(lead) && !content.startsWith("![") ? `![](${lead})\n\n${content}` : content;
	return cleanBody(withLead, new URL(url).origin, strip);
}
