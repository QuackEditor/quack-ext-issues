# Issues & Pull Requests

Search, discuss and manage GitHub and GitLab issues and pull requests in [Quack](https://github.com/QuackEditor/Quack). GitHub Enterprise and self-managed GitLab are supported.

## Install

Use Quack with extension API 16 or later. Open **Settings → Extensions**, search for **Issues & Pull Requests** and choose **Install**. Review the repository and permissions before confirming.

To install from Git, choose **Extensions: Install from Git** and enter [`https://github.com/QuackEditor/quack-ext-issues.git`](https://github.com/QuackEditor/quack-ext-issues.git).

## Use

Open the command palette and choose **Issues & Pull Requests: Show Issues** or **Issues & Pull Requests: Show Pull Requests**. Select a row to read the conversation in a tab. Right-click for **Open in Right Sidebar** or **Read as Markdown**. The tab and sidebar share one conversation. Quack falls back to Markdown when the WebView helper is unavailable.

### Find closed issues and pull requests

Click the check mark in either list header to show closed items. Click the dot to return to open items. GitHub includes merged requests in its closed list. GitLab has a separate merged state. Merged requests appear in purple.

Click the magnifying glass to pick **Open**, **Closed**, **Merged** (requests only) or **All**. Enter search terms, or leave the field empty to see everything in that state. Each list remembers its filter per project and repository. Use **Load more** for older results.

### Discuss and manage

- Click **+** in a list to create an issue or pull request. Write multiline Markdown and use **Preview** before submitting. Quack saves new posts and reply drafts in project storage.
- Reply, edit text, add reactions, close or reopen an item. Click the gear by **Assignees**, **Labels** or **Milestone** to edit it. In a narrow view, open **Details** first. Use a GitHub milestone number or GitLab milestone ID. Clear a field and save to remove its values.
- Quack asks before sending each change. The service decides which actions your account may perform. Very long threads link to the remaining replies in the browser.
- The conversation loads public avatar thumbnails from `avatars.githubusercontent.com` and GitLab.com uploads as they come into view. Image requests never include your login. Initials appear when an image is unavailable, including for self-hosted services and third-party avatar hosts. Images in Markdown stay blocked.

### Choose a repository

Quack prefers the project's `upstream` remote, then `origin`. Use **Choose Repository** to switch. For an unfamiliar server, Quack asks once which service it runs.

### Work with pull requests

- **Files changed** opens a read-only native diff without checking out the branch. Click a file heading to fold it, press **F7** or **Shift+F7** to move between changes, and use **Find** to search code and comments. Open **Files changed** again to refresh the same tab.
- Inline review comments and replies appear below the lines they discuss. Outdated or unmatched comments appear at the end of their file. To write a review or read changes beyond the preview limits (500 files, 3,000 rows per file, 1 MiB total), use **Open in browser**.
- Right-click a pull request and choose **Check Out** to fetch it into `pr/<number>`. Quack keeps commits that exist only on your machine.
- Choose **Create Pull Request** to review the branch and account. If the branch needs a push, Quack offers a push review first.
- **Checks** shows jobs and links to their logs. Pending checks refresh each minute while an open request is visible. Click a failed or running count in the status bar to return to the conversation.
- Use **Merge** or **Enable auto-merge** on a ready request. GitHub uses a merge commit. GitLab uses the project's merge policy. After merging, **Delete remote branch** is separate and checks the source branch still points to the merged head. Fork, target and default branches are excluded.
- Without WebViews, use **Create Pull Request with Prompts**, **Create Issue**, checkout and the read-only Markdown view.

<details>
<summary>Preview an issue thread and pull request checks in a sample project</summary>

<img width="1100" src="assets/issue-replies-2x.png" alt="Issue and replies in Quack">
<img width="1100" src="assets/pull-request-checks-2x.png" alt="Pull request and build checks in Quack">

</details>

## Tokens

You can browse public projects on GitHub and GitLab without signing in. GitLab requires a login to read replies. **Sign In** offers an existing `gh` or Git login, or asks for a token.

| Service | What the token needs |
|---|---|
| GitHub, other people's public repositories | A classic token with `public_repo`. Fine-grained tokens can't open pull requests there. |
| GitHub, your own repositories | Read Checks and Commit statuses. Grant write access to Issues, Pull requests or Contents as needed for editing, merging or branch deletion |
| GitLab | `read_api` to read, `api` for writes |

## Add a service

Write a file like [github.ts](src/providers/github.ts) that implements `Provider`, then add it to `services` in [repository.ts](src/repository.ts) and to `accounts` in [quack.json](quack.json). Test it with `quack-ext test .`.

## Development

Run `bun install --frozen-lockfile` and `bun run build` after editing `web/`. Commit the generated standalone `dist/conversation.html` with its TypeScript source. The build bundles [Marked](dist/licenses/marked.txt), [DOMPurify](dist/licenses/dompurify.txt) and [Octicons](dist/licenses/octicons.txt). Run `quack-ext check . --json` and `quack-ext test . --json` before committing.

Inline code review and approving requests are outside this version.
