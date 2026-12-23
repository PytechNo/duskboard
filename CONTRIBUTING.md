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
| `electron/git.js`, `src/clones.ts` | The Repos page's checks, updates and clones, and its rules for what is safe to update |
| `electron/updates.js` | The installed desktop app updating itself from its download address |
| `electron/mcp.js` | The MCP server that gives Claude Code and other AI assistants the board's tools |
| `electron/build.mjs`, `electron-builder.cjs` | Bundling the desktop app's shell into `out/app`, and packing it into installers |
| `tests/` | `*.test.ts` run with `node --test`; `*.spec.ts` run with Playwright |

## Releasing

1. Change `version` in `package.json`, and commit it.
2. Tag the commit `v<version>`, such as `v0.2.0`, and push the tag.

`.github/workflows/release.yml` then publishes the server's image to GitHub Packages. It also builds the desktop app
on Windows, macOS and Linux, and adds each platform's files to a draft GitHub release for the tag: the installers, and
the `latest.yml`, `latest-mac.yml` and `latest-linux.yml` files that name them. Once every platform is built, the
workflow copies the files to the download address, installers first and the `latest*.yml` files last, and publishes
the release. Installed apps pick up the new version within four hours. If any platform fails, nothing reaches the
download address. The release notes are generated from the commits. To write them yourself, create a draft release
for the tag before you push it. The workflow uses that draft as it is.

### The download address

Installed apps look for updates at one public address, the same for every copy, whichever server it connects to:
your hosted service or a self-hosted one. The address is built into each copy, so choose one you'll keep, on your own
domain, such as `https://download.example.com/desktop`. Behind it can be any S3-compatible storage: Cloudflare R2,
which charges nothing for downloads, AWS S3, Backblaze B2. The repository and its releases can stay private.

Set these under the repository's **Settings → Secrets and variables → Actions**:

| Name | Kind | What it is |
|---|---|---|
| `DUSKBOARD_UPDATE_URL` | Variable | The public address, such as `https://download.example.com/desktop` |
| `UPDATES_S3_TARGET` | Variable | The bucket and folder behind it, such as `s3://downloads/desktop` |
| `UPDATES_S3_ENDPOINT` | Variable | The storage's S3 endpoint, such as `https://<account id>.r2.cloudflarestorage.com` for R2. None for AWS S3 |
| `UPDATES_S3_REGION` | Variable | The bucket's region. Leave it out for R2, which uses `auto` |
| `UPDATES_ACCESS_KEY_ID`, `UPDATES_SECRET_ACCESS_KEY` | Secrets | A key that can write to that bucket, and nothing else |

With Cloudflare R2: create a bucket, connect your domain to it under the bucket's **Settings → Custom Domains**, and
create an R2 API token with **Object Read & Write** on that bucket only. The token's access key ID and secret are the
two secrets.

Without `DUSKBOARD_UPDATE_URL`, the installers are built and published but don't update themselves. Without
`UPDATES_S3_TARGET`, nothing is uploaded: the files are only on the GitHub release. That's enough for a public fork,
whose `DUSKBOARD_UPDATE_URL` can be `https://github.com/<owner>/<repo>/releases/latest/download`.

The first copy of a new address has to be installed by hand. Copies built without it, or for another address, don't
look there.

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
  `win.sign` to `electron-builder.cjs`, in place of the two secrets.

Keep the `RunAsNode` Electron fuse on, its default: AI apps start the installed app's MCP server with
`ELECTRON_RUN_AS_NODE=1`.
