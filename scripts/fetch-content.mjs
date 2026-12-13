#!/usr/bin/env node
// Writes src/generated/ from GitHub (or a local checkout via CLAUDECONF_PATH@CLAUDECONF_REF).
import { execFile } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { notePaths, noteSlug, stripEmails } from '../src/lib/notes.mjs';

const OWNER = 'KristjanHS';
const NOTES_REPO = `${OWNER}/claudeconf`;
const OUT = resolve(import.meta.dirname, '../src/generated');
const env = process.env;

async function http(url, init = {}) {
  const headers = { 'user-agent': 'site-fetch', ...init.headers };
  const res = await fetch(url, { ...init, headers, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res;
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

async function main() {
  const readNote = reader(env.CLAUDECONF_PATH, NOTES_REPO);

  const readme = await readNote('README.md');
  const paths = notePaths(readme);
  if (!paths.length) throw new Error('the README links no notes');
  const notes = await Promise.all(paths.map(async (path) => ({ path, text: await readNote(path) })));

  const files = {};
  const out = {};
  const slugs = [];
  for (const { path, text } of notes) {
    const slug = noteSlug(path, NOTES_REPO.split('/')[1]);
    if (slugs.includes(slug)) throw new Error(`duplicate note slug ${slug} (${path})`);
    slugs.push(slug);
    files[`notes/${slug}.md`] = { repo: NOTES_REPO, path, route: `/notes/${slug}/` };
    out[`notes/${slug}.md`] = stripEmails(text);
  }
  out['manifest.json'] = JSON.stringify({ owner: OWNER, files, notes: slugs }, null, 2);

  await rm(OUT, { recursive: true, force: true });
  for (const [rel, body] of Object.entries(out)) {
    await mkdir(dirname(join(OUT, rel)), { recursive: true });
    await writeFile(join(OUT, rel), body);
  }
  console.log(`fetch: ${slugs.length} notes`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((err) => {
    console.error(`fetch-content: ${err.message}`);
    process.exit(1);
  });
