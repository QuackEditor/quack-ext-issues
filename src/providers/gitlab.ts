import { asPull, split, write } from "../provider"
import type { Check, Issue, Provider, Pull, Read } from "../provider"

interface Profile {
  username: string
  avatar_url?: string | null
}
interface IssueData {
  iid: number
  title: string
  description: string | null
  author: Profile | null
  state: string
  web_url: string
  created_at: string
  labels: string[]
  user_notes_count?: number
  assignees?: Profile[]
  milestone?: { title: string; id: number }
  upvotes?: number
  downvotes?: number
}
interface NoteData {
  id: number
  body: string
  author: Profile | null
  created_at: string
  system: boolean
  internal?: boolean
}
interface PullData extends IssueData {
  source_project_id?: number
  target_project_id?: number
  draft?: boolean
  source_branch: string
  target_branch: string
  sha: string | null
}
interface PipelineData {
  id: number
  project_id: number
}
interface JobData {
  name: string
  status: string
  web_url: string
  allow_failure?: boolean
}

const issue = (v: IssueData): Issue => ({
  number: v.iid,
  title: v.title,
  body: v.description ?? "",
  author: v.author?.username ?? "ghost",
  state: v.state === "opened" ? "open" : v.state === "merged" ? "merged" : "closed",
  link: v.web_url,
  created: Date.parse(v.created_at),
  labels: v.labels,
  assignees: v.assignees?.map(u => u.username),
  milestone: v.milestone?.title,
  milestoneId: v.milestone?.id,
  reactions: { "+1": v.upvotes ?? 0, "-1": v.downvotes ?? 0 },
  replies: v.user_notes_count ?? 0,
})
const pull = (v: PullData): Pull => ({
  ...issue(v),
  localBranch: !!v.source_project_id && v.source_project_id === v.target_project_id,
  draft: v.draft ?? false,
  base: v.target_branch,
  branch: v.source_branch,
  commit: v.sha ?? "",
})
const result = (v: JobData): Check["state"] => {
  switch (v.status) {
    case "success":
      return "passed"
    case "failed":
      return v.allow_failure ? "skipped" : "failed"
    case "canceled":
      return "failed"
    case "skipped":
    case "manual":
      return "skipped"
  }
  return "running"
}

export function gitlab(path: string, root: string, read: Read): Provider {
  const project = `/projects/${encodeURIComponent(path)}`
  const avatars = new Map<string, string>()
  function remember(person: Profile | null) {
    if (person?.avatar_url) avatars.set(person.username, person.avatar_url)
  }
  async function load<T extends IssueData>(url: string) {
    const { data } = await read<T>(url)
    remember(data.author)
    data.assignees?.forEach(remember)
    return data
  }
  return {
    avatars,
    async viewerAvatar(name) {
      const { data } = await read<Profile>("/user")
      if (data.username === name) return data.avatar_url ?? undefined
    },
    branchMatches: async pr =>
      (await read<{ commit: { id: string } }>(project + "/repository/branches/" + encodeURIComponent(pr.branch))).data.commit.id ===
      pr.commit,
    createdIssue: answer => issue(answer as IssueData),
    async change(c, item) {
      const base = root + project
      if (c.kind === "new") return write(base + "/issues", { title: c.title, description: c.body })
      if (!item) throw Error("Select an issue or merge request")
      const url = base + ("commit" in item ? "/merge_requests/" : "/issues/") + item.number
      switch (c.kind) {
        case "edit":
          return write(url, { title: c.title, description: c.body }, "PUT")
        case "close":
        case "reopen":
          return write(url, { state_event: c.kind }, "PUT")
        case "comment":
          return write(url + "/notes" + (c.id ? "/" + c.id : ""), { body: c.body }, c.id ? "PUT" : "POST")
        case "labels":
          return write(url, { labels: split(c.value).join(",") }, "PUT")
        case "assignees": {
          const ids = []
          for (const name of split(c.value)) {
            const users = await read<{ username: string; id: number }[]>("/users?username=" + encodeURIComponent(name))
            const user = users.data.find(u => u.username.toLowerCase() === name.toLowerCase())
            if (!user) throw Error("Unknown user " + name)
            ids.push(user.id)
          }
          return write(url, { assignee_ids: ids.length ? ids : [0] }, "PUT")
        }
        case "milestone":
          return write(url, { milestone_id: Number(c.value) }, "PUT")
        case "react":
          return write(url + (c.id ? "/notes/" + c.id : "") + "/award_emoji", {
            name:
              ({ "+1": "thumbsup", "-1": "thumbsdown", hooray: "tada", laugh: "laughing" } as Record<string, string>)[c.value] ?? c.value,
          })
        case "merge":
        case "auto":
          return write(url + "/merge", { sha: asPull(item).commit, auto_merge: c.kind === "auto", squash: false }, "PUT")
        case "deleteBranch":
          return write(base + "/repository/branches/" + encodeURIComponent(asPull(item).branch), {}, "DELETE")
      }
    },
    pullName: "merge request",
    pullMark: "!",
    async pulls(page, filter) {
      const { data, more } = await read<PullData[]>(
        `${project}/merge_requests?state=${!filter || filter.state === "open" ? "opened" : filter.state}${filter?.query ? "&search=" + encodeURIComponent(filter.query) : ""}&per_page=50&page=${page}`,
      )
      return { list: data.map(pull), more }
    },
    async issues(page, filter) {
      const { data, more } = await read<IssueData[]>(
        `${project}/issues?state=${!filter || filter.state === "open" ? "opened" : filter.state}${filter?.query ? "&search=" + encodeURIComponent(filter.query) : ""}&per_page=50&page=${page}`,
      )
      return { list: data.map(issue), more }
    },
    pull: async n => pull(await load<PullData>(`${project}/merge_requests/${n}`)),
    issue: async n => issue(await load<IssueData>(`${project}/issues/${n}`)),
    async replies(item, page) {
      const { number, link } = item
      const { data, more } = await read<NoteData[]>(
        `${project}/${"commit" in item ? "merge_requests" : "issues"}/${number}/notes?sort=asc&order_by=created_at&per_page=100&page=${page}`,
      )
      for (const row of data) if (!row.system) remember(row.author)
      const list = data
        .filter(v => !v.system)
        .map(v => ({
          // the others say what changed, such as a label
          id: v.id,
          body: v.body,
          author: v.author?.username ?? "ghost",
          role: v.internal ? "internal" : "",
          link: `${link}#note_${v.id}`,
          created: Date.parse(v.created_at),
        }))
      return { list, more }
    },
    async checks({ number }) {
      const pipeline = (await read<PipelineData[]>(`${project}/merge_requests/${number}/pipelines?per_page=1`)).data[0]
      if (!pipeline) return []
      // The pipeline of a fork belongs to the fork.
      const jobs = await read<JobData[]>(`/projects/${pipeline.project_id}/pipelines/${pipeline.id}/jobs?per_page=100`)
      return jobs.data.map((v): Check => ({ name: v.name, state: result(v), link: v.web_url }))
    },
    defaultBranch: async () => (await read<{ default_branch: string }>(project)).data.default_branch,
    pullRef: n => `refs/merge-requests/${n}/head`,
    async createPull(v) {
      const fields: Record<string, unknown> = {
        title: v.draft ? `Draft: ${v.title}` : v.title,
        description: v.body,
        target_branch: v.base,
        source_branch: v.branch,
      }
      // The project with the branch sends the request.
      if (v.from !== path) fields["target_project_id"] = (await read<{ id: number }>(project)).data.id
      return { url: `${root}/projects/${encodeURIComponent(v.from)}/merge_requests`, body: JSON.stringify(fields) }
    },
    created: answer => pull(answer as PullData),
  }
}
