// Astro-side access to src/generated/ (written by scripts/fetch-content.mjs).
const json = import.meta.glob('../generated/*.json', { eager: true, import: 'default' });
const md = import.meta.glob('../generated/**/*.md', { eager: true });

function need(table, key) {
  if (!table[key]) throw new Error(`${key.slice(3)} missing: run \`npm run fetch\` first`);
  return table[key];
}

export const manifest = () => need(json, '../generated/manifest.json');
export const page = (rel) => need(md, `../generated/${rel}`);

/** First h1 of a rendered Markdown module, else its first heading, else `fallback`. */
export function titleOf(mod, fallback) {
  const headings = mod.getHeadings();
  return (headings.find((h) => h.depth === 1) ?? headings[0])?.text ?? fallback;
}

/** GitHub URL of the source file a generated page was built from, e.g. `notes/<slug>.md`. */
export function sourceUrl(rel) {
  const { repo, path } = manifest().files[rel];
  return `https://github.com/${repo}/blob/main/${path}`;
}
