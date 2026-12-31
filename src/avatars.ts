import { http } from "quack"

// Use the provider's public thumbnail route, never an address from the page,
// issue Markdown, or a token-bearing API request.
function thumbnail(service: string, raw: string | undefined) {
  if (!raw || raw.length > 1024) return
  const path = raw.split(/[?#]/, 1)[0]!
  if (service === "github" && /^https:\/\/avatars\.githubusercontent\.com\/(?:u|in|b|ml)\/\d+$/.test(path)) return path + "?s=80"
  if (service !== "gitlab") return
  const upload = /^(?:https:\/\/gitlab\.com)?(\/uploads\/-\/system\/user\/avatar\/\d+\/)([\w%.-]+)$/.exec(path)
  if (!upload) return
  const file = decodeURIComponent(upload[2]!)
  if (/^\.{1,2}$|[/\\]/.test(file)) return
  return "https://gitlab.com" + upload[1] + encodeURIComponent(file) + "?width=80"
}

// In memory only. Limit both the number of people and total data retained.
const cache = new Map<string, string>()
// Keep just the last signed-in profile per public service.
const viewers = new Map<string, { name: string; url: string }>()
let bytes = 0
function keep(key: string, image: string) {
  bytes -= cache.get(key)?.length ?? 0
  cache.set(key, image)
  bytes += image.length
  while (cache.size > 48 || bytes > 2 * 1024 * 1024) {
    const first = cache.keys().next().value!
    bytes -= cache.get(first)!.length
    cache.delete(first)
  }
}

export class AvatarStore {
  constructor(
    private service: string,
    private urls: ReadonlyMap<string, string>,
    private viewer: string,
  ) {}

  async get(name: string, signal: AbortSignal, profile: () => Promise<string | undefined>): Promise<string> {
    if (!name || !["github", "gitlab"].includes(this.service)) return ""
    try {
      // The reply composer can be the only place the current account appears.
      let url = thumbnail(this.service, this.urls.get(name))
      if (name === this.viewer) {
        const last = viewers.get(this.service)
        url ??= last?.name === name ? last.url : thumbnail(this.service, await profile())
        if (url) viewers.set(this.service, { name, url })
      }
      if (!url) return ""
      const found = cache.get(url)
      if (found) return found
      const image = await http.image(url, { signal })
      keep(url, image)
      return image
    } catch {
      signal.throwIfAborted()
      return ""
    }
  }
}
