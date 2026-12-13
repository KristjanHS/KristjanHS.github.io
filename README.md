# KristjanHS.github.io

Personal GitHub Pages site. Every page is generated; nothing here is written by hand.

- `/` renders the profile README from `KristjanHS/KristjanHS`.
- `/projects/` lists public repositories from the GitHub API (forks and archived repos left out; pinned first).
- `/notes/` renders the Markdown docs the `KristjanHS/claudeconf` README links to.
- `/rss.xml` lists the notes as an RSS feed.

A CI workflow rebuilds and deploys on push, on a weekly schedule and on demand.

```sh
npm run build          # fetch sources into src/generated/, then astro build into dist/
npm run check          # dead links, anchors, volume patterns and the notes feed in dist/ (add -- --external for outbound links)
npm test               # unit tests
```

Offline build: set `PROFILE_README_PATH`, `CLAUDECONF_PATH` (local checkout) and `REPOS_JSON_PATH`
(`{"repos": [...REST objects], "pinned": [names]}`) and the fetch step makes no network calls.
Notes are read with `git show $CLAUDECONF_REF:<file>` (default `origin/main`), so unpushed or uncommitted edits never render.
`GITHUB_TOKEN` enables pinned-repo ordering via GraphQL.

Code is MIT-licensed (see `LICENSE`); rendered content belongs to its source repositories.
