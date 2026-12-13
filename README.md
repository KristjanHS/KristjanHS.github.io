# KristjanHS.github.io

Short findings pages at [/notes/](https://kristjanhs.github.io/notes/), generated from the
[claudeconf](https://github.com/KristjanHS/claudeconf) docs. The home page forwards to my GitHub profile.

```sh
npm run build    # fetch the notes, then build into dist/
npm run check    # links, anchors, wording and the RSS feed
npm test
```

A note is any page under `docs/` that the claudeconf README links, except index pages and the catalog.
To build offline, set `CLAUDECONF_PATH` to a local checkout; it reads `CLAUDECONF_REF` (default `origin/main`).

MIT licensed ([LICENSE](LICENSE)); the notes belong to claudeconf.
