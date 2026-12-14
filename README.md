# KristjanHS.github.io

Short findings on delivering software with coding agents, published at
[/notes/](https://kristjanhs.github.io/notes/). The pages are generated from the docs of
[claudeconf](https://github.com/KristjanHS/claudeconf), my public Claude Code setup.
The home page forwards to my GitHub profile.

Needs Node 22.23.4 or later; CI uses the version in `.nvmrc`.

```sh
npm ci
npm run build    # fetch the notes, then build into dist/
npm run check    # links, anchors, wording and the RSS feed
npm test
```

A note is any page under `docs/` that the claudeconf README links, except plans, index pages and the catalog.
To build offline, set `CLAUDECONF_PATH` to a local claudeconf checkout. The build reads the docs
committed at `CLAUDECONF_REF` (default `origin/main`).

The site code is MIT licensed ([LICENSE](LICENSE)). The notes are claudeconf's, under
[its own MIT license](https://github.com/KristjanHS/claudeconf/blob/main/LICENSE).
