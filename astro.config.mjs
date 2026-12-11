// @ts-check
import { defineConfig } from 'astro/config';
import { satteri } from '@astrojs/markdown-satteri';
import mdLinks from './src/md-links.mjs';

export default defineConfig({
  site: 'https://kristjanhs.github.io',
  markdown: { processor: satteri({ mdastPlugins: [mdLinks()] }) },
});
