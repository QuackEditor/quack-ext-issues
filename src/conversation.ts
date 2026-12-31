import { accounts, QuackError, storage, ui, views, webviews, type CommandContext, type WebView } from "quack"
import { AvatarStore } from "./avatars"
import { Paused, reason } from "./api"
import { asPull, type Change, type Target, type Check, type WriteRequest } from "./provider"
import { repository, signIn, type Repository } from "./repository"
import { review } from "./review"
import { thread } from "./thread"

type Selection = { repo: string; pull: boolean; number: number; branch?: string; from?: string; base?: string; title?: string }
type Session = {
  avatars?: AvatarStore
  selection: Selection
  item?: Target
  canSignIn?: boolean
  busy?: boolean
  loadingFiles?: boolean
  revision: number
  key?: string
  ids?: number[]
}
let current: Session | undefined
let live: WebView | undefined
let revision = 0
let nextPart = 0
const identity = (r: Repository) => r.remote.server + "/" + r.remote.path
const message = (e: unknown) => (e instanceof Error ? e.message : String(e))
const session = (selection: Selection): Session => ({ selection, revision: ++revision })

export async function clearConversation() {
  current = undefined
  await storage.project.remove("conversation")
  await ui.setStatusCounts({ failed: 0, running: 0 })
  if (live && !current) await Promise.all([live.setTitle(""), live.postMessage({ reset: true, revision: ++revision })])
}

async function post(view: WebView, s: Session, data: object) {
  if (current !== s) return
  const json = JSON.stringify({ ...data, revision: s.revision })
  // Escape-heavy text can cost six bytes per character on the wire.
  if (json.length < 39000) return view.postMessage(JSON.parse(json))
  const part = ++nextPart
  for (let i = 0; i < json.length && current === s;) {
    let end = Math.min(json.length, i + 35000)
    if (end < json.length && /[\uD800-\uDBFF]/.test(json[end - 1]!)) end--
    await view.postMessage({ part, chunk: json.slice(i, end), last: end === json.length, revision: s.revision })
    i = end
  }
}

export async function show(ctx: CommandContext, r: Repository, target: Omit<Selection, "repo">, location: "tab" | "right" = "tab") {
  if (current?.busy) throw Error("Finish the pending action first")
  const s = session({ ...target, repo: identity(r) })
  current = s
  try {
    await storage.project.set("conversation", s.selection)
    const previous = live
    const view = await ctx.showWebView("conversation", { location })
    if (previous === view && current === s) {
      await view.setTitle("")
      await load(ctx, view, s)
    }
    return true
  } catch (e) {
    if (e instanceof QuackError && e.code === "NotFound") {
      if (current === s) current = undefined
      return false
    }
    throw e
  }
}

async function resolve(ctx: CommandContext, s: Session) {
  const r = await repository(ctx.signal)
  if (identity(r) !== s.selection.repo) throw Error("Repository changed. Select the item again.")
  return r
}

async function load(ctx: CommandContext, view: WebView, s: Session) {
  try {
    await post(view, s, { loading: true })
    await ui.setStatusCounts({ failed: 0, running: 0 })
    const r = await resolve(ctx, s)
    const { number, pull } = s.selection
    const user = (await accounts.current(r.service.account))?.name ?? ""
    const key = JSON.stringify([s.selection.repo, pull, number, s.selection.branch, user])
    s.key = key
    const draft = await storage.project.get<string>("draft:" + key)
    const meta = { selection: s.selection, user, key, draft, mark: pull ? r.provider.pullMark : "#" }
    if (current !== s) return
    if (!number) {
      await view.setTitle(pull ? "New " + r.provider.pullName : "New issue")
      return await post(view, s, meta)
    }
    const item = pull ? await r.provider.pull(number) : await r.provider.issue(number)
    if (current !== s) return
    s.item = item
    s.avatars = new AvatarStore(r.service.account, r.provider.avatars, user)
    await Promise.all([view.setTitle(meta.mark + item.number + " " + item.title), post(view, s, { ...meta, item })])
    await Promise.all([
      pull ? checks(ctx, view, s, r) : undefined,
      (async () => {
        const discussion = await thread(ctx, r.provider, item)
        if ("replies" in discussion) s.ids = discussion.replies.flatMap(c => (c.id ? [c.id] : []))
        await post(view, s, { discussion })
      })(),
    ])
  } catch (e) {
    if (ctx.signal.aborted) throw e
    s.canSignIn = e instanceof Paused && e.canSignIn
    await post(view, s, { error: message(e), canSignIn: s.canSignIn, rateLimit: e instanceof Paused ? e.limit : undefined })
  }
}
async function checks(ctx: CommandContext, view: WebView, s: Session, r: Repository) {
  let list: readonly Check[] = []
  let problem = ""
  try {
    list = await r.provider.checks(asPull(s.item))
  } catch (e) {
    if (ctx.signal.aborted) throw e
    problem = message(e)
  }
  if (current !== s) return
  await ui.setStatusCounts({
    failed: list.filter(c => c.state === "failed").length,
    running: list.filter(c => c.state === "running").length,
  })
  await post(view, s, { checks: list, problem })
}

async function submit(ctx: CommandContext, view: WebView, s: Session, r: Repository, c: Change) {
  const { item, selection: t } = s
  if (!(await accounts.current(r.service.account))) {
    if (!(await signIn(ctx, r))) return
    r = await resolve(ctx, s)
  }
  if (!c || typeof c !== "object") throw Error("Invalid action")
  if (("title" in c && !c.title.trim()) || (c.kind === "comment" && !c.body.trim())) throw Error("Enter some text first")
  if ("id" in c && c.id !== undefined && !s.ids?.includes(c.id)) throw Error("Refresh the conversation first")
  if (c.kind === "milestone" && c.value && !/^[1-9]\d*$/.test(c.value)) throw Error("Use a milestone number")
  if ((c.kind === "new") !== !t.number || (!item && t.number)) throw Error("Refresh the conversation first")
  if (c.kind === "merge" || c.kind === "auto") {
    const pr = asPull(item)
    if (pr.draft || pr.state !== "open") throw Error("Only ready, open requests can be merged")
  }
  if (c.kind === "deleteBranch") {
    const pr = asPull(item)
    if (
      pr.state !== "merged" ||
      !pr.localBranch ||
      pr.branch === pr.base ||
      pr.branch === (await r.provider.defaultBranch()) ||
      !(await r.provider.branchMatches(pr))
    )
      throw Error("Branch is protected, missing or has changed")
  }
  let request: WriteRequest
  if (c.kind === "new" && t.pull) {
    const { pushed, remotes } = r.status
    const from = remotes.find(x => x.name === pushed?.remote)
    const { base = "", draft = false } = c
    if (!from || from.server !== r.remote.server || from.path !== t.from || !pushed || pushed.branch !== t.branch)
      throw Error("Branch changed. Start again.")
    if (!base.trim() || (from.path === r.remote.path && base.trim() === pushed.branch)) throw Error("Choose a different target branch")
    request = await r.provider.createPull({
      title: c.title,
      body: c.body,
      base: base.trim(),
      draft,
      branch: pushed.branch,
      from: from.path,
    })
  } else request = await r.provider.change(c, item)
  const descriptions = {
    new: t.pull ? "Create " + r.provider.pullName : "Create issue",
    edit: "Update title and description",
    comment: "id" in c && c.id ? "Edit comment" : "Post comment",
    close: "Close",
    reopen: "Reopen",
    merge: "Merge",
    auto: "Enable auto-merge",
    react: "React",
    labels: "Replace labels",
    assignees: "Replace assignees",
    milestone: "Set milestone",
  }
  const summary = c.kind === "deleteBranch" ? "Delete remote branch " + asPull(item).branch : descriptions[c.kind]
  const response = await ctx.send(request.url, {
    method: request.method,
    account: r.service.account,
    body: request.body,
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    summary: summary + " · " + t.repo + " " + (t.number ? (t.pull ? r.provider.pullMark : "#") + t.number : ""),
  })
  if (!response) return
  const text = await response.text()
  if (!response.ok) throw Error(reason(response.status, text))
  const result = text ? JSON.parse(text) : {}
  if (result?.errors?.length || (c.kind === "merge" && result?.merged === false)) throw Error(reason(response.status, text))
  if (c.kind === "new") {
    const created = t.pull ? r.provider.created(result) : r.provider.createdIssue(result)
    s.selection = { repo: t.repo, pull: t.pull, number: created.number }
    await storage.project.set("conversation", s.selection)
  }
  if (s.key && (c.kind === "new" || (c.kind === "comment" && !c.id))) await storage.project.remove("draft:" + s.key)
  await post(view, s, { done: c.kind })
  await views.refresh(t.pull ? "pulls" : "issues")
  if (current === s) await load(ctx, view, (current = session(s.selection)))
}

export function registerConversation() {
  webviews.register("conversation", {
    async onOpen(ctx, view) {
      live = view
      view.onDispose(() => {
        if (live === view) {
          live = undefined
          current = undefined
          void ui.setStatusCounts({ failed: 0, running: 0 })
        }
      })
      view.onVisibilityChange(visible => {
        void view.postMessage({ visible })
      })
      const saved = current?.selection ?? (await storage.project.get<Selection>("conversation"))
      if (saved) await load(ctx, view, (current = current ?? session(saved)))
    },
    async onMessage(ctx, view, data) {
      const m = data as { name?: string; action: string; revision: number; change: Change; url: string; key: string; draft: string }
      const s = current
      if (!s || !m || m.revision !== s.revision) return
      try {
        if (m.action === "avatar" && typeof m.name === "string") {
          const name = m.name
          const image =
            view.visible && s.avatars
              ? await s.avatars.get(name, ctx.signal, async () => (await resolve(ctx, s)).provider.viewerAvatar(name))
              : ""
          if (current === s) await view.postMessage({ revision: s.revision, avatar: name, image })
          return
        }
        if (m.action === "draft") {
          if (m.key === s.key && !s.busy) {
            if (m.draft) await storage.project.set("draft:" + m.key, m.draft)
            else await storage.project.remove("draft:" + m.key)
          }
          return
        }
        if (s.busy) return
        if (m.action === "refresh") return await load(ctx, view, (current = session(s.selection)))
        if (m.action === "link" && /^https:\/\//i.test(m.url)) return await ctx.openExternal(m.url)
        const r = await resolve(ctx, s)
        if (current !== s || s.busy) return
        if (m.action === "signIn" && s.canSignIn && r.service.account === "github") {
          s.busy = true
          try {
            if (!(await accounts.current("github")) && !(await signIn(ctx, r))) return
            if (current !== s) return
            await load(ctx, view, (current = session(s.selection)))
            await Promise.all([views.refresh("pulls"), views.refresh("issues")])
          } catch (e) {
            if (ctx.signal.aborted) throw e
            await ui.notify(message(e))
          } finally {
            s.busy = false
          }
          return
        }
        if (m.action === "checks" && view.visible) {
          const latest = await r.provider.pull(s.selection.number)
          if (current !== s || s.busy) return
          const previous = asPull(s.item)
          if (latest.commit !== previous.commit || latest.state !== previous.state || latest.draft !== previous.draft)
            return await load(ctx, view, (current = session(s.selection)))
          return await checks(ctx, view, s, r)
        }
        if (m.action === "files" && s.selection.pull && s.item) {
          if (s.loadingFiles) return
          s.loadingFiles = true
          try {
            const diff = await review(r, asPull(s.item), ctx.signal)
            if (current === s && !s.busy && view.visible) await ctx.showDiff(diff)
          } finally {
            s.loadingFiles = false
            await post(view, s, { filesReady: true })
          }
          return
        }
        if (m.action === "checkout" && s.selection.pull && s.item)
          return await ctx.checkout({ remote: r.remote.name, ref: r.provider.pullRef(s.item.number), branch: "pr/" + s.item.number })
        if (m.action === "submit") {
          s.busy = true
          try {
            await submit(ctx, view, s, r, m.change)
          } finally {
            s.busy = false
            await post(view, s, { idle: true })
          }
        }
      } catch (e) {
        if (ctx.signal.aborted) throw e
        await post(view, s, { error: message(e) })
      }
    },
  })
}
