/**
 * Company page cover from the logo.dev Brand API.
 *
 * The cover is the brand's first social banner (the wide header image from
 * its LinkedIn/X profiles), imported into Notion as a file upload. Banner
 * URLs from logo.dev are temporary signed links, so linking one as an
 * external cover would break within hours; Notion fetches and stores it
 * instead (`file_uploads` with `mode: "external_url"`).
 *
 * Same API and banner rule as the deal-to-client-drive-folder Zap in
 * work-flowers/zapier-sdk, which files these banners into a client's Drive
 * Brand Kit folder.
 */

const LOGO_DEV_API = "https://api.logo.dev/v2";
const NOTION_API = "https://api.notion.com/v1";
const NOTION_VERSION = "2026-12-01";
/** Longest side of the PNG logo.dev renders; Notion covers display ~1500px wide. */
const MAX_BANNER_PX = 1500;
const UPLOAD_POLL_ATTEMPTS = 10;

export type BrandLookup =
	| { kind: "ready"; brand: any }
	| { kind: "pending" }
	| { kind: "not_found" };

export type CoverOutcome =
	| { set: true; uploadId: string; bannerUrl: string }
	| { set: false; reason: string };

/** GET /v2/brands?domain=… . A 404 or `status: "not_found"` means logo.dev
 *  has no brand for the domain; a 202, `not_indexed` or `metadata.pending`
 *  means it has started its first crawl of the domain. */
export async function fetchBrand(domain: string, secretKey: string): Promise<BrandLookup> {
	const url = `${LOGO_DEV_API}/brands?domain=${encodeURIComponent(domain)}&nosubscribe=true`;
	const res = await fetch(url, { headers: { Authorization: `Bearer ${secretKey}` } });
	if (res.status === 404) return { kind: "not_found" };
	if (!res.ok) {
		throw new Error(`logo.dev brand lookup for ${domain} failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
	}
	const body = (await res.json()) as any;
	return classifyBrand(res.status, body);
}

export function classifyBrand(httpStatus: number, body: any): BrandLookup {
	const status = typeof body?.data?.status === "string" ? body.data.status : "";
	if (status === "not_found") return { kind: "not_found" };
	if (httpStatus === 202 || status === "not_indexed" || body?.metadata?.pending) return { kind: "pending" };
	return { kind: "ready", brand: body?.data };
}

/** The first social banner that isn't just the logo or brandmark again
 *  (logo.dev sometimes lists a square logo as a "banner"), as a PNG URL. */
export function pickBannerUrl(brand: any): string | null {
	const markEtags = new Set(
		[brand?.logo?.etag, brand?.brandmark?.etag].filter((e): e is string => typeof e === "string" && e !== ""),
	);
	const banners: any[] = Array.isArray(brand?.social_banners) ? brand.social_banners : [];
	const banner = banners.find((b) => typeof b?.url === "string" && b.url && !markEtags.has(b?.etag));
	if (!banner) return null;
	const w = Number(banner?.source?.width);
	const h = Number(banner?.source?.height);
	const longest = Math.max(Number.isFinite(w) ? w : 0, Number.isFinite(h) ? h : 0);
	const size = banner?.source?.is_vector !== true && longest > 0 ? Math.min(longest, MAX_BANNER_PX) : MAX_BANNER_PX;
	const sep = banner.url.includes("?") ? "&" : "?";
	return `${banner.url}${sep}format=png&size=${size}`;
}

/** Whether the page's current cover may be replaced: none at all, or one this
 *  Worker set (`<domain>-banner.png`, or the `<domain>-cover.svg` colour
 *  covers an earlier, uncommitted version uploaded until 2026-12-05). A cover
 *  someone chose by hand is left alone. */
export function coverIsReplaceable(cover: any): boolean {
	if (!cover) return true;
	const url: string =
		cover?.type === "file" ? cover?.file?.url ?? "" : cover?.type === "external" ? cover?.external?.url ?? "" : "";
	const path = url.split("?")[0];
	return /-(banner\.png|cover\.svg)$/i.test(path);
}

/** Hand the banner to Notion to import, and wait until it is stored. */
async function importBanner(bannerUrl: string, domain: string): Promise<string> {
	const created = await notion("POST", "file_uploads", {
		mode: "external_url",
		external_url: bannerUrl,
		filename: `${domain}-banner.png`,
	});
	const uploadId = typeof created?.id === "string" ? created.id : "";
	if (!uploadId) throw new Error("file_upload create returned no id");

	let status = typeof created?.status === "string" ? created.status : "pending";
	for (let i = 0; i < UPLOAD_POLL_ATTEMPTS && status === "pending"; i++) {
		await new Promise((r) => setTimeout(r, 1000));
		const poll = await notion("GET", `file_uploads/${uploadId}`);
		status = typeof poll?.status === "string" ? poll.status : "pending";
	}
	if (status !== "uploaded") throw new Error(`Notion could not import the banner for ${domain} (status: ${status})`);
	return uploadId;
}

/** Look up the brand and, if it has a banner, import it. Never writes the
 *  page: the caller sets the cover in the same PATCH as the icon. */
export async function prepareCover(domain: string, secretKey: string): Promise<CoverOutcome> {
	const lookup = await fetchBrand(domain, secretKey);
	if (lookup.kind === "not_found") return { set: false, reason: "logo.dev has no brand for this domain" };
	if (lookup.kind === "pending") {
		return { set: false, reason: "logo.dev is crawling this domain for the first time; press Update page icon again in a few minutes" };
	}
	const bannerUrl = pickBannerUrl(lookup.brand);
	if (!bannerUrl) return { set: false, reason: "logo.dev has no social banner for this brand" };
	const uploadId = await importBanner(bannerUrl, domain);
	return { set: true, uploadId, bannerUrl };
}

async function notion(method: "GET" | "POST", path: string, body?: unknown): Promise<any> {
	const token = process.env.NOTION_API_TOKEN;
	if (!token) throw new Error("NOTION_API_TOKEN is not configured");
	const res = await fetch(`${NOTION_API}/${path}`, {
		method,
		headers: {
			Authorization: `Bearer ${token}`,
			"Notion-Version": NOTION_VERSION,
			"Content-Type": "application/json",
		},
		body: body ? JSON.stringify(body) : undefined,
	});
	if (!res.ok) throw new Error(`Notion ${method} /${path} failed: ${res.status} ${await res.text()}`);
	return await res.json();
}
