import { QuackError, type CommandContext } from "quack"
import type { Provider, Issue, Reply } from "./provider"
import type { Thread } from "./pages"
const message = (e: unknown): string => (e instanceof Error ? e.message : String(e))
/** Enough for about any issue, and few requests of a small hourly limit. */
const threadPages = 10

export async function thread(ctx: CommandContext, provider: Provider, issue: Issue): Promise<Thread> {
  if (issue.replies === 0 && !("commit" in issue)) return { replies: [], more: false }
  const replies: Reply[] = []
  let length = 0
  try {
    for (let page = 1; page <= threadPages; page++) {
      const got = await provider.replies(issue, page)
      // Bound the retained thread even when every page is near the HTTP limit.
      for (const reply of got.list) {
        length += reply.body.length
        if (length > 1000000) return { replies, more: true }
        replies.push(reply)
      }
      if (!got.more) return { replies, more: false }
    }
  } catch (e) {
    if (ctx.signal.aborted) throw e
    if (replies.length === 0) {
      const signedOut = e instanceof QuackError && e.code === "SignedOut"
      return {
        problem: signedOut
          ? "Sign in to read the replies: **Issues & Pull Requests: Sign In**."
          : `The replies are not available: ${message(e)}`,
      }
    }
  }
  return { replies, more: true }
}
