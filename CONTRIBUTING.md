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
| `electron/mcp.js` | The MCP server that gives Claude Code and other AI assistants the board's tools |
| `tests/` | `*.test.ts` run with `node --test`; `*.spec.ts` run with Playwright |
