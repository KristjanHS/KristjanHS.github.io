import { describe, expect, it } from 'vitest';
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
});

describe('projectModel', () => {
  const repo = (name, extra = {}) => ({
    name, description: `${name} d`, topics: ['t'], language: 'Go', homepage: null,
    html_url: `https://github.com/O/${name}`, stargazers_count: 9, forks_count: 2, size: 100,
    pushed_at: '2020-01-01T00:00:00Z', created_at: '2020-01-01T00:00:00Z', fork: false, archived: false, ...extra,
  });
  const model = projectModel(
    [repo('zeta'), repo('alpha'), repo('forked', { fork: true }), repo('old', { archived: true }),
      repo('O'), repo('O.github.io'), repo('pin2'), repo('pin1', { homepage: 'javascript:x' })],
    ['pin1', 'pin2'],
    'O',
  );

  it('drops forks, archived, profile and site repos; pinned first in pin order', () => {
    expect(model.map((p) => p.name)).toEqual(['pin1', 'pin2', 'alpha', 'zeta']);
    expect(model.map((p) => p.pinned)).toEqual([true, true, false, false]);
  });

  it('exposes only whitelisted fields and safe homepages', () => {
    for (const p of model) expect(Object.keys(p).sort()).toEqual([...PROJECT_FIELDS].sort());
    expect(JSON.stringify(model)).not.toMatch(/stargazers|forks_count|size|pushed|created|2020/);
    expect(model[0].homepage).toBe('');
  });
});
