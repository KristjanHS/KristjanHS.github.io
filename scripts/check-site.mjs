#!/usr/bin/env node
// G4 site check: dead internal links/anchors, volume patterns, live-count badges, active content, optional external links.
// G3: the notes feed (rss.xml) is well-formed, undated and has one item per built note page.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const PATTERNS_FILE = resolve(import.meta.dirname, 'volume-patterns.json');
const UNVERIFIABLE = new Set([403, 429, 999]);
const SKIP_SCHEMES = /^(mailto|tel|data|javascript):/i;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', shy: '\u00AD', colon: ':', tab: '\t', newline: '\n' };
const decode = (s) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) =>
    e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) : (ENTITIES[e.toLowerCase()] ?? m));
const INVISIBLE = /[\u200B-\u200D\uFEFF\u00AD]/g;
const BADGE = /img\.shields\.io\/github\/(stars|forks|watchers|commit-activity|last-commit|contributors|commits-since|repo-size|languages\/code-size|downloads)|github-readme-stats/i;

const TAG = /<([a-z][\w-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/gi;
const ATTR = /([^\s"'>\/=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
/** [tag, attribute, decoded value] for every attribute with a value, quoted or not. */
const attrList = (html) =>
  [...html.replace(/<!--[\s\S]*?-->/g, ' ').matchAll(TAG)].flatMap((t) =>
    [...t[2].matchAll(ATTR)].map((a) => [t[1].toLowerCase(), a[1].toLowerCase(), decode(a[2] ?? a[3] ?? a[4])]));

/** Visible text of an HTML page plus alt/title text: script/style dropped, tags stripped, invisible chars removed. */
export const pageText = (html) => {
  const tips = attrList(html).filter(([, a]) => a === 'alt' || a === 'title').map(([, , v]) => v);
  const body = decode(html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ').replace(/<[^>]+>/g, ' '));
  return [body, ...tips].join(' ').replace(INVISIBLE, '').replace(/\s+/g, ' ');
};

/** href/src values plus every srcset candidate URL. */
const urls = (html) =>
  attrList(html).flatMap(([, a, v]) =>
    a === 'srcset' ? v.split(',').map((c) => c.trim().split(/\s+/)[0]).filter(Boolean) : a === 'href' || a === 'src' ? [v] : []);

/** Script elements, on*= handlers, javascript:/data:text/html URLs. */
export const activeContent = (html) =>
  attrList(html).flatMap(([t, a, v]) =>
    /^on\w+$/.test(a) ? [`${t} ${a}=`]
      : (a === 'href' || a === 'src') && /^(javascript:|data:text\/html)/i.test(v.replace(/[\s\0-\x1f]/g, '')) ? [`${t} ${a}=${v.slice(0, 40)}`] : [])
    .concat([...html.matchAll(/<script\b/gi)].map(() => '<script>'));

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
function resolveTarget(dist, p) {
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
    const named = ([t, a]) => a === 'id' || (a === 'name' && t === 'a');
    if (!idsCache.has(file)) idsCache.set(file, new Set(attrList(readFileSync(file, 'utf8')).filter(named).map(([, , v]) => v)));
    return idsCache.get(file);
  };
  const scanText = (rel, text) => {
    for (const p of patterns.patterns) {
      for (const m of text.matchAll(p.re)) {
        const ok = patterns.allow.some((a) => a.pattern === p.id && a.source === rel && (!a.match || a.match === m[0]));
        if (!ok) findings.push(`${rel}: ${p.kind}: ${p.id} "${m[0]}"`);
      }
    }
  };
  const externals = new Map();
  for (const file of htmlFiles(dist)) {
    stats.pages++;
    const rel = relative(dist, file).split(sep).join('/');
    const html = readFileSync(file, 'utf8');
    for (const a of activeContent(html)) findings.push(`${rel}: active-content: ${a}`);
    for (const href of urls(html)) {
      if (/^mailto:/i.test(href)) findings.push(`${rel}: email: mailto link`);
      if (BADGE.test(href)) findings.push(`${rel}: live-badge: ${href}`);
      if (!href || SKIP_SCHEMES.test(href)) continue;
      if (/^(https?:)?\/\//i.test(href)) {
        if (!externals.has(href)) externals.set(href, rel);
        continue;
      }
      let url, pathname, hash;
      try {
        url = new URL(href, `http://site${urlPath(dist, file)}`);
        [pathname, hash] = [decodeURIComponent(url.pathname), decodeURIComponent(url.hash.slice(1))];
      } catch {
        findings.push(`${rel}: bad-url: ${href}`);
        continue;
      }
      const target = url.pathname === urlPath(dist, file) ? file : resolveTarget(dist, pathname);
      stats.internal++;
      if (!target) {
        findings.push(`${rel}: dead-link: ${href}`);
        continue;
      }
      if (hash && target.endsWith('.html')) {
        stats.anchors++;
        if (!ids(target).has(hash)) findings.push(`${rel}: missing-anchor: ${href}`);
      }
    }
    scanText(rel, pageText(html));
  }
  for (const f of readdirSync(dist, { recursive: true }).filter((f) => f.endsWith('.xml'))) {  // feeds: wording only
    scanText(f.split(sep).join('/'), pageText(readFileSync(join(dist, f), 'utf8').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')));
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

const XML_TOKEN = /<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<(\/?)([A-Za-z_][\w.:-]*)((?:"[^"]*"|'[^']*'|[^'">])*?)(\/?)>|<|&(?!(?:[a-z]+|#\d+|#x[0-9a-f]+);)/gi;

/** First well-formedness error of an XML string (tag nesting, single root, stray `<`/`&`), else null. */
export function xmlError(xml) {
  const stack = [];
  let roots = 0;
  for (const m of xml.matchAll(XML_TOKEN)) {
    const [tok, close, name, , selfClose] = m;
    if (!name) {
      if (tok === '<' || tok === '&') return `stray ${tok} at ${m.index}`;
    } else if (close) {
      if (stack.pop() !== name) return `unexpected </${name}> at ${m.index}`;
    } else if (!stack.length && roots++) return `second root <${name}> at ${m.index}`;
    else if (!selfClose) stack.push(name);
  }
  return stack.length ? `unclosed <${stack.at(-1)}>` : roots ? null : 'no root element';
}

const FEED = 'rss.xml';

export function checkFeed(dist) {
  const file = join(dist, FEED);
  if (!existsSync(file)) return [`${FEED}: missing`];
  const xml = readFileSync(file, 'utf8');
  const err = xmlError(xml);
  if (err) return [`${FEED}: malformed: ${err}`];
  const findings = [];
  if (/<(pubDate|lastBuildDate|dc:date)\b/.test(xml)) findings.push(`${FEED}: dated: feed carries a date element`);
  const linkOf = (s) => decode(s.match(/<link>([^<]*)<\/link>/)?.[1]?.trim() ?? '');
  const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => linkOf(m[1]));
  let origin;
  try {
    origin = new URL(linkOf(xml.replace(/<item>[\s\S]*?<\/item>/g, ''))).origin;
  } catch {
    return [...findings, `${FEED}: no channel link`];
  }
  const notesDir = join(dist, 'notes');
  const notes = existsSync(notesDir)
    ? readdirSync(notesDir).sort().filter((d) => existsSync(join(notesDir, d, 'index.html'))).map((d) => join(notesDir, d, 'index.html'))
    : [];
  const hits = [];
  for (const link of items) {
    let url;
    try {
      url = new URL(link);
    } catch {
      findings.push(`${FEED}: bad item link: ${link}`);
      continue;
    }
    const target = url.origin === origin ? resolveTarget(dist, decodeURIComponent(url.pathname)) : null;
    if (!target) findings.push(`${FEED}: dead item link: ${link}`);
    else if (!notes.includes(target)) findings.push(`${FEED}: item is not a note page: ${link}`);
    else hits.push(target);
  }
  for (const note of notes) {
    const n = hits.filter((t) => t === note).length;
    if (n !== 1) findings.push(`${FEED}: ${n} items for ${urlPath(dist, note)}`);
  }
  return findings;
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
  findings.push(...checkFeed(resolve(args[0])));
  for (const f of findings) console.log(f);
  const ext = argv.includes('--external') ? `${stats.external} external checked (${stats.unverifiable} unverifiable)` : `${stats.external} external not checked`;
  console.error(`check-site: ${stats.pages} pages, ${stats.internal} internal links, ${stats.anchors} anchors, ${ext}, ${findings.length} findings`);
  return findings.length ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main(process.argv.slice(2));
