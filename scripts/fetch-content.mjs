#!/usr/bin/env node
// Writes src/generated/ from GitHub (or local checkouts via PROFILE_README_PATH / CLAUDECONF_PATH@CLAUDECONF_REF / REPOS_JSON_PATH).
import { execFile } from 'node:child_process';
import { lstat, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { docLinks, noteSlug, stripEmails } from '../src/lib/notes.mjs';
import { projectModel } from '../src/lib/projects.mjs';

const OWNER = 'KristjanHS';
const PROFILE_REPO = `${OWNER}/${OWNER}`;
const NOTES_REPO = `${OWNER}/claudeconf`;
const OUT = resolve(import.meta.dirname, '../src/generated');
const env = process.env;

async function http(url, init = {}) {
  const headers = { 'user-agent': 'site-fetch', ...init.headers };
  const res = await fetch(url, { ...init, headers, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res;
}

/** Read `rel` under `root`; refuses a symlinked file or one that resolves outside root. */
export async function readLocal(root, rel) {
  const file = resolve(root, rel);
  const [realRoot, real, st] = await Promise.all([realpath(root), realpath(file), lstat(file)]);
  if (st.isSymbolicLink() || !real.startsWith(realRoot + sep)) throw new Error(`${file}: symlink or outside ${root}, refused`);
  return readFile(real, 'utf8');
}

/** Committed note text at `ref` of a local git checkout, so unpushed or uncommitted edits never render. */
export const gitReader = (root, ref) => (path) =>
  promisify(execFile)('git', ['-C', root, 'show', '--end-of-options', `${ref}:${path}`]).then(
    (r) => r.stdout,
    (err) => {
      throw new Error(`${path} not readable at ${ref} in ${root}: ${err.stderr?.trim() || err.message}`);
    },
  );

const reader = (localRoot, repo) =>
  localRoot
    ? gitReader(localRoot, env.CLAUDECONF_REF || 'origin/main')
    : (path) => http(`https://raw.githubusercontent.com/${repo}/main/${path}`).then((r) => r.text());

async function fetchRepos() {
  if (env.REPOS_JSON_PATH) {
    const data = JSON.parse(await readFile(env.REPOS_JSON_PATH, 'utf8'));
    return Array.isArray(data) ? { repos: data, pinned: [] } : data;
  }
  const headers = { accept: 'application/vnd.github+json' };
  if (env.GITHUB_TOKEN) headers.authorization = `Bearer ${env.GITHUB_TOKEN}`;
  const repos = [];
  for (let page = 1; ; page++) {
    const url = `https://api.github.com/users/${OWNER}/repos?type=owner&per_page=100&page=${page}`;
    const batch = await (await http(url, { headers })).json();
    repos.push(...batch);
    if (batch.length < 100) break;
  }
  const skip = (why) => (console.warn(`fetch: pinned order skipped (${why})`), { repos, pinned: [] });
  if (!env.GITHUB_TOKEN) return skip('no GITHUB_TOKEN');
  const query = `{ user(login: "${OWNER}") { pinnedItems(first: 6, types: REPOSITORY) { nodes { ... on Repository { name } } } } }`;
  try {
    const res = await http('https://api.github.com/graphql', { method: 'POST', headers, body: JSON.stringify({ query }) });
    const body = await res.json();
    if (body.errors) throw new Error(JSON.stringify(body.errors));
    return { repos, pinned: body.data.user.pinnedItems.nodes.map((n) => n.name) };
  } catch (err) {
    return skip(`GraphQL: ${err.message}`.replace(/\s+/g, ' '));
  }
}

async function main() {
  const readProfile = env.PROFILE_README_PATH
    ? () => readLocal(dirname(env.PROFILE_README_PATH), basename(env.PROFILE_README_PATH))
    : () => reader(null, PROFILE_REPO)('README.md');
  const readNote = reader(env.CLAUDECONF_PATH, NOTES_REPO);

  const profile = await readProfile();
  const readme = await readNote('README.md');
  const notePaths = ['README.md', ...docLinks(readme)];
  const notes = await Promise.all(notePaths.map(async (path) => ({ path, text: path === 'README.md' ? readme : await readNote(path) })));
  const { repos, pinned } = await fetchRepos();

  const files = { 'profile.md': { repo: PROFILE_REPO, path: 'README.md', route: '/' } };
  const out = { 'profile.md': stripEmails(profile) };
  const slugs = [];
  for (const { path, text } of notes) {
    const slug = noteSlug(path, NOTES_REPO.split('/')[1]);
    if (slugs.includes(slug)) throw new Error(`duplicate note slug ${slug} (${path})`);
    slugs.push(slug);
    files[`notes/${slug}.md`] = { repo: NOTES_REPO, path, route: `/notes/${slug}/` };
    out[`notes/${slug}.md`] = stripEmails(text);
  }
  out['manifest.json'] = JSON.stringify({ owner: OWNER, files, notes: slugs }, null, 2);
  out['projects.json'] = JSON.stringify(projectModel(repos, pinned, OWNER), null, 2);

  await rm(OUT, { recursive: true, force: true });
  for (const [rel, body] of Object.entries(out)) {
    await mkdir(dirname(join(OUT, rel)), { recursive: true });
    await writeFile(join(OUT, rel), body);
  }
  console.log(`fetch: profile, ${slugs.length} notes, ${JSON.parse(out['projects.json']).length} projects (${pinned.length} pinned)`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((err) => {
    console.error(`fetch-content: ${err.message}`);
    process.exit(1);
  });
