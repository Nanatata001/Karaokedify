/** Resolves an engine-relative path against the discovered base URL. */
export function absoluteUrl(baseUrl: string, path: string): string {
  if (!path) return '';
  if (/^https?:\/\//i.test(path)) return path;
  if (!baseUrl) return path;
  return `${baseUrl.replace(/\/+$/, '')}${path.startsWith('/') ? path : `/${path}`}`;
}

/**
 * Appends the engine PIN as a query parameter.
 *
 * `<audio src>` and `<img>` cannot send `X-Karaokedify-Pin`, and stem URLs are
 * protected, so media requests carry the PIN in the query string. The engine
 * compares it with `hmac.compare_digest` either way.
 */
export function withPin(url: string, pin: string): string {
  if (!url || !pin) return url;
  const separator = url.includes('?') ? '&' : '?';
  return `${url}${separator}pin=${encodeURIComponent(pin)}`;
}
