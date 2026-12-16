# Contributing to Duskboard

Bug reports, ideas and pull requests are welcome.

- **Bugs and ideas:** open an issue. For a bug, say how you run Duskboard (Docker, from source, desktop app), what you
  did, what you expected and what happened.
- **Security problems:** don't open an issue. See `SECURITY.md`.
- **Pull requests:** for anything larger than a small fix, open an issue first so we can agree on the approach.

## Contributor Licence Agreement

Every pull request needs the contributor's agreement to `CLA.md`, given once by ticking the box in the pull request
template. You keep the copyright in your work. The agreement lets the maintainer ship your contribution in the free
AGPL edition and in the paid editions alike, from one codebase. A pull request without it can't be merged.

## Development

You need Node.js 24 (for its built-in `node:sqlite`).

```sh
npm ci
npm run server        # builds the web app and starts the server on http://localhost:8080
npm run dev           # the web app alone, saving to the browser (no server)
npm start             # the desktop app (Electron)
npm run dist          # the desktop app's installers for this system, in out/installers
```

Before sending a pull request:

```sh
npm run build         # type-checks, then builds site/ (shareable) and dist/ (seeded with src/seed.ts)
npm test              # model, server, repo sync and planning-block tests
npm run test:browser  # Playwright: the board, landing page, server and desktop app (needs Google Chrome)
```

`src/seed.ts` is a made-up plan the tests depend on. Keep real names and data out of it.

## Where things are

| Path | What it is |
|---|---|
| `src/model.ts` | The board: types, validation, filters, merging changes (`planDiff`, `applyDiff`) and the AI tools (`applyAgent`) |
| `src/todo.ts` | Reading, writing and three-way merging the Duskboard block in a repo's `TODO.md` or `PLAN.md` |
| `src/*.tsx` | The web app, used by the browser, the server and the desktop app |
| `server/` | The server: SQLite (`node:sqlite`), sign-in, live updates (SSE), the AI endpoint and backups |
| `electron/main.js` | The desktop app: opens the server's page and syncs planning blocks in local repos |
| `electron/updates.js` | The installed desktop app updating itself from GitHub releases |
| `electron/mcp.js` | The MCP server that gives Claude Code and other AI assistants the board's tools |
| `electron/build.mjs`, `electron-builder.js` | Bundling the desktop app's shell into `out/app`, and packing it into installers |
| `tests/` | `*.test.ts` run with `node --test`; `*.spec.ts` run with Playwright |

## Releasing

1. Change `version` in `package.json`, and commit it.
2. Tag the commit `v<version>`, such as `v0.2.0`, and push the tag.

`.github/workflows/release.yml` then publishes the server's image to GitHub Packages. It also builds the desktop app
on Windows, macOS and Linux. Each upload goes to a draft GitHub release for the tag: the installers, and the
`latest.yml`, `latest-mac.yml` and `latest-linux.yml` files that installed apps check. Once every platform has
uploaded, the workflow publishes the release, and installed apps pick it up within four hours. The release notes are
generated from the commits. To write them yourself, create a draft release for the tag before you push it. The
workflow uses that draft as it is.

Installed apps read releases without signing in to GitHub, so updates reach them only while this repository, or
whichever repository `publish` in `electron-builder.js` names, is public.

### Signing

The desktop builds are signed only when these repository secrets are set. Without them, they are built and published
unsigned.

| Secret | What it is |
|---|---|
| `MAC_CSC_LINK`, `MAC_CSC_KEY_PASSWORD` | A "Developer ID Application" certificate, as a base64 `.p12`, and its password |
| `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` | The Apple account that notarizes the Mac app, an app-specific password for it, and its team |
| `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD` | A Windows code-signing certificate, as a base64 `.pfx`, and its password |

- **macOS:** a Mac installs updates only to an app that is signed with a Developer ID and notarized. Gatekeeper also
  blocks an unsigned app at first launch, until it is allowed in System Settings → Privacy & Security. Signing needs the Apple Developer Program.
- **Windows:** unsigned, the installer and its updates work, but SmartScreen warns about the download until it is
  signed, and for a while after with a new certificate. Code-signing certificates now come on hardware tokens or
  through cloud signing services. To sign that way, add `win.azureSignOptions` (Azure Trusted Signing) or a custom
  `win.sign` to `electron-builder.js`, in place of the two secrets.

Keep the `RunAsNode` Electron fuse on, its default: AI apps start the installed app's MCP server with
`ELECTRON_RUN_AS_NODE=1`.
