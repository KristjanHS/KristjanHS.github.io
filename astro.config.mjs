// @ts-check
import { defineConfig } from 'astro/config';
import { satteri } from '@astrojs/markdown-satteri';
import mdLinks from './src/md-links.mjs';
import mdSummary from './src/md-summary.mjs';

export default defineConfig({
  site: 'https://kristjanhs.github.io',
  redirects: { '/': 'https://github.com/KristjanHS' },
  markdown: { processor: satteri({ mdastPlugins: [mdLinks(), mdSummary()] }) },
});
