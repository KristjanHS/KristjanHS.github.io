import { createSatteriMarkdownProcessor } from '@astrojs/markdown-satteri';
import { describe, expect, it } from 'vitest';
import mdSummary, { summarize } from '../src/md-summary.mjs';

const summaryOf = async (md) => {
  const processor = await createSatteriMarkdownProcessor({ mdastPlugins: [mdSummary()] });
  return (await processor.render(md)).metadata.frontmatter.summary;
};

describe('summary of a note', () => {
  it('is the first top-level paragraph, past headings, lists, quotes, tables and code', async () => {
    const md = '# T\n\n- item\n\n  loose item\n\n> quote\n\n| a |\n|---|\n| b |\n\n```\ncode\n```\n\nFirst.\n\nSecond.\n';
    expect(await summaryOf(md)).toBe('First.');
  });

  it('is plain text on one line', async () => {
    expect(await summaryOf('A [link](x.md) to\n**bold** `a_b & <c>` text.')).toBe('A link to bold a_b & <c> text.');
  });
});

describe('summarize', () => {
  const long = `Then ${'word '.repeat(29)}end.`; // 154 characters

  it('drops the sentence that would pass the limit, whole', () => {
    expect(summarize(`Up 3.4x. ${long} Short.`)).toBe(`Up 3.4x. ${long} Short.`);
    expect(summarize(`Up 3.4x. ${long} ${long}`)).toBe(`Up 3.4x. ${long}`);
  });

  it('keeps a first sentence longer than the limit', () => {
    const first = `Then ${'word '.repeat(60)}end.`;
    expect(summarize(`${first} Next.`)).toBe(first);
  });
});
