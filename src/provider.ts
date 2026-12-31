// What the screens need from a service. To add a service, write one file in
// providers/, then add it to `services` in repository.ts and to quack.json.

export interface Issue {
  readonly assignees?: readonly string[]
  readonly milestone?: string
  readonly milestoneId?: number
  readonly reactions?: Record<string, number>
  readonly number: number
  readonly title: string
  /** Markdown. */
  readonly body: string
  readonly author: string
  readonly state: "open" | "closed" | "merged"
  /** The page in the browser. */
  readonly link: string
  /** In milliseconds since 1970. */
  readonly created: number
  readonly labels: readonly string[]
  readonly labelColors?: readonly (string | undefined)[]
  /** How many replies the service counts. */
  readonly replies: number
}

export interface Reply {
  readonly id?: number
  readonly reactions?: Record<string, number>
  /** Markdown. */
  readonly body: string
  readonly author: string
  /** What the author is in the project, such as "member", or "". */
  readonly role: string
  readonly link: string
  readonly created: number
}

export interface Pull extends Issue {
  readonly node?: string
  readonly localBranch?: boolean
  readonly draft: boolean
  /** The branch to merge into, and the one with the changes. */
  readonly base: string
  readonly branch: string
  /** The last commit. */
  readonly commit: string
}

export interface Check {
  readonly name: string
  readonly state: "passed" | "failed" | "running" | "skipped"
  readonly link: string
}

export interface Page<T> {
  readonly list: readonly T[]
  readonly more: boolean
}

export interface RateLimit {
  readonly server: string
  readonly status: number
  /** Local retry deadline in milliseconds since 1970. */
  readonly retryAt: number
}

export interface NewPull {
  readonly title: string
  readonly body: string
  readonly base: string
  /** The pushed branch, and the path of the repository that has it. */
  readonly branch: string
  readonly from: string
  readonly draft: boolean
}

export interface WriteRequest {
  readonly method?: "POST" | "PATCH" | "PUT" | "DELETE"
  readonly url: string
  readonly body: string
}

export interface Provider {
  /** Public pictures from the loaded conversation, keyed by username. */
  readonly avatars: ReadonlyMap<string,string>
  viewerAvatar(name: string): Promise<string | undefined>
  branchMatches(pull: Pull): Promise<boolean>
  change(change: Change, item?: Target): Promise<WriteRequest>
  createdIssue(answer: unknown): Issue
  /** How the service calls a pull request. */
  readonly pullName: string
  /** In front of the number of a pull request. */
  readonly pullMark: string
  pulls(page: number, filter?: Filter): Promise<Page<Pull>>
  issues(page: number, filter?: Filter): Promise<Page<Issue>>
  pull(number: number): Promise<Pull>
  issue(number: number): Promise<Issue>
  /** The replies to an issue, oldest first. */
  replies(issue: Target, page: number): Promise<Page<Reply>>
  checks(pull: Pull): Promise<readonly Check[]>
  defaultBranch(): Promise<string>
  /** The ref with the commits of a pull request, also from a fork. */
  pullRef(number: number): string
  createPull(pull: NewPull): Promise<WriteRequest>
  created(answer: unknown): Pull
}

/** Reads JSON from the service, relative to the root of its API. */
export type Read = <T>(path: string) => Promise<{ readonly data: T; readonly more: boolean }>

export type Filter = { state: "open" | "closed" | "merged" | "all"; query: string }
export type Target = Issue | Pull
export type Change =
  | { kind: "new" | "edit"; base?: string; draft?: boolean; title: string; body: string }
  | { kind: "comment"; body: string; id?: number }
  | { kind: "close" | "reopen" | "merge" | "auto" | "deleteBranch" }
  | { kind: "labels" | "assignees" | "milestone" | "react"; value: string; id?: number }

export function write(url: string, fields: object, method: WriteRequest["method"] = "POST"): WriteRequest {
  return { url, body: JSON.stringify(fields), method }
}

export function asPull(item?: Target): Pull {
  if (!item || !("commit" in item) || !item.commit) throw Error("Refresh the pull request first")
  return item
}

export const split = (s: string) =>
  s
    .split(",")
    .map(x => x.trim())
    .filter(Boolean)
