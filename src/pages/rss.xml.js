import { manifest, page, titleOf } from '../lib/generated.mjs';
import { INTRO } from '../lib/site.mjs';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** RSS 2.0 feed of the notes; no pubDate, since notes carry no publish date. */
export function GET({ site }) {
  const { owner, notes } = manifest();
  const url = (path) => esc(new URL(path, site).href);
  const items = notes.map((slug) => {
    const link = url(`/notes/${slug}/`);
    return `<item><title>${esc(titleOf(page(`notes/${slug}.md`), slug))}</title><link>${link}</link><guid>${link}</guid></item>`;
  });
  const channel = `<title>Notes · ${esc(owner)}</title><link>${url('/notes/')}</link><description>${esc(INTRO)}</description>`;
  const body = `<?xml version="1.0" encoding="utf-8"?>\n<rss version="2.0"><channel>${channel}\n${items.join('\n')}\n</channel></rss>\n`;
  return new Response(body, { headers: { 'content-type': 'application/rss+xml; charset=utf-8' } });
}
