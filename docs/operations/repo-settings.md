# GitHub repository settings

Settings that live in GitHub rather than in the repository. Check them when
setting up a fork or a new organisation.

## Branch protection for `main`

Settings → Rules → Rulesets (or Branches → Branch protection rules):

- Require status checks to pass before merging:
  - `CI / Lint, typecheck, test, licences`
  - `Commits / DCO sign-off and commit messages`
  - `Security / CodeQL`
  - `Security / Vulnerable dependencies (OSV-Scanner)`
- Require branches to be up to date before merging.
- Block force pushes and deletion of `main`.
- While there is a single maintainer working directly on `main`
  (see `CLAUDE.md`), direct pushes are allowed; the same checks run on every
  push and must be kept green. Require pull requests once there are more
  contributors.

## Rules for release tags

Settings → Rules → Rulesets → New tag ruleset, target `refs/tags/v*`,
enforcement **Active**: restrict updates and restrict deletions. A release's tag
then always names the commit that was released; servers take images only from the
tag and commit of the release (ADR 0110). Without a bypass list it holds for
administrators too. A mistake in a release is put right with a new release.

## Accounts

Everybody who can push has two-factor authentication, with a passkey or a security
key rather than a code by text message.

## Security

Settings → Code security:

- **Secret scanning** and **push protection**: on.
- **Private vulnerability reporting**: on (referenced from `SECURITY.md`).
- **Dependabot alerts**: on. GitHub then tells the maintainers when a library in
  `pnpm-lock.yaml` or `infra/docker/caddy-image/go.mod` has a known vulnerability.
- **Dependabot security updates**: on. Dependabot then proposes the fixed
  version as a pull request. These two switches are all that is turned on:
  `.github/dependabot.yml` keeps **Dependabot version updates** off
  (`open-pull-requests-limit: 0`), so nothing is proposed but fixes for known
  vulnerabilities (ADR 0111, point 6). "Grouped security updates" stays off:
  one fix, one pull request.
- **Code scanning**: results from the `Security` workflow (CodeQL).

## Actions

Settings → Actions → General:

- Allow only actions pinned to a full commit SHA (all workflows pin by SHA;
  how the pins are kept up to date: "Pinned versions" below).
- Default workflow permissions: **read repository contents**. Workflows ask for
  more per job when needed.

## A proposal from Dependabot

A security update is a pull request like any other: the checks run, and somebody
reads it.

- **The seven days.** A new version waits seven days before it is installed,
  unless it fixes a critical vulnerability
  ([security.md, "Development process"](../security.md#development-process)).
  Dependabot proposes a fix as soon as it is out; its own waiting time
  (`cooldown`) is for version updates only. So the pull request waits, and is
  merged when the version is seven days old. A critical fix gets its entry in
  `minimumReleaseAgeExclude` in the same pull request.
- **Sign-off.** The commit check asks for a sign-off by the commit's author
  (`pnpm commits:check`). Whoever takes the proposal in makes the commit their
  own: check out the branch, `git commit --amend --reset-author -s`, push. That
  person has then read the change and answers for it.
- **Exceptions.** When the fix cannot be taken, the vulnerability goes into
  `osv-scanner.toml` with the reason and a day, as before. The servers show the
  same reason to whoever runs them (`/ops/vulnerabilities`).

## Pinned versions

Nothing changes a version in this repository by itself. Fixes for known
vulnerabilities in libraries are proposed by Dependabot. The rest is pinned, and
is looked through by hand **on the first working day of every month**, and at
once when a vulnerability in one of them is announced:

- **Actions in the workflows** (`uses: owner/action@<commit> # vX.Y.Z`).
  Dependabot gives no warning for an action pinned by its commit, so the pin is
  compared with the action's latest release:

  ```
  grep -rhoE "uses: +[^ ]+@[0-9a-f]{40} # v[0-9.]+" .github | sort -u
  git ls-remote --tags https://github.com/<owner>/<action> | tail
  ```

  Read what is new, then change the commit and the comment together; the commit
  is the one the tag points at (`refs/tags/vX.Y.Z^{}` for an annotated tag).
- **Images** (`image: name:tag@sha256:…` in `infra/docker/compose.yml`, the
  `FROM` lines of the Dockerfiles). The daily scan of the images
  (`image-scan.yml`) says when one has a serious flaw with a fix. The digest of
  a tag: `docker buildx imagetools inspect <name>:<tag>`.
- **Libraries without a known vulnerability** (`catalog:` in
  `pnpm-workspace.yaml`): `pnpm outdated -r`, then one change per library or
  family of libraries, each through the checks. Versions that must move
  together say so in a comment beside them.
- **Node and pnpm** (`.nvmrc`, `packageManager` in `package.json`): the current
  long-term version of Node; tests in `packages/devtools` check that the
  images use the same.

## Apps

No app has the right to write to this repository. Dependabot is GitHub's own.
