#!/usr/bin/env node
// Writes src/generated/ from GitHub (or local checkouts via PROFILE_README_PATH / CLAUDECONF_PATH / REPOS_JSON_PATH).
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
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

const reader = (localRoot, repo) =>
  localRoot
    ? (path) => readFile(join(localRoot, path), 'utf8')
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
  if (!env.GITHUB_TOKEN) return { repos, pinned: [] };
  const query = `{ user(login: "${OWNER}") { pinnedItems(first: 6, types: REPOSITORY) { nodes { ... on Repository { name } } } } }`;
  const res = await http('https://api.github.com/graphql', { method: 'POST', headers, body: JSON.stringify({ query }) });
  const body = await res.json();
  if (body.errors) throw new Error(`GraphQL pinned items: ${JSON.stringify(body.errors)}`);
  return { repos, pinned: body.data.user.pinnedItems.nodes.map((n) => n.name) };
}

async function main() {
  const readProfile = env.PROFILE_README_PATH
    ? () => readFile(env.PROFILE_README_PATH, 'utf8')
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

main().catch((err) => {
  console.error(`fetch-content: ${err.message}`);
  process.exit(1);
});
