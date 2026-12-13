import { posix } from 'node:path';

const SCHEME = /^[a-z][a-z0-9+.-]*:|^\/\//i;
const FENCE = /^\s*(```|~~~)/;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;

const stripCode = (md) => md.replace(/^\s*(```|~~~)[\s\S]*?^\s*\1.*$/gm, '').replace(/`[^`\n]*`/g, '');

/** Relative `.md` link targets of a README, in order: plans, dot-dirs and `%`/`\` links excluded. */
export function docLinks(md) {
  const text = stripCode(md);
  const urls = [
    ...[...text.matchAll(/\]\(\s*<?([^)\s>]+)/g)].map((m) => m[1]),
    ...[...text.matchAll(/^\s{0,3}\[[^\]]+\]:\s*<?([^\s>]+)/gm)].map((m) => m[1]),
  ];
  const out = [];
  for (const url of urls) {
    if (SCHEME.test(url) || url.startsWith('#') || url.startsWith('/') || /[%\\]/.test(url)) continue;
    const path = posix.normalize(url.split('#')[0]);
    if (!path.endsWith('.md') || path.startsWith('..') || path.toLowerCase().startsWith('docs/plans/')) continue;
    if (path.split('/').some((seg) => seg.startsWith('.'))) continue;
    if (!out.includes(path)) out.push(path);
  }
  return out;
}

/** The README's findings pages: docs/ only, without index pages and the catalog (reference, read on GitHub). */
export const notePaths = (readme) =>
  docLinks(readme).filter((p) => p.startsWith('docs/') && !/(^|\/)README\.md$/i.test(p) && p !== 'docs/catalog.md');

/** `docs/measurements/context-cost-model.md` → `measurements-context-cost-model`; README → its dir. */
export function noteSlug(path, repoName) {
  const bare = path.replace(/^docs\//, '').replace(/\.md$/, '').replace(/(^|\/)README$/i, '');
  return (bare || repoName).toLowerCase().replaceAll('/', '-');
}

/** Site route or GitHub URL for one link/image url in `from` = {repo, path}; null = leave as is. */
export function rewriteUrl(url, from, routes, kind = 'link') {
  if (!url || url.startsWith('#')) return null;
  const blob = url.match(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/blob\/main\/([^#?]+)(#.*)?$/);
  if (blob) {
    const route = kind === 'link' && routes.get(`${blob[1]}:${blob[2]}`);
    return route ? route + (blob[3] ?? '') : null;
  }
  if (SCHEME.test(url)) return null;
  const hashAt = url.indexOf('#');
  const pathPart = hashAt === -1 ? url : url.slice(0, hashAt);
  const hash = hashAt === -1 ? '' : url.slice(hashAt);
  if (!pathPart) return null;
  const base = pathPart.startsWith('/') ? '' : posix.dirname(from.path);
  const joined = posix.normalize(posix.join(base, pathPart.replace(/^\//, '')));
  const target = joined === '.' || joined === './' ? '' : joined;
  if (target.startsWith('..')) return null;
  if (kind === 'image') return `https://raw.githubusercontent.com/${from.repo}/main/${target}`;
  const route = routes.get(`${from.repo}:${target}`);
  if (route) return route + hash;
  const isDir = pathPart.endsWith('/') || target === '';
  return `https://github.com/${from.repo}/${isDir ? 'tree' : 'blob'}/main/${target}${hash}`;
}

/** Drop lines that are only an email address, and any heading those drops leave empty. */
export function stripEmails(md) {
  const lines = md.split('\n');
  const keep = [];
  let fenced = false;
  let section = -1; // index in `keep` of the current heading
  const emptied = new Set();
  for (const line of lines) {
    if (FENCE.test(line)) fenced = !fenced;
    const bare = line.trim().replace(/^<(.*)>$/, '$1').replace(/^mailto:/i, '');
    if (!fenced && EMAIL.test(bare) && bare.replace(EMAIL, '') === '') {
      if (section !== -1) emptied.add(section);
      continue;
    }
    if (!fenced && /^#{1,6}\s/.test(line)) section = keep.length;
    keep.push(line);
  }
  const drop = new Set();
  for (const h of emptied) {
    let i = h + 1;
    while (i < keep.length && keep[i].trim() === '') i++;
    const level = (s) => s.match(/^(#{1,6})\s/)?.[1].length ?? 7;
    if (i === keep.length || level(keep[i]) <= level(keep[h])) drop.add(h);
  }
  return keep.filter((_, i) => !drop.has(i)).join('\n').replace(/\n{3,}$/, '\n\n');
}
