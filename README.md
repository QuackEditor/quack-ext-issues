# Issues & Pull Requests

Browse GitHub and GitLab issues, read replies and see which checks passed on a pull request in [Quack](https://github.com/QuackEditor/Quack). You can also check out a branch or open a pull request. GitHub Enterprise and self-managed GitLab are supported.

## Install

Open **Settings → Extensions**, search for **Issues & Pull Requests** and choose **Install**. Review the repository and permissions before confirming.

To install from Git, choose **Extensions: Install from Git** and enter [`https://github.com/QuackEditor/quack-ext-issues.git`](https://github.com/QuackEditor/quack-ext-issues.git).

## Use

Open the command palette and choose **Issues & Pull Requests: Show Issues** or **Issues & Pull Requests: Show Pull Requests**. Select a row to read the conversation.

### Choose a repository

Quack prefers the project's `upstream` remote, then `origin`. Use **Choose Repository** to switch. For an unfamiliar server, Quack asks once which service it runs.

### Work with pull requests

- Right-click a pull request and choose **Check Out** to fetch it into `pr/<number>`. Quack keeps commits that exist only on your machine.
- Choose **Create Pull Request** to review the branch and account. If the branch needs a push, Quack offers a push review first.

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
| GitHub, your own repositories | A fine-grained token that can read Issues, Checks and Commit statuses, and write Pull requests |
| GitLab | `read_api` to read, `api` to create merge requests |

## Add a service

Write a file like [github.ts](src/providers/github.ts) that implements `Provider`, then add it to `services` in [repository.ts](src/repository.ts) and to `accounts` in [quack.json](quack.json). Test it with `quack-ext test .`.

Not yet supported: merging, reviews and comments.
