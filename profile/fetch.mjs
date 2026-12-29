import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';

const token = process.env.GITHUB_TOKEN;
if (!token?.trim()) {
  console.log('GITHUB_TOKEN is missing. Keeping any existing profile/data/github.json.');
  process.exit(0);
}

const { username } = JSON.parse(await readFile(new URL('config.json', import.meta.url)));
const dataDir = new URL('data/', import.meta.url);
const oneDay = 86_400_000;
const end = Date.now();
const start = Date.parse(new Date(end - 364 * oneDay).toISOString().slice(0, 10));
const iso = (ms) => new Date(ms).toISOString();

async function graphql(query, variables) {
  const response = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token.trim()}`,
      'content-type': 'application/json',
      'user-agent': 'profile-cards'
    },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(60_000)
  });
  if (!response.ok) throw new Error(`GitHub GraphQL returned HTTP ${response.status}.`);
  const result = await response.json();
  if (result.errors?.length) throw new Error(result.errors.map(({message}) => message).join('\n'));
  return result.data;
}

const { user, issues, prs } = await graphql(`
  query Profile($login: String!, $from: DateTime!, $to: DateTime!, $issues: String!, $prs: String!) {
    user(login: $login) {
      login
      followers { totalCount }
      contributionsCollection(from: $from, to: $to) {
        contributionCalendar {
          totalContributions
          weeks { contributionDays { date weekday contributionCount contributionLevel } }
        }
      }
    }
    issues: search(type: ISSUE, query: $issues, first: 1) { issueCount }
    prs: search(type: ISSUE, query: $prs, first: 1) { issueCount }
  }`, {
    login: username, from: iso(start), to: iso(end),
    issues: `is:issue is:public author:${username} created:${iso(start)}..${iso(end)}`,
    prs: `is:pr is:public author:${username} created:${iso(start)}..${iso(end)}`
  });
if (!user) throw new Error(`GitHub user ${username} was not found.`);

const repositories = [];
const languages = new Map();
let after = null;
do {
  const page = await graphql(`
    query PublicRepos($login: String!, $after: String) {
      user(login: $login) {
        repositories(first: 50, after: $after, privacy: PUBLIC, ownerAffiliations: [OWNER]) {
          nodes {
            nameWithOwner url stargazerCount isFork
            languages(first: 50, orderBy: { field: SIZE, direction: DESC }) {
              edges { size node { name color } }
              pageInfo { hasNextPage endCursor }
            }
          }
          pageInfo { hasNextPage endCursor }
        }
      }
    }`, { login: username, after });
  const { nodes, pageInfo } = page.user.repositories;
  for (const { nameWithOwner, url, stargazerCount, isFork, languages: firstPage } of nodes) {
    repositories.push({ name: nameWithOwner, url, stars: stargazerCount, isFork });
    if (isFork) continue;
    let connection = firstPage;
    for (;;) {
      for (const { size, node: { name, color } } of connection.edges) {
        if (!languages.has(name)) languages.set(name, { name, color, bytes: 0 });
        languages.get(name).bytes += size;
      }
      if (!connection.pageInfo.hasNextPage) break;
      const [owner, name] = nameWithOwner.split('/');
      const result = await graphql(`
        query RepoLanguages($owner: String!, $name: String!, $after: String!) {
          repository(owner: $owner, name: $name) {
            languages(first: 50, after: $after, orderBy: { field: SIZE, direction: DESC }) {
              edges { size node { name color } }
              pageInfo { hasNextPage endCursor }
            }
          }
        }`, { owner, name, after: connection.pageInfo.endCursor });
      connection = result.repository.languages;
    }
  }
  after = pageInfo.hasNextPage ? pageInfo.endCursor : null;
} while (after);

// A commit contribution node is a repository/day with a commit count.
// Use short windows to read every day, and omit private or internal repositories.
async function publicCommits(from, to) {
  const { user: contributor } = await graphql(`
    query CommitCounts($login: String!, $from: DateTime!, $to: DateTime!) {
      user(login: $login) {
        contributionsCollection(from: $from, to: $to) {
          commitContributionsByRepository(maxRepositories: 100) {
            repository { visibility }
            contributions(first: 32) { nodes { commitCount } pageInfo { hasNextPage } }
          }
        }
      }
    }`, { login: username, from: iso(from), to: iso(to) });

  const groups = contributor.contributionsCollection.commitContributionsByRepository;
  if (groups.length === 100 && to - from >= oneDay) {
    const midpoint = from + Math.floor((to - from + 1) / (2 * oneDay)) * oneDay;
    return (await publicCommits(from, midpoint - 1)) + (await publicCommits(midpoint, to));
  }
  if (groups.length === 100 || groups.some(({ contributions }) => contributions.pageInfo.hasNextPage)) {
    throw new Error('GitHub capped the commit results. Keeping the previous data instead of publishing a partial count.');
  }
  return groups
    .filter(({ repository }) => repository.visibility === 'PUBLIC')
    .reduce((total, { contributions }) => total + contributions.nodes.reduce((sum, day) => sum + day.commitCount, 0), 0);
}

let commits = 0;
for (let from = start; from <= end; from += 31 * oneDay) {
  commits += await publicCommits(from, Math.min(from + 31 * oneDay - 1, end));
}

const data = {
  username: user.login,
  period: { from: iso(start).slice(0, 10), to: iso(end).slice(0, 10) },
  stats: {
    commits, prs: prs.issueCount, issues: issues.issueCount,
    stars: repositories.reduce((sum, repo) => sum + repo.stars, 0),
    repos: repositories.length, followers: user.followers.totalCount
  },
  repositories: repositories.sort((a, b) => a.name.localeCompare(b.name)),
  languages: [...languages.values()].sort((a, b) => b.bytes - a.bytes || a.name.localeCompare(b.name)),
  calendar: user.contributionsCollection.contributionCalendar
};

await mkdir(dataDir, { recursive: true });
const pending = new URL(`github-${process.pid}.tmp`, dataDir);
await writeFile(pending, JSON.stringify(data, null, 2) + '\n');
await rename(pending, new URL('github.json', dataDir));
console.log(`Saved GitHub data for ${user.login} through ${data.period.to}.`);
