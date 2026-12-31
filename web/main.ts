import { avatars } from "./avatars"
import { marked } from "marked"
import purify from "dompurify"
import { icon, type Icon } from "./icons"
import type { Change, Check, Reply, Target, Pull, RateLimit } from "../src/provider"

declare const quack: { postMessage(m: unknown): void; onMessage(fn: (m: Packet) => void): void }
type Packet = {
  revision: number
  part?: number
  reset?: boolean
  chunk?: string
  last?: boolean
  loading?: boolean
  error?: string
  canSignIn?: boolean
  rateLimit?: RateLimit
  idle?: boolean
  filesReady?: boolean
  done?: string
  visible?: boolean
  avatar?: string
  image?: string
  selection?: { repo: string; pull: boolean; number: number; branch?: string; base?: string; title?: string; from?: string }
  user?: string
  draft?: string
  key?: string
  item?: Target
  mark?: string
  discussion?: { problem?: string; more?: boolean; replies?: Reply[] }
  checks?: Check[]
  problem?: string
}
const main = document.querySelector("main")!
let state: Packet = { revision: 0 }
let visible = true,
  busy = false,
  tab = "Conversation",
  timer = 0
let notice = document.createElement("div")
let comments = document.createElement("section"),
  checks = document.createElement("section")
let checkButton = document.createElement("button")
let filesButton = document.createElement("button")
let draft = "",
  pendingDraft = ""
const drafts = new Map<string, string>()
const pieces = new Map<string, string>()
function send(action: string, fields: object = {}) {
  const packet = { action, revision: state.revision, ...fields }
  if (new TextEncoder().encode(JSON.stringify(packet)).length > 65536) {
    notice.textContent = "Text is too long for Quack’s 64 KiB message limit. Shorten it before saving."
    return false
  }
  quack.postMessage(packet)
  return true
}
function submit(change: Change) {
  if (busy) return
  save()
  busyDraft = change.kind === "comment" && !change.id
  busy = send("submit", { change })
  if (busy) {
    notice.textContent = "Waiting for confirmation…"
    main.inert = true
  }
}
function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = "", cls = "") {
  const node = document.createElement(tag)
  node.textContent = text
  node.className = cls
  return node
}
function button(title: string, fn: () => void, cls = "") {
  const b = el("button", title, cls)
  b.type = "button"
  b.onclick = fn
  return b
}
function link(title: string, url: string) {
  const a = el("a", title)
  a.href = url
  a.onclick = e => {
    e.preventDefault()
    send("link", { url })
  }
  return a
}
function markdown(text: string) {
  const box = el("div", "", "body")
  let html: string
  try {
    html = marked.parse(text, { async: false })
  } catch {
    return el("pre", text)
  }
  box.innerHTML = purify.sanitize(html, {
    ALLOWED_TAGS: [
      "a",
      "p",
      "pre",
      "code",
      "strong",
      "em",
      "del",
      "table",
      "thead",
      "tbody",
      "th",
      "tr",
      "td",
      "ul",
      "ol",
      "li",
      "blockquote",
      "br",
      "hr",
      "h1",
      "h2",
      "h3",
      "h4",
      "h5",
      "h6",
      "details",
      "summary",
      "kbd",
      "s",
      "b",
      "i",
      "sub",
      "sup",
    ],
    ALLOWED_ATTR: ["href", "title"],
    ALLOW_DATA_ATTR: false,
  })
  for (const a of box.querySelectorAll("a")) {
    const url = a.getAttribute("href") || ""
    if (!/^https:\/\//i.test(url)) a.removeAttribute("href")
    else a.replaceWith(link(a.textContent || url, url))
  }
  return box
}
function input(label: string, value = "") {
  const field = el("input")
  field.placeholder = label
  field.setAttribute("aria-label", label)
  field.value = value
  return field
}
function iconButton(name: Icon, label: string, fn: () => void) {
  const control = button("", fn, "icon-button")
  control.title = label
  control.setAttribute("aria-label", label)
  control.append(icon(name))
  return control
}

const pictures = avatars(name => send("avatar", { name }))

function avatar(name: string) {
  const node = el("span", Array.from(name)[0]?.toUpperCase() ?? "", "avatar")
  node.setAttribute("aria-hidden", "true")
  let hash = 0
  for (const c of name) hash = (hash * 31 + c.charCodeAt(0)) >>> 0
  node.style.backgroundColor = ["#8250df", "#0969da", "#bc4c00", "#0e766e", "#a83b71", "#5765b9"][hash % 6]
  if (!name) node.append(icon("person"))
  else pictures.add(name, node)
  return node
}

function timestamp(created: number) {
  const date = new Date(created)
  const minutes = Math.floor((Date.now() - created) / 60000)
  const ago = (n: number, unit: string) => n + " " + unit + (n === 1 ? "" : "s") + " ago"
  const text =
    minutes < 1
      ? "just now"
      : minutes < 60
        ? ago(minutes, "minute")
        : minutes < 1440
          ? ago(Math.floor(minutes / 60), "hour")
          : minutes < 10080
            ? ago(Math.floor(minutes / 1440), "day")
            : "on " + date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
  const time = el("time", text)
  time.title = date.toLocaleString()
  return time
}

function requestName() {
  return state.mark === "!" ? "merge request" : "pull request"
}

function compose(mode: "new" | "comment" | "edit", source?: Target | Reply) {
  const t = state.selection!
  const form = el("form", "", "compose")
  const title = input("Title", source && "title" in source ? source.title : t.title)
  const base = input("Target branch", t.base)
  const draftPR = el("input")
  draftPR.type = "checkbox"
  const body = el("textarea")
  body.placeholder = mode === "comment" ? "Leave a comment…" : "Add a description…"
  body.setAttribute("aria-label", mode === "comment" ? "Comment" : "Description")
  body.value = source?.body ?? ""
  if (!source && draft) {
    try {
      const fields = JSON.parse(draft)
      body.value = fields.body
      title.value = fields.title
      base.value = fields.base
      draftPR.checked = fields.draft
    } catch {}
  }
  if (mode === "new" && t.pull) {
    const branches = el("div", "", "line branches")
    branches.append(icon("git-branch"), "Base", base, icon("arrow-left"), el("code", t.from + ":" + t.branch, "branch"))
    form.append(branches)
  }
  if (mode !== "comment") {
    title.className = "title-input"
    form.append(title)
  }
  const editor = el("div", "", "editor")
  const tabs = el("div", "", "editor-tabs")
  const preview = el("div", "", "preview")
  const write = button("Write", () => select(false))
  const read = button("Preview", () => select(true))
  function select(show: boolean) {
    preview.hidden = !show
    body.hidden = show
    write.setAttribute("aria-pressed", String(!show))
    read.setAttribute("aria-pressed", String(show))
    if (show) preview.replaceChildren(markdown(body.value || "*Nothing to preview.*"))
  }
  select(false)
  const hint = icon("markdown")
  hint.title = "Markdown supported"
  tabs.append(write, read, hint)
  editor.append(tabs, body, preview)
  const controls = el("div", "", "line controls")
  if (mode === "new" && t.pull) {
    const label = el("label")
    label.append(draftPR, " Create as draft")
    controls.append(label)
  }
  if (source) controls.append(button("Cancel", () => form.remove()))
  else if (state.item && state.item.state !== "merged") {
    const open = state.item.state === "open"
    const toggle = button(open ? "Close" : "Reopen", () => submit({ kind: open ? "close" : "reopen" }))
    toggle.prepend(icon(open ? (t.pull ? "git-pull-request-closed" : "issue-closed") : "issue-reopened"))
    controls.append(toggle)
  }
  const action = el(
    "button",
    mode === "new" ? (t.pull ? "Create " + requestName() : "Create issue") : source ? "Save changes" : "Comment",
    "primary",
  )
  controls.append(action)
  form.append(editor, controls)
  form.onsubmit = e => {
    e.preventDefault()
    if (mode === "comment") submit({ kind: mode, body: body.value, id: source && "id" in source ? source.id : undefined })
    else submit({ kind: mode, body: body.value, title: title.value.trim(), base: base.value, draft: draftPR.checked })
  }
  if (!source)
    form.oninput = () => {
      draft = JSON.stringify({ body: body.value, title: title.value, base: base.value, draft: draftPR.checked })
      drafts.set(state.key!, draft)
      if (drafts.size > 12) drafts.delete(drafts.keys().next().value!)
      pendingDraft = draft
      clearTimeout(timer)
      timer = window.setTimeout(save, 150)
    }
  return form
}
function save() {
  if (pendingDraft && send("draft", { key: state.key, draft: pendingDraft })) pendingDraft = ""
}

const emoji: Record<string, string> = { "+1": "👍", "-1": "👎", laugh: "😄", hooray: "🎉", heart: "❤️", rocket: "🚀", eyes: "👀" }
function reactions(c: Reply | Target) {
  const row = el("div", "", "line reactions")
  const tray = el("div", "", "line picker")
  tray.hidden = true
  const toggle = iconButton("smiley", "Add reaction", () => {
    tray.hidden = !tray.hidden
    toggle.setAttribute("aria-expanded", String(!tray.hidden))
  })
  toggle.setAttribute("aria-expanded", "false")
  row.append(toggle)
  for (const [name, glyph] of Object.entries(emoji)) {
    const react = () => {
      if (!tray.hidden) toggle.click()
      submit({ kind: "react", id: "id" in c ? c.id : undefined, value: name })
    }
    const choice = button(glyph, react)
    choice.title = name
    tray.append(choice)
    const count = c.reactions?.[name]
    if (count) row.append(button(glyph + " " + count, react, "reaction"))
  }
  row.append(tray)
  return row
}

function entry(c: Reply | Target) {
  const root = "number" in c
  const box = el("article", "", "timeline-item")
  const card = el("div", "", "comment")
  const head = el("div", "", "comment-head")
  const info = el("div", "", "byline")
  info.append(el("strong", c.author), " commented ", timestamp(c.created))
  head.append(avatar(c.author), info)
  const role = root ? "" : c.role || (c.author === state.item?.author ? "Author" : "")
  if (role) head.append(el("span", role, "role"))
  card.append(head, markdown(c.body || "*No description.*"))
  if (root || c.id) {
    head.append(
      iconButton("pencil", "Edit", () => {
        card.querySelector("form")?.remove()
        const form = compose(root ? "edit" : "comment", c)
        card.append(form)
        form.querySelector("textarea")!.focus()
      }),
    )
    card.append(reactions(c))
  }
  box.append(card)
  return box
}

function labelChip(name: string, color?: string) {
  const chip = el("span", name, "label")
  if (color && /^[0-9a-f]{6}$/i.test(color)) chip.style.setProperty("--label", "#" + color)
  return chip
}

function manage(item: Target) {
  const panel = el("aside")
  const compact = button(
    "Details",
    () => {
      const expanded = panel.classList.toggle("expanded")
      compact.setAttribute("aria-expanded", String(expanded))
    },
    "details-toggle",
  )
  compact.append(icon("chevron-down"))
  compact.setAttribute("aria-expanded", "false")
  const summary = el("div", "", "line summary")
  for (const [i, name] of item.labels.entries()) summary.append(labelChip(name, item.labelColors?.[i]))
  summary.append(compact)
  panel.append(summary)
  const groups = el("div", "", "groups")
  panel.append(groups)
  for (const [kind, title, label, value] of [
    ["assignees", "Assignees", "Usernames, comma separated", item.assignees?.join(", ") ?? ""],
    ["labels", "Labels", "Labels, comma separated", item.labels.join(", ")],
    ["milestone", "Milestone", "Milestone number", String(item.milestoneId ?? "")],
  ] as const) {
    const group = el("section", "", "group")
    const field = input(label, value)
    const edit = el("div", "", "fields")
    const toggle = button(
      title,
      () => {
        edit.hidden = !edit.hidden
        toggle.setAttribute("aria-expanded", String(!edit.hidden))
        if (!edit.hidden) field.focus()
      },
      "group-title",
    )
    toggle.append(icon("gear"))
    toggle.title = "Edit " + title.toLowerCase()
    toggle.setAttribute("aria-expanded", "false")
    group.append(toggle)
    if (kind === "assignees") {
      for (const name of item.assignees ?? []) {
        const person = el("div", "", "line person")
        person.append(avatar(name), el("strong", name))
        group.append(person)
      }
    } else if (kind === "labels" && value) {
      const labels = el("div", "", "line labels")
      for (const [i, name] of item.labels.entries()) labels.append(labelChip(name, item.labelColors?.[i]))
      group.append(labels)
    } else if (kind === "milestone" && item.milestone) {
      const milestone = el("div", "", "line")
      milestone.append(icon("milestone"), item.milestone)
      group.append(milestone)
    }
    if (!value) group.append(el("span", kind === "assignees" ? "No one assigned" : kind === "milestone" ? "No milestone" : "None", "muted"))
    edit.append(
      field,
      button("Save", () => submit({ kind, value: field.value.trim() }), "primary"),
    )
    edit.hidden = true
    group.append(edit)
    groups.append(group)
  }
  return panel
}

function stateBadge(item: Target) {
  const pull = "branch" in item
  const status = pull && item.state === "open" && item.draft ? "draft" : item.state
  const symbol: Icon =
    status === "merged"
      ? "git-merge"
      : status === "draft"
        ? "git-pull-request-draft"
        : status === "open"
          ? pull
            ? "git-pull-request"
            : "issue-opened"
          : pull
            ? "git-pull-request-closed"
            : "issue-closed"
  const pill = el("span", status[0].toUpperCase() + status.slice(1), "state " + status)
  pill.prepend(icon(symbol))
  return pill
}

function mergeTools(item: Pull) {
  const row = el("div", "", "line merge-tools")
  if (item.state === "merged") {
    row.append(icon("git-merge"), el("strong", state.mark === "!" ? "Merge request merged" : "Pull request merged"))
    if (item.localBranch && item.branch !== item.base) row.append(button("Delete remote branch", () => submit({ kind: "deleteBranch" })))
  } else if (item.state === "open" && !item.draft) {
    const merge = button(state.mark === "!" ? "Merge" : "Merge pull request", () => submit({ kind: "merge" }), "primary")
    merge.prepend(icon("git-merge"))
    row.append(
      merge,
      button("Enable auto-merge", () => submit({ kind: "auto" })),
    )
  }
  return row
}

let retryTimer = 0
let updateRetry: (() => void) | undefined

function loadFailure(message: string, limit?: RateLimit, canSignIn?: boolean) {
  const box = el("section")
  const description = el("div", "", "muted")
  description.setAttribute("role", "alert")
  const symbol = icon(limit ? "clock" : "alert")
  symbol.classList.add("failure-icon")
  const title = el("h1", limit ? "API rate limit reached" : "Couldn’t load conversation")
  description.append(symbol, title)
  const retry = button("", () => send("refresh"))
  const label = el("span", "Retry")
  retry.append(icon("sync"), label)
  if (limit) {
    const meta = el("div", "", "line")
    meta.append(el("code", "HTTP " + limit.status), el("span", limit.server))
    const hint = el("div")
    description.append(meta, hint)
    const at = new Date(limit.retryAt)
    const time = [at.getHours(), at.getMinutes(), at.getSeconds()].map(n => String(n).padStart(2, "0")).join(":")
    updateRetry = function tick() {
      window.clearTimeout(retryTimer)
      if (!visible) return
      const now = new Date()
      const left = limit.retryAt - now.getTime()
      retry.disabled = left > 0
      if (left <= 0) {
        hint.textContent = "You can retry now."
        label.textContent = "Retry"
        return
      }
      const day = now.getDate() === at.getDate() ? "" : " tomorrow"
      const text = "Try again" + day + " at " + time + "."
      if (hint.textContent !== text) hint.textContent = text
      // Only tick when the displayed unit changes, down to seconds in the last minute.
      const unit = left > 60000 ? 60000 : 1000
      const count = Math.ceil(left / unit)
      label.textContent = "Retry in " + count + (unit === 60000 ? " min" : "s")
      retryTimer = window.setTimeout(tick, left - (count - 1) * unit)
    }
    updateRetry()
  } else {
    description.append(el("div", message))
  }
  const actions = el("div", "", "line")
  if (limit && canSignIn) actions.append(button("Sign in with GitHub", () => send("signIn"), "primary"))
  actions.append(retry)
  box.append(description, actions)
  main.classList.add("load-failure")
  main.replaceChildren(box)
}

function render() {
  const { item, selection: t, mark } = state
  if (!t) return
  const header = el("header")
  const repo = el("div", "", "repo")
  const segments = t.repo.split("/")
  const name = segments.pop()!
  if (segments.length > 1) segments.shift()
  repo.title = t.repo
  const path = el("span")
  if (segments.length) path.append(segments.join(" / "), el("span", " / ", "muted"))
  path.append(el("strong", name))
  repo.append(icon("repo"), path)
  header.append(repo)
  notice = el("div")
  notice.id = "notice"
  notice.setAttribute("role", "status")
  main.replaceChildren(notice, header)
  if (!item) {
    main.append(el("h1", t.pull ? "New " + requestName() : "New issue"), compose("new"))
    return
  }
  const actions = el("div", "", "line")
  const browser = link("", item.link)
  browser.title = "Open in browser"
  browser.setAttribute("aria-label", browser.title)
  browser.className = "button"
  browser.append(icon("link-external"), el("span", "Open in browser", "external-label"))
  actions.append(
    iconButton("sync", "Refresh", () => {
      save()
      send("refresh")
    }),
    browser,
  )
  header.append(actions)
  const title = el("h1", item.title + " ")
  title.append(el("span", (mark ?? "#") + item.number, "number"))
  const info = el("div", "", "line info")
  info.append(stateBadge(item))
  const who = el("div", "", "byline")
  who.append(el("strong", item.author), " opened this ", timestamp(item.created))
  info.append(who)
  if ("branch" in item) {
    const branches = el("div", "", "line refs")
    branches.append(el("code", item.base, "branch"), icon("arrow-left"), el("code", item.branch, "branch"))
    info.append(branches)
    const checkout = button("Check out", () => send("checkout"), "checkout")
    checkout.prepend(icon("git-branch"))
    actions.prepend(checkout)
  }
  main.append(title, info)
  const content = el("div", "", "content")
  const thread = el("div", "", "thread")
  const discussion = el("section", "", "discussion")
  const timeline = el("div", "", "timeline")
  comments = el("section", "Loading replies…", "replies")
  timeline.append(entry(item), comments)
  discussion.append(timeline)
  if ("branch" in item) discussion.append(mergeTools(item))
  const reply = el("div", "", "timeline-item reply")
  const form = compose("comment")
  form.prepend(el("h3", "Add a comment"))
  reply.append(avatar(state.user || ""), form)
  discussion.append(reply)
  checks = el("section", "Loading checks…", "checks")
  if (t.pull) {
    const nav = el("nav")
    const select = (name: string) => {
      tab = name
      discussion.hidden = tab !== "Conversation"
      checks.hidden = !discussion.hidden
      talk.setAttribute("aria-pressed", String(!discussion.hidden))
      checkButton.setAttribute("aria-pressed", String(!checks.hidden))
    }
    const talk = button("Conversation", () => select("Conversation"))
    talk.prepend(icon("comment-discussion"))
    checkButton = button("Checks", () => select("Checks"))
    checkButton.prepend(icon("check-circle"))
    filesButton = button("Files changed", () => {
      if (busy) return
      save()
      if (send("files")) {
        filesButton.disabled = true
        filesButton.replaceChildren(icon("sync"), "Loading files…")
      }
    })
    filesButton.prepend(icon("diff"))
    nav.append(talk, checkButton, filesButton)
    select(tab)
    main.append(nav)
  } else {
    checks.hidden = true
    content.classList.add("issue")
  }
  thread.append(discussion, checks)
  content.append(manage(item), thread)
  main.append(content)
}

const checkIcons = { passed: "check-circle-fill", failed: "x-circle-fill", running: "clock", skipped: "circle-slash" } as const
function updateChecks(list: Check[], problem?: string) {
  const failed = list.filter(c => c.state === "failed").length
  const running = list.filter(c => c.state === "running").length
  const passed = list.filter(c => c.state === "passed").length
  const status = failed ? "failed" : running ? "running" : passed ? "passed" : "skipped"
  const symbol = icon(checkIcons[status])
  symbol.classList.add(status)
  checkButton.replaceChildren(symbol, "Checks", el("span", String(list.length), "count"))
  const summary = el("div", "", "line checks-head")
  summary.append(
    el(
      "strong",
      problem || (!list.length ? "No checks" : failed ? failed + " failed" : running ? running + " running" : passed + " passed"),
    ),
    iconButton("sync", "Refresh checks", () => send("checks")),
  )
  checks.replaceChildren(summary)
  const order = ["failed", "running", "passed", "skipped"]
  for (const c of list.sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state))) {
    const row = el("div", "", "line check " + c.state)
    row.append(icon(checkIcons[c.state]), c.link ? link(c.name, c.link) : el("span", c.name), el("small", c.state))
    checks.append(row)
  }
}
quack.onMessage(m => {
  if (m.visible !== undefined) {
    visible = m.visible
    pictures.setVisible(visible)
    updateRetry?.()
    return
  }
  if (m.revision < state.revision) return
  if (m.filesReady || (m.error && filesButton.disabled)) {
    filesButton.disabled = false
    filesButton.replaceChildren(icon("diff"), "Files changed")
    if (m.filesReady) return
  }
  if (m.avatar !== undefined) {
    pictures.show(m.avatar, m.image ?? "")
    return
  }
  if (m.reset || m.loading) pictures.clear()
  if (m.chunk !== undefined) {
    const id = m.revision + "-" + m.part
    const buffer = (pieces.get(id) ?? "") + m.chunk
    if (!m.last) {
      pieces.set(id, buffer)
      return
    }
    pieces.delete(id)
    m = JSON.parse(buffer)
  }
  if (m.reset || m.loading || m.selection || (m.error && !state.selection)) {
    window.clearTimeout(retryTimer)
    updateRetry = undefined
    main.classList.remove("load-failure")
  }
  if (m.reset) {
    drafts.clear()
    pieces.clear()
    state = m
    pendingDraft = ""
    draft = ""
    busy = false
    main.inert = false
    main.replaceChildren("Select an issue or pull request in the sidebar.")
    return
  }
  if (m.loading) {
    pieces.clear()
    save()
    busy = false
    main.inert = false
    state = m
    notice = el("div", "Loading…", "muted")
    main.replaceChildren(notice)
  } else if (m.error || m.idle || m.done) {
    busy = false
    main.inert = false
    if (m.error && !state.selection) return loadFailure(m.error, m.rateLimit, m.canSignIn)
    notice.classList.toggle("error", !!m.error)
    notice.textContent = m.error ?? (m.done ? "Saved" : "")
    if (m.done === "new" || (m.done === "comment" && busyDraft)) {
      drafts.delete(state.key!)
      pendingDraft = ""
      draft = ""
    }
  } else if (m.selection) {
    if (m.key !== lastKey) {
      tab = "Conversation"
      window.scrollTo(0, 0)
    }
    lastKey = m.key
    state = m
    draft = drafts.get(m.key!) ?? m.draft ?? ""
    render()
  } else if (m.discussion) {
    const d = m.discussion
    comments.replaceChildren()
    const replies = d.replies ?? []
    let shown = 0
    const more = button("Show more replies", () => append())
    function append() {
      more.remove()
      const end = Math.min(shown + 30, replies.length)
      for (; shown < end; shown++) comments.append(entry(replies[shown]))
      if (shown < replies.length) comments.append(more)
      else if (d.more) comments.append(link("Read remaining replies in browser", state.item!.link))
    }
    append()
    if (d.problem) comments.append(markdown(d.problem))
  } else if (m.checks) {
    state.checks = m.checks
    updateChecks(m.checks, m.problem)
  }
})
let lastKey: string | undefined
let busyDraft = false
window.setInterval(() => {
  if (
    visible &&
    !busy &&
    state.selection?.pull &&
    state.item?.state === "open" &&
    (!state.checks?.length || state.checks.some(c => c.state === "running"))
  )
    send("checks")
}, 60000)
