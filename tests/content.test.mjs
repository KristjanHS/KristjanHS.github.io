import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { gitReader, readLocal } from '../scripts/fetch-content.mjs';
import { docLinks, noteSlug, rewriteUrl, stripEmails } from '../src/lib/notes.mjs';
import { PROJECT_FIELDS, projectModel } from '../src/lib/projects.mjs';

const REPO = 'O/notes';
const routes = new Map([
  [`${REPO}:README.md`, '/notes/notes/'],
  [`${REPO}:docs/system.md`, '/notes/system/'],
  ['O/O:README.md', '/'],
]);
const from = { repo: REPO, path: 'docs/guide.md' };

describe('rewriteUrl', () => {
  it.each([
    ['system.md', '/notes/system/'],
    ['./system.md#part-2', '/notes/system/#part-2'],
    ['../README.md', '/notes/notes/'],
    ['../ADOPT.md#x', 'https://github.com/O/notes/blob/main/ADOPT.md#x'],
    ['../.claude/hooks/README.md', 'https://github.com/O/notes/blob/main/.claude/hooks/README.md'],
    ['../hooks/', 'https://github.com/O/notes/tree/main/hooks/'],
    ['/tests/t.py', 'https://github.com/O/notes/blob/main/tests/t.py'],
    ['https://github.com/O/notes/blob/main/docs/system.md#a', '/notes/system/#a'],
    ['https://github.com/O/notes/blob/main/other.md', null],
    ['https://example.com/x.md', null],
    ['#local', null],
    ['../../escape.md', null],
  ])('link %s → %s', (url, want) => expect(rewriteUrl(url, from, routes)).toBe(want));

  it('sends relative images to raw.githubusercontent', () => {
    expect(rewriteUrl('pic.gif', from, routes, 'image')).toBe('https://raw.githubusercontent.com/O/notes/main/docs/pic.gif');
    expect(rewriteUrl('https://img.test/b.svg', from, routes, 'image')).toBe(null);
  });
});

describe('docLinks / noteSlug', () => {
  it('keeps relative .md links in order, minus plans, dot-dirs, code and externals', () => {
    const md = [
      '[A](docs/a.md) [B](ADOPT.md#x) [again](docs/a.md)',
      '[P](docs/plans/p.md) [H](.claude/hooks/README.md) [E](https://x.test/e.md) [T](tests/t.py)',
      '`[C](code.md)`',
      '```',
      '[F](fenced.md)',
      '```',
      '[ref]: docs/ref.md',
    ].join('\n');
    expect(docLinks(md)).toEqual(['docs/a.md', 'ADOPT.md', 'docs/ref.md']);
  });

  it('drops traversal, escaped, backslash and case-variant plan links', () => {
    const md = '[a](../x.md) [b](%2e%2e/x.md) [c](..\\x.md) [d](Docs/Plans/x.md) [ok](docs/ok.md)';
    expect(docLinks(md)).toEqual(['docs/ok.md']);
  });

  it('derives slugs', () => {
    expect(noteSlug('docs/measurements/context-cost-model.md', 'r')).toBe('measurements-context-cost-model');
    expect(noteSlug('docs/ai-debt/README.md', 'r')).toBe('ai-debt');
    expect(noteSlug('README.md', 'claudeconf')).toBe('claudeconf');
    expect(noteSlug('ADOPT.md', 'r')).toBe('adopt');
  });
});

describe('stripEmails', () => {
  it('drops an email-only line and the heading it empties', () => {
    expect(stripEmails('# Me\n\nHi\n\n## Contact\n\na.b@x.org\n')).toBe('# Me\n\nHi\n\n');
  });
  it('keeps a heading that still has content, and fenced emails', () => {
    const md = '## Contact\n\n<a@x.org>\n\nWrite me.\n\n```\nb@x.org\n```\n';
    expect(stripEmails(md)).toBe('## Contact\n\n\nWrite me.\n\n```\nb@x.org\n```\n');
  });
  it('drops a mailto: line, bare or bracketed', () => {
    expect(stripEmails('Hi\n<mailto:a@x.org>\nmailto:b@x.org\nBye\n')).toBe('Hi\nBye\n');
  });
});

describe('local source reads', () => {
  const base = mkdtempSync(join(tmpdir(), 'fetch-local-'));
  const root = join(base, 'root');
  mkdirSync(root);
  writeFileSync(join(root, 'README.md'), 'real');
  writeFileSync(join(base, 'outside.md'), 'outside');
  symlinkSync(join(base, 'outside.md'), join(root, 'link.md'));
  afterAll(() => rmSync(base, { recursive: true, force: true }));

  it('reads a plain file and refuses a symlink or an out-of-root path', async () => {
    expect(await readLocal(root, 'README.md')).toBe('real');
    await expect(readLocal(root, 'link.md')).rejects.toThrow(/refused/);
    await expect(readLocal(root, '../outside.md')).rejects.toThrow(/refused/);
  });

  it('reads notes from the git ref, not the working tree', async () => {
    const repo = join(base, 'git');
    mkdirSync(repo);
    const cfg = ['-c', 'user.name=t', '-c', 'user.email=t', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null'];
    const git = (...a) => execFileSync('git', ['-C', repo, ...cfg, ...a], { stdio: 'ignore' });
    git('init', '-q');
    writeFileSync(join(repo, 'a.md'), 'committed');
    git('add', 'a.md');
    git('commit', '-qm', 'c');
    writeFileSync(join(repo, 'a.md'), 'edited');
    writeFileSync(join(repo, 'new.md'), 'uncommitted');
    const read = gitReader(repo, 'HEAD');
    expect(await read('a.md')).toBe('committed');
    await expect(read('new.md')).rejects.toThrow(/new\.md not readable at HEAD/);
  });
});

describe('projectModel', () => {
  const repo = (name, extra = {}) => ({
    name, description: `${name} d`, topics: ['t'], language: 'Go', homepage: null,
    html_url: `https://github.com/O/${name}`, stargazers_count: 9, forks_count: 2, size: 100,
    pushed_at: '2020-01-01T00:00:00Z', created_at: '2020-01-01T00:00:00Z', fork: false, archived: false, ...extra,
  });
  const model = projectModel(
    [repo('zeta'), repo('alpha'), repo('forked', { fork: true }), repo('old', { archived: true }),
      repo('O'), repo('O.github.io'), repo('pin2'), repo('pin1', { homepage: 'javascript:x' }), repo('secret', { private: true }),
      repo('alpha2', { html_url: 'javascript:x' })],
    ['pin1', 'pin2'],
    'O',
  );

  it('drops forks, archived, private, profile and site repos; pinned first in pin order', () => {
    expect(model.map((p) => p.name)).toEqual(['pin1', 'pin2', 'alpha', 'alpha2', 'zeta']);
    expect(model.map((p) => p.pinned)).toEqual([true, true, false, false, false]);
  });

  it('exposes only whitelisted fields and safe homepages', () => {
    for (const p of model) expect(Object.keys(p).sort()).toEqual([...PROJECT_FIELDS].sort());
    expect(JSON.stringify(model)).not.toMatch(/stargazers|forks_count|size|pushed|created|2020/);
    expect(model[0].homepage).toBe('');
    expect(model.find((p) => p.name === 'alpha2').url).toBe('');
  });
});
