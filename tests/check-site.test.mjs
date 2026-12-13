import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { checkFeed, checkSite, loadPatterns, pageText, xmlError } from '../scripts/check-site.mjs';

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

const feed = (paths, extra = '') =>
  `<?xml version="1.0" encoding="utf-8"?>\n<rss version="2.0"><channel><title>N &#38; t</title><link>https://site.test/notes/</link>${extra}` +
  paths.map((p) => `<item><title>x</title><link>https://site.test${p}</link><guid>https://site.test${p}</guid></item>`).join('') +
  '</channel></rss>\n';

const CLEAN = {
  'index.html': page('<a href="/notes/">n</a> <a href="#top">t</a> <h1 id="top">Home</h1> <a href="/notes/a/#x">a</a>'),
  'notes/index.html': page('<a href="a/">a</a> <a href="../">up</a>'),
  'notes/a/index.html': page('<h2 id="x">X</h2> <a href="https://example.com/">ext</a> <p>3 steps, v2 commits to main</p>'),
  'rss.xml': feed(['/notes/a/']),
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

  it('counts name= anchors on <a> only, not <meta name>', async () => {
    const dir = fixture({ 'index.html': page('<meta name="viewport" content="x"><a name="old">o</a> <a href="#old">a</a> <a href="#viewport">b</a>') });
    expect((await checkSite(dir)).findings).toEqual(['index.html: missing-anchor: #viewport']);
  });

  it('checks srcset and unquoted href/src values', async () => {
    const dir = fixture({ 'index.html': page('<img srcset="/a.png 1x, /b.png 2x"> <a href=/gone/>u</a> <img src=/c.png>') });
    expect((await checkSite(dir)).findings).toEqual([
      'index.html: dead-link: /a.png',
      'index.html: dead-link: /b.png',
      'index.html: dead-link: /gone/',
      'index.html: dead-link: /c.png',
    ]);
  });

  it('reports a malformed percent-escape as bad-url', async () => {
    const dir = fixture({ 'index.html': page('<a href="/a%zz/">x</a> <a href="#%E0%A4%A">y</a>') });
    expect((await checkSite(dir)).findings).toEqual(['index.html: bad-url: /a%zz/', 'index.html: bad-url: #%E0%A4%A']);
  });

  it('treats 403/429/999 as unverifiable and 404 as dead with --external', async () => {
    const codes = { 'https://a.test/': 403, 'https://b.test/': 999, 'https://e.test/': 429, 'https://c.test/': 404, 'https://d.test/': 200 };
    const html = page(Object.keys(codes).map((u) => `<a href="${u}">x</a>`).join(' '));
    const fetchImpl = async (url) => ({ status: codes[url] });
    const { findings, stats } = await checkSite(fixture({ 'index.html': html }), { external: true, fetchImpl });
    expect(findings).toEqual(['index.html: dead-external: https://c.test/ (404)']);
    expect(stats.unverifiable).toBe(3);
  });

  it('counts an external timeout as dead', async () => {
    const fetchImpl = async () => {
      throw Object.assign(new Error('slow'), { name: 'TimeoutError' });
    };
    const dir = fixture({ 'index.html': page('<a href="https://slow.test/">x</a>') });
    expect((await checkSite(dir, { external: true, fetchImpl })).findings).toEqual(['index.html: dead-external: https://slow.test/ (timeout)']);
  });

  it('retries a 405 HEAD with GET', async () => {
    const methods = [];
    const fetchImpl = async (url, { method }) => (methods.push(method), { status: method === 'HEAD' ? 405 : 200 });
    const dir = fixture({ 'index.html': page('<a href="https://nohead.test/">x</a>') });
    expect((await checkSite(dir, { external: true, fetchImpl })).findings).toEqual([]);
    expect(methods).toEqual(['HEAD', 'GET']);
  });
});

describe('check-site live badges and active content', () => {
  it('flags a live-count shields badge, not a static one', async () => {
    const dir = fixture({ 'index.html': page('<img src="https://img.shields.io/github/stars/o/r"> <img src="https://img.shields.io/badge/license-MIT-blue">') });
    expect((await checkSite(dir)).findings).toEqual(['index.html: live-badge: https://img.shields.io/github/stars/o/r']);
  });

  it.each([
    ['script element', '<script>1</script>'],
    ['event handler', '<p onmouseover="x()">p</p>'],
    ['javascript: href', '<a href="java&#x09;script:x()">j</a>'],
    ['data:text/html src', "<iframe src='data:text/html,x'></iframe>"],
    ['unquoted javascript: href', '<a href=javascript:x()>j</a>'],
  ])('flags %s as active-content', async (_, html) => {
    const { findings } = await checkSite(fixture({ 'index.html': page(html) }));
    expect(findings.filter((f) => f.startsWith('index.html: active-content: '))).toHaveLength(1);
  });

  it('passes a page without active content', async () => {
    const dir = fixture({ 'index.html': page('<style>p{}</style><a href="/">h</a> <p title="onclick=x">javascript: is text here</p>') });
    expect((await checkSite(dir)).findings).toEqual([]);
  });
});

// Fixture phrases are assembled at runtime so a source scan for volume phrases does not flag this file.
const qty = (n, unit, sep = ' ') => [n, unit].join(sep);

it('scans feed text for offer wording', async () => {
  const rss = '<rss><channel><title>t</title><description><![CDATA[Talks and workshops on request]]></description></channel></rss>';
  const { findings } = await checkSite(fixture({ 'index.html': page('<p>ok</p>'), 'rss.xml': rss }));
  expect(findings.some((f) => f.startsWith('rss.xml: offer: talks-workshops'))).toBe(true);
});

describe('check-site volume patterns', () => {
  const cases = [
    ['commits', `<p>It took ${qty('1,200', 'commits')}.</p>`, '<p>v2 commits to main</p>'],
    ['durations', `<p>Built in ${qty(3, 'weeks')}</p>`, '<p>3 steps, weekly runs</p>'],
    ['durations', `<code>${qty(12, 'hours')}</code>`, '<p>hours of fun</p>'],
    ['sessions', `<pre>${qty(40, 'sessions')}</pre>`, '<p>session 4 notes</p>'],
    ['lines', `<p>about ${qty('5,000', 'lines of Python')}</p>`, `<p>${qty(5, 'lines of prose')}</p>`],
    ['email', '<p>me@example.org</p>', '<p>@astrojs/markdown</p>'],
    ['talks-workshops', '<p>I give Talks and<br>workshops</p>', '<p>talks about workshop tooling</p>'],
    ['talks-workshops', '<p>Workshops <em>on</em> agents</p>', '<p>workshop<br>online</p>'],
    ['talks-workshops', '<p>Talks &amp; workshops</p>', '<p>talks, then a workshop-free week</p>'],
    ['talks-workshops', '<p>talks/workshops</p>', '<p>talks / workshopping</p>'],
    ['talks-workshops', '<p>a workshop about agents</p>', '<p>a workshop aboutness</p>'],
  ];
  it.each(cases)('%s: fails a match and passes a near-miss', async (id, bad, good) => {
    const hit = await checkSite(fixture({ 'index.html': page(bad) }));
    expect(hit.findings).toHaveLength(1);
    expect(hit.findings[0]).toMatch(new RegExp(`^index\\.html: \\w+: ${id} `));
    expect((await checkSite(fixture({ 'index.html': page(good) }))).findings).toEqual([]);
  });

  const phrases = [
    qty(8, 'h/day', ''), qty(10, 'hour days', '-'), qty(12, 'hrs/day'), qty(8, 'hours a day'), qty(3, 'months'),
    qty(2, 'years'), qty('12k', 'LOC'), qty('40+', 'sessions'), qty('12k', 'commits'),
    qty(500, 'lines of code'), qty(12, 'commits', '\u200B'), qty(12, 'com&shy;mits'), qty(3, 'weeks', '&nbsp;'),
  ];
  it.each(phrases)('flags %s', async (phrase) => {
    expect((await checkSite(fixture({ 'index.html': page(`<p>${phrase}</p>`) }))).findings.length).toBeGreaterThan(0);
  });

  it.each(['3 steps', 'Python 3.12', 'v2 commits to main', qty(7, 'day cooldown', '-'), 'two weeks'])('passes %s', async (text) => {
    expect((await checkSite(fixture({ 'index.html': page(`<p>${text}</p>`) }))).findings).toEqual([]);
  });

  it('scans alt and title text', async () => {
    const dir = fixture({ 'index.html': page(`<img alt="${qty(3, 'weeks')}"> <abbr title='${qty(9, 'sessions')}'>x</abbr>`) });
    expect((await checkSite(dir)).findings).toEqual([
      `index.html: volume: durations "${qty(3, 'weeks')}"`,
      `index.html: volume: sessions "${qty(9, 'sessions')}"`,
    ]);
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

describe('check-site notes feed', () => {
  const NOTES = { 'index.html': CLEAN['index.html'], 'notes/a/index.html': CLEAN['notes/a/index.html'], 'notes/b/index.html': page('b') };
  const check = (rss) => checkFeed(fixture(rss === undefined ? NOTES : { ...NOTES, 'rss.xml': rss }));

  it('passes one item per note page', () => {
    expect(check(feed(['/notes/a/', '/notes/b/']))).toEqual([]);
  });

  it('fails a missing feed', () => {
    expect(check()).toEqual(['rss.xml: missing']);
  });

  it.each([
    ['unclosed', '<rss><channel></rss>'],
    ['mismatched close', '<rss><a></b></rss>'],
    ['bare ampersand', '<rss>a & b</rss>'],
    ['stray <', '<rss>a < b</rss>'],
    ['two roots', '<rss></rss><rss></rss>'],
    ['no root', 'plain text'],
  ])('fails a malformed feed: %s', (_, rss) => {
    expect(check(rss)).toEqual([expect.stringMatching(/^rss\.xml: malformed: /)]);
  });

  it('accepts entities, self-closing tags and a processing instruction', () => {
    expect(xmlError('<?xml version="1.0"?><a x="1>2"><b/><c>&amp;&#38;&#x26;</c><!-- < & --></a>')).toBeNull();
  });

  it('fails a dated feed', () => {
    expect(check(feed(['/notes/a/', '/notes/b/'], '<pubDate>Thu, 10 Dec 2026 00:00:00 GMT</pubDate>'))).toEqual([
      'rss.xml: dated: feed carries a date element',
    ]);
  });

  it('fails a missing, duplicate, dead, off-site and non-note item', () => {
    const rss = feed(['/notes/a/', '/notes/a/', '/notes/gone/', '/']).replace('</channel>', '<item><link>https://other.test/notes/b/</link></item></channel>');
    expect(check(rss)).toEqual([
      'rss.xml: dead item link: https://site.test/notes/gone/',
      'rss.xml: item is not a note page: https://site.test/',
      'rss.xml: dead item link: https://other.test/notes/b/',
      'rss.xml: 2 items for /notes/a/index.html',
      'rss.xml: 0 items for /notes/b/index.html',
    ]);
  });

  it('fails a feed without a channel link', () => {
    expect(check('<rss><channel><title>t</title></channel></rss>')).toEqual(['rss.xml: no channel link']);
  });
});

describe('check-site CLI exit codes', () => {
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' }).status;
  it('0 clean, 1 findings, 2 usage', () => {
    expect(run(fixture(CLEAN))).toBe(0);
    expect(run(fixture({ 'index.html': page('<a href="/x/">x</a>') }))).toBe(1);
    expect(run(fixture({ ...CLEAN, 'rss.xml': feed([]) }))).toBe(1);
    expect(run()).toBe(2);
    expect(run('/no/such/dir')).toBe(2);
  });

  it('2 on a malformed volume-patterns.json', () => {
    const dir = fixture({ 'volume-patterns.json': '{ "patterns": [' });
    copyFileSync(SCRIPT, join(dir, 'check-site.mjs'));
    const res = spawnSync(process.execPath, [join(dir, 'check-site.mjs'), fixture(CLEAN)], { encoding: 'utf8' });
    expect(res.status).toBe(2);
    expect(res.stderr).toMatch(/volume-patterns\.json/);
  });
});
