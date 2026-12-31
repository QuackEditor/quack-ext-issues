// Bundle only the Octicons used in the conversation, with no external resources.
export const names = [
  "repo",
  "link-external",
  "sync",
  "git-pull-request",
  "git-pull-request-draft",
  "git-pull-request-closed",
  "git-branch",
  "git-merge",
  "issue-opened",
  "issue-closed",
  "issue-reopened",
  "arrow-left",
  "comment-discussion",
  "check-circle",
  "check-circle-fill",
  "x-circle-fill",
  "diff",
  "clock",
  "alert",
  "circle-slash",
  "pencil",
  "smiley",
  "gear",
  "milestone",
  "markdown",
  "chevron-down",
  "person",
] as const

export type Icon = (typeof names)[number]
declare const OCTICONS: Record<Icon, string>

export function icon(name: Icon) {
  const box = document.createElement("span")
  box.className = "icon"
  box.setAttribute("aria-hidden", "true")
  // The only markup here is the fixed set of SVGs from the build.
  box.innerHTML = OCTICONS[name]
  return box
}
