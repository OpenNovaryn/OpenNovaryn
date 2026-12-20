import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const levels = ['NONE', 'FIRST_QUARTILE', 'SECOND_QUARTILE', 'THIRD_QUARTILE', 'FOURTH_QUARTILE'];
const dayMs = 86400000;
const acceptableLogin = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const number = (value) => {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('Invalid GitHub count');
  return value;
};
const dayString = date => new Date(date).toISOString().slice(0, 10);
export function makeWindow(now = new Date()) {
  const to = dayString(now);
  return { from: dayString(Date.parse(to) - 364 * dayMs), to };
}
function dayDate(date) {
  const ms = Date.parse(date);
  if (!/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isFinite(ms) || dayString(ms) !== date) {
    throw new Error('Invalid GitHub calendar date');
  }
  return ms;
}
export function normalizeDays(days, window) {
  const byDate = new Map();
  for (const { date, contributionCount, contributionLevel } of days) {
    const ms = dayDate(date);
    if (date < window.from || date > window.to) continue;
    if (byDate.has(date) || !levels.includes(contributionLevel) ||
      (number(contributionCount) === 0) !== (contributionLevel === 'NONE')) {
      throw new Error('Invalid or duplicate GitHub calendar cell');
    }
    byDate.set(date, { date, weekday: new Date(ms).getUTCDay(), contributionCount, contributionLevel });
  }
  const weeks = [];
  let total = 0;
  for (let ms = dayDate(window.from); ms <= dayDate(window.to); ms += dayMs) {
    const day = byDate.get(dayString(ms));
    if (!day) throw new Error('GitHub calendar is incomplete');
    if (!weeks.length || day.weekday === 0) weeks.push({ contributionDays: [] });
    weeks.at(-1).contributionDays.push(day);
    total += day.contributionCount;
  }
  return { weeks, total: number(total) };
}

function attributes(tag) {
  return Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(m => [m[1], m[2]]));
}
export function parsePublicCalendar(html, window) {
  // First-party public profile fragment. If GitHub changes markup, refuse to publish
  // rather than converting missing or ambiguous values into zero contributions.
  const counts = new Map();
  for (const [, attrs, label] of html.matchAll(/<tool-tip\b([^>]*)>([^<]*)<\/tool-tip>/gi)) {
    const id = attributes(attrs).for;
    if (!id?.startsWith('contribution-day-component-')) continue;
    const clean = label.trim().replace(/&nbsp;|&#160;/g, ' ');
    const match = /^(No|\d{1,3}(?:,\d{3})+|\d+) contributions? on .+\.$/i.exec(clean);
    if (!match) continue;
    if (counts.has(id)) throw new Error('Duplicate GitHub calendar tooltip');
    counts.set(id, /^no$/i.test(match[1]) ? 0 : Number(match[1].replaceAll(',', '')));
  }
  const days = [];
  for (const [tag] of html.matchAll(/<td\b[^>]*\bdata-date="[^"]*"[^>]*>/gi)) {
    const a = attributes(tag);
    if (!a.class?.split(/\s+/).includes('ContributionCalendar-day') ||
      a['data-date'] < window.from || a['data-date'] > window.to) continue;
    const level = /^[0-4]$/.test(a['data-level']) ? levels[Number(a['data-level'])] : null;
    days.push({ date: a['data-date'], contributionCount: counts.get(a.id), contributionLevel: level });
  }
  return normalizeDays(days, window);
}

function foldedLanguages(entries) {
  const sizeByLanguage = new Map();
  for (const [name, bytes] of entries) {
    if (typeof name !== 'string' || !name.trim() || /[\u0000-\u001f]/.test(name)) throw new Error('Invalid GitHub language');
    sizeByLanguage.set(name, number((sizeByLanguage.get(name) ?? 0) + number(bytes)));
  }
  const langs = [...sizeByLanguage].map(([name, bytes]) => ({ name, bytes }))
    .sort((a, b) => b.bytes - a.bytes || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  if (langs.length <= 7) return langs;
  return [...langs.slice(0, 6), { name: 'Other', bytes: langs.slice(6).reduce((sum, row) => sum + row.bytes, 0) }];
}

async function request(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { 'User-Agent': 'OpenNovaryn-profile', ...options.headers },
    signal: AbortSignal.timeout(30000),
    redirect: 'error',
  });
  if (!response.ok) throw new Error('GitHub HTTP ' + response.status);
  return response;
}

async function fromGraphql(login, window, token, now) {
  async function query(query, variables) {
    const r = await request('https://api.github.com/graphql', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables }),
    });
    const payload = await r.json();
    if (payload.errors?.length || !payload.data?.user) throw new Error('GitHub GraphQL did not expose requested data');
    return payload.data.user;
  }
  const { contributionsCollection: c } = await query(
    'query($login:String!,$from:DateTime!,$to:DateTime!){user(login:$login){contributionsCollection(from:$from,to:$to){restrictedContributionsCount totalCommitContributions totalPullRequestContributions totalIssueContributions contributionCalendar{totalContributions weeks{contributionDays{date contributionCount contributionLevel}}}}}}',
    { login, from: window.from + 'T00:00:00Z', to: now.toISOString() },
  );
  // If GitHub exposes restricted activity, use the public profile fallback
  // instead of mixing restricted counts into the activity breakdown.
  if (number(c.restrictedContributionsCount) !== 0) throw new Error('GitHub includes restricted activity');
  const cal = normalizeDays(c.contributionCalendar.weeks.flatMap(w => w.contributionDays), window);
  if (cal.total !== number(c.contributionCalendar.totalContributions)) throw new Error('GitHub calendar totals differ');

  let after = null, stars = 0, repos = 0;
  const cursors = new Set(), entries = [];
  do {
    const { repositories: page } = await query(
      'query($login:String!,$after:String){user(login:$login){repositories(first:50,after:$after,privacy:PUBLIC,isFork:false,ownerAffiliations:[OWNER]){pageInfo{hasNextPage endCursor}nodes{stargazerCount languages(first:100){pageInfo{hasNextPage} edges{size node{name}}}}}}}',
      { login, after },
    );
    if (!Array.isArray(page?.nodes) || (page.pageInfo?.hasNextPage && !page.nodes.length)) throw new Error('Invalid GitHub repository page');
    for (const repo of page.nodes) {
      if (repo.languages.pageInfo.hasNextPage) throw new Error('GitHub GraphQL language data requires pagination');
      repos += 1;
      stars += number(repo.stargazerCount);
      for (const edge of repo.languages.edges) entries.push([edge.node.name, edge.size]);
    }
    after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
    if (page.pageInfo.hasNextPage && (!after || cursors.has(after))) throw new Error('GitHub cursor did not advance');
    if (after) cursors.add(after);
  } while (after);

  return {
    ...cal, commits: number(c.totalCommitContributions), prs: number(c.totalPullRequestContributions),
    issues: number(c.totalIssueContributions), stars: number(stars), repos, languages: foldedLanguages(entries),
    calendarSource: 'graphql',
  };
}

async function fromPublicProfile(login, window) {
  const user = encodeURIComponent(login);
  const html = await (await request('https://github.com/users/' + user + '/contributions', {
    headers: { 'Accept-Language': 'en-US,en;q=0.9' },
  })).text();
  const cal = parsePublicCalendar(html, window);
  const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  const entries = [];
  let stars = 0, repos = 0;
  const seen = new Set();
  for (let page = 1; ; page++) {
    const raw = await request('https://api.github.com/users/' + user + '/repos?type=owner&sort=full_name&per_page=100&page=' + page, { headers });
    const rows = await raw.json();
    if (!Array.isArray(rows)) throw new Error('Invalid GitHub REST repository page');
    for (const repo of rows) {
      if (repo.private || repo.fork || repo.owner?.login?.toLowerCase() !== login.toLowerCase()) continue;
      if (seen.has(repo.id)) throw new Error('Duplicate GitHub REST repository');
      seen.add(repo.id);
      repos++;
      stars += number(repo.stargazers_count);
      const languages = await (await request('https://api.github.com/repos/' + user + '/' + encodeURIComponent(repo.name) + '/languages', { headers })).json();
      if (!languages || Array.isArray(languages) || typeof languages !== 'object') throw new Error('Invalid GitHub language response');
      entries.push(...Object.entries(languages));
    }
    if (!raw.headers.get('link')?.includes('rel="next"')) break;
    if (!rows.length) throw new Error('GitHub REST pagination did not advance');
  }
  return { ...cal, commits: null, prs: null, issues: null, stars: number(stars), repos, languages: foldedLanguages(entries), calendarSource: 'github-profile' };
}

export async function loadGithub(login, { token, now = new Date() } = {}) {
  if (!acceptableLogin.test(login)) throw new Error('Invalid GitHub username');
  const window = makeWindow(now);
  let snapshot;
  if (token) {
    try {
      snapshot = await fromGraphql(login, window, token, now);
    } catch {
      console.warn('GitHub GraphQL unavailable or unsuitable; trying first-party public profile and REST instead.');
    }
  }
  snapshot ??= await fromPublicProfile(login, window);
  return { ...snapshot, asOf: window.to, window };
}

async function main() {
  const { username } = JSON.parse(await fs.readFile(path.join(dir, 'config.json'), 'utf8'));
  const snapshot = await loadGithub(username, { token: process.env.GITHUB_TOKEN });
  // Persist only the allowlisted aggregate snapshot. No token, user ID,
  // commit messages, repository names or raw HTML enters the generated cache.
  const cache = path.join(dir, 'data');
  const tmp = path.join(cache, 'github.' + process.pid + '.tmp');
  await fs.mkdir(cache, { recursive: true });
  await fs.writeFile(tmp, JSON.stringify(snapshot, null, 2) + '\n', { flag: 'wx' });
  try {
    await fs.rename(tmp, path.join(cache, 'github.json'));
  } finally {
    await fs.rm(tmp, { force: true });
  }
  console.log('Fetched and verified GitHub data through ' + snapshot.calendarSource + '.');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    // Do not emit response data, variables or credentials into CI logs.
    console.error('GitHub snapshot could not be refreshed: ' + error.message);
    process.exitCode = 1;
  });
}
