const HTML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export const escapeHtml = (text: string): string => String(text).replace(/[&<>"']/g, ch => HTML_ESCAPES[ch]);

/** A link target for markup: http(s) URLs only, anything else is inert. */
export const safeHref = (url: string): string => (/^https?:\/\//i.test(url) ? escapeHtml(url) : '#');

/**
 * Lyric text for markup. Escapes all HTML first, then restores only balanced
 * inline emphasis tags (`<i>`, `<b>`, `<em>`, `<strong>`) so an unclosed tag
 * in a live R2 overlay cannot corrupt surrounding DOM structure.
 */
export const lyricHtml = (text: string): string => {
  let out = escapeHtml(text);
  for (const tag of ['i', 'b', 'em', 'strong'] as const) {
    const pattern = new RegExp(`&lt;(${tag})&gt;([\\s\\S]*?)&lt;\\/\\1&gt;`, 'gi');
    out = out.replace(pattern, (_match, name: string, inner: string) => {
      const lower = name.toLowerCase();
      return `<${lower}>${inner}</${lower}>`;
    });
  }
  return out;
};
