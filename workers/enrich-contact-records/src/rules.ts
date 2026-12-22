/**
 * The enrichment rules, ported from the enrich-contact-records Zap
 * (work-flowers/zapier-sdk, enrich-contact-records/workflow.ts, as of PR 429).
 * Pure functions only: no network. The Zap's README stays the long-form spec
 * for every rule here (its history, verified cases and incidents).
 */

/** Notion caps a rich_text segment at 2000 characters; a LinkedIn "about"
 *  can run longer. */
export const BIO_MAX_CHARS = 2000;
/** Apollo `email_status` values that may be written. Anything else
 *  (`unverified`, `extrapolated`, …) is named in the Enrichment Notes and
 *  written nowhere. */
export const APOLLO_WRITABLE_EMAIL_STATUSES = new Set(["verified"]);
/** A run whose last edit was this Worker's own write, landing within this many
 *  minutes of the `Last Enriched` stamp it set, is that write's echo. */
export const ECHO_WINDOW_MINUTES = 5;

/**
 * The Contacts default template's own title, which shows through on any
 * contact created from the template without a name. It is not a person: on
 * 2026-09-28 a contact titled "New Contact" was sent to BetterContact as
 * New / Contact at du.edu, which answered with a guessed new.contact@du.edu
 * that was then written to the contact and indexed. Compared on letters only,
 * so spacing, case and a trailing space (the live title is "New Contact ")
 * don't matter.
 */
export const PLACEHOLDER_TITLES = new Set(["newcontact", "contactnew", "untitled"]);

export function isPlaceholderTitle(title: string): boolean {
  return PLACEHOLDER_TITLES.has(title.toLowerCase().replace(/[^a-z]/g, ""));
}

export function plainText(rich: any): string {
  return (Array.isArray(rich) ? rich : []).map((t: any) => t?.plain_text ?? "").join("");
}

export function firstString(...vals: unknown[]): string | null {
  for (const v of vals) {
    if (typeof v === "string" && v.trim() !== "") return v.trim();
    if (typeof v === "number") return String(v);
  }
  return null;
}

/**
 * Two email addresses are the same address, compared the way a mail server
 * would rather than the way `===` does.
 *
 * Enrichment sources return whatever case the upstream record happens to hold,
 * so "Zoe@automatico.com" and "zoe@automatico.com" arrive as different strings.
 * Comparing them exactly is what made this workflow treat a contact's own
 * Primary as a newly discovered address and file it under Secondary — nine
 * contacts ended up listing their Primary twice (cleaned up 2026-07-27).
 */
export function sameAddress(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** A value safe to write to a Notion `select`: Notion rejects any option
 *  containing a comma ("Invalid select option, commas not allowed"), and that
 *  rejection fails the whole contact update, so commas are dropped
 *  ("Washington, D.C." → "Washington D.C."). Known country forms are mapped to
 *  existing options first — see `countryName`. */
export function selectOption(value: string): string {
  return value.replace(/\s*,\s*/g, " ").replace(/\s+/g, " ").trim();
}

/** The list with blanks dropped and each address kept once, first occurrence
 *  winning and case ignored (see `sameAddress`). */
export function dedupeAddresses(addresses: string[]): string[] {
  return addresses.filter(
    (e, i, all) =>
      e.trim() !== "" && all.findIndex((x) => sameAddress(x, e)) === i,
  );
}

// --- Names and URLs as sent to the enrichment sources ----------------------
//
// The name Apollo is asked to match on is a RENDERING of the contact's own:
// the parenthesised alternate-script aside is dropped ("Alice SY Peng (彭思瑀)"
// — the Latin name beside it is the one a work address is built from), and so
// are initials in a name split from the page title. Apollo takes the name in a
// JSON body, so any script travels; the header-safety folding BetterContact's
// integration needed (2026-10-01) went with it on 2026-11-03.
//
// The rendering is for the REQUEST only. The contact's own name is what gets
// written back to Notion; see `updateContactRecord`.

/** Parenthesised asides dropped — "(彭思瑀)", "（彭思瑀）", "(Bob)" — and the
 *  whitespace they leave collapsed. */
export function stripParenthetical(s: string): string {
  return s
    .replace(/[(（][^)）]*[)）]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** A token that is only initials: "SY", "J.", "J.R.". Real surnames carry
 *  lowercase ("Ng", "Wu"), so these never match one. */
export const INITIALS = /^(?:[A-Z]{1,3}|(?:[A-Z]\.)+[A-Z]?)\.?$/;

/**
 * The first + last name Apollo is asked to match on.
 *
 * - Parenthesised asides are dropped from both parts: an alternate-script name
 *   ("Alice SY Peng (彭思瑀)") is not how the work address is spelled.
 * - When the split came from the page TITLE (no First/Last Name set), initials
 *   between the first and last word are dropped too — "Alice SY Peng" asks for
 *   Alice Peng, the name an alice.peng@ address is built from, not "SY Peng".
 *   Lowercase particles stay ("Jan van der Berg" keeps "van der Berg"). Names
 *   typed into First/Last Name are trusted as given.
 */
export function matchName(
  firstName: string,
  lastName: string,
  fromTitle: boolean,
): { firstName: string; lastName: string } {
  let first = stripParenthetical(firstName);
  let last = stripParenthetical(lastName);
  if (fromTitle) {
    // Re-split, since the aside may have held the only word after the first.
    const words = `${first} ${last}`.trim().split(" ").filter(Boolean);
    first = words[0] ?? "";
    const rest = words.slice(1);
    while (rest.length > 1 && INITIALS.test(rest[0] ?? "")) rest.shift();
    last = rest.join(" ");
  }
  return { firstName: first, lastName: last };
}

/** A URL with every non-ASCII run percent-encoded (linkedin.com/in/彭思瑀 is
 *  linkedin.com/in/%E5%BD%AD…), so an integration that puts it in a header
 *  can carry it. */
export function asciiUrl(url: string): string {
  return url.replace(/[^\x00-\x7f]+/g, (run) => encodeURIComponent(run));
}


// --- Contact data extracted from the Notion webhook payload ---------------

export interface ContactData {
  pageId: string;
  /** The contact's own name, as the CRM holds it. Written back unchanged. */
  firstName: string;
  lastName: string;
  /** The name as sent to Apollo — see `matchName`. */
  matchFirstName: string;
  matchLastName: string;
  primaryEmail: string;
  domain: string;
  /** The linked Company's name (the `Company Name` rollup), for the LinkedIn
   *  name search. "" when there is no Company. */
  companyName: string;
  linkedinUrl: string;
  secondaryEmails: string[];
  primaryPhone: string;
  /** For `isOwnWriteEcho`: who made the page's last edit and when, the
   *  `Last Enriched` stamp, and whether a person fired this run explicitly
   *  (it came in on the Enrich button's webhook). */
  lastEditedBy: string;
  lastEditedTime: string;
  lastEnriched: string;
  pressedByUser: boolean;
  /** What the page holds now for the properties enrichment may set, as plain
   *  text keyed by property name (Name, First Name, Last Name, Job Title, Bio,
   *  City, Country). Compared with what a run would write, so a run that
   *  found nothing new can skip its PATCH (see "Skip a write with nothing
   *  new"). */
  current: Record<string, string>;
}


// keeps most runs from firing the automation at all.

/** Minutes since the epoch for a Notion timestamp (`2026-11-02T02:24:00.000Z`,
 *  `…+08:00`), or null. Integer arithmetic: `Date` throws in the workflow body
 *  (see the determinism guard). */
export function isoToEpochMinutes(iso: string): number | null {
  const m = iso.match(
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/,
  );
  if (!m) return null;
  let mins = daysFromCivil(+m[1], +m[2], +m[3]) * 1440 + +m[4] * 60 + +m[5];
  const tz = m[6];
  if (tz && tz !== "Z") {
    const sign = tz[0] === "-" ? -1 : 1;
    mins -= sign * (+tz.slice(1, 3) * 60 + +tz.slice(4, 6));
  }
  return mins;
}

/** Days since 1970-01-01 for a civil date (Howard Hinnant's algorithm).
 *  Copied from drive-invoice-to-xero. */
export function daysFromCivil(y: number, m: number, d: number): number {
  const yy = y - (m <= 2 ? 1 : 0);
  const era = Math.floor(yy / 400);
  const yoe = yy - era * 400;
  const mp = (m + 9) % 12;
  const doy = Math.floor((153 * mp + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

/** The payload-only half of the echo test: not a button press, and the last
 *  edit landed within the window after `Last Enriched`. The caller then checks
 *  the editor is our own bot. One minute of slack below zero, since Notion
 *  rounds both stamps to the minute. */
export function isOwnWriteEchoCandidate(contact: ContactData): boolean {
  if (contact.pressedByUser || !contact.lastEditedBy) return false;
  const edited = isoToEpochMinutes(contact.lastEditedTime);
  const enriched = isoToEpochMinutes(contact.lastEnriched);
  if (edited === null || enriched === null) return false;
  const gap = edited - enriched;
  return gap >= -1 && gap <= ECHO_WINDOW_MINUTES;
}

// --- Skip without an identifier (2026-12-10) ----------------------------------
//
// Every new Contact fires this workflow, including the bare ones other Zaps
// create (a name, maybe a company, nothing else). For those the only lookup
// left was Apollo by name + company domain, whose fuzzy match must then be
// corroborated, and a run that found nothing still paid for the Apollo call
// and the Enrichment Notes PATCH. Decided 2026-12-10: an automatic
// run on a contact with no Primary Email AND no LinkedIn URL is skipped on the
// payload alone, before the first paid call, and writes nothing (not even the
// notes). A button press still runs the full chain, name + domain included.
// Adding an email or a LinkedIn URL later re-fires the workflow through the
// Linkedin automation, or the button can be pressed.

/** True when an automatic run has neither a Primary Email nor a LinkedIn URL
 *  to enrich from. A button press is never skipped. */
export function lacksIdentifier(contact: ContactData): boolean {
  return !contact.pressedByUser && !contact.primaryEmail.trim() && !contact.linkedinUrl.trim();
}

// --- Apollo only when it can add something (2026-12-14) ----------------------
//
// When HarvestAPI has read the contact's own LinkedIn profile but found no
// verified address, Apollo used to be asked for one (1 task). But a contact
// whose Primary Email is already a work address never has its Primary
// replaced (Path G keeps a corporate Primary), so the most Apollo could add is
// a Secondary, and in practice it returned the Primary the contact already
// had (Mario Dean and Pranetth Praneeth, 2026-12-13). So Apollo is skipped
// there. It still runs for a contact with no Primary or a consumer one, and
// whenever HarvestAPI found nothing.

/** True when the contact's Primary Email is a non-consumer (work) address. */
export function hasWorkPrimary(contact: ContactData): boolean {
  const primary = contact.primaryEmail.trim();
  return primary.includes("@") && !isFreemail(primary);
}


// --- Enrichment result extraction ------------------------------------------

/** HarvestAPI first when the contact has a LinkedIn URL, Apollo as the
 *  fallback (and HarvestAPI again when Apollo finds the URL). Corroboration
 *  keeps its per-source shape. */
export type EnrichmentSource = "harvestapi" | "apollo";

export const SOURCE_LABELS: Record<EnrichmentSource, string> = {
  harvestapi: "HarvestAPI",
  apollo: "Apollo",
};

export interface EnrichedData {
  /** The source the profile fields came from. */
  source: EnrichmentSource;
  /** The source `newEmail` came from — differs from `source` when HarvestAPI
   *  found the profile but no deliverable address and Apollo supplied one.
   *  Null with no email. */
  emailSource: EnrichmentSource | null;
  /** When set, decides whether `newEmail` may be written, in place of
   *  `corroborateEnrichedIdentity`. Set where the address's evidence lives on
   *  a record other than the profile's: Apollo's address merged into a
   *  HarvestAPI profile (Apollo's own record must vouch for it), or a
   *  HarvestAPI lookup keyed on a URL Apollo found (Apollo's match must). */
  identity?: IdentityCorroboration;
  linkedinUrl: string;
  country: string;
  city: string;
  newEmail: string;
  bio: string;
  jobTitle: string;
  firstName: string;
  lastName: string;
  /** A real profile photo URL (placeholders filtered by `realPhotoUrl`), or
   *  "". HarvestAPI's, else a corroborated Apollo match's. Stored in Notion and
   *  set as the page icon and cover (Path C). */
  profilePicUrl: string;
  /** EVERY address the matched record carries, `newEmail` included. Used only
   *  to corroborate identity (see `corroborateEnrichedIdentity`) — never
   *  written to Notion. An address the contact already holds appearing here is
   *  proof the source found the right person. */
  allEmails: string[];
  /** The employer domain on the matched record, normalised. Corroborating
   *  evidence when it equals the company domain the CRM already holds. */
  employerDomain: string;
}

// --- Placeholder photos ----------------------------------------------------
//
// When a LinkedIn profile has no photo, a scraper may not return `null` — Apollo
// returned LinkedIn's generic grey silhouette, verbatim (HarvestAPI scrapes the
// same pages, so the same guard applies to it):
//
//   https://static.licdn.com/aero-v1/sc/h/9c8pery4andzj6ohjkjp54ma2
//
// That is a 489-byte SVG on LinkedIn's *static asset* CDN. Real photos live on
// `media.licdn.com/dms/image/…` and arrive as multi-kilobyte JPEGs. Truthiness
// cannot tell them apart, so until 2026-09-03 the silhouette was imported and
// attached as icon and cover exactly like a real photo — 7 of the 43 most
// recent runs did so — displacing the data source's default icon with a
// picture of nobody.
//
// Two guards, because they fail differently:
//   1. `realPhotoUrl` below rejects by host, at extraction, for free. It covers
//      every observed case and never costs an API call.
//   2. `storeProfilePhoto` rejects by content after Notion has imported the
//      file — SVG, or under `MIN_PHOTO_BYTES` — which catches a placeholder
//      whose URL we have not seen (a new LinkedIn one) at the
//      cost of one import. The unattached upload expires on its own.
// An empty `profilePicUrl` then takes the same route as a photo-less result: the
// icon is left alone, so a contact with a real photo (or the data source's
// default template icon) keeps it.

/** Hosts that serve site assets, never a user's uploaded photo. */
export const PLACEHOLDER_PHOTO_HOSTS = new Set(["static.licdn.com"]);

/** A source's photo URL, or "" when there is none or it is a known placeholder. */
export function realPhotoUrl(v: unknown): string {
  const url = firstString(v);
  if (!url) return "";
  const host = url.match(/^https?:\/\/([^/?#]+)/i)?.[1]?.toLowerCase() ?? "";
  if (PLACEHOLDER_PHOTO_HOSTS.has(host)) return "";
  return url;
}

// --- HarvestAPI result extraction ------------------------------------------
//
// One row of `find_profile`'s `data[]`, shape captured from a live run on
// 2026-10-07: `firstName`, `lastName`, `linkedinUrl`, `about`,
// `currentJobTitle`, `location.parsed.{city,country}`, `experience[]` (each
// with `company.website`), and `emails[]` of
// `{ email, deliverable, catchAllDomain, status, qualityScore }`. The row also
// carries `photo` (a signed `media.licdn.com` link), which Path C stores in
// Notion and sets as the page icon.

/** The first address HarvestAPI verified, or "". Only `deliverable: true` with
 *  `status: "valid"` counts, the counterpart of
 *  APOLLO_WRITABLE_EMAIL_STATUSES; anything else is reported, never written. */
export function harvestEmail(row: any): string {
  const emails: any[] = Array.isArray(row?.emails) ? row.emails : [];
  const ok = emails.find(
    (e) =>
      e?.deliverable === true &&
      String(e?.status ?? "").toLowerCase() === "valid" &&
      firstString(e?.email),
  );
  return firstString(ok?.email) ?? "";
}

/** The current position: the open-ended ("Present") entry first, else the
 *  most recent one. */
function harvestCurrentExperience(row: any): any {
  const exp: any[] = Array.isArray(row?.experience) ? row.experience : [];
  return exp.find((e) => /present/i.test(String(e?.endDate?.text ?? ""))) ?? exp[0];
}

/** The current position's employer website, normalised. */
export function harvestEmployerDomain(row: any): string {
  const fromExperience = firstString(harvestCurrentExperience(row)?.company?.website);
  if (fromExperience) return normalizeDomain(fromExperience);
  // The raw REST profile has no `company` on experience entries; it lists the
  // current employers' sites in a top-level `companyWebsites` instead
  // (strings or objects: both handled, since only the key name was seen).
  const sites: any[] = Array.isArray(row?.companyWebsites) ? row.companyWebsites : [];
  for (const site of sites) {
    const url = firstString(site, site?.url, site?.website, site?.companyWebsite);
    if (url) return normalizeDomain(url);
  }
  return "";
}

/** The current job title. The Zapier app's `find_profile` row carries
 *  `currentJobTitle`; the raw REST profile (which the Worker calls) does not,
 *  so fall back to `currentPosition[0].position` and then the current
 *  experience entry's `position`/`title`. Found on the first live run,
 *  2026-12-14: the Worker left Job Title blank where the Zap filled it. */
export function harvestJobTitle(row: any): string {
  const cp = Array.isArray(row?.currentPosition) ? row.currentPosition[0] : row?.currentPosition;
  const cur = harvestCurrentExperience(row);
  return (
    firstString(row?.currentJobTitle, cp?.position, cp?.title, cur?.position, cur?.title) ?? ""
  );
}

/** ISO 3166 names HarvestAPI's `location.parsed.country` uses, mapped to the
 *  common names the Contacts `Country` select already holds ("South Korea",
 *  "Vietnam", "Taiwan"). The comma forms are not just cosmetic: Notion rejects
 *  a select option containing a comma, and "Korea, Republic of" failed the
 *  whole contact update on 2026-10-07. */
export const COUNTRY_ALIASES: Record<string, string> = {
  "korea, republic of": "South Korea",
  "republic of korea": "South Korea",
  "korea, democratic people's republic of": "North Korea",
  "taiwan, province of china": "Taiwan",
  "viet nam": "Vietnam",
  "russian federation": "Russia",
  "türkiye": "Turkey",
  "iran, islamic republic of": "Iran",
  "syrian arab republic": "Syria",
  "lao people's democratic republic": "Laos",
  "tanzania, united republic of": "Tanzania",
  "venezuela, bolivarian republic of": "Venezuela",
  "bolivia, plurinational state of": "Bolivia",
  "moldova, republic of": "Moldova",
  "micronesia, federated states of": "Micronesia",
  "palestine, state of": "Palestine",
  "congo, the democratic republic of the": "Democratic Republic of the Congo",
  "congo, democratic republic of the": "Democratic Republic of the Congo",
  "macedonia, the former yugoslav republic of": "North Macedonia",
  "virgin islands, british": "British Virgin Islands",
  "virgin islands, u.s.": "U.S. Virgin Islands",
  "united kingdom of great britain and northern ireland": "United Kingdom",
  "united states of america": "United States",
};

export function countryName(raw: string | null): string {
  const v = (raw ?? "").trim();
  return COUNTRY_ALIASES[v.toLowerCase()] ?? v;
}

/** True when the row is a real profile (an unknown URL returns no row). */
export function harvestRowUsable(row: any): boolean {
  if (!row || typeof row !== "object") return false;
  return Boolean(firstString(row.linkedinUrl, row.publicIdentifier));
}

export function extractEnrichedFromHarvest(row: any): EnrichedData {
  const newEmail = harvestEmail(row);
  const parsed = row?.location?.parsed ?? {};
  const rawEmails: string[] = [
    ...(Array.isArray(row?.emails) ? row.emails.map((e: any) => e?.email) : []),
    row?.email,
  ].filter((e): e is string => typeof e === "string");
  return {
    source: "harvestapi",
    emailSource: newEmail ? "harvestapi" : null,
    linkedinUrl: firstString(row?.linkedinUrl) ?? "",
    country: countryName(firstString(parsed.country)),
    city: firstString(parsed.city) ?? "",
    newEmail,
    bio: (firstString(row?.about) ?? "").slice(0, BIO_MAX_CHARS),
    jobTitle: harvestJobTitle(row),
    firstName: firstString(row?.firstName) ?? "",
    lastName: firstString(row?.lastName) ?? "",
    allEmails: dedupeAddresses(rawEmails),
    employerDomain: harvestEmployerDomain(row),
    profilePicUrl: realPhotoUrl(row?.photo),
  };
}

/** HarvestAPI's profile with Apollo's address filled in, for a profile that
 *  came back without a deliverable email. Profile fields stay HarvestAPI's
 *  (read straight off LinkedIn) where it has them. The address is judged on
 *  Apollo's own record (`apolloIdentity`), never on HarvestAPI's: Apollo is
 *  fuzzy, so its match could be a different person even when the profile
 *  beside it is the right one. */
export function mergeApolloEmail(
  harvest: EnrichedData,
  apollo: EnrichedData,
  apolloIdentity: IdentityCorroboration,
): EnrichedData {
  return {
    ...harvest,
    emailSource: apollo.newEmail ? "apollo" : null,
    newEmail: apollo.newEmail,
    identity: apollo.newEmail ? apolloIdentity : undefined,
    country: harvest.country || apollo.country,
    city: harvest.city || apollo.city,
    jobTitle: harvest.jobTitle || apollo.jobTitle,
    allEmails: dedupeAddresses([...harvest.allEmails, ...apollo.allEmails]),
  };
}

// --- Apollo result extraction ------------------------------------------------
//
// `people/match` answers `{ person, request_id }`; `person` is null on no
// match. Shape captured live 2026-11-03: `first_name`, `last_name`,
// `linkedin_url`, `title`, `headline`, `city`, `country`, `photo_url`,
// `email` + `email_status` (`verified` on the probe), `employment_history[]`
// (each with an optional `description`) and `organization.primary_domain`.

/** Apollo's address, or "" when there is none, it is the
 *  `email_not_unlocked@…` placeholder a credit-locked record carries, or its
 *  status is not one we write (APOLLO_WRITABLE_EMAIL_STATUSES). */
export function apolloEmail(person: any): string {
  const email = apolloRawEmail(person?.email);
  if (!email) return "";
  const status = (firstString(person?.email_status) ?? "").toLowerCase();
  return APOLLO_WRITABLE_EMAIL_STATUSES.has(status) ? email : "";
}

export function apolloRawEmail(email: unknown): string {
  const e = firstString(email);
  if (!e || /email_not_unlocked/i.test(e)) return "";
  return e;
}

/** True when the match carries at least one signal worth writing. */
export function apolloPersonUsable(person: any): boolean {
  if (!person || typeof person !== "object") return false;
  return Boolean(
    apolloRawEmail(person.email) ||
      person.linkedin_url ||
      person.title ||
      person.city ||
      person.country,
  );
}

export function extractEnrichedFromApollo(person: any): EnrichedData {
  const newEmail = apolloEmail(person);
  // Role descriptions read as a bio; the headline stands in when there are none.
  const descriptions = (Array.isArray(person?.employment_history) ? person.employment_history : [])
    .map((e: any) => e?.description)
    .filter((d: unknown): d is string => typeof d === "string" && d.trim() !== "");
  const bio = descriptions.length
    ? descriptions.join("\n\n")
    : (firstString(person?.headline) ?? "");
  return {
    source: "apollo",
    emailSource: newEmail ? "apollo" : null,
    linkedinUrl: firstString(person?.linkedin_url) ?? "",
    country: countryName(firstString(person?.country)),
    city: firstString(person?.city) ?? "",
    newEmail,
    bio: bio.slice(0, BIO_MAX_CHARS),
    jobTitle: firstString(person?.title) ?? "",
    firstName: firstString(person?.first_name) ?? "",
    lastName: firstString(person?.last_name) ?? "",
    // Every address on the record, whatever its status: corroboration only
    // compares them against addresses the contact already holds.
    allEmails: dedupeAddresses(
      [
        apolloRawEmail(person?.email),
        ...(Array.isArray(person?.personal_emails)
          ? person.personal_emails.map((e: unknown) => apolloRawEmail(e))
          : []),
      ].filter(Boolean),
    ),
    employerDomain: normalizeDomain(
      firstString(
        person?.organization?.primary_domain,
        person?.organization?.website_url,
      ),
    ),
    profilePicUrl: realPhotoUrl(person?.photo_url),
  };
}

// --- Freemail detection -----------------------------------------------------
//
// Used to decide whether an enriched work address should take the `Primary
// Email` slot. A consumer mailbox in Primary is a signup artefact — the person
// filled in a form with their personal address — so a corporate address found
// by enrichment is the better Primary. A Primary that is ALREADY on a corporate
// domain is treated as curated and left alone, because the enriched address is
// only a guess. See "Email paths" in the README.

/** Consumer mailbox domains, matched exactly. */
export const FREEMAIL_EXACT = new Set([
  "gmail.com", "googlemail.com", "icloud.com", "me.com", "mac.com",
  "aol.com", "msn.com", "ymail.com", "rocketmail.com",
  "protonmail.com", "protonmail.ch", "proton.me", "pm.me",
  "mail.com", "email.com", "usa.com", "zoho.com", "fastmail.com",
  "hey.com", "tutanota.com", "tuta.io", "duck.com", "hushmail.com",
  "qq.com", "foxmail.com", "163.com", "126.com", "sina.com", "sohu.com",
  "naver.com", "daum.net", "hanmail.net", "mail.ru", "bk.ru", "list.ru",
  "web.de", "t-online.de", "orange.fr", "free.fr", "wanadoo.fr",
  "singnet.com.sg", "pacific.net.sg", "starhub.net.sg",
]);

/** Consumer mailbox families with many country TLDs (hotmail.co.uk, yahoo.com.sg…). */
export const FREEMAIL_PREFIXES = [
  "hotmail.", "outlook.", "live.", "yahoo.", "gmx.", "yandex.",
  "inbox.", "laposte.", "btinternet.", "sky.", "rediffmail.",
];

/** True for a consumer mailbox address. Unparseable input is NOT freemail —
 *  the caller then falls through to the conservative path. */
export function isFreemail(email: string | null | undefined): boolean {
  const at = (email ?? "").lastIndexOf("@");
  if (at < 0) return false;
  const domain = email!.slice(at + 1).trim().toLowerCase();
  if (!domain) return false;
  if (FREEMAIL_EXACT.has(domain)) return true;
  return FREEMAIL_PREFIXES.some((p) => domain.startsWith(p));
}

/** A bare lowercase host from a URL, domain or email host — scheme, `www.`,
 *  port, path and query stripped. Returns "" for anything without a dot, so
 *  junk like "n/a" or a bare company name never reaches an enrichment call. */
export function normalizeDomain(value: string | null | undefined): string {
  let v = (value ?? "").trim().toLowerCase();
  if (v === "") return "";
  v = v.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  v = v.split(/[/?#]/)[0] ?? "";
  v = v.split("@").pop() ?? "";
  v = v.split(":")[0] ?? "";
  v = v.replace(/^www\./, "").replace(/\.$/, "");
  return v.includes(".") ? v : "";
}

// --- Identity corroboration -------------------------------------------------
//
// An enriched email address is the one field here that carries IDENTITY. It
// goes into `Primary Email` or `Secondary Email` and from there into
// CONTACT_EMAIL_TABLE, which is how the Luma guest workflows decide *who a
// registration belongs to*. So an address written here does not merely annotate
// a contact — it defines them for every other Zap.
//
// That is what made the Grace Tang collision (diagnosed 2026-08-12) so
// expensive. Apollo's people/match is FUZZY: it is handed name, email, domain
// and LinkedIn URL together and will happily match on the name alone. For a
// long-standing contact whose Primary was a personal Gmail with no Company
// relation, it returned a *different person of the same name*, whose corporate
// address then took the Primary slot (Path G-promote) and was indexed into the
// Table. From then on the stranger's Luma registrations, her account address, a
// company page, 25 email threads and a signed agreement all attached to the
// wrong contact — and nothing errored, because every one of those Zaps was
// correctly trusting the Table.
//
// So before an enriched address is written, the match has to be corroborated
// against something the CRM already knows. Any one of these clears it:
//
//   * an address the contact already holds appears on the returned record;
//   * the returned LinkedIn URL and the contact's reduce to the same slug;
//   * the enriched address's host, or the record's employer domain, equals the
//     company domain the CRM already holds;
//   * HarvestAPI looked the profile up by the contact's OWN LinkedIn URL — an
//     exact key, not a match, so the record it returns IS this contact. The
//     LinkedIn rule above normally fires first; this is the backstop for a
//     profile whose slug LinkedIn has since renamed (the old URL redirects).
//
// Apollo, the original offender, gets no exemption: its match must show
// evidence in the returned record. And the HarvestAPI exemption needs the
// contact to hold a URL — a HarvestAPI lookup keyed on a URL APOLLO found is
// only as good as Apollo's match, so it carries Apollo's corroboration
// explicitly instead (`EnrichedData.identity`), as does an Apollo address
// merged into a HarvestAPI profile. The address is always judged on the
// record it came from.
//
// An uncorroborated address is not written anywhere — not Primary, not
// Secondary, not the Table — and is named in the Enrichment Notes for a human to
// judge. Title, city, country and bio are still written: those are visible on
// the page and carry no identity downstream, and in the Grace case they were
// in fact correct. An uncorroborated Apollo match's LinkedIn URL and photo are
// NOT kept (see `enrichViaApollo`): a URL on the contact is itself identity,
// since it keys every later HarvestAPI lookup and satisfies the LinkedIn rule.

export interface IdentityCorroboration {
  verified: boolean;
  /** Which signal cleared it, or why nothing did. For the Enrichment Notes. */
  how: string;
}

export function corroborateEnrichedIdentity(
  contact: ContactData,
  enriched: EnrichedData,
): IdentityCorroboration {
  const ownAddresses = dedupeAddresses([
    contact.primaryEmail,
    ...contact.secondaryEmails,
  ]);

  const shared = enriched.allEmails.find((e) =>
    ownAddresses.some((own) => sameAddress(own, e)),
  );
  if (shared) {
    return { verified: true, how: `matched an address already on the contact (${shared})` };
  }

  const ownLinkedin = normalizeLinkedin(contact.linkedinUrl);
  const foundLinkedin = normalizeLinkedin(enriched.linkedinUrl);
  if (ownLinkedin && foundLinkedin && ownLinkedin === foundLinkedin) {
    return { verified: true, how: "matched the contact's LinkedIn profile" };
  }

  if (contact.domain) {
    const emailDomain = normalizeDomain(enriched.newEmail);
    if (emailDomain === contact.domain || enriched.employerDomain === contact.domain) {
      return {
        verified: true,
        how: `employer matches the contact's company domain (${contact.domain})`,
      };
    }
  }

  if (enriched.emailSource === "harvestapi" && contact.linkedinUrl.trim()) {
    // Looked up by the contact's own LinkedIn URL: the profile is theirs.
    return { verified: true, how: "resolved from the contact's own LinkedIn URL" };
  }

  return {
    verified: false,
    how: "no shared address, LinkedIn profile or company domain ties it to this contact",
  };
}

/** A LinkedIn profile URL reduced to its identifying slug, so
 *  `https://www.linkedin.com/in/gtang1/` and `linkedin.com/in/gtang1` compare
 *  equal. Returns "" when there is no `/in/<slug>` to compare. */
export function normalizeLinkedin(url: string | null | undefined): string {
  const m = (url ?? "").trim().toLowerCase().match(/\/in\/([^/?#]+)/);
  return m?.[1] ?? "";
}

// --- Profile photo storage -------------------------------------------------
//
// Notion renders an `external` icon/cover by re-fetching that URL on every

/** How many times to poll an `external_url` import before giving up. Notion
 *  has finished on the first poll in every observed case (~1s); the extra
 *  attempts are headroom, not the expected path. */
export const PHOTO_UPLOAD_POLL_ATTEMPTS = 6;

/** Smallest file accepted as a real photo. LinkedIn's silhouette is 489 bytes;
 *  the smallest genuine 200×200 JPEG in the run history is about 7.8 KB. */
export const MIN_PHOTO_BYTES = 1024;

/** Thrown by `storeProfilePhoto` when the imported file is a placeholder, not
 *  a photo (see "Placeholder photos"). Distinct from a failed import so Path C
 *  can skip quietly instead of reporting a storage failure that never was. */
export class PlaceholderPhotoError extends Error {
  constructor(detail: string) {
    super(`placeholder image (${detail})`);
    this.name = "PlaceholderPhotoError";
  }
}

/** A filename for the stored photo. `external_url` mode *requires* one (a
 *  create without it is rejected `400 validation_error`), but the photo URLs
 *  HarvestAPI hands back are LinkedIn CDN links with no extension in
 *  the path, so the extension is taken from the path when there is one and
 *  falls back to `.jpg`, which is what LinkedIn serves. The stored file's real
 *  content type comes from the response Notion fetches, not from this name. */
export function photoFilename(photoUrl: string): string {
  const path = photoUrl.split("?")[0];
  const ext = path.match(/\.(jpe?g|png|webp|gif)$/i)?.[1];
  return `profile-photo.${ext ? ext.toLowerCase() : "jpg"}`;
}

/** The rich-text property holding the latest run's outcome. Added to Contacts
 *  by hand: a managed property would be read-only in the UI. */
export const NOTES_PROPERTY = "Enrichment Notes";

/** Notion's per-segment rich_text limit. */
export const RICH_TEXT_MAX_CHARS = 2000;

export function richText(content: string): unknown[] {
  return [{ type: "text", text: { content: content.slice(0, RICH_TEXT_MAX_CHARS) } }];
}

/** The Enrichment Notes value: the text, with every http(s) URL in it turned
 *  into a link so the name search's candidate profiles are one click away.
 *  Each segment stays under Notion's per-segment limit; the whole value is
 *  capped at the same length the single segment used to be. With
 *  `mentionUserId`, it opens with an @mention of that Notion user. */
export function notesRichText(content: string, mentionUserId?: string | null): unknown[] {
  if (mentionUserId) {
    return [
      { type: "mention", mention: { type: "user", user: { id: mentionUserId } } },
      ...notesRichText(` ${content}`),
    ];
  }
  const text = content.slice(0, RICH_TEXT_MAX_CHARS);
  const out: unknown[] = [];
  const re = /https?:\/\/[^\s,()]+/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    const at = m.index ?? 0;
    if (at > last) out.push({ type: "text", text: { content: text.slice(last, at) } });
    out.push({ type: "text", text: { content: m[0], link: { url: m[0] } } });
    last = at + m[0].length;
  }
  if (last < text.length) out.push({ type: "text", text: { content: text.slice(last) } });
  return out.length ? out : richText("");
}

/** True when a PATCH failed because the page is archived (in the trash). */
export function isArchivedResponse(status: number, body: string): boolean {
  return status === 400 && /archived|in.trash/i.test(body);
}

// --- Enrichment Notes: the outcome of each run ------------------------------
//
// Every run (success or skip) writes a one-paragraph outcome to the contact's
// Enrichment Notes property, in the same PATCH as everything else (see "The
// contact page write"). Until 2026-12-07 it was posted as a page comment, a
// separate Notion call and so a separate Zapier task on every run.

export interface WorkflowResult {
  pageId: string;
  enriched: boolean;
  /** Which enrichment source produced the profile, when enriched. */
  source?: EnrichmentSource;
  /** Which source produced the written email, when one was written and it
   *  differs from `source` (HarvestAPI profile + Apollo address). */
  emailSource?: EnrichmentSource;
  /** True when the HarvestAPI lookup was keyed on a LinkedIn URL that Apollo
   *  found, the contact having had none. */
  linkedinViaApollo?: boolean;
  /** True when the profile was found by the LinkedIn name search (name +
   *  company), the contact having had no URL and Apollo none to offer. */
  linkedinViaNameSearch?: boolean;
  /** Up to 3 LinkedIn profiles the name search found but could not pick
   *  between (or could not tie to the contact's company). Listed in the
   *  Enrichment Notes for a person to check. */
  linkedinCandidates?: string[];
  /** Whether the `Linkedin` property was written this run. */
  linkedinWritten?: boolean;
  reason?: string;
  /** Failure notes, one entry per source that failed (in order). Kept as a
   *  list so the Enrichment Notes can show each on its own — joining them first
   *  and truncating after is what once hid a fallback's "no result" behind a
   *  verbose primary-source error and made the fallback look like it never ran
   *  (TKT-811). */
  reasons?: string[];
  emailPath?: string;
  /** Whether the page icon was set from the profile photo (Path C). */
  iconUpdated?: boolean;
  /** Why the photo could not be stored, when it could not. */
  iconError?: string;
  /** An enriched address that was NOT written because it could not be tied to
   *  this contact (Path U). Named in the Enrichment Notes so a person can judge
   *  it — the whole point of the guard is that this is visible, not silent. */
  unverifiedEmail?: string;
  /** Why `unverifiedEmail` failed corroboration. */
  identity?: string;
  /** Set when Notion refused the Enrichment Notes property (most likely: it
   *  does not exist on Contacts yet) and the page was written without it. */
  notesError?: string;
  /** False when an automatic run found nothing new and made no PATCH. */
  pageWritten?: false;
}

/** HTTP statuses worth retrying: the request may well succeed a moment later,
 *  and nothing was written. 429 is Notion's rate limit, 409 its
 *  `conflict_error` under concurrent saves, 408 a timeout, 5xx its problem. */
export function isTransientStatus(status: number): boolean {
  return status === 408 || status === 409 || status === 429 || status >= 500;
}

/** A single source's failure reason parsed into a source label
 *  ("HarvestAPI", "Apollo", or null) and a short human-readable phrase. Unwraps the
 *  JSON error body and strips any HTML that upstream errors arrive in. */
export function parseFailure(why: string): { source: string | null; brief: string } {
  let s = why.replace(/\s+/g, " ").trim();
  let source: string | null = null;
  const src = s.match(/^(harvestapi|apollo)\s+/i);
  if (src) {
    source = SOURCE_LABELS[src[1].toLowerCase() as EnrichmentSource];
    s = s.slice(src[0].length);
  }
  s = s.replace(/^error:\s*/i, "");
  const http = s.match(/^http\s+(\d+):\s*(.*)$/i);
  let status = "";
  if (http) {
    status = http[1];
    s = http[2];
  }
  // Prefer the message inside a JSON error body over the raw blob, and drop
  // any markup embedded in it. Vendors key it `error` or `message`.
  s = s.match(/"error"\s*:\s*"([^"]+)"/i)?.[1] ??
    s.match(/"message"\s*:\s*"([^"]+)"/i)?.[1] ??
    s;
  s = s.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
  if (/^returned no result$/i.test(s)) s = "no profile found";
  if (/^returned no usable match$/i.test(s)) s = "no usable match";
  if (status) s = s ? `HTTP ${status} — ${s}` : `HTTP ${status}`;
  if (s.length > 140) s = s.slice(0, 139).trimEnd() + "…";
  return { source, brief: s || "unknown error" };
}

/** The one-paragraph outcome written to Enrichment Notes. Pure. */
export function outcomeSummary(result: WorkflowResult): string {
  let summary: string;
  if (result.enriched) {
    const changes: string[] = [];
    if (result.emailPath === "same-or-no-prior") changes.push("primary email");
    if (result.emailPath === "new-email") changes.push("secondary email");
    if (result.linkedinWritten) changes.push("LinkedIn URL");
    changes.push("contact details");
    if (result.iconUpdated) changes.push("profile icon and cover");
    let via = result.source ? SOURCE_LABELS[result.source] : "enrichment";
    if (result.linkedinViaApollo) via += " (LinkedIn profile found by Apollo)";
    if (result.linkedinViaNameSearch) via += " (LinkedIn profile found by name search)";
    if (result.emailSource && result.emailSource !== result.source) {
      via += ` (email via ${SOURCE_LABELS[result.emailSource]})`;
    }
    summary = `Contact enriched via ${via} and updated: ${changes.join(", ")}.`;
    // An address the source returned but that could not be tied to this contact
    // (Path U). Worth naming prominently: it is either a real address this
    // contact owns and nobody has recorded, or evidence the source matched a
    // different person of the same name. Only a human can tell which.
    if (result.unverifiedEmail) {
      summary += ` Email ${result.unverifiedEmail} NOT written — ${result.identity ?? "could not be corroborated"}. Add it by hand if it is really theirs.`;
    }
    if (result.iconError) {
      summary += ` Profile photo not stored: ${parseFailure(result.iconError).brief}.`;
    }
    // When a fallback did the work, note why each earlier source was skipped
    // over — one labelled clause per source, same as the skip branch.
    if (result.reasons?.length) {
      const skipped = result.reasons.map((r) => {
        const { source, brief } = parseFailure(r);
        return source ? `${source}: ${brief}` : brief;
      });
      summary += ` (${skipped.join("; ")})`;
    }
  } else {
    // One clause per source tried, each labelled and trimmed on its own, so
    // that a verbose primary-source error can never hide the fact that the
    // fallback also ran.
    const parts = (
      result.reasons?.length ? result.reasons : [result.reason ?? "no data found"]
    ).map((r) => {
      const { source, brief } = parseFailure(r);
      return source ? `${source}: ${brief}` : brief;
    });
    summary = `Enrichment skipped — ${parts.join("; ")}.`;
  }
  if (result.linkedinCandidates?.length) {
    summary += ` Possible LinkedIn profiles: ${result.linkedinCandidates.join(", ")} (paste the right one into Linkedin to enrich from it).`;
  }
  return summary;
}

