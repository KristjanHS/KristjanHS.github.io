import { readFileSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rewriteUrl } from './lib/notes.mjs';

// Satteri mdast plugin: rewrites links in generated Markdown using the manifest fetch-content wrote.
const GENERATED = resolve(import.meta.dirname, 'generated');

export default function mdLinks() {
  let cache;
  const load = () => {
    if (!cache) {
      const { files } = JSON.parse(readFileSync(resolve(GENERATED, 'manifest.json'), 'utf8'));
      const routes = new Map(Object.values(files).map((f) => [`${f.repo}:${f.path}`, f.route]));
      cache = { files, routes };
    }
    return cache;
  };
  const apply = (kind) => (node, ctx) => {
    if (!ctx.fileURL) return;
    const rel = relative(GENERATED, fileURLToPath(ctx.fileURL)).split(sep).join('/');
    if (rel.startsWith('..')) return;
    const { files, routes } = load();
    const from = files[rel];
    const next = from && rewriteUrl(node.url, from, routes, kind);
    if (next) ctx.setProperty(node, 'url', next);
  };
  return { name: 'site-md-links', link: apply('link'), image: apply('image') };
}
