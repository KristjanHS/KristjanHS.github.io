// Whitelist, not blacklist: only these fields reach the page, so counts and dates cannot leak in.
export const PROJECT_FIELDS = ['name', 'description', 'topics', 'language', 'homepage', 'url', 'pinned'];

/** REST repo objects → render model: forks, archived, private, profile and site repos out; pinned first. */
export function projectModel(repos, pinned = [], owner = '') {
  const skip = new Set([owner.toLowerCase(), `${owner}.github.io`.toLowerCase()]);
  const rank = (name) => (pinned.includes(name) ? pinned.indexOf(name) : Infinity);
  return repos
    .filter((r) => !r.fork && !r.archived && !r.private && !skip.has(r.name.toLowerCase()))
    .map((r) => ({
      name: r.name,
      description: r.description ?? '',
      topics: [...(r.topics ?? [])],
      language: r.language ?? '',
      homepage: /^https?:\/\//.test(r.homepage ?? '') ? r.homepage : '',
      url: /^https?:\/\//.test(r.html_url ?? '') ? r.html_url : '',
      pinned: pinned.includes(r.name),
    }))
    .sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
}
