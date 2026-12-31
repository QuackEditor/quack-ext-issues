import { registerConversation, show, clearConversation } from "./conversation"
import { thread } from "./thread"
import { accounts, commands, storage, QuackError, ui, views, type CommandContext, type ViewItem, type ViewProvider } from "quack"
import { login, Paused, reason } from "./api"
import { age, checksText, issuePage, pullPage } from "./pages"
import type { Filter, Issue, Page, Provider, Pull } from "./provider"
import { askRepository, chooseRepository, chooseService, repository, signIn, UnknownServer, type Repository } from "./repository"

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e))

const actions = [
  { id: "right", label: "Open in Right Sidebar" },
  { id: "read", label: "Read as Markdown" },
]
const defaults: Filter = { state: "open", query: "" }
const filterKey = (r: Repository, view: string) => view + ":" + r.remote.server + "/" + r.remote.path
async function filter(ctx: CommandContext, view: string, toggle = false) {
  const r = await askRepository(ctx)
  if (!r) return
  const key = filterKey(r, view)
  const before = (await storage.project.get<Filter>(key)) ?? defaults
  if (toggle) {
    await storage.project.set(key, { state: before.state === "closed" ? "open" : "closed", query: "" })
    await views.refresh(view)
    return
  }
  const states: Filter["state"][] = ["open", "closed"]
  if (view === "pulls") states.push("merged")
  states.push("all")
  const state = await ctx.pick(
    states.map(value => ({ value, label: value[0]!.toUpperCase() + value.slice(1) })),
    { title: "Show " + view },
  )
  if (!state) return
  const query = await ctx.prompt({ title: "Search " + state + " " + view + " (empty for all)", value: before.query })
  if (query === undefined) return
  await storage.project.set(key, { state, query: query.trim() })
  await views.refresh(view)
  await ctx.showView(view)
}

const row = (v: Issue, now: number): ViewItem => ({
  id: String(v.number),
  label: v.title,
  note: `${v.number} · ${v.state === "open" ? "" : v.state + " · "}${age(v.created, now)}`,
  icon: "dot",
  color: v.state === "open" ? "green" : "red",
  menu: [...actions, { id: "browser", label: "Open in Browser" }],
})
const pullRow = (v: Pull, now: number): ViewItem => ({
  ...row(v, now),
  icon: v.state === "merged" ? "merge" : "branch",
  color: v.state === "merged" ? "purple" : v.state === "closed" ? "red" : v.draft ? "dim" : "green",
  menu: [...actions, { id: "checkout", label: "Check Out" }, { id: "browser", label: "Open in Browser" }],
})

/** What to show instead of a list, if the user can do something about it. */
function remedy(e: unknown): ViewItem | undefined {
  if (e instanceof UnknownServer) return { id: "service", label: e.message, icon: "info", color: "blue" }
  if (e instanceof QuackError && e.code === "SignedOut") return { id: "signIn", label: e.message, icon: "info", color: "blue" }
  return undefined
}

const refresh = async (): Promise<void> => {
  await Promise.all([views.refresh("pulls"), views.refresh("issues")])
}

function list<T extends Issue>(
  view: string,
  load: (p: Provider, page: number, filter: Filter) => Promise<Page<T>>,
  render: (v: T, now: number) => ViewItem,
  open: (ctx: CommandContext, p: Provider, n: number) => Promise<void>,
): ViewProvider {
  let pages = 1
  let closed = false
  let last: { readonly of: string; readonly rows: readonly ViewItem[] } | undefined
  return {
    buttons: () => [
      {
        command: view === "pulls" ? "closedPulls" : "closedIssues",
        icon: closed ? "dot" : "check",
        tooltip: closed ? "Show open" : "Show closed",
      },
      { command: view === "pulls" ? "filterPulls" : "filterIssues", icon: "search", tooltip: "Search and filter by state" },
      {
        command: view === "pulls" ? "create" : "newIssue",
        icon: "plus",
        tooltip: view === "pulls" ? "Create pull request" : "Create issue",
      },
    ],
    async items({ signal }) {
      let of = ""
      try {
        const repo = await repository(signal)
        const active = (await storage.project.get<Filter>(filterKey(repo, view))) ?? defaults
        closed = active.state === "closed"
        of = filterKey(repo, view) + JSON.stringify([active, (await accounts.current(repo.service.account))?.name])
        if (last && last.of !== of) [last, pages] = [undefined, 1]
        const rows = new Map<string, ViewItem>() // one that moves to the next page meanwhile comes twice
        if (active.state !== "open" || active.query)
          rows.set("filter", {
            id: "filter",
            label: active.state + (active.query ? " · " + active.query : ""),
            icon: "search",
            note: "Change filter",
          })
        let more = true
        for (let page = 1; more && page <= pages; page++) {
          const got = await load(repo.provider, page, active)
          const now = Date.now()
          for (const v of got.list) rows.set(String(v.number), render(v, now))
          more = got.more
        }
        if (more && rows.size < 900) rows.set("more", { id: "more", label: "Load more", icon: "plus", color: "blue" })
        last = { of, rows: [...rows.values()] }
        return last.rows
      } catch (e) {
        const fix = remedy(e)
        if (fix) return [fix]
        if (e instanceof Paused && last?.of === of)
          return [{ id: "paused", label: e.message, icon: "clock", color: "yellow" }, ...last.rows]
        throw e
      }
    },
    async open(ctx, item) {
      switch (item) {
        case "filter":
          return filter(ctx, view)
        case "paused":
          return
        case "more":
          pages++
          return views.refresh(view)
        case "service":
        case "signIn": {
          let repo: Repository | undefined
          try {
            repo = await repository(ctx.signal)
          } catch (e) {
            if (!(e instanceof UnknownServer)) throw e
            if (await chooseService(ctx, e.server)) return refresh()
            return
          }
          if (await signIn(ctx, repo)) await refresh()
          return
        }
      }
      const repo = await repository(ctx.signal)
      if (!(await show(ctx, repo, { number: Number(item), pull: view === "pulls" }))) await open(ctx, repo.provider, Number(item))
    },
    async action(ctx, item, action) {
      const repo = await repository(ctx.signal)
      const n = Number(item)
      if (action === "read") return open(ctx, repo.provider, n)
      if (action === "right") {
        if (!(await show(ctx, repo, { number: n, pull: view === "pulls" }, "right"))) await open(ctx, repo.provider, n)
        return
      }
      if (action === "checkout") return checkout(ctx, repo, n)
      await ctx.openExternal((await (view === "pulls" ? repo.provider.pull(n) : repo.provider.issue(n))).link)
    },
  }
}

const checkout = (ctx: CommandContext, { remote, provider }: Repository, n: number) =>
  ctx.checkout({ remote: remote.name, ref: provider.pullRef(n), branch: `pr/${n}` })

async function openIssue(ctx: CommandContext, provider: Provider, n: number): Promise<void> {
  const issue = await provider.issue(n)
  await ctx.showPage(issuePage(issue, await thread(ctx, provider, issue), Date.now()))
}

async function openPull(ctx: CommandContext, provider: Provider, n: number): Promise<void> {
  const pull = await provider.pull(n)
  const checks = await provider.checks(pull).then(checksText, e => {
    if (ctx.signal.aborted) throw e
    return `Not available: ${message(e)}`
  })
  const discussion = await thread(ctx, provider, pull)
  const page = pullPage(pull, provider, checks)
  await ctx.showPage(issuePage(pull, discussion, Date.now(), page))
}

async function pickPull(ctx: CommandContext): Promise<void> {
  const repo = await askRepository(ctx)
  if (!repo) return
  const { list } = await repo.provider.pulls(1)
  if (list.length === 0) return ui.notify(`There are no open ${repo.provider.pullName}s`)
  const n = await ctx.pick(
    list.map(v => ({ label: `${repo.provider.pullMark}${v.number} ${v.title}`, note: v.author, value: v.number })),
    { title: "Check out" },
  )
  if (n !== undefined) await checkout(ctx, repo, n)
}

async function create(ctx: CommandContext, quick = false): Promise<void> {
  const repo = await askRepository(ctx)
  if (!repo) return
  const { status, service, provider, remote } = repo
  if (!status.branch) throw new Error("Switch to a branch first")
  const { pushed } = status
  if (!pushed?.upToDate) {
    const review = await ctx.pick(
      [{ label: "Review the push", value: true }, ...(pushed ? [{ label: "Continue with what is on the server", value: false }] : [])],
      { title: pushed ? `${status.branch} differs from ${pushed.remote}/${pushed.branch}` : `${status.branch} is not on a server yet` },
    )
    if (review === undefined) return
    if (review) return ctx.reviewPush()
  }
  const from = status.remotes.find(r => r.name === pushed?.remote)
  if (!pushed || !from) throw new Error(`${status.branch} is not on a server yet`)
  if (from.server !== remote.server)
    throw new Error(`${status.branch} is on ${from.server}, but the ${provider.pullName} would be on ${remote.server}`)

  // Reading may work without a login, but writing doesn't.
  const { repo: ready, user } = await login(service).then(
    user => ({ repo, user }),
    async e => {
      if (!(e instanceof QuackError) || e.code !== "SignedOut") throw e
      const user = await signIn(ctx, repo)
      return { repo: user && (await repository(ctx.signal)), user }
    },
  )
  if (!ready || !user) return

  const target = await ready.provider.defaultBranch()
  if (
    !quick &&
    (await show(ctx, ready, { number: 0, pull: true, base: target, title: status.subject, branch: pushed.branch, from: from.path }))
  )
    return
  const title = (await ctx.prompt({ title: `Title of the ${provider.pullName}`, value: status.subject }))?.trim()
  if (!title) return
  const base = (await ctx.prompt({ title: `Merge ${pushed.branch} into`, value: target }))?.trim()
  if (!base) return
  if (from.path === remote.path && base === pushed.branch) throw new Error("Choose another branch than the one with the changes")
  const body = await ctx.prompt({ title: "Description, or nothing" })
  if (body === undefined) return
  const draft = await ctx.pick(
    [
      { label: "Ready for review", value: false },
      { label: "Draft", value: true },
    ],
    { title: `${user.name} opens this as` },
  )
  if (draft === undefined) return

  const request = await ready.provider.createPull({ title, body, base, branch: pushed.branch, from: from.path, draft })
  const res = await ctx.send(request.url, {
    account: service.account,
    body: request.body,
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    summary: `Open a ${provider.pullName} on ${remote.path} from ${from.path === remote.path ? "" : `${from.path} `}${pushed.branch}, pushed to ${pushed.remote}`,
  })
  if (!res) return
  if (!res.ok) throw new Error(reason(res.status, await res.text()))
  const pull = provider.created(await res.json())
  await ui.notify(`Created ${provider.pullMark}${pull.number}`)
  await views.refresh("pulls")
  await ctx.showPage(pullPage(pull, provider, "They start soon. Open it again to see them."))
}

export function activate(): void {
  registerConversation()
  commands.register("closedIssues", { run: ctx => filter(ctx, "issues", true) })
  commands.register("closedPulls", { run: ctx => filter(ctx, "pulls", true) })
  commands.register("filterIssues", { run: ctx => filter(ctx, "issues") })
  commands.register("filterPulls", { run: ctx => filter(ctx, "pulls") })
  commands.register("quickCreate", { run: ctx => create(ctx, true) })
  commands.register("conversation", {
    async run(ctx) {
      await ctx.showWebView("conversation", { location: "existing" })
    },
  })
  commands.register("newIssue", {
    async run(ctx) {
      const repo = await askRepository(ctx)
      if (!repo || (await show(ctx, repo, { pull: false, number: 0 }))) return
      const title = await ctx.prompt({ title: "Issue title" })
      if (!title?.trim()) return
      const body = await ctx.prompt({ title: "Description" })
      if (body === undefined) return
      if (!(await accounts.current(repo.service.account)) && !(await signIn(ctx, repo))) return
      const ready = await repository(ctx.signal)
      const request = await ready.provider.change({ kind: "new", title, body })
      const response = await ctx.send(request.url, {
        account: ready.service.account,
        body: request.body,
        headers: { "Content-Type": "application/json" },
        summary: "Open issue on " + ready.remote.path,
      })
      if (!response) return
      if (!response.ok) throw Error(reason(response.status, await response.text()))
      await views.refresh("issues")
      await ctx.showPage(issuePage(ready.provider.createdIssue(await response.json()), { replies: [], more: false }, Date.now()))
    },
  })
  views.register(
    "pulls",
    list("pulls", (p, page, f) => p.pulls(page, f), pullRow, openPull),
  )
  views.register(
    "issues",
    list("issues", (p, page, f) => p.issues(page, f), row, openIssue),
  )
  commands.register("checkout", { run: pickPull })
  commands.register("create", { run: create })
  commands.register("choose", {
    async run(ctx) {
      if (await chooseRepository(ctx)) {
        await clearConversation()
        await refresh()
      }
    },
  })
  commands.register("signIn", {
    async run(ctx) {
      const repo = await askRepository(ctx)
      const user = repo && (await signIn(ctx, repo))
      if (!user) return
      await ui.notify(`Signed in to ${user.server} as ${user.name} in this project`)
      await refresh()
    },
  })
  commands.register("signOut", {
    async run(ctx) {
      const { service } = await repository(ctx.signal)
      await accounts.signOut(service.account)
      await clearConversation()
      await ui.notify(`Signed out of ${service.title} in this project`)
      await refresh()
    },
  })
}
