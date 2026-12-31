import type { GitStatus, Json } from "quack"
import { assert, editor, items, openItem, run, runAction, test } from "quack/test"
import { reason, retryAt } from "./api"
import { checksText, issuePage, part } from "./pages"
import type { Issue, Reply } from "./provider"

const hub = "https://api.github.com/repos/duck/pond"
const lab = "https://gitlab.com/api/v4/projects/ducks%2Fwest%2Fpond"
const origin = { name: "origin", server: "github.com", path: "duck/pond" }

const status = (change: Partial<GitStatus> = {}): GitStatus => ({
  branch: "feature", head: "a".repeat(40), subject: "Add a nest", pushed: { remote: "origin", branch: "feature", upToDate: true }, remotes: [origin], ...change,
})
const pull = (number: number, change: { [key: string]: Json } = {}): Json => ({
  number, title: `Pull ${number}`, body: "Some *text*", user: { login: "ada" }, state: "open", html_url: `https://github.com/duck/pond/pull/${number}`,
  created_at: "2026-01-01T00:00:00Z", labels: [{ name: "bug" }], draft: false, merged_at: null, base: { ref: "main" }, head: { ref: "nest", sha: "abc" }, ...change,
})
const merge = (iid: number): Json => ({
  iid, title: `Merge ${iid}`, description: null, author: { username: "ada" }, state: "opened", web_url: `https://gitlab.com/ducks/west/pond/-/merge_requests/${iid}`,
  created_at: "2026-01-01T00:00:00Z", labels: [], draft: true, source_branch: "nest", target_branch: "main", sha: "abc",
})
const next = { link: '<https://api.github.com/x?page=2>; rel="next"' }
const list = (page: number, what = "pulls") => `${hub}/${what}?state=open&per_page=50&page=${page}`
const labels = async (view: string) => (await items(view)).map(v => v.label)

test("lists pages of pull requests", async () => {
  editor.setGit(status())
  editor.respond("GET", list(1), { body: [pull(3), pull(2, { draft: true })], headers: next })
  editor.respond("GET", list(2), { body: [pull(2), pull(1)] })
  assert.equal(await labels("pulls"), ["Pull 3", "Pull 2", "Load more"])
  await openItem("pulls", "more")
  assert.equal(editor.refreshed, ["pulls"])
  assert.equal(await labels("pulls"), ["Pull 3", "Pull 2", "Pull 1"])
  assert.ok(editor.requests.every(r => r.account === ""), "reads what is public without a login")
})

test("leaves pull requests out of the issues", async () => {
  editor.setGit(status())
  editor.respond("GET", list(1, "issues"), { body: [pull(2, { pull_request: {} }), pull(1)] })
  editor.respond("GET", `${hub}/issues/1`, { body: pull(1, { title: "A *bold* [title](https://example.com)" }) })
  assert.equal(await labels("issues"), ["Pull 1"])
  await runAction("issues", "1", "read")
  assert.ok(editor.pages[0]?.markdown.startsWith("# A \\*bold\\* \\[title\\](https://example.com)\n"), editor.pages[0]?.markdown)
  assert.ok(editor.pages[0]?.markdown.includes("Some *text*"))
})

const comment = (login: string, body: string, role = "NONE"): Json => ({
  body, user: { login }, author_association: role, html_url: "https://github.com/duck/pond/issues/1#c", created_at: "2026-01-02T00:00:00Z",
})
const rule = "\n\n---\n\n"

test("shows the whole thread", async () => {
  editor.setGit(status())
  const comments = (page: number) => `${hub}/issues/1/comments?per_page=100&page=${page}`
  editor.respond("GET", `${hub}/issues/1`, { body: pull(1, { comments: 3 }) })
  editor.respond("GET", comments(1), { body: [comment("bob_b", "```\nnever closed", "MEMBER"), comment("ada", "Mine")], headers: next })
  editor.respond("GET", comments(2), { body: [comment("eve", "")] })
  await runAction("issues", "1", "read")
  const parts = editor.pages[0]?.markdown.split(rule) ?? []
  assert.equal(parts.length, 5)
  assert.ok(parts[0]?.includes("3 replies"), parts[0])
  assert.ok(parts[1]?.startsWith("### ada · opened this · ["), parts[1])
  assert.ok(parts[2]?.startsWith("### bob\\_b · member · [") && parts[2].endsWith("never closed\n```"), parts[2])
  assert.ok(parts[3]?.startsWith("### ada · author · [") && parts[3].endsWith("Mine"), parts[3])
  assert.ok(parts[4]?.startsWith("### eve · [") && parts[4].endsWith("No text."), parts[4])
})

test("still shows an issue without its replies", async () => {
  editor.setGit(status())
  editor.respond("GET", `${hub}/issues/1`, { body: pull(1, { comments: 1 }) })
  editor.respond("GET", `${hub}/issues/1/comments?per_page=100&page=1`, { status: 500, body: { message: "Broken" } })
  await runAction("issues", "1", "read")
  assert.ok(editor.pages[0]?.markdown.endsWith("Some *text*" + rule + "The replies are not available: Broken"), editor.pages[0]?.markdown)
})

test("keeps a reply apart from the next one", () => {
  assert.equal(part("a\r\n~~~\nb"), "a\n~~~\nb\n~~~")
  assert.equal(part("```\n---\n```\n---\nb"), "```\n---\n```\n\n· · ·\n\nb")
  assert.equal(part("- ```js\n  x"), "- ```js\n  x\n  ```")
  assert.equal(part("````\n```\nx"), "````\n```\nx\n````")
  assert.equal(part("a <!-- b"), "a <!-- b\n-->")
  assert.equal(part("`<!--` and `<pre>`"), "`<!--` and `<pre>`")
  assert.equal(part("<pre>\nx"), "<pre>\nx\n</pre>")
  assert.equal(part("| a |\n|---|\n| b |"), "| a |\n|---|\n| b |")
})

test("fits a very long thread on the page", () => {
  const issue: Issue = { number: 1, title: "T", body: "鴨".repeat(100_000), author: "ada", state: "open", link: "https://github.com/x", created: 0, labels: [], replies: 50 }
  const replies = Array.from({ length: 50 }, (): Reply => ({ body: "é".repeat(5000), author: "bob", role: "", link: "", created: 0 }))
  const { markdown } = issuePage(issue, { replies, more: false }, 0)
  const bytes = unescape(encodeURIComponent(markdown)).length
  assert.ok(bytes > 200_000 && bytes < 256 * 1024, String(bytes))
  assert.ok(/The first \d+ replies are shown/.test(markdown))
})

test("prefers the upstream of a fork", async () => {
  editor.setGit(status({ remotes: [{ ...origin, path: "me/pond" }, { ...origin, name: "upstream" }] }))
  editor.respond("GET", list(1), { body: [pull(1)] })
  assert.equal(await labels("pulls"), ["Pull 1"])
  editor.answer("github.com/me/pond")
  editor.respond("GET", "https://api.github.com/repos/me/pond/pulls?state=open&per_page=50&page=1", { body: [pull(7)] })
  await run("choose")
  assert.equal(await labels("pulls"), ["Pull 7"])
})

test("shows failing checks first", async () => {
  editor.setGit(status())
  editor.respond("GET", `${hub}/pulls/3`, { body: pull(3) })
  editor.respond("GET", `${hub}/commits/abc/check-runs?per_page=100`, { body: { check_runs: [
    { name: "lint", status: "completed", conclusion: "success", html_url: "https://ci.example.com/1" },
    { name: "tests", status: "completed", conclusion: "failure", html_url: "https://ci.example.com/2" },
    { name: "slow", status: "in_progress", conclusion: null, html_url: null },
  ] } })
  editor.respond("GET", `${hub}/commits/abc/status?per_page=100`, { body: { statuses: [{ context: "deploy", state: "pending", target_url: null }] } })
  await runAction("pulls", "3", "read")
  assert.ok(editor.pages[0]?.markdown.includes("1 failed, 2 running, 1 passed\n\n- **failed** · [tests](https://ci.example.com/2)\n- running · slow"), editor.pages[0]?.markdown)
})

test("still shows a pull request without its checks", async () => {
  editor.setGit(status())
  editor.signIn("github", { name: "ada", server: "api.github.com" })
  editor.respond("GET", `${hub}/pulls/3`, { body: pull(3) })
  editor.respond("GET", `${hub}/commits/abc/check-runs?per_page=100`, { status: 403, body: { message: "Resource not accessible" } })
  editor.respond("GET", `${hub}/commits/abc/status?per_page=100`, { body: { statuses: [] } })
  await runAction("pulls", "3", "read")
  assert.ok(editor.pages[0]?.markdown.includes("Not available: Resource not accessible"), editor.pages[0]?.markdown)
})

test("offers to sign in for a private repository", async () => {
  editor.setGit(status())
  editor.respond("GET", list(1), { status: 404, body: { message: "Not Found" } })
  assert.equal(await labels("pulls"), ["Sign in to see private projects"])
  editor.answer(undefined)
  await openItem("pulls", "signIn")
  assert.equal(editor.refreshed, [])
  editor.answer("ada")
  await openItem("pulls", "signIn")
  assert.equal(editor.refreshed, ["pulls", "issues"])
  editor.respond("GET", list(1), { body: [pull(1)] })
  assert.equal(await labels("pulls"), ["Pull 1"])
  assert.equal(editor.requests.at(-1)?.account, "github")
  await run("signOut")
  await labels("pulls")
  assert.equal(editor.requests.at(-1)?.account, "")
})

test("waits when a limit is reached and keeps the rows", async () => {
  editor.setGit(status())
  editor.respond("GET", list(1), { body: [pull(1)] })
  await labels("pulls")
  editor.respond("GET", list(1), { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(Math.floor(Date.now() / 1000) + 600) } })
  const rows = await labels("pulls")
  assert.ok(rows[0]?.startsWith("Rate limited until ") && rows[0].includes("api.github.com (HTTP 403)"), rows[0])
  assert.equal(rows.slice(1), ["Pull 1"])
  const count = editor.requests.length
  await labels("pulls")
  assert.equal(editor.requests.length, count) // no request while it waits
  await assert.rejects(() => items("issues"))
})

test("reads limits of every kind", () => {
  const at = (status: number, headers: Record<string, string>) => retryAt({ status, headers }, 1_000_000)
  assert.equal(at(429, { "retry-after": "30" }), 1_030_000)
  assert.equal(at(429, { "ratelimit-remaining": "0", "ratelimit-reset": "1200" }), 1_200_000)
  assert.equal(at(429, {}), 1_060_000)
  assert.equal(at(403, { "x-ratelimit-remaining": "12", "x-ratelimit-reset": "1200" }), undefined)
  assert.equal(at(200, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1200" }), undefined)
  assert.equal(reason(422, '{"message":"Validation Failed","errors":[{"message":"A pull request already exists"}]}'), "Validation Failed · A pull request already exists")
  assert.equal(reason(409, '{"message":["Another open merge request exists"]}'), "Another open merge request exists")
  assert.equal(reason(502, "<html>"), "The server answered 502")
  assert.equal(checksText([]), "No checks.")
})

test("checks out", async () => {
  editor.setGit(status())
  await runAction("pulls", "3", "checkout")
  editor.respond("GET", list(1), { body: [pull(4)] })
  editor.answer("#4 Pull 4")
  await run("checkout")
  assert.equal(editor.checkouts, [{ remote: "origin", ref: "refs/pull/3/head", branch: "pr/3" }, { remote: "origin", ref: "refs/pull/4/head", branch: "pr/4" }])
  editor.respond("GET", `${hub}/pulls/3`, { body: pull(3) })
  await runAction("pulls", "3", "browser")
  assert.equal(editor.links, ["https://github.com/duck/pond/pull/3"])
})

const fill = (...answers: (string | undefined)[]) => { for (const a of answers) editor.answer(a) }

test("creates a pull request from a fork", async () => {
  editor.setGit(status({ remotes: [{ ...origin, path: "me/pond" }, { ...origin, name: "upstream" }] }))
  editor.respond("GET", hub, { body: { default_branch: "main" } })
  editor.respond("POST", `${hub}/pulls`, { status: 201, body: pull(9) })
  fill("me", "A nest", "main", "Why", "Draft", undefined)
  await run("quickCreate") // declined
  assert.ok(editor.requests.every(r => r.method === "GET"))
  fill("A nest", "main", "Why", "Draft", "send")
  await run("quickCreate")
  const sent = editor.requests.at(-1)
  assert.equal(JSON.parse(sent?.body ?? ""), { title: "A nest", body: "Why", base: "main", head: "me:feature", draft: true })
  assert.equal(sent?.account, "github")
  assert.equal(editor.notices.map(n => n.text), ["Created #9"])
})

test("asks for a push first", async () => {
  editor.setGit(status({ pushed: null }))
  editor.answer("Review the push")
  await run("quickCreate")
  assert.equal(editor.pushReviews, 1)
  editor.setGit(status({ branch: "" }))
  await assert.rejects(() => run("quickCreate"))
  assert.equal(editor.requests.length, 0)
})

test("explains why it wasn't created", async () => {
  editor.setGit(status())
  editor.signIn("github", { name: "ada", server: "api.github.com" })
  editor.respond("GET", hub, { body: { default_branch: "main" } })
  editor.respond("POST", `${hub}/pulls`, { status: 422, body: { message: "Validation Failed", errors: [{ message: "It exists" }] } })
  fill("T", "main", "", "Ready for review", "send")
  try { await run("quickCreate") } catch (e) { return assert.equal((e as Error).message, "Validation Failed · It exists") }
  throw new Error("no error")
})

test("reads GitLab", async () => {
  editor.setGit(status({ remotes: [{ name: "origin", server: "gitlab.com", path: "ducks/west/pond" }] }))
  editor.respond("GET", `${lab}/merge_requests?state=opened&per_page=50&page=1`, { body: [merge(5)], headers: next })
  assert.equal(await labels("pulls"), ["Merge 5", "Load more"])
  editor.respond("GET", `${lab}/merge_requests/5`, { body: merge(5) })
  editor.respond("GET", `${lab}/merge_requests/5/pipelines?per_page=1`, { body: [{ id: 8, project_id: 77 }] })
  editor.respond("GET", "https://gitlab.com/api/v4/projects/77/pipelines/8/jobs?per_page=100", { body: [{ name: "build", status: "failed", web_url: "https://gitlab.com/j/1" }] })
  await runAction("pulls", "5", "read")
  assert.ok(editor.pages[0]?.markdown.includes("!5 · draft"), editor.pages[0]?.markdown)
  assert.ok(editor.pages[0]?.markdown.includes("- **failed** · [build](https://gitlab.com/j/1)"))
  await runAction("pulls", "5", "checkout")
  assert.equal(editor.checkouts, [{ remote: "origin", ref: "refs/merge-requests/5/head", branch: "pr/5" }])
})

test("reads the replies on GitLab", async () => {
  editor.setGit(status({ remotes: [{ name: "origin", server: "gitlab.com", path: "ducks/west/pond" }] }))
  const notes = `${lab}/issues/5/notes?sort=asc&order_by=created_at&per_page=100&page=1`
  editor.respond("GET", `${lab}/issues/5`, { body: { ...(merge(5) as { [key: string]: Json }), user_notes_count: 1 } })
  editor.respond("GET", notes, { status: 401, body: { message: "401 Unauthorized" } })
  await runAction("issues", "5", "read")
  assert.ok(editor.pages[0]?.markdown.includes("Sign in to read the replies"), editor.pages[0]?.markdown)
  editor.respond("GET", notes, { body: [
    { id: 1, body: "added a label", author: { username: "ada" }, created_at: "2026-01-02T00:00:00Z", system: true },
    { id: 2, body: "Hello", author: { username: "bob" }, created_at: "2026-01-02T00:00:00Z", system: false, internal: true },
  ] })
  await runAction("issues", "5", "read")
  const text = editor.pages.at(-1)?.markdown ?? ""
  assert.ok(text.includes("### bob · internal · [") && text.includes("#note_2") && !text.includes("added a label"), text)
})

test("uses a self-managed GitLab after asking", async () => {
  const mine = "https://git.example.org:8443/api/v4/projects"
  const server = "git.example.org:8443"
  editor.setGit(status({ remotes: [{ name: "origin", server, path: "me/pond" }, { name: "upstream", server, path: "ducks/pond" }] }))
  assert.equal(await labels("pulls"), [`Choose the service of ${server}`])
  editor.answer("Self-managed GitLab")
  await openItem("pulls", "service")
  assert.equal(await labels("pulls"), ["Sign in first"])
  editor.answer("ada")
  await openItem("pulls", "signIn")
  editor.respond("GET", `${mine}/ducks%2Fpond/merge_requests?state=opened&per_page=50&page=1`, { body: [merge(5)] })
  assert.equal(await labels("pulls"), ["Merge 5"])
  editor.respond("GET", `${mine}/ducks%2Fpond`, { body: { id: 42, default_branch: "main" } })
  editor.respond("POST", `${mine}/me%2Fpond/merge_requests`, { status: 201, body: merge(6) })
  fill("A nest", "main", "", "Draft", "send")
  await run("quickCreate")
  assert.equal(JSON.parse(editor.requests.at(-1)?.body ?? ""), { title: "Draft: A nest", description: "", target_branch: "main", source_branch: "feature", target_project_id: 42 })
})

const page = () => editor.webView("conversation")!
const packets = () => page().messages as Record<string, Json>[]
const act = async (action: string, fields: Record<string, Json> = {}) => {
  const revision = packets().at(-1)!.revision!
  await page().postMessage({ action, revision, ...fields })
  const last = packets().at(-1)!
  assert.ok(!last.error, JSON.stringify(last))
}
const submit = (change: Json) => act("submit", { change })
const signed = () => {
  editor.setGit(status())
  editor.signIn("github", { name: "ada", server: "api.github.com" })
}

test("keeps the original rate limit when reopening a conversation during a pause", async () => {
  editor.setGit(status())
  const reset = Math.floor(Date.now() / 1000) + 600
  editor.respond("GET", hub + "/issues/8", {
    status: 403,
    headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(reset) },
  })
  await openItem("issues", "8")
  const limit = { server: "api.github.com", status: 403, retryAt: reset * 1000 }
  assert.equal(packets().at(-1)?.rateLimit, limit)
  await openItem("pulls", "9")
  assert.equal(packets().at(-1)?.rateLimit, limit)
  assert.equal(editor.requests.length, 1)
})

test("cancelling GitHub sign-in keeps the pause and signing in retries immediately", async () => {
  editor.setGit(status())
  const url = hub + "/issues/8"
  editor.respond("GET", url, { status: 429, headers: { "retry-after": "600" } })
  await openItem("issues", "8")
  const failure = packets().at(-1)!
  assert.equal(failure.canSignIn, true)
  editor.answer(undefined)
  await page().postMessage({ action: "signIn", revision: failure.revision! })
  assert.equal(packets().at(-1), failure)
  assert.equal(editor.requests.length, 1)
  editor.answer("ada")
  editor.respond("GET", url, { body: pull(8) })
  await act("signIn")
  assert.equal(editor.requests[1]?.account, "github")
  assert.ok(packets().some(p => p.item && p.user === "ada"))
})

test("sends the retry deadline for HTTP 429 and leaves permission errors alone", async () => {
  signed()
  const url = hub + "/issues/9"
  editor.respond("GET", url, { status: 403, body: { message: "Access denied" } })
  await openItem("issues", "9")
  assert.equal(packets().at(-1)?.error, "Access denied")
  assert.equal(packets().at(-1)?.rateLimit, undefined)
  editor.respond("GET", url, { status: 429, headers: { "retry-after": "30" } })
  const before = Date.now()
  await openItem("issues", "9")
  const limit = packets().at(-1)?.rateLimit as Record<string, Json>
  assert.equal(packets().at(-1)?.canSignIn, false)
  assert.equal(limit.status, 429)
  assert.equal(limit.server, "api.github.com")
  assert.ok(typeof limit.retryAt === "number" && limit.retryAt >= before + 30000 && limit.retryAt <= Date.now() + 30000)
})

test("filters and reads a closed issue with comments in a tab", async () => {
  signed()
  fill("Closed", "")
  await run("filterIssues")
  editor.respond("GET", list(1, "issues").replace("open", "closed"), { body: [pull(8, { state: "closed" })] })
  assert.equal(await labels("issues"), ["closed", "Pull 8"])
  editor.respond("GET", hub + "/issues/8", { body: pull(8, { state: "closed", comments: 1, labels: ["docs", { name: "bug", color: "d73a4a" }] }) })
  editor.respond("GET", hub + "/issues/8/comments?per_page=100&page=1", { body: [comment("ada", "Resolved")] })
  await openItem("issues", "8")
  assert.equal(page().location, "tab")
  const issue = packets().find(p => p.item)?.item as Record<string, Json>
  assert.equal(issue.labels, ["docs", "bug"])
  assert.equal(issue.labelColors, [null, "d73a4a"])
  assert.ok(JSON.stringify(packets()).includes("Resolved"), JSON.stringify(packets()))
  await run("conversation")
  await runAction("issues", "8", "right")
  assert.equal(page().location, "right")
  await act("link", { url: "https://github.com/" })
  assert.equal(editor.links, ["https://github.com/"])
})
test("reads merged GitLab discussions and counts failed jobs", async () => {
  editor.setGit(status({ remotes: [{ name: "origin", server: "gitlab.com", path: "ducks/west/pond" }] }))
  fill("Merged", "new UI")
  await run("filterPulls")
  const data = { ...(merge(4) as Record<string, Json>), state: "merged", draft: false, user_notes_count: 1 }
  editor.respond("GET", lab + "/merge_requests?state=merged&search=new%20UI&per_page=50&page=1", { body: [data] })
  assert.equal((await items("pulls"))[1]?.color, "purple")
  const url = lab + "/merge_requests/4"
  editor.respond("GET", url, { body: data })
  editor.respond("GET", url + "/notes?sort=asc&order_by=created_at&per_page=100&page=1", {
    body: [{ id: 2, body: "Done", author: { username: "bob" }, created_at: "2026-01-02T00:00:00Z" }],
  })
  editor.respond("GET", url + "/pipelines?per_page=1", { body: [{ id: 1, project_id: 7 }] })
  editor.respond("GET", "https://gitlab.com/api/v4/projects/7/pipelines/1/jobs?per_page=100", {
    body: [{ name: "lint", status: "failed", web_url: "https://gitlab.com" }],
  })
  await openItem("pulls", "4")
  assert.ok(JSON.stringify(packets()).includes("Done"), JSON.stringify(packets()))
  assert.equal(editor.statusCounts, { failed: 1, running: 0 })
  await runAction("pulls", "4", "read")
  assert.ok(editor.pages[0]?.markdown.includes("Done"))
})
test("creates a multiline issue after confirmation and preserves a cancelled draft", async () => {
  signed()
  await run("newIssue")
  const draft = "First\n\nSecond"
  const key = packets().at(-1)!.key!
  await act("draft", { key, draft })
  await act("refresh")
  assert.equal(packets().at(-1)!.draft, draft)
  const change = { kind: "new", title: "Bug", body: draft }
  editor.respond("POST", hub + "/issues", { body: pull(9) })
  editor.respond("GET", hub + "/issues/9", { body: pull(9) })
  fill(undefined, "send")
  await submit(change)
  assert.equal(editor.requests.length, 0)
  await submit(change)
  assert.equal(JSON.parse(editor.requests[0]!.body), { title: "Bug", body: draft })
  assert.ok(packets().some(p => !!p.item))
})
test("creates a draft from the pushed branch with the interactive composer", async () => {
  signed()
  editor.respond("GET", hub, { body: { default_branch: "main" } })
  editor.respond("POST", hub + "/pulls", { body: pull(3, { merged: false }) })
  editor.respond("GET", hub + "/pulls/3", { body: pull(3) })
  await run("create")
  fill("send")
  await submit({ kind: "new", title: "Test", body: "A\nB", base: "main", draft: true })
  const sent = editor.requests.find(r => r.method === "POST")!
  assert.equal(JSON.parse(sent.body), { title: "Test", body: "A\nB", base: "main", head: "feature", draft: true })
})
test("submits confirmed changes to the displayed issue and ignores stale actions", async () => {
  signed()
  const url = hub + "/issues/2"
  editor.respond("GET", url, { body: pull(2, { comments: 1 }) })
  editor.respond("GET", url + "/comments?per_page=100&page=1", { body: [{ ...(comment("ada", "hello") as Record<string, Json>), id: 33 }] })
  await openItem("issues", "2")
  const old = packets()[0]!.revision!
  const cases: [Json, string, string, Json][] = [
    [{ kind: "comment", body: "reply" }, "POST", url + "/comments", { body: "reply" }],
    [{ kind: "comment", body: "edited", id: 33 }, "PATCH", hub + "/issues/comments/33", { body: "edited" }],
    [{ kind: "close" }, "PATCH", url, { state: "closed" }],
    [{ kind: "reopen" }, "PATCH", url, { state: "open" }],
    [{ kind: "labels", value: "abc, def" }, "PATCH", url, { labels: ["abc", "def"] }],
    [{ kind: "milestone", value: "2" }, "PATCH", url, { milestone: 2 }],
    [{ kind: "assignees", value: "ada" }, "PATCH", url, { assignees: ["ada"] }],
    [{ kind: "edit", title: "Title", body: "Text" }, "PATCH", url, { title: "Title", body: "Text" }],
    [{ kind: "react", value: "heart" }, "POST", url + "/reactions", { content: "heart" }],
  ]
  for (const [change, method, path, expected] of cases) {
    editor.respond(method, path, { body: {} })
    fill("send")
    await submit(change)
    const sent = editor.requests.filter(r => r.method !== "GET").at(-1)!
    assert.equal(JSON.parse(sent.body), expected)
  }
  await page().postMessage({ action: "submit", revision: old, change: { kind: "close" } })
  assert.equal(editor.requests.filter(r => r.method !== "GET").length, cases.length)
})
test("uses the reviewed commit and regular merge method", async () => {
  signed()
  editor.respond("GET", hub + "/pulls/7", { body: pull(7, { node_id: "node" }) })
  await openItem("pulls", "7")
  editor.respond("PUT", hub + "/pulls/7/merge", { body: { merged: true } })
  editor.respond("POST", "https://api.github.com/graphql", { body: { data: {} } })
  fill("send", "send")
  await submit({ kind: "auto" })
  await submit({ kind: "merge" })
  const writes = editor.requests.filter(r => r.method !== "GET")
  assert.equal(JSON.parse(writes[0]!.body).variables.input, { pullRequestId: "node", expectedHeadOid: "abc", mergeMethod: "MERGE" })
  assert.equal(JSON.parse(writes[1]!.body), { sha: "abc", merge_method: "merge" })
})

test("toggles closed PRs, shows merged state and switches back to open", async () => {
  signed()
  editor.respond("GET", list(1).replace("open", "closed"), {
    body: [pull(2, { state: "closed" }), pull(1, { state: "closed", merged_at: "2026-01-03" })],
  })
  await run("closedPulls")
  assert.equal(
    (await items("pulls")).slice(1).map(v => v.color),
    ["red", "purple"],
  )
  editor.respond("GET", hub + "/pulls/2", { body: pull(2, { state: "closed", comments: 1 }) })
  editor.respond("GET", hub + "/issues/2/comments?per_page=100&page=1", { body: [comment("ada", "Superseded")] })
  await openItem("pulls", "2")
  assert.ok(JSON.stringify(packets()).includes("Superseded"))
  editor.respond("GET", list(1), { body: [pull(5)] })
  await run("closedPulls")
  assert.equal(await labels("pulls"), ["Pull 5"])
})
test("toggles closed GitLab issues and reads closed merge requests", async () => {
  editor.setGit(status({ remotes: [{ name: "origin", server: "gitlab.com", path: "ducks/west/pond" }] }))
  const closed = { ...(merge(6) as Record<string, Json>), state: "closed", draft: false }
  editor.respond("GET", lab + "/issues?state=closed&per_page=50&page=1", { body: [closed] })
  await run("closedIssues")
  assert.equal((await items("issues")).at(-1)?.color, "red")
  editor.respond("GET", lab + "/issues/6", { body: closed })
  await openItem("issues", "6")
  assert.equal(page().title, "#6 Merge 6")
  assert.ok(JSON.stringify(packets()).includes('"state":"closed"'))
  editor.respond("GET", lab + "/merge_requests/6", { body: closed })
  await openItem("pulls", "6")
  assert.equal(page().title, "!6 Merge 6")
  assert.ok(JSON.stringify(packets()).includes('"branch":"nest"'))
})
test("refuses to delete an updated branch and requires confirmation for a matching branch", async () => {
  signed()
  const ref = hub + "/git/ref/heads/topic/nest"
  editor.respond("GET", hub + "/pulls/3", {
    body: pull(3, { state: "closed", merged_at: "2026-02-01", head: { ref: "topic/nest", sha: "abc", repo: { full_name: "duck/pond" } } }),
  })
  editor.respond("GET", hub, { body: { default_branch: "main" } })
  editor.respond("GET", ref, { body: { object: { sha: "new" } } })
  await openItem("pulls", "3")
  await page().postMessage({ action: "submit", revision: packets()[0]!.revision!, change: { kind: "deleteBranch" } })
  assert.ok(String(packets().at(-1)?.error).includes("changed"))
  assert.ok(editor.requests.every(r => r.method === "GET"))
  editor.respond("GET", ref, { body: { object: { sha: "abc" } } })
  editor.respond("DELETE", hub + "/git/refs/heads/topic/nest", { status: 204 })
  fill(undefined, "send")
  await submit({ kind: "deleteBranch" })
  assert.ok(editor.requests.every(r => r.method === "GET"))
  await submit({ kind: "deleteBranch" })
  assert.equal(editor.requests.filter(r => r.method === "DELETE").length, 1)
})
test("uses GitLab-specific routes for writes", async () => {
  editor.setGit(status({ remotes: [{ name: "origin", server: "gitlab.com", path: "ducks/west/pond" }] }))
  editor.signIn("gitlab", { name: "ada", server: "gitlab.com" })
  const url = lab + "/merge_requests/4"
  editor.respond("GET", url, { body: { ...(merge(4) as Record<string, Json>), draft: false } })
  editor.respond("POST", url + "/notes", { body: { id: 5 } })
  editor.respond("PUT", url + "/merge", { body: {} })
  editor.respond("PUT", url, { body: {} })
  await openItem("pulls", "4")
  fill("send", "send", "send")
  await submit({ kind: "comment", body: "Great" })
  await submit({ kind: "auto" })
  await submit({ kind: "close" })
  assert.equal(
    editor.requests.filter(r => r.method !== "GET").map(r => JSON.parse(r.body)),
    [{ body: "Great" }, { sha: "abc", auto_merge: true, squash: false }, { state_event: "close" }],
  )
})

test("searches merged pull requests only in the selected GitHub repository", async () => {
  signed()
  fill("Merged", "two words")
  await run("filterPulls")
  editor.respond(
    "GET",
    "https://api.github.com/search/issues?q=two%20words%20repo%3Aduck%2Fpond%20is%3Apr%20is%3Amerged&per_page=50&page=1",
    { body: { items: [pull(1, { pull_request: {}, state: "closed" })] } },
  )
  assert.equal((await items("pulls")).at(-1)?.color, "purple")
})
test("preserves Unicode in a long conversation across WebView messages", async () => {
  signed()
  const body = "🦆".repeat(50000)
  editor.respond("GET", hub + "/issues/2", { body: pull(2, { body }) })
  await openItem("issues", "2")
  const chunks = packets().filter(m => m.chunk)
  assert.ok(chunks.length > 1)
  assert.ok(chunks.every(m => !/[\uD800-\uDBFF]$/.test(String(m.chunk))))
  assert.equal(JSON.parse(chunks.map(m => m.chunk).join("")).item.body, body)
})

const sampleImage = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2P4z8DwHwAFAAH/VscvDQAAAABJRU5ErkJggg=="
const picture = async (name: string) => {
  await act("avatar", { name })
  const last = packets().at(-1)!
  assert.equal(last.avatar, name)
  return last.image
}

test("loads small public avatars only on demand and never uses an account for the image", async () => {
  signed()
  const cdn = "https://avatars.githubusercontent.com/u/"
  const user = (login: string, id: number) => ({ login, avatar_url: cdn + id + "?v=4" })
  const url = hub + "/issues/17"
  editor.respond("GET", url, { body: pull(17, { user: user("ada", 12), assignees: [user("sam", 43)], comments: 1 }) })
  editor.respond("GET", url + "/comments?per_page=100&page=1", {
    body: [{ ...(comment("tom", "reply") as Record<string, Json>), user: user("tom", 94) }],
  })
  for (const id of [12, 43, 94]) editor.respond("GET", cdn + id + "?s=80", { body: sampleImage })
  await openItem("issues", "17")
  assert.equal(editor.requests.length, 2)
  for (const name of ["ada", "sam", "tom", "ada"]) assert.equal(await picture(name), sampleImage)
  assert.equal(await picture("https://avatars.githubusercontent.com/u/123"), "")
  assert.equal(
    editor.requests.slice(2).map(r => [r.url, r.account]),
    [12, 43, 94].map(n => [cdn + n + "?s=80", ""]),
  )
})

test("keeps initials on invalid hosts and image errors and ignores stale requests", async () => {
  signed()
  const bad = { login: "sam", avatar_url: "https://avatars.githubusercontent.com.example.org/u/7" }
  editor.respond("GET", hub + "/issues/4", {
    body: pull(4, { user: bad, assignees: [{ login: "bob", avatar_url: "https://avatars.githubusercontent.com/u/5" }] }),
  })
  editor.respond("GET", "https://avatars.githubusercontent.com/u/5?s=80", { status: 404 })
  await openItem("issues", "4")
  assert.equal(await picture("sam"), "")
  assert.equal(editor.requests.length, 1)
  assert.equal(await picture("bob"), "")
  const old = packets()[0]!.revision!
  await act("refresh")
  const count = editor.requests.length
  await page().postMessage({ action: "avatar", name: "bob", revision: old })
  assert.equal(editor.requests.length, count)
})

test("loads GitLab upload thumbnails and resolves the signed-in composer by name", async () => {
  editor.setGit(status({ remotes: [{ name: "origin", server: "gitlab.com", path: "ducks/west/pond" }] }))
  editor.signIn("gitlab", { name: "rob", server: "gitlab.com" })
  const upload = "/uploads/-/system/user/avatar/"
  const author = { username: "ada", avatar_url: upload + "8/a.png?v=2" }
  editor.respond("GET", lab + "/issues/4", { body: { ...(merge(4) as Record<string, Json>), author } })
  editor.respond("GET", "https://gitlab.com/api/v4/user", {
    body: { username: "rob", avatar_url: "https://gitlab.com" + upload + "12/p.jpg" },
  })
  for (const file of ["8/a.png", "12/p.jpg"])
    editor.respond("GET", "https://gitlab.com" + upload + file + "?width=80", { body: sampleImage })
  await openItem("issues", "4")
  assert.equal(await picture("ada"), sampleImage)
  assert.equal(await picture("rob"), sampleImage)
  await act("refresh")
  assert.equal(await picture("rob"), sampleImage)
  assert.equal(
    editor.requests.map(r => r.account),
    ["gitlab", "", "gitlab", "", "gitlab"],
  )
})

test("keeps self-managed GitLab avatars local even with public-looking paths", async () => {
  const server = "git.example.org"
  editor.setGit(status({ remotes: [{ ...origin, server }] }))
  editor.answer("Self-managed GitLab")
  await openItem("issues", "service")
  editor.signIn("gitlabServer", { name: "rob", server })
  const author = { username: "ada", avatar_url: "/uploads/-/system/user/avatar/123/ada.png" }
  editor.respond("GET", "https://git.example.org/api/v4/projects/duck%2Fpond/issues/4", {
    body: { ...(merge(4) as Record<string, Json>), author },
  })
  await openItem("issues", "4")
  assert.ok(packets().some(m => m.item))
  const count = editor.requests.length
  assert.equal(await picture("ada"), "")
  assert.equal(await picture("rob"), "")
  assert.equal(editor.requests.length, count)
})

test("retitles the same conversation tab and clears the old title on a failed switch", async () => {
  signed()
  await run("newIssue")
  const tab = page()
  assert.equal(tab.title, "New issue")
  const url = hub + "/pulls/345"
  editor.respond("GET", url, { body: pull(345, { title: "fix: foo" }) })
  await openItem("pulls", "345")
  assert.equal(tab.title, "#345 fix: foo")
  editor.respond("GET", url, { body: pull(345, { title: "fix: foo/bar" }) })
  await act("refresh")
  assert.equal(tab.title, "#345 fix: foo/bar")
  editor.respond("GET", hub + "/issues/346", { status: 429 })
  await openItem("issues", "346")
  assert.equal(tab.title, "")
})

test("opens native GitHub changes on demand with old and new review lines, replies and outdated notes", async () => {
  signed()
  const url = hub + "/pulls/345"
  editor.respond("GET", url, { body: pull(345) })
  await openItem("pulls", "345")
  assert.equal(editor.diffs, [])
  const patch = "@@ -8 +8 @@\n-a\n+b"
  editor.respond("GET", url + "/files?per_page=50&page=1", {
    body: [{ filename: "new.ts", previous_filename: "old.ts", patch, status: "renamed" }],
    headers: next,
  })
  editor.respond("GET", url + "/files?per_page=50&page=2", { body: [{ filename: "photo.png", status: "added" }] })
  editor.respond("GET", url + "/comments?per_page=50&page=1", {
    body: [
      { id: 1, path: "old.ts", side: "LEFT", line: 8, user: { login: "sam" }, body: "old" },
      { id: 2, path: "new.ts", side: "RIGHT", line: 8, user: { login: "ada" }, body: "new" },
      { id: 3, in_reply_to_id: 1, user: { login: "bob" }, body: "yes" },
      { id: 4, path: "new.ts", line: null, original_line: 8, body: "outdated" },
    ],
  })
  await act("files")
  const diff = editor.diffs[0]!
  assert.equal(diff.title, "#345")
  assert.equal(diff.files.length, 2)
  assert.equal(diff.files[0]?.previousPath, "old.ts")
  assert.equal(diff.files[0]?.patch, patch)
  const notes = diff.files[0]!.annotations!
  assert.equal(
    notes.map(n => [n.side, n.line, n.author]),
    [
      ["old", 7, "sam"],
      ["old", 7, "bob"],
      ["new", 7, "ada"],
      ["new", undefined, undefined],
    ],
  )
  assert.equal(notes[1]?.body, "↳ yes")
  assert.ok(notes[3]?.body.includes("Outdated"))
  assert.ok(editor.requests.every(r => r.method === "GET"))
})

test("shows GitLab discussions on removed lines, keeps outdated discussions off the current patch", async () => {
  editor.setGit(status({ remotes: [{ name: "origin", server: "gitlab.com", path: "ducks/west/pond" }] }))
  const url = lab + "/merge_requests/4"
  editor.respond("GET", url, { body: merge(4) })
  editor.respond("GET", url + "/diffs?per_page=50&page=1", {
    body: [{ new_path: "a", old_path: "a", diff: "@@ -1 +0,0 @@\n-x", deleted_file: true }],
  })
  editor.respond("GET", url + "/discussions?per_page=50&page=1", {
    body: [
      { notes: [{ body: "gone", resolved: true, position: { old_path: "a", old_line: 1, head_sha: "abc" } }, { body: "thanks" }] },
      { notes: [{ body: "old", position: { new_path: "a", new_line: 4, head_sha: "older" } }] },
      { notes: [{ body: "general comment" }] },
    ],
  })
  await openItem("pulls", "4")
  await act("files")
  const diff = editor.diffs[0]!
  assert.equal(diff.title, "!4")
  assert.equal(diff.files[0]?.status, "removed")
  const notes = diff.files[0]!.annotations!
  assert.equal(notes.length, 3)
  assert.equal(notes[0]?.side, "old")
  assert.equal(notes[1]?.line, 0)
  assert.ok(notes[0]?.body.includes("Resolved"))
  assert.equal(notes[2]?.line, undefined)
})

test("still opens the patch if reviews are unavailable and ignores files requests on issues", async () => {
  signed()
  editor.respond("GET", hub + "/issues/3", { body: pull(3) })
  await openItem("issues", "3")
  await act("files")
  assert.equal(editor.diffs.length, 0)
  const url = hub + "/pulls/4"
  editor.respond("GET", url, { body: pull(4) })
  editor.respond("GET", url + "/files?per_page=50&page=1", { body: [{ filename: "a.ts", patch: "@@ -0,0 +1 @@\n+a" }] })
  editor.respond("GET", url + "/comments?per_page=50&page=1", { status: 403 })
  await openItem("pulls", "4")
  await act("files")
  assert.ok(editor.diffs[0]?.files[0]?.info?.includes("unavailable"))
})

test("does not present a newer patch as the revision in the conversation", async () => {
  signed()
  const url = hub + "/pulls/7"
  editor.respond("GET", url, { body: pull(7) })
  await openItem("pulls", "7")
  editor.respond("GET", url + "/files?per_page=50&page=1", { body: [] })
  editor.respond("GET", url, { body: pull(7, { head: { ref: "topic", sha: "new" } }) })
  await page().postMessage({ action: "files", revision: packets().at(-1)!.revision! })
  assert.equal(editor.diffs, [])
  assert.ok(String(packets().at(-1)?.error).includes("Refresh"))
  assert.ok(packets().some(m => m.filesReady))
})

test("keeps other files visible when a patch is over budget and annotates file-level comments", async () => {
  signed()
  const url = hub + "/pulls/8"
  editor.respond("GET", url, { body: pull(8) })
  editor.respond("GET", url + "/files?per_page=50&page=1", {
    body: [
      { filename: "generated.ts", patch: "x".repeat(780000) },
      { filename: "a.ts", patch: "@@ -0,0 +1 @@\n+a" },
    ],
  })
  editor.respond("GET", url + "/comments?per_page=50&page=1", {
    body: [{ id: 1, subject_type: "file", position: null, line: null, path: "a.ts", body: "License?" }],
  })
  await openItem("pulls", "8")
  await act("files")
  const [big, small] = editor.diffs[0]!.files
  assert.ok(big?.info?.includes("limit"))
  assert.equal(big?.patch, undefined)
  assert.ok(small?.patch)
  assert.equal(small?.annotations?.[0]?.body, "License?")
})
