# Cue branding

Cue is upstream T3 Code with a thin brand on top. Only what users see, plus the identifiers
that cannot change after release, says Cue. Everything internal stays upstream's, so merges
from upstream stay cheap and upstream clients (such as the Swift iOS client) stay compatible.

**Stays upstream:** the `@t3tools/*` package scope, `T3CODE_*` variable names, type, file and
function names, the `t3` npm package and runtime file names, and the pairing and Connect protocol (`/.well-known/t3/environment`,
`urn:t3:...`, JWT `typ` values, the `t3-code` MCP server key (its `serverInfo` name says Cue), the Codex
`clientInfo`, relay stack and resource names).

## After every upstream merge

```sh
node scripts/apply-branding.ts   # rewrites T3 copy that came back in
node scripts/check-branding.ts   # fails on any other regression; fix those by hand
```

Resolve merge conflicts in rebranded lines by taking upstream's side, then run the codemod. CI runs
the check (`.github/workflows/branding.yml`), and so does the release preflight.

## Identity that must match V1

Installed V1 apps auto-update into this build and keep their macOS permissions, keychain items and
data only while these values stay exactly as V1 shipped them. The single source is
`packages/shared/src/cueIdentity.ts`; `scripts/cue-identity.test.ts` asserts the V1
literals against it and against the electron-builder config.

| Identity                | Value                                                                                        | Set in                                                                                                                                                                                            |
| ----------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| App id, AppUserModelID  | `app.cue.desktop` (dev `.dev`)                                                               | `cueIdentity.ts`, `apps/desktop/src/app/DesktopEnvironment.ts`, `scripts/build-desktop-artifact.ts`, `apps/desktop/scripts/electron-launcher.mjs`                                                 |
| Product name            | `Cue (Alpha)`, nightly `Cue (Nightly)`                                                       | `apps/desktop/package.json`, `scripts/build-desktop-artifact.ts`, `DesktopEnvironment.ts` (`APP_BASE_NAME`)                                                                                       |
| URL schemes             | `cue`, `cue-dev`                                                                             | `apps/desktop/src/electron/ElectronProtocol.ts`, `apps/server/src/httpCors.ts`, `packages/shared/src/codexAuthHandoff.ts`, `packages/shared/src/providerAuthReturnUrl.ts`, build config, launcher |
| Home directory          | `~/.cue`, worktrees `.cue`                                                                   | `apps/desktop/src/app/DesktopStatePaths.ts`, `apps/server/src/os-jank.ts`, `packages/shared/src/devHome.ts`, `scripts/dev-runner.ts`, `.gitignore`                                                |
| Electron profile folder | `Cue`, dev `Cue (Dev)`                                                                       | `apps/desktop/src/app/DesktopUserData.ts`                                                                                                                                                         |
| Local test build        | `app.cue.desktop.localtest`, `Cue Local Test`, `~/.cue-local-test`                           | `apps/desktop/src/app/CueStartupEnvironment.ts`, `DesktopEnvironment.ts`, `DesktopUserData.ts`, build config                                                                                      |
| Demo build (`-demo.N`)  | `app.cue.desktop.demo`, `Cue Demo` (menu bar `Cue`), `~/.cue-demo`                           | `apps/desktop/src/app/CueStartupEnvironment.ts`, `DesktopEnvironment.ts`, `DesktopUserData.ts`, build config                                                                                      |
| Linux names             | executable and WM class `cue`, entry `app.cue.desktop.desktop`                               | `apps/desktop/src/app/DesktopEarlyElectronStartup.ts`, build config                                                                                                                               |
| Package name            | `cue` (NSIS name, updater cache)                                                             | `scripts/build-desktop-artifact.ts`                                                                                                                                                               |
| Update feed             | GitHub releases of `ImLukeF/cue`, stable tags `core-vX.Y.Z`, channels `latest` and `nightly` | `.github/workflows/release.yml`, `scripts/build-desktop-artifact.ts` (`GITHUB_REPOSITORY`), `scripts/resolve-previous-release-tag.ts`                                                             |
| Signing                 | V1's Apple and Azure Trusted Signing secrets; passkey profile optional                       | `.github/workflows/release.yml`, `scripts/build-desktop-artifact.ts`                                                                                                                              |
| Telemetry               | the daily install ping only; no default usage-event host                                     | `apps/server/src/telemetry/AnalyticsService.ts`, `InstallPing.ts`                                                                                                                                 |
| Hosted app URL          | `https://heyparley.app`                                                                      | `packages/shared/src/connectAuth.ts`                                                                                                                                                              |
| Prompt links            | `cue://new`, `https://cue.heyparley.app/new`                                                 | `packages/shared/src/promptLinks.ts`, `apps/web/src/components/promptLinks/`                                                                                                                      |
| Worktree branch prefix  | `cue/`                                                                                       | `packages/shared/src/git.ts`, `packages/contracts/src/settings.ts`                                                                                                                                |
| Release links           | `ImLukeF/cue` releases, `core-v` tags                                                        | `apps/web/src/components/desktopUpdate.logic.ts`                                                                                                                                                  |
| CLI archives            | `ImLukeF/cue` (not published yet, fails closed)                                              | `packages/shared/src/cliRelease.ts`                                                                                                                                                               |

## User-visible copy and artwork

- **Copy:** `scripts/apply-branding.ts` rewrites "T3 Code" to "Cue", "T3 Connect" to
  "Cue Connect", a few "T3 thread/server/home" phrases, and the bare "T3" in the HTML
  render tools' descriptions and errors, in the web app, desktop shell, server, shared packages,
  the relay's push text, and both mobile apps with their native modules, widgets and translations. Rules, scope and the protocol lines it keeps are in
  `scripts/lib/branding.ts`. Comments are left as upstream wrote them.
- **User docs:** the same pass rewrites `docs/user`, plus `~/.t3` to `~/.cue`, app.t3.codes
  to cue.heyparley.app and the `t3` command to `cue`. Upstream's install scripts, package managers
  and release links are edited by hand after a sync; check-branding does not catch them.
- **CLI command:** the desktop app installs the CLI as `cue`, so the CLI says `cue` too. The
  root command name (`apps/server/src/binCli.ts`) and the PATH lookup behind printed commands
  (`apps/server/src/cli/invocation.ts`) are set by hand and pinned by check-branding. The copy
  pass rewrites `t3` before a subcommand, `--help` or a path everywhere in its scope, and the
  program's name in the CLI's own prose (`apps/server/src/cli/`, not its tests). `npx t3`,
  `t3@channel`, the `t3` MCP server and file names stay. A WSL distro has no `cue` launcher, so
  its hint keeps `t3`.
- **Remote access command:** upstream's `t3 up` is `remote` here (`cue remote` for the user). The
  subcommand name is set by hand in `apps/server/src/cli/up.ts` and pinned by check-branding; the
  copy pass rewrites `t3 up` in code and docs. There is no `cue` alias: no release shipped it.
- **Names in code:** `APP_BASE_NAME` in `apps/web/src/branding.ts` and
  `apps/desktop/src/app/DesktopEnvironment.ts` (window titles, about panel, menus), the sidebar and
  Welcome page (`SidebarChrome.tsx`, `WelcomePage.tsx`), `apps/web/index.html`,
  `apps/web/public/manifest.webmanifest`.
- **Repository links:** the GitHub star prompt (`GitHubStarPrompt.tsx`), the startup error
  page's issue and reinstall links (`apps/web/src/lib/bootError.ts`), the Cue Connect
  troubleshooting link (`packages/contracts/src/environmentHttp.ts`) and that guide's "Report a
  problem" link point at ImLukeF/cue or heyparley.app and are pinned by check-branding, as are
  the hosted-app name in the policy and triage client text (cue.heyparley.app). Upstream's copies point at pingdotgg/t3code, so a sync that takes their side
  would have our users star and file issues on T3 Code. Triage (`cue triage` and Triage an
  issue) clones ImLukeF/cue at our release tag
  (`core-v<version>`, or `v<version>` for nightlies and older releases, in
  `apps/server/src/triage/TriageService.ts`), and the playbook (`triagePrompt.ts`, kept
  byte-identical to `.github/triage/PLAYBOOK.md`) searches and files issues there with our
  `.github/ISSUE_TEMPLATE/via-triage.yml`. The suggested command is `cue triage` (`bootError.ts`,
  `useStartTriage.ts`), and the stale service launcher hint (`apps/server/src/cloud/servicePreflight.ts`)
  says to update the desktop app instead of running T3 Code's installer. check-branding pins all of
  these; upstream's versions use pingdotgg/t3code, `v<version>` tags and `npx t3`.
- **Artwork from V1:** `assets/prod/cue-*` and `assets/dev/cue-blueprint-*` (nightly
  uses the blueprint too), wired in `scripts/lib/brand-assets.ts`, `DesktopAssets.ts` and the dev
  launcher; `apps/web/public` favicons; the app icon replaces the T3 wordmark in `T3Wordmark.tsx`;
  the DMG backgrounds in `apps/desktop/resources/dmg`. Upstream's desktop files stay in the tree
  untouched. The mobile icons, splash and widget marks are replaced in place, so take ours in a sync.

## Environment variables

Entry points copy every `CUE_<NAME>` variable to `T3CODE_<NAME>`, and the `CUE_` value
wins when both are set (`packages/shared/src/cueEnv.ts`). They run in `apps/server/src/bin.ts`
and `runCli` in `binCli.ts` (so product entries get them too), the desktop main process
(`CueStartupEnvironment.ts`, which the backend inherits), `scripts/dev-runner.ts`, `scripts/build-desktop-artifact.ts`, and the
repository `.env` loader (`scripts/lib/public-config.ts`) used by builds. Common ones:

| Set                             | Same as                              |
| ------------------------------- | ------------------------------------ |
| `CUE_HOME`                      | `T3CODE_HOME`                        |
| `CUE_PORT`                      | `T3CODE_PORT`                        |
| `CUE_TELEMETRY_ENABLED`         | `T3CODE_TELEMETRY_ENABLED`           |
| `CUE_DISABLE_AUTO_UPDATE`       | `T3CODE_DISABLE_AUTO_UPDATE`         |
| `CUE_DESKTOP_UPDATE_REPOSITORY` | `T3CODE_DESKTOP_UPDATE_REPOSITORY`   |
| `CUE_RELAY_URL`, `CUE_CLERK_*`  | `T3CODE_RELAY_URL`, `T3CODE_CLERK_*` |
| `CUE_DEV_AUTH_TOKEN`            | `T3CODE_DEV_AUTH_TOKEN`              |

## Release and Connect

- `.github/workflows/release.yml` is V1's standalone core release on the v2 tree; upstream's
  `release-desktop.yml` is unused. `deploy-relay.yml` runs only once `RELAY_DOMAIN` or
  `RELAY_API_ZONE_NAME` is set.
- Cue Connect runs upstream's relay as is. See
  [Cue Connect setup](./operations/cue-connect-setup.md).
