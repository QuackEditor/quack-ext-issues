# Issues & Pull Requests

Browse GitHub and GitLab issues, read replies and see which checks passed on a pull request in [Quack](https://github.com/QuackEditor/Quack). You can also check out a branch or open a pull request. GitHub Enterprise and self-managed GitLab are supported.

## Install

Open **Settings → Extensions → Discover**, search for **Issues & Pull Requests** and choose **Install**. Review the repository and permissions before confirming.

You can also choose **Extensions: Install from Git** and enter `https://github.com/QuackEditor/quack-ext-issues.git`.

## Use

In the command palette, choose **Issues & Pull Requests: Show Issues** or **Issues & Pull Requests: Show Pull Requests**. Select a row to read it. Right-click a pull request to check it out.

<details>
<summary>Preview an issue thread and pull request checks in a sample project</summary>

<img width="1100" src="assets/issue-replies-2x.png" alt="Issue and replies in Quack">
<img width="1100" src="assets/pull-request-checks-2x.png" alt="Pull request and build checks in Quack">

</details>

- It reads the project's remotes and prefers `upstream`, then `origin`. **Choose Repository** picks another one. For a server that it doesn't know, it asks once what runs there.
- Public projects on github.com and gitlab.com need no login. **Sign In** offers a login that `gh` or Git already has, or asks for a token.
- An issue opens with all of its replies, each under its author. GitLab only shows replies after you sign in.
- **Check Out** fetches into a branch named `pr/<number>` and never overwrites commits that only you have.
- **Create Pull Request** offers Quack's push review first if the branch isn't up to date on the server. Quack then shows what it sends and as whom.

## Tokens

| Service | What the token needs |
|---|---|
| GitHub, other people's public repositories | A classic token with `public_repo`. Fine-grained tokens can't open pull requests there. |
| GitHub, your own repositories | A fine-grained token that can read Issues, Checks and Commit statuses, and write Pull requests |
| GitLab | `read_api` to read, `api` to create merge requests |

## Add a service

Write a file like [github.ts](src/providers/github.ts) that implements `Provider`, then add it to `services` in [repository.ts](src/repository.ts) and to `accounts` in [quack.json](quack.json). Test it with `quack-ext test .`.

Not yet supported: merging, reviews and comments.
