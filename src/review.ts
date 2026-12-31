import type { DiffFile, ExtensionDiff } from "quack"
import { reader } from "./api"
import type { Pull, Read } from "./provider"
import type { Repository } from "./repository"

type Annotation = NonNullable<DiffFile["annotations"]>[number]
type File = DiffFile & { annotations: Annotation[] }
type GitHubFile = { filename: string; previous_filename?: string; status: string; patch?: string }
type GitHubComment = {
  id: number
  in_reply_to_id?: number
  path: string
  side?: string
  line?: number | null
  original_line?: number
  position?: number | null
  subject_type?: string
  user?: { login: string }
  body: string
}
type GitLabFile = {
  new_path: string
  old_path: string
  new_file: boolean
  deleted_file: boolean
  renamed_file: boolean
  diff: string
  collapsed?: boolean
  too_large?: boolean
}
type Discussion = {
  notes: {
    author?: { username: string }
    body: string
    system?: boolean
    resolved?: boolean
    position?: { old_path: string; new_path: string; old_line?: number; new_line?: number; head_sha?: string }
  }[]
}

async function collect<T>(read: Read, url: string, process: (row: T) => void) {
  for (let page = 1; page <= 10; page++) {
    const { data, more } = await read<T[]>(url + "?per_page=50&page=" + page)
    for (const row of data) process(row)
    if (!more) return true
  }
  return false
}

function githubFile(f: GitHubFile): File {
  const status = f.status === "added" || f.status === "removed" || f.status === "renamed" || f.status === "copied" ? f.status : "modified"
  return { path: f.filename, previousPath: f.previous_filename, status, patch: f.patch, annotations: [] }
}

function gitlabFile(f: GitLabFile): File {
  return {
    path: f.new_path || f.old_path,
    previousPath: f.renamed_file ? f.old_path : undefined,
    status: f.new_file ? "added" : f.deleted_file ? "removed" : f.renamed_file ? "renamed" : "modified",
    patch: f.diff,
    info: f.too_large || f.collapsed ? "Patch omitted by GitLab" : undefined,
    annotations: [],
  }
}

type Add = (path: string, note: Annotation) => void

async function githubNotes(read: Read, url: string, add: Add) {
  // Keep only the anchor and text, never the repeated diff_hunk or full profiles.
  const threads = new Map<number, { root?: GitHubComment; replies: Annotation[] }>()
  const complete = await collect<GitHubComment>(read, url + "/comments", c => {
    const id = c.in_reply_to_id ?? c.id
    if (!threads.has(id)) threads.set(id, { replies: [] })
    const thread = threads.get(id)!
    if (c.in_reply_to_id) thread.replies.push({ author: c.user?.login, body: "↳ " + c.body })
    else {
      const { id, path, side, line, original_line, position, subject_type, user, body } = c
      thread.root = { id, path, side, line, original_line, position, subject_type, user, body }
    }
  })
  let missing = false
  for (const { root, replies } of threads.values()) {
    if (!root) {
      missing = true
      continue
    }
    const outdated = root.subject_type !== "file" && (root.position === null || root.line === null)
    const line = outdated || root.subject_type === "file" ? undefined : root.line
    const prefix = outdated ? "Outdated" + (root.original_line ? " L" + root.original_line : "") + " · " : ""
    for (const note of [{ author: root.user?.login, body: root.body }, ...replies]) {
      add(root.path, {
        author: note.author,
        body: prefix + note.body,
        side: root.side === "LEFT" ? "old" : "new",
        line: line ? line - 1 : undefined,
      })
    }
  }
  return complete && !missing
}

async function gitlabNotes(read: Read, url: string, commit: string, add: Add) {
  return collect<Discussion>(read, url + "/discussions", thread => {
    const root = thread.notes[0]
    const p = root?.position
    if (!p) return
    const outdated = p.head_sha && p.head_sha !== commit
    const line = outdated ? undefined : (p.new_line ?? p.old_line)
    const prefix = outdated ? "Outdated · " : root.resolved ? "Resolved · " : ""
    for (const note of thread.notes) {
      if (!note.system)
        add(p.new_path || p.old_path, {
          author: note.author?.username,
          body: prefix + (note !== root ? "↳ " : "") + note.body,
          side: p.new_line ? "new" : "old",
          line: line ? line - 1 : undefined,
        })
    }
  })
}

// Upper bound for the host's UTF-8 JSON, including Go's escaping of HTML characters.
function size(value: unknown) {
  return JSON.stringify(value)
    .replace(/[<>&\u2028\u2029]/g, "......")
    .replace(/[^\x00-\x7f]/g, "...").length
}

// Keep the request under the native bridge limit, reserving room for annotations.
export async function review(repo: Repository, pull: Pull, signal: AbortSignal): Promise<ExtensionDiff> {
  const read = reader(repo.service, signal)
  const lab = repo.provider.pullMark === "!"
  const path = repo.remote.path
  const url = (lab ? "/projects/" + encodeURIComponent(path) + "/merge_requests/" : "/repos/" + path + "/pulls/") + pull.number
  const files: File[] = []
  const paths = new Map<string, File>()
  let remaining = 760000
  const keep = (file: File) => {
    if (files.length >= 500) throw Error("More than 500 files changed. Open the request in your browser.")
    if (file.patch && (file.patch.length > remaining || size(file.patch) > remaining))
      file = { ...file, patch: undefined, info: "Patch exceeds the preview limit" }
    remaining -= size(file)
    files.push(file)
    paths.set(file.path, file)
    if (file.previousPath && !paths.has(file.previousPath)) paths.set(file.previousPath, file)
  }
  const complete = lab
    ? await collect<GitLabFile>(read, url + "/diffs", f => keep(gitlabFile(f)))
    : await collect<GitHubFile>(read, url + "/files", f => keep(githubFile(f)))
  if (!complete) throw Error("More than 500 files changed. Open the request in your browser.")
  // Files are paginated against the current head. Never attach a newer
  // revision to a conversation the user has not refreshed yet.
  if ((await repo.provider.pull(pull.number)).commit !== pull.commit)
    throw Error("The request changed. Refresh the conversation before reviewing files.")
  let notes = 150000
  let partial = false
  const add: Add = (path, note) => {
    const file = paths.get(path)
    if (!file || notes <= 0 || (notes -= size(note)) < 0) {
      partial = true
      return
    }
    file.annotations.push(note)
  }
  let warning = ""
  try {
    const all = lab ? await gitlabNotes(read, url, pull.commit, add) : await githubNotes(read, url, add)
    if (!all || partial) warning = "Some review comments are unavailable"
  } catch {
    signal.throwIfAborted()
    warning = "Review comments unavailable"
  }
  if (warning && files[0]) files[0] = { ...files[0], info: [warning, files[0].info].filter(Boolean).join(" · ") }
  const mark = repo.provider.pullMark + pull.number
  return { id: repo.remote.server + "/" + path + "/pulls/" + pull.number, title: mark, files }
}
