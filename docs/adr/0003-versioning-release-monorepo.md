# 3. Versioning & release for the monorepo

Date: 2026-09-01

## Status

Accepted.

Part of the alignment of `fhir-mapbuilder` engineering practices on the reference
repository `davidouagne/datahub-healthdcat-ap-exporter` (spec #80, wayfinder map
#66). Companion records: 0001 (commit policy), 0002 (CI/CD chain). Implements
ticket #87 (T8).

## Context

Releases were manual: a hand-pushed `v*` tag triggered the old `release.yml`
(package the `.vsix`, attach it to a GitHub Release), and publication to the VS
Code Marketplace was a separate `workflow_dispatch` (`publish.yml`). Nothing
published to Open VSX. Versions had already drifted — `pom.xml` `1.5.0` vs
`package.json` `1.6.0` — and `CHANGELOG.md` was kept by hand.

The monorepo ships a **single user-facing artefact**, the VS Code extension. The
Java module `fhir-mapbuilder-validation` is bundled inside the `.vsix` as a jar;
its version only needs to move in lockstep with the extension.

## Decision

### release-please, manifest mode, `linked-versions`

Automated with [release-please](https://github.com/googleapis/release-please)
driven by `release-please-config.json` + `.release-please-manifest.json` at the
repo root.

**A local `npx release-please … --dry-run` was run before settling the config**
(acceptance criterion of #87). Findings:

- release-please 17.x **rejects `../` path segments** in both `changelog-path`
  and `extra-files` (`Error: illegal pathing characters in path:
  vscode-extension/../CHANGELOG.md`). The spec's first choice — a single
  `vscode-extension` package reaching up to `../CHANGELOG.md` and
  `../fhir-mapbuilder-validation/pom.xml` — is therefore **not viable**.
- The documented fallback is used instead: the **`linked-versions` plugin** with
  two components, `ext` and `val`.
- Output naming confirmed: `release-please-action` prefixes every output with the
  package path, so the extension's flag is
  **`vscode-extension--release_created`** (not `release_created`). `release.yml`
  guards on exactly that.
- The Maven version bump is done by release-please's native `maven` strategy,
  which touches **only `/project/version`** — the inherited
  `<parent><version>` (`spring-boot-starter-parent` `3.5.16`) is left alone. The
  fragile hand-written xpath the spec worried about is not needed. (Verified on a
  throwaway release PR opened against the feature branch, then discarded.)

`release-please-config.json`:

| Key | Value | Why |
|---|---|---|
| `bootstrap-sha` | `b92a3e0…` (adoption HEAD) | Fallback baseline. In practice the existing `v1.6.0` git tag is the baseline, so no changelog is generated retroactively either way. |
| `separate-pull-requests` | `false` | One release PR for both components. |
| `signoff` | `github-actions[bot] <…>` | Every release commit carries a DCO trailer, so `dco` / `commitlint` pass with no bot bypass (ADR 0001). |
| `plugins[].linked-versions` | `groupName: fhir-mapbuilder`, `components: [ext, val]` | `val` always gets `ext`'s version. |
| package `vscode-extension` | `release-type: node`, `component: ext`, `package-name: fhir-mapbuilder`, `include-component-in-tag: false`, `bump-minor-pre-major: false` | Tags are `vX.Y.Z` with no component prefix. |
| package `fhir-mapbuilder-validation` | `release-type: maven`, `component: val`, `skip-github-release: true`, `skip-snapshot: true` | Bumps `pom.xml`; no second GitHub Release/tag, no Maven `-SNAPSHOT` follow-up PR. |

`.release-please-manifest.json` starts both components at `1.6.0`.
`fhir-mapbuilder-validation/pom.xml` `<version>` was realigned `1.5.0 → 1.6.0` in
the same change.

### `CHANGELOG.md` moved under `vscode-extension/`

release-please writes each component's changelog **inside that component's
directory** and cannot be pointed elsewhere (the `../` rejection above). The
canonical changelog is now `vscode-extension/CHANGELOG.md`; the `git mv`
preserved its history. Bonus: `vsce package` picks it up, so the Marketplace
"Changelog" tab is populated for the first time. The `val` component gets its own
short `fhir-mapbuilder-validation/CHANGELOG.md` on the first automated release —
accepted as a minor artefact of the two-component layout.

PRs still must not touch any `CHANGELOG.md` by hand (ADR 0001, `CONTRIBUTING.md`).

### `.github/workflows/release.yml`

Replaces the old `release.yml` (tag) **and** `publish.yml` (dispatch), both
deleted.

- `on: push` to `main`; `permissions: {}` at workflow level; `concurrency:
  { group: release, cancel-in-progress: false }` — one release at a time, never
  cancel a run that may be mid-publish.
- Every job past `release-please` is guarded by
  `if: needs.release-please.outputs['vscode-extension--release_created'] == 'true'`
  and declares minimal `permissions:`.

| Job | Needs | Permissions | Environment | Role |
|---|---|---|---|---|
| `release-please` | — | `contents: write`, `pull-requests: write`, `issues: write` | — | Open/maintain the release PR; on merge, cut the tag + GitHub Release. |
| `build` | `release-please` | `contents: write` | — | Checkout the tag (`persist-credentials: false`), `mvn -B package -DskipTests`, bundle the jar, `vsce package`, `gh release upload` the `.vsix` + jar, `upload-artifact` the `.vsix`. **No re-test** — ci.yml already gated the release PR at merge. |
| `publish-marketplace` | `build` | `contents: read` | `vscode-marketplace` | `download-artifact` (**pinned by SHA**), `vsce publish --packagePath *.vsix -p "$VSCE_PAT"`. |
| `publish-openvsx` | `build` | `contents: read` | `open-vsx` | `download-artifact` (**pinned by SHA**), `ovsx publish *.vsix -p "$OVSX_PAT"`. Runs in parallel with `publish-marketplace`. |
| `smoke` | `publish-marketplace`, `publish-openvsx` | `{}` | — | `continue-on-error: true`; retries `vsce show` + an Open VSX API probe. A lagging registry does not fail the release. |

### PAT debt — due 2026-12-01

**Both** publish jobs authenticate with a Personal Access Token, not OIDC:

- `publish-marketplace` — `secrets.P_A_T`, exposed as `VSCE_PAT`. The VS Code
  Marketplace has no OIDC trusted publishing.
- `publish-openvsx` — `secrets.OVSX_PAT`. Open VSX trusted publishing is not a
  shipped self-serve feature yet (the `/user-settings/trusted-publishers` page
  is empty and `ovsx` 1.1.1 exposes only `--pat`), so the T8 plan's
  `--trusted-publishing` invocation was dropped for a PAT, mirroring the
  Marketplace side.

Tracked debt: **revisit by 2026-12-01** — move each registry to trusted
publishing if it has shipped by then; otherwise rotate both PATs and re-confirm
their scope (`Marketplace: Publish` only for the Azure DevOps PAT; a
namespace-scoped token for Open VSX).

### Manual prerequisites (outside #87, before the first real release)

- **Open VSX**: create an Eclipse account, sign the Publisher Agreement, ensure
  the `aphp` namespace exists (`ovsx create-namespace aphp`) and the publishing
  account can write to it (`ovsx verify-pat aphp`), then add the token as the
  `OVSX_PAT` secret on the `open-vsx` environment.
- **GitHub environments** `vscode-marketplace` (`P_A_T`) and `open-vsx`
  (`OVSX_PAT`) must exist with their secret and required reviewer.

## Consequences

- A merge to `main` either updates the standing release PR or, if that PR is the
  one being merged, ships a release end to end (tag → GitHub Release assets →
  Marketplace + Open VSX → smoke).
- `pom.xml` and `package.json` versions can no longer drift — `linked-versions`
  moves them together.
- The first automated release produces a one-line reformat of the `<project>`
  opening tag in `pom.xml` (release-please's XML serializer collapses the
  attributes onto one line). Cosmetic, valid XML, not formatter-checked.
- The release bot's commit (`chore(main): release …`) is signed off and
  Conventional, so it passes `dco` / `commitlint` with no special-casing.

## Alternatives considered

- **Single `vscode-extension` package with `../` paths.** The spec's first
  choice; rejected because release-please 17.x rejects `../` in path options
  (dry-run).
- **A third `simple` component at the repo root just to own `CHANGELOG.md`.**
  Rejected: the spec's fallback is explicitly two components, and moving the
  changelog next to the extension it documents is cleaner and feeds the
  Marketplace changelog tab.
- **Keep the manual tag + dispatch.** Rejected: it is the source of the version
  drift and the hand-maintained changelog this record removes.
- **OIDC trusted publishing to Open VSX** (as T8 planned, and as the reference
  repo does for PyPI). Rejected for now: Open VSX exposes no trusted-publisher
  configuration and `ovsx` has no OIDC path, so it is not usable. Revisit with
  the PAT debt above.
- **Marketplace PAT stored per-environment with no expiry tracking.** Rejected:
  the debt is recorded here with a review date instead.

## Amendments

### 2026-09-03 — the release PR runs CI via a self-kick, not a token

Discovered during the first real release (`v1.7.0`, wayfinder map #109): this
record assumed "`ci.yml` gated the release PR at merge". It did not. GitHub does
not trigger workflows from events authored by the workflow `GITHUB_TOKEN`, so
the release-please PR never ran `ci.yml` / `commit-policy.yml` and sat `BLOCKED`
on the `main` ruleset's required checks. `v1.7.0` shipped only after a manual
close/reopen of the PR.

Two token-based fixes were considered and dropped:

- **GitHub App token** for `release-please-action` (its own recommended fix).
  Rejected: `aphp` org policy blocks App creation/installation for non-owners,
  and the driver is repo admin, not org owner.
- **Fine-grained PAT** scoped to this repo, passed as `token:`. Rejected: same
  org policy can gate fine-grained PATs targeting org resources, and it adds a
  long-lived, human-tied secret to the PAT debt above.

Fix (option D, no new secret): the `release-please` job in `release.yml`, after
running the action, re-triggers `ci.yml`, `commit-policy.yml` and (since
2026-09-20, when ADR 0002 moved it to its own workflow) `dependency-review.yml`
against the release PR's head branch with `gh workflow run` (`workflow_dispatch` is the one
event that fires even from a `GITHUB_TOKEN` context). The dispatched runs report
their check contexts on the branch HEAD SHA, which is the PR HEAD SHA, so the
`main` ruleset's required checks resolve. The step is guarded by
`steps.release.outputs.pr` — it fires only when a release PR was opened or
updated, and re-fires on every `main` push that updates it. Needs `actions:
write` on the job.

On the release PR the six `ci.yml` validation jobs run for real. The remaining
required contexts — `dependency-review`, `dco`, `commitlint` (and `pr-title`
until it was removed on 2026-10-06, see ADR 0001) — are guarded to
`pull_request` and are therefore *skipped* on
the `workflow_dispatch` run; GitHub treats a skipped required check as passing.
This is acceptable: the release-please commit's DCO trailer and Conventional
form are guaranteed structurally by `signoff` + `chore(main): release …` in
`release-please-config.json` (see Consequences), not by re-running `dco` /
`commitlint` on it. If a future GitHub change stops treating skipped required
checks as passing, the contingency is to run those three jobs for real under
`workflow_dispatch` (rework their `if:` guards and derive base/head SHAs from
`main`..the release branch).

### 2026-09-02 — the `smoke` job asserts Open VSX only

The `smoke` job required *both* registries to surface the new version within its
~5-minute poll. The VS Code Marketplace gallery API lags 15–60 min behind a
successful `vsce publish`, so `smoke` went red on every release for a
non-problem. It now hard-asserts only **Open VSX** (surfaces in ~1 min) and logs
Marketplace as an advisory `::notice::` that never fails the job — the
`publish-marketplace` job's success already proves the upload. (Wayfinder #109.)

### 2026-09-03 — one release-please component, not two linked ones

The `linked-versions` + two-component (`ext` / `val`) setup above had two
structural faults, both hit during `v1.7.0` (wayfinder #129):

1. **Lockstep was not enforced.** `linked-versions` only syncs components that
   *both* have a release candidate, so a one-sided change left the other behind
   — in both directions. `v1.7.0` was `val`-only and needed a `Release-As:`
   footer on a throwaway `vscode-extension/` commit (PR #125) to drag `ext`
   along; a later `val`-only patch was proposed alone (PR #127, closed). The
   Consequences section's "can no longer drift" was false.
2. **`val` was not tagged.** `skip-github-release: true` on `val` meant no
   `val-v*` tag, so release-please lost `val`'s anchor, rescanned from
   `bootstrap-sha`, and re-proposed shipped fixes. Worked around by
   hand-creating `val-v1.7.0`.

Fix: **collapse to a single release-please component** rooted at the repo
(`"."`), `release-type: simple`, `include-component-in-tag: false` (so the tag
stays `v<version>` and the existing `v1.7.0` is still the anchor). It bumps
`vscode-extension/package.json` + `package-lock.json` and
`fhir-mapbuilder-validation/pom.xml` through `extra-files` (JSON `$.version` /
`$.packages[''].version`; XML xpath on the project `<version>`). Because the
component's path is `"."`, commits under *either* directory drive the single
version — the drift is now mechanically impossible, not merely intended, and
there is no second component to anchor or tag. `linked-versions` and the `val`
package are gone; `.release-please-manifest.json` has one key (`"."`).
`fhir-mapbuilder-validation/CHANGELOG.md` is frozen at 1.7.0 with a pointer;
all notes now land in `vscode-extension/CHANGELOG.md` (Marketplace changelog
tab), `val`-scoped commits included — a validation fix *is* a change to the
shipped product. `release.yml` reads the now-unprefixed
`release_created` / `tag_name` action outputs. The hand-created `val-v1.7.0`
tag is left as a historical marker; no new `val-v*` tags are cut.

Validated with `release-please release-pr --dry-run` (the `.` component anchors
to `v1.7.0`, a `val`-only `fix:` bumps the single version, all four extra-file
updaters resolve). The old **Consequences** bullet "versions can no longer
drift — `linked-versions` moves them together" now holds for a different reason:
there is only one version.

### 2026-09-20 — shipped-dependency bumps produce a release

A Matchbox bump ships in the `.vsix` (the validation jar embeds
`matchbox-engine`) but never produced a release: Dependabot prefixed every bump
`build(deps)`, release-please hides `build` by default, and it opens a release
PR **only when the generated release notes are non-empty**
(`No user facing commits found … skipping`, release-please 17.11.2,
`strategies/base.js`). Visibility in the changelog is what triggers a release,
not the commit type. Checked with the real library on fake Dependabot commits:
`build(deps)` and `build(deps-dev)` → skipped; `fix(deps)` → release PR; with the
`build` section made visible, `build(deps-dev): bump spotless` opens one too.

- **Mechanism:** `dependabot.yml` sets `prefix: "fix"` for **production**
  dependencies (Maven and npm) and keeps `prefix-development: "build"`; GitHub
  Actions stay `build`. A shipped-dependency bump is a `fix(deps)` and opens a
  patch release PR; tooling opens none. The release PR stays behind a manual
  merge, so nothing is published automatically; auto-merged patch bumps only
  update it.
- **Scope:** everything that ends up in the `.vsix` — the Maven production
  dependencies (Matchbox, OpenTelemetry, Spring Boot, `commons-io`, …) and the
  extension's runtime dependencies (`axios`, `semver`, `tar`, `yaml`, bundled
  into `dist/extension.js` by esbuild). The prefix is per ecosystem, not per
  dependency, so "Matchbox only" is not expressible.
- **Matchbox isolated:** excluded from the Maven `prod-minor-patch` group, so its
  PR is always individual (`bump health.matchbox:matchbox-engine from X to Y`)
  and its changelog line names it. It stays a production minor, never
  auto-merged.
- **Convention:** a manual commit that changes a shipped dependency (a CVE pin
  such as the Tomcat one) is also a `fix(deps)` (`CONTRIBUTING.md`).
- **`typescript-eslint` moved to `devDependencies`.** It was listed under
  `dependencies` but is only used by `eslint.config.js`, never imported by
  `src`. With the `fix` prefix its frequent bumps would have opened false
  releases. Lockfile: only `"dev": true` flags and the root dependency block
  change.

**Rejected: making the `build` changelog section visible** (the reference repo's
ADR 0004). It would open a release PR for every tooling bump (spotless, spotbugs,
mocha, Actions) and, because merge commits carry the PR title as their body and
release-please parses both the merge commit and the branch commit, every
Dependabot line would appear twice in the changelog.

**Not verifiable locally:** a `dependabot.yml` cannot be replayed. Confirmation
comes from the next Monday Dependabot run — production bumps titled
`fix(deps): …`, development and Actions bumps still `build(…)`, a Matchbox bump
as its own PR, and a `fix(deps)` merge updating the release PR.

### 2026-09-20 — manual replay by tag, version guard, job timeouts

Aligned on the reference repo `davidouagne/datahub-yaml-source`, which already
replays a failed release against an existing tag. Three weaknesses of
`release.yml` here:

1. **The recovery path published the wrong code.** `workflow_dispatch` with
   `dry_run: false` checked out `tag_name || github.sha`, i.e. the `HEAD` of
   `main` when there was no tag. A recovery after a partial failure would have
   published unreleased code under the version of the last tag.
2. **Nothing checked that what is built matches the tag** before something left
   for a registry.
3. **No `timeout-minutes`**: a hung build or registry call ran until the 6 h
   default.

Changes to `release.yml`:

- **`publish_tag` input** (`vX.Y.Z`, validated, must exist). Without it the
  dispatch is a rehearsal on `HEAD` and **never publishes**: `dry_run: false`
  without a tag is refused outright, and the two `publish-*` jobs also require
  `publish_tag != ''`. With it, `build` checks out that tag. `dry_run` stays
  `true` by default, so a replay is a rehearsal unless `dry_run: false`. The
  `release-please` job stays skipped on dispatch: nothing touches the release PR,
  the tag or the Release.
- **Full replay** (`publish_tag` + `dry_run: false`): the `.vsix` and jar are
  re-uploaded to the existing GitHub Release (`--clobber`, idempotent), both
  registries are published, then `smoke` runs. On `dry_run: true` there is no
  Release upload, no publication and no `smoke`. `smoke` now runs when both
  `publish-*` jobs succeeded (`!cancelled()`, because `release-please` is skipped
  on dispatch and the implicit `success()` would skip it).
- **Version/tag guard**, blocking, in `build` right after checkout and before any
  packaging, whenever a tag is present (real release or replay; skipped on a
  tag-less rehearsal): `vscode-extension/package.json` `version` and
  `fhir-mapbuilder-validation/pom.xml` `/project/version` must equal the tag, and
  after `vsce package` the file must be named `<name>-<tag version>.vsix`. The
  error names the offending file. Both are bumped by release-please
  `extra-files`, so a mismatch means a tag on an inconsistent commit.
- **Timeouts**, sized on the measured durations of release v1.7.2 (run
  `34134788235`): `release-please` 5 min (12 s), `build` 15 (124 s),
  `publish-marketplace` 10 (64 s), `publish-openvsx` 10 (26 s), `smoke` 20
  (507 s, its Open VSX loop waits up to 10 min). `smoke` stays
  `continue-on-error`.

The dispatch inputs and the three guard steps were exercised locally by running
the scripts extracted from `release.yml` against fabricated files (14 cases:
valid and refused combinations, injection attempt, mismatching `package.json`,
`pom.xml` and `.vsix` name); `actionlint` reports nothing beyond three
pre-existing `SC2035` info-level notes. The rehearsal and replay runs are
`dry_run: true` dispatches on the change's branch.

**Not adopted from the reference:** OIDC trusted publishing. The Marketplace has
none, and Open VSX has no self-serve trusted-publisher setup with `ovsx` (see the
PAT debt above). Requiring the replay tag to be an ancestor of `main` was also
left out: the reference does not either, and pushing a tag already needs write
access. The reference's visible `build`/`chore`/`ci` changelog sections were
rejected for another reason — see the amendment above on shipped-dependency
bumps.

### 2026-12-07 — a release run that never started needs a new push to `main`

The `push` run of `release.yml` on the 1.12.1 release commit (run
`47899874396`) ended in `startup_failure`: no job, no log, and GitHub refuses to
re-run it ("cannot be retried"). CodeQL failed the same way on that commit,
while both workflow files were unchanged since their last green run ten minutes
earlier, which points to a transient platform fault. `release-please` never ran,
so neither the `v1.12.1` tag nor its Release existed, and the merged release PR
kept its `autorelease: pending` label.

The replay path above does not cover this case: a dispatch always skips
`release-please`, and `publish_tag` must name an existing tag.

**Recovery:** push any commit to `main` through a normal PR, for example a
`docs:` commit, which is not releasable and opens no new release PR. On that
push `release-please` finds the pending release PR, creates the tag and the
Release, and `build` → `publish-*` → `smoke` follow as on any release. Do not
create the tag by hand: release-please creates the tag together with the Release
and relabels the PR `autorelease: tagged`, and a hand-made tag skips that step.
