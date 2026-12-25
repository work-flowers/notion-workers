// Bookwise cover addresses redirect to a CDN. Notion's custom blocks refuse to
// follow a redirect to another host (ERR_UNSAFE_REDIRECT, even with both hosts
// granted), so the worker writes the address at the end of the redirect.

const BOOKWISE = "https://bookwise.com/";
/** Sharp enough for a page header, and a fraction of the full-size file. */
const WIDTH = 640;
const AT_ONCE = 10;

type Fetch = typeof fetch;

/** The address a Bookwise cover redirects to, or the given one if that can't be found out. */
export async function directCover(url: string, get: Fetch = fetch): Promise<string> {
	if (!url.startsWith(BOOKWISE)) return url;
	const sized = new URL(url);
	sized.searchParams.set("w", String(WIDTH));
	const res = await get(sized, { redirect: "manual", signal: AbortSignal.timeout(10_000) });
	await res.body?.cancel();
	const location = res.headers.get("location");
	if (!location) throw new Error(`status ${res.status}, no redirect`);
	return new URL(location, sized).href;
}

/** Cover address → direct address. A cover that fails keeps its own address and never fails the sync. */
export async function directCovers(
	urls: (string | null | undefined)[],
	get: Fetch = fetch,
): Promise<Map<string, string>> {
	const waiting = [...new Set(urls.filter((u): u is string => !!u))];
	const direct = new Map<string, string>();
	let failed = 0;
	const work = async () => {
		for (let url = waiting.pop(); url; url = waiting.pop()) {
			try {
				direct.set(url, await directCover(url, get));
			} catch {
				failed++;
				direct.set(url, url);
			}
		}
	};
	await Promise.all(Array.from({ length: AT_ONCE }, work));
	if (failed) console.warn(`${failed} of ${direct.size} covers kept their redirecting address`);
	return direct;
}
