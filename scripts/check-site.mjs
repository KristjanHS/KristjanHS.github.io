#!/usr/bin/env node
// G4 site check: dead internal links/anchors, volume patterns in rendered text, optional external links.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const PATTERNS_FILE = resolve(import.meta.dirname, 'volume-patterns.json');
const UNVERIFIABLE = new Set([403, 429, 999]);
const SKIP_SCHEMES = /^(mailto|tel|data|javascript):/i;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (s) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) =>
    e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) : (ENTITIES[e.toLowerCase()] ?? m));

/** Visible text of an HTML page: script/style dropped, tags stripped (code/pre text kept). */
export const pageText = (html) =>
  decode(html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ');

const attrs = (html, names) =>
  [...html.matchAll(new RegExp(`\\s(${names})\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'gi'))].map((m) => decode(m[2] ?? m[3]));

export function loadPatterns(file = PATTERNS_FILE) {
  const { patterns, allow = [] } = JSON.parse(readFileSync(file, 'utf8'));
  for (const a of allow) if (!a.reason || !a.pattern || !a.source) throw new Error('allow entry needs pattern, source and reason');
  return { patterns: patterns.map((p) => ({ ...p, re: new RegExp(p.re, 'gi') })), allow };
}

function htmlFiles(dir) {
  return readdirSync(dir, { recursive: true })
    .map((f) => join(dir, f))
    .filter((f) => f.endsWith('.html') && statSync(f).isFile());
}

const urlPath = (dist, file) => '/' + relative(dist, file).split(sep).join('/');

/** dist-relative URL path → file on disk, or null. Directory URLs resolve to index.html. */
function resolveTarget(dist, pathname) {
  const p = decodeURIComponent(pathname);
  for (const cand of [p, join(p, 'index.html')]) {
    const abs = join(dist, cand);
    if (existsSync(abs) && statSync(abs).isFile()) return abs;
  }
  return null;
}

export async function checkSite(dist, { external = false, patterns = loadPatterns(), fetchImpl = fetch } = {}) {
  const findings = [];
  const stats = { pages: 0, internal: 0, anchors: 0, external: 0, unverifiable: 0 };
  const idsCache = new Map();
  const ids = (file) => {
    if (!idsCache.has(file)) idsCache.set(file, new Set(attrs(readFileSync(file, 'utf8'), 'id|name')));
    return idsCache.get(file);
  };
  const externals = new Map();
  for (const file of htmlFiles(dist)) {
    stats.pages++;
    const rel = relative(dist, file).split(sep).join('/');
    const html = readFileSync(file, 'utf8');
    for (const href of attrs(html, 'href|src')) {
      if (/^mailto:/i.test(href)) findings.push(`${rel}: email: mailto link`);
      if (!href || SKIP_SCHEMES.test(href)) continue;
      if (/^(https?:)?\/\//i.test(href)) {
        if (!externals.has(href)) externals.set(href, rel);
        continue;
      }
      const url = new URL(href, `http://site${urlPath(dist, file)}`);
      const target = url.pathname === urlPath(dist, file) ? file : resolveTarget(dist, url.pathname);
      stats.internal++;
      if (!target) {
        findings.push(`${rel}: dead-link: ${href}`);
        continue;
      }
      const hash = decodeURIComponent(url.hash.slice(1));
      if (hash && target.endsWith('.html')) {
        stats.anchors++;
        if (!ids(target).has(hash)) findings.push(`${rel}: missing-anchor: ${href}`);
      }
    }
    const text = pageText(html);
    for (const p of patterns.patterns) {
      for (const m of text.matchAll(p.re)) {
        const ok = patterns.allow.some((a) => a.pattern === p.id && a.source === rel && (!a.match || a.match === m[0]));
        if (!ok) findings.push(`${rel}: ${p.kind}: ${p.id} "${m[0]}"`);
      }
    }
  }
  stats.external = externals.size;
  if (external) {
    const queue = [...externals];
    const worker = async () => {
      for (let item = queue.shift(); item; item = queue.shift()) {
        const [href, rel] = item;
        const status = await probe(href.startsWith('//') ? `https:${href}` : href, fetchImpl);
        if (UNVERIFIABLE.has(status)) stats.unverifiable++;
        else if (!(status >= 200 && status < 400)) findings.push(`${rel}: dead-external: ${href} (${status})`);
      }
    };
    await Promise.all(Array.from({ length: 8 }, worker));
  }
  return { findings, stats };
}

async function probe(url, fetchImpl) {
  for (const method of ['HEAD', 'GET']) {
    try {
      const res = await fetchImpl(url, { method, redirect: 'follow', signal: AbortSignal.timeout(15_000) });
      if (method === 'GET' || (res.status < 400 && res.status !== 405)) return res.status;
    } catch (err) {
      if (method === 'GET') return err.name === 'TimeoutError' ? 'timeout' : 'error';
    }
  }
}

async function main(argv) {
  const args = argv.filter((a) => a !== '--external');
  if (args.length !== 1 || args[0].startsWith('-') || !existsSync(args[0]) || !statSync(args[0]).isDirectory()) {
    console.error('usage: check-site.mjs <dist-dir> [--external]');
    return 2;
  }
  let patterns;
  try {
    patterns = loadPatterns();
  } catch (err) {
    console.error(`check-site: ${PATTERNS_FILE}: ${err.message}`);
    return 2;
  }
  const { findings, stats } = await checkSite(resolve(args[0]), { external: argv.includes('--external'), patterns });
  for (const f of findings) console.log(f);
  const ext = argv.includes('--external') ? `${stats.external} external checked (${stats.unverifiable} unverifiable)` : `${stats.external} external not checked`;
  console.error(`check-site: ${stats.pages} pages, ${stats.internal} internal links, ${stats.anchors} anchors, ${ext}, ${findings.length} findings`);
  return findings.length ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main(process.argv.slice(2));
