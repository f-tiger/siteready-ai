/** One license activation per site: `www.` and apex share a single activation. */
export function toLicenseDomain(url: URL): string {
  return url.hostname.toLowerCase().replace(/^www\./, "");
}
