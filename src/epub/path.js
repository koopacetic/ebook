/** Resolve an href relative to the file it appears in (zip-internal paths, no leading slash). */
export function resolvePath(base, href) {
  if (!href) return '';
  href = href.split('#')[0];
  try { href = decodeURIComponent(href); } catch { /* keep raw */ }
  if (href.startsWith('/')) return href.slice(1);
  const parts = base.split('/').slice(0, -1);
  for (const seg of href.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg !== '.' && seg !== '') parts.push(seg);
  }
  return parts.join('/');
}
