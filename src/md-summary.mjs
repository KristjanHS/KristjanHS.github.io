const MAX = 200;
const sentences = new Intl.Segmenter('en', { granularity: 'sentence' });

/** One-line summary of a paragraph's plain text: its leading whole sentences within MAX characters, at least one. */
export function summarize(text) {
  let out = '';
  for (const { segment } of sentences.segment(text.replace(/\s+/g, ' ').trim())) {
    if (out && (out + segment).trimEnd().length > MAX) break;
    out += segment;
  }
  return out.trimEnd();
}

// Satteri mdast plugin: puts the summary of a page's first top-level paragraph in its frontmatter.
export default function mdSummary() {
  return {
    name: 'site-md-summary',
    paragraph(node, ctx) {
      const { frontmatter } = ctx.data.astro;
      if (!frontmatter.summary && ctx.parent(node)?.type === 'root') frontmatter.summary = summarize(ctx.textContent(node));
    },
  };
}
