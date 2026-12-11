import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { checkSite, loadPatterns, pageText } from '../scripts/check-site.mjs';

const SCRIPT = resolve(import.meta.dirname, '../scripts/check-site.mjs');
const dirs = [];
const page = (body) => `<html><head><title>t</title></head><body>${body}</body></html>`;

function fixture(files) {
  const dir = mkdtempSync(join(tmpdir(), 'check-site-'));
  dirs.push(dir);
  for (const [rel, html] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), html);
  }
  return dir;
}
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

const CLEAN = {
  'index.html': page('<a href="/notes/">n</a> <a href="#top">t</a> <h1 id="top">Home</h1> <a href="/notes/a/#x">a</a>'),
  'notes/index.html': page('<a href="a/">a</a> <a href="../">up</a>'),
  'notes/a/index.html': page('<h2 id="x">X</h2> <a href="https://example.com/">ext</a> <p>3 steps, v2 commits to main</p>'),
};

describe('check-site links', () => {
  it('passes a clean fixture', async () => {
    const { findings, stats } = await checkSite(fixture(CLEAN));
    expect(findings).toEqual([]);
    expect(stats).toMatchObject({ pages: 3, internal: 5, anchors: 2, external: 1 });
  });

  it('fails a dead internal link', async () => {
    const dir = fixture({ ...CLEAN, 'index.html': page('<a href="/missing/">m</a>') });
    expect((await checkSite(dir)).findings).toEqual(['index.html: dead-link: /missing/']);
  });

  it('fails a missing same-page and cross-page anchor', async () => {
    const dir = fixture({ ...CLEAN, 'index.html': page('<a href="#nope">a</a> <a href="/notes/a/#gone">b</a>') });
    expect((await checkSite(dir)).findings).toEqual([
      'index.html: missing-anchor: #nope',
      'index.html: missing-anchor: /notes/a/#gone',
    ]);
  });

  it('treats 403/429/999 as unverifiable and 404 as dead with --external', async () => {
    const codes = { 'https://a.test/': 403, 'https://b.test/': 999, 'https://c.test/': 404, 'https://d.test/': 200 };
    const html = page(Object.keys(codes).map((u) => `<a href="${u}">x</a>`).join(' '));
    const fetchImpl = async (url) => ({ status: codes[url] });
    const { findings, stats } = await checkSite(fixture({ 'index.html': html }), { external: true, fetchImpl });
    expect(findings).toEqual(['index.html: dead-external: https://c.test/ (404)']);
    expect(stats.unverifiable).toBe(2);
  });
});

// Fixture phrases are joined at runtime so this file itself passes the private-terms gate.
const qty = (n, unit) => [n, unit].join(' ');

describe('check-site volume patterns', () => {
  const cases = [
    ['commits', `<p>It took ${qty('1,200', 'commits')}.</p>`, '<p>v2 commits to main</p>'],
    ['durations', `<p>Built in ${qty(3, 'weeks')}</p>`, '<p>3 steps, weekly runs</p>'],
    ['durations', `<code>${qty(12, 'hours')}</code>`, '<p>hours of fun</p>'],
    ['sessions', `<pre>${qty(40, 'sessions')}</pre>`, '<p>session 4 notes</p>'],
    ['lines', `<p>about ${qty('5,000', 'lines of Python')}</p>`, `<p>${qty(5, 'lines of prose')}</p>`],
    ['email', '<p>me@example.org</p>', '<p>@astrojs/markdown</p>'],
  ];
  it.each(cases)('%s: fails a match and passes a near-miss', async (id, bad, good) => {
    const hit = await checkSite(fixture({ 'index.html': page(bad) }));
    expect(hit.findings).toHaveLength(1);
    expect(hit.findings[0]).toMatch(new RegExp(`^index\\.html: \\w+: ${id} `));
    expect((await checkSite(fixture({ 'index.html': page(good) }))).findings).toEqual([]);
  });

  it('matches across tags once HTML is stripped', () => {
    expect(pageText('<p>7<b>\n</b>days</p>')).toMatch(loadPatterns().patterns[1].re);
  });

  it('honours an allow entry for its source only', async () => {
    const patterns = { ...loadPatterns(), allow: [{ pattern: 'sessions', source: 'a.html', reason: 'test' }] };
    const two = qty(2, 'sessions');
    const dir = fixture({ 'a.html': page(two), 'b.html': page(two) });
    expect((await checkSite(dir, { patterns })).findings).toEqual([`b.html: volume: sessions "${two}"`]);
  });
});

describe('check-site CLI exit codes', () => {
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' }).status;
  it('0 clean, 1 findings, 2 usage', () => {
    expect(run(fixture(CLEAN))).toBe(0);
    expect(run(fixture({ 'index.html': page('<a href="/x/">x</a>') }))).toBe(1);
    expect(run()).toBe(2);
    expect(run('/no/such/dir')).toBe(2);
  });
});
