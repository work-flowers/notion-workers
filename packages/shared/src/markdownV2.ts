/**
 * Keep text literal under Notion-flavored Markdown v2.
 *
 * v2 is the only Markdown format on Notion-Version 2026-12-01 (v1 is a 400).
 * Against v1 it newly reads `<` as the start of an inline tag (an unknown tag
 * is a 400 "Markdown errors blocked parsing") and `$…$` as an equation. Text
 * that v1 kept literal therefore needs `\<` and `\$` (both checked live on
 * 2026-12-05). Code spans and fenced blocks are left alone: a backslash there
 * would be kept as text. `<br>` / `<br />` stay tags, since they render the
 * same line break on both versions.
 *
 * Everything else (`*`, `_`, links, headings) means the same in v1 and v2, so
 * it is not touched: this only restores v1's reading of the same input.
 *
 * Copies live in work-flowers/zapier-sdk product-changelogs-rss/workflow.ts and
 * backfill.ts (a durable cannot import this package); change all three together.
 */
export function escapeMarkdownV2Literals(markdown: string): string {
	let fence: string | null = null;
	return markdown
		.split("\n")
		.map((line) => {
			const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
			if (marker) {
				if (fence === null) fence = marker[0];
				else if (marker[0] === fence) fence = null;
				return line;
			}
			if (fence !== null) return line;
			return line
				.split(/(`+[^`]*`+)/)
				.map((part, i) =>
					i % 2 === 1 ? part : part.replace(/(?<!\\)(\$|<(?!br\s*\/?>))/gi, "\\$1"),
				)
				.join("");
		})
		.join("\n");
}
