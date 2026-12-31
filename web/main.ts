import { marked } from "marked"
import purify from "dompurify"
import type { Change, Check, Reply, Target } from "../src/provider"

declare const quack: { postMessage(m: unknown): void; onMessage(fn: (m: Packet) => void): void }
type Packet = {
  revision: number
  part?: number
  reset?: boolean
  chunk?: string
  last?: boolean
  loading?: boolean
  error?: string
  idle?: boolean
  done?: string
  visible?: boolean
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
function compose(mode: "new" | "comment" | "edit", source?: Target | Reply) {
  const t = state.selection!
  const form = el("form")
  const title = input("Title", source && "title" in source ? source.title : t.title)
  const base = input("Target branch", t.base)
  const draftPR = el("input")
  draftPR.type = "checkbox"
  const body = el("textarea")
  body.placeholder = mode === "comment" ? "Leave a comment…" : "Description (Markdown)"
  body.value = source?.body ?? ""
  const saveable = !source
  if (saveable && draft) {
    try {
      const fields = JSON.parse(draft)
      body.value = fields.body
      title.value = fields.title
      base.value = fields.base
      draftPR.checked = fields.draft
    } catch {}
  }
  if (mode !== "comment") form.append(title)
  if (mode === "new" && t.pull) {
    const label = el("label")
    label.append(draftPR, " Draft")
    form.append(el("small", t.from + " · " + t.branch + " →"), base, label)
  }
  const preview = el("div")
  preview.hidden = true
  form.append(body, preview)
  const controls = el("div", "", "line")
  controls.append(
    button("Preview", () => {
      preview.hidden = !preview.hidden
      body.hidden = !preview.hidden
      preview.replaceChildren(markdown(body.value || "*Nothing to preview.*"))
      controls.firstElementChild!.textContent = preview.hidden ? "Preview" : "Write"
    }),
  )
  if (source) controls.append(button("Cancel", () => form.remove()))
  const action = el(
    "button",
    mode === "new" ? (t.pull ? "Create request" : "Create issue") : source ? "Save changes" : "Comment",
    "primary",
  )
  controls.append(action)
  form.append(controls)
  form.onsubmit = e => {
    e.preventDefault()
    if (mode === "comment") submit({ kind: mode, body: body.value, id: source && "id" in source ? source.id : undefined })
    else submit({ kind: mode, body: body.value, title: title.value.trim(), base: base.value, draft: draftPR.checked })
  }
  if (saveable)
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
function entry(c: Reply | Target) {
  const box = el("article"),
    line = el("div", "", "line")
  const root = "number" in c
  line.append(
    el("span", c.author.slice(0, 1).toUpperCase(), "avatar"),
    el("strong", c.author),
    el("time", new Date(c.created).toLocaleString()),
  )
  if (!root && c.role) line.append(el("small", c.role))
  const tools = el("div", "", "line")
  if (root || c.id) {
    tools.append(
      button("Edit", () => {
        box.querySelector("form")?.remove()
        const form = compose(root ? "edit" : "comment", c)
        box.append(form)
        form.querySelector("textarea")!.focus()
      }),
    )
    const react = (value: string) => submit({ kind: "react", id: root ? undefined : c.id, value })
    const select = el("select")
    select.setAttribute("aria-label", "React")
    select.add(new Option("React…", ""))
    for (const [name, icon] of Object.entries(emoji)) {
      select.add(new Option(icon, name))
      const count = c.reactions?.[name]
      if (count) tools.append(button(icon + " " + count, () => react(name)))
    }
    select.onchange = () => {
      if (select.value) react(select.value)
      select.value = ""
    }
    tools.append(select)
  }
  box.append(line, markdown(c.body || "*No description.*"), tools)
  return box
}
function manage(item: Target) {
  const panel = el("details")
  panel.append(el("summary", "Labels, assignees and milestone"))
  for (const [kind, label, value] of [
    ["labels", "Labels (comma separated)", item.labels.join(", ")],
    ["assignees", "Assignees (usernames)", item.assignees?.join(", ") ?? ""],
    ["milestone", "Milestone number", String(item.milestoneId ?? "")],
  ] as const) {
    const row = el("footer"),
      field = input(label, value)
    row.append(
      el("small", label),
      field,
      button("Save", () => submit({ kind, value: field.value.trim() })),
    )
    panel.append(row)
  }
  return panel
}
function render() {
  const { item, selection: t, mark } = state
  if (!t) return
  const header = el("header", t.repo + (item ? "  " + mark + item.number : ""))
  notice = el("div", "", "error")
  notice.id = "notice"
  main.replaceChildren(notice, header)
  if (!item) {
    main.append(el("h1", t.pull ? "New pull request" : "New issue"), compose("new"))
    return
  }
  const actions = el("div", "", "line")
  actions.append(
    link("Open in browser", item.link),
    button("Refresh", () => {
      save()
      send("refresh")
    }),
  )
  header.append(actions)
  const info = el("div", "", "line")
  info.append(el("span", item.state, "badge " + item.state))
  if ("branch" in item) info.append(el("small", (item.draft ? "Draft · " : "") + item.branch + " → " + item.base))
  for (const label of item.labels) info.append(el("span", label, "badge"))
  if (item.assignees?.length) info.append(el("small", item.assignees.map(n => "@" + n).join(" ")))
  if (item.milestone) info.append(el("small", "Milestone · " + item.milestone))
  main.append(el("h1", item.title), info, manage(item))
  const tools = el("footer")
  if (item.state !== "merged")
    tools.append(button(item.state === "open" ? "Close" : "Reopen", () => submit({ kind: item.state === "open" ? "close" : "reopen" })))
  if ("branch" in item) {
    tools.append(button("Check out", () => send("checkout")))
    if (item.state === "open" && !item.draft)
      tools.append(
        button("Merge", () => submit({ kind: "merge" }), "primary"),
        button("Enable auto-merge", () => submit({ kind: "auto" })),
      )
    if (item.state === "merged" && item.localBranch && item.branch !== item.base)
      tools.append(button("Delete remote branch", () => submit({ kind: "deleteBranch" })))
  }
  const nav = el("nav"),
    discussion = el("section")
  comments = el("section", "Loading replies…")
  discussion.append(entry(item), comments, compose("comment"))
  checks = el("section", "Loading checks…")
  const select = (name: string) => {
    tab = name
    discussion.hidden = tab !== "Conversation"
    checks.hidden = !discussion.hidden
    talk.className = discussion.hidden ? "" : "active"
    checkButton.className = checks.hidden ? "" : "active"
  }
  const talk = button("Conversation", () => select("Conversation"))
  checkButton = button("Checks", () => select("Checks"))
  nav.append(talk)
  if (t.pull) nav.append(checkButton)
  select(t.pull ? tab : "Conversation")
  main.append(tools, nav, discussion, checks)
}
function updateChecks(list: Check[], problem?: string) {
  const failed = list.filter(c => c.state === "failed").length
  const running = list.filter(c => c.state === "running").length
  checkButton.textContent = "Checks · " + (failed ? failed + " failed" : running ? running + " running" : list.length)
  checks.replaceChildren(
    el("p", problem || (!list.length ? "No checks." : list.length + " checks · " + failed + " failed · " + running + " running")),
    button("Refresh checks", () => send("checks")),
  )
  const order = ["failed", "running", "passed", "skipped"]
  for (const c of list.sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state))) {
    const row = el("div", "", "check")
    row.append(c.link ? link(c.name, c.link) : el("span", c.name), el("span", c.state, c.state))
    checks.append(row)
  }
}
quack.onMessage(m => {
  if (m.visible !== undefined) {
    visible = m.visible
    return
  }
  if (m.revision < state.revision) return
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
    notice.textContent = m.error ?? (m.done ? "Saved" : "")
    if (m.error && !state.selection) main.append(button("Retry", () => send("refresh")))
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
