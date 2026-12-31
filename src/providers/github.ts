import { asPull, split, write } from "../provider"
import type { Check, Issue, Provider, Pull, Read, Reply } from "../provider"

interface Profile {
  login: string
  avatar_url?: string | null
}
interface IssueData {
  number: number
  title: string
  body: string | null
  user: Profile | null
  state: string
  html_url: string
  created_at: string
  labels: ({ name?: string; color?: string } | string)[]
  pull_request?: { merged_at?: string }
  draft?: boolean
  comments?: number
  assignees?: Profile[]
  milestone?: { title: string; number: number }
  reactions?: Record<string, number>
  node_id?: string
}
interface CommentData {
  id?: number
  reactions?: Record<string, number>
  body: string | null
  user: Profile | null
  author_association: string
  html_url: string
  created_at: string
}
interface PullData extends IssueData {
  merged_at: string | null
  base: { ref: string }
  head: { ref: string; sha: string; repo?: { full_name: string } }
}
interface RunData {
  name: string
  status: string
  conclusion: string | null
  html_url: string | null
}
interface StatusData {
  context: string
  state: string
  target_url: string | null
}

const issue = (v: IssueData): Issue => ({
  number: v.number,
  title: v.title,
  body: v.body ?? "",
  author: v.user?.login ?? "ghost",
  state: v.state === "open" ? "open" : "closed",
  link: v.html_url,
  created: Date.parse(v.created_at),
  labels: v.labels.map(l => (typeof l === "string" ? l : (l.name ?? ""))),
  labelColors: v.labels.map(l => typeof l === "string" ? undefined : l.color),
  reactions: v.reactions,
  assignees: v.assignees?.map(u => u.login),
  milestone: v.milestone?.title,
  milestoneId: v.milestone?.number,
  replies: v.comments ?? 0,
})
const roles: Readonly<Record<string, string>> = { OWNER: "owner", MEMBER: "member", COLLABORATOR: "collaborator" }
const reply = (v: CommentData): Reply => ({
  id: v.id,
  reactions: v.reactions,
  body: v.body ?? "",
  author: v.user?.login ?? "ghost",
  role: roles[v.author_association] ?? "",
  link: v.html_url,
  created: Date.parse(v.created_at),
})
const pull = (v: PullData): Pull => ({
  ...issue(v),
  state: v.merged_at ? "merged" : v.state === "open" ? "open" : "closed",
  node: v.node_id,
  draft: v.draft ?? false,
  base: v.base.ref,
  branch: v.head.ref,
  commit: v.head.sha,
})
const result = (state: string | null): Check["state"] => {
  switch (state) {
    case "success":
      return "passed"
    case "neutral":
    case "skipped":
      return "skipped"
    case null:
    case "pending":
      return "running"
  }
  return "failed"
}

export function github(path: string, root: string, read: Read): Provider {
  const repo = `/repos/${path}`
  const detail = (v: PullData) => ({ ...pull(v), localBranch: v.head.repo?.full_name?.toLowerCase() === path.toLowerCase() })
  async function search(page: number, kind: string, state: string, query: string) {
    if (/(^|\s)(repo|org|user):/i.test(query)) throw Error("Choose the repository with Choose Repository")
    const q = [query, "repo:" + path, "is:" + kind, state === "all" ? "" : "is:" + state].filter(Boolean).join(" ")
    const { data, more } = await read<{ items: IssueData[] }>("/search/issues?q=" + encodeURIComponent(q) + "&per_page=50&page=" + page)
    return { list: data.items.filter(v => !!v.pull_request === (kind === "pr")), more }
  }
  const avatars = new Map<string, string>()
  function remember(person: Profile | null) {
    if (person?.avatar_url) avatars.set(person.login, person.avatar_url)
  }
  async function load<T extends IssueData>(url: string) {
    const { data } = await read<T>(url)
    remember(data.user)
    data.assignees?.forEach(remember)
    return data
  }
  return {
    avatars,
    async viewerAvatar(name) {
      const { data } = await read<Profile>("/user")
      if (data.login === name) return data.avatar_url ?? undefined
    },
    branchMatches: async pr =>
      (await read<{ object: { sha: string } }>(repo + "/git/ref/heads/" + pr.branch.split("/").map(encodeURIComponent).join("/"))).data
        .object.sha === pr.commit,
    createdIssue: answer => issue(answer as IssueData),
    async change(c, item) {
      const issues = root + repo + "/issues"
      if (c.kind === "new") return write(issues, { title: c.title, body: c.body })
      if (!item) throw Error("Select an issue or pull request")
      const url = issues + "/" + item.number
      switch (c.kind) {
        case "edit":
          return write(url, { title: c.title, body: c.body }, "PATCH")
        case "close":
        case "reopen":
          return write(url, { state: c.kind === "close" ? "closed" : "open" }, "PATCH")
        case "comment":
          return c.id ? write(issues + "/comments/" + c.id, { body: c.body }, "PATCH") : write(url + "/comments", { body: c.body })
        case "labels":
        case "assignees":
          return write(url, { [c.kind]: split(c.value) }, "PATCH")
        case "milestone":
          return write(url, { milestone: c.value ? Number(c.value) : null }, "PATCH")
        case "react":
          return write((c.id ? issues + "/comments/" + c.id : url) + "/reactions", { content: c.value })
        case "merge":
          return write(root + repo + "/pulls/" + item.number + "/merge", { sha: asPull(item).commit, merge_method: "merge" }, "PUT")
        case "auto": {
          const pr = asPull(item)
          if (!pr.node) throw Error("Missing pull request ID")
          return write(root.replace(/\/v3$/, "") + "/graphql", {
            query: "mutation($input:EnablePullRequestAutoMergeInput!){enablePullRequestAutoMerge(input:$input){pullRequest{number}}}",
            variables: { input: { pullRequestId: pr.node, expectedHeadOid: pr.commit, mergeMethod: "MERGE" } },
          })
        }
        case "deleteBranch":
          return write(root + repo + "/git/refs/heads/" + asPull(item).branch.split("/").map(encodeURIComponent).join("/"), {}, "DELETE")
      }
    },
    pullName: "pull request",
    pullMark: "#",
    async pulls(page, filter) {
      if (filter && (filter.query || filter.state === "merged")) {
        const { list, more } = await search(page, "pr", filter.state, filter.query)
        return {
          list: list.map(v => ({
            ...issue(v),
            state: filter.state === "merged" || v.pull_request?.merged_at ? ("merged" as const) : issue(v).state,
            draft: !!v.draft,
            branch: "",
            base: "",
            commit: "",
          })),
          more,
        }
      }
      const { data, more } = await read<PullData[]>(`${repo}/pulls?state=${filter?.state ?? "open"}&per_page=50&page=${page}`)
      return { list: data.map(pull), more }
    },
    async issues(page, filter) {
      if (filter?.query) {
        const { list, more } = await search(page, "issue", filter.state, filter.query)
        return { list: list.filter(v => !v.pull_request).map(issue), more }
      }
      const { data, more } = await read<IssueData[]>(`${repo}/issues?state=${filter?.state ?? "open"}&per_page=50&page=${page}`)
      return { list: data.filter(v => !v.pull_request).map(issue), more } // GitHub counts pull requests as issues
    },
    pull: async n => detail(await load<PullData>(`${repo}/pulls/${n}`)),
    issue: async n => issue(await load<IssueData>(`${repo}/issues/${n}`)),
    async replies({ number }, page) {
      const { data, more } = await read<CommentData[]>(`${repo}/issues/${number}/comments?per_page=100&page=${page}`)
      for (const row of data) remember(row.user)
      return { list: data.map(reply), more }
    },
    async checks({ commit }) {
      const [runs, status] = await Promise.all([
        read<{ check_runs: RunData[] }>(`${repo}/commits/${commit}/check-runs?per_page=100`),
        read<{ statuses: StatusData[] }>(`${repo}/commits/${commit}/status?per_page=100`),
      ])
      return [
        ...runs.data.check_runs.map((v): Check => ({
          name: v.name,
          state: v.status === "completed" ? result(v.conclusion ?? "") : "running",
          link: v.html_url ?? "",
        })),
        ...status.data.statuses.map((v): Check => ({ name: v.context, state: result(v.state), link: v.target_url ?? "" })),
      ]
    },
    defaultBranch: async () => (await read<{ default_branch: string }>(repo)).data.default_branch,
    pullRef: n => `refs/pull/${n}/head`,
    createPull: async v => ({
      url: `${root}${repo}/pulls`,
      body: JSON.stringify({
        title: v.title,
        body: v.body,
        base: v.base,
        head: v.from === path ? v.branch : `${v.from.split("/")[0]}:${v.branch}`,
        draft: v.draft,
      }),
    }),
    created: answer => pull(answer as PullData),
  }
}
