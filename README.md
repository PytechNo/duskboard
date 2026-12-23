# Duskboard

**One task board across every repo.** Your AI agents read the plan in each repo's `TODO.md`. You read it on your phone.
Duskboard keeps them the same.

[Watch the 15-second demo](public/media/hero-desktop-v1.h264.mp4) · [Try the interactive board](https://duskboard.app/#demo)

- **One board for all your projects**, as a board, a list or a calendar, with separate profiles such as Work and
  Personal.
- **Plans stay in your repos.** Add two marker lines to a repo's `TODO.md` or `PLAN.md`, and Duskboard keeps the tasks
  between them in step with the board, both ways: tick a box in the file and the board follows, and the other way round.
  Any agent that reads Markdown can follow the plan. Teams get a `.duskboard/TODO.md` in each clone instead, which Git
  ignores, so the board never changes what anyone commits or pulls.
- **Works with your AI assistants.** An MCP server gives Codex, Claude Code, Claude Desktop and other MCP clients the board's
  tools: list, create and update tasks, and see which board changes a repo's files don't reflect yet. Claude on the web
  and your phone connects to the server's `/mcp` address by signing in to your board. Duskboard runs no model of its
  own, so there's no AI bill.
- **Live on every device.** A change on one PC or phone shows up on every open board within a second.
- **Yours to run.** One small container with a SQLite database and daily backups. No external services.

Duskboard is free software under the AGPL-3.0. The same image also supports [hosting multiple workspaces](docs/hosting.md).
How to use the board day to day is in the [guide](docs/guide.md).

## Run it with Docker

You need Docker with Compose.

1. Get the Compose file, and start Duskboard:

   ```sh
   mkdir duskboard && cd duskboard
   curl -fsSLO https://raw.githubusercontent.com/PytechNo/duskboard/main/compose.yaml
   TZ=America/Toronto docker compose up -d
   ```

   Use your own [time zone](https://en.wikipedia.org/wiki/List_of_tz_database_time_zones): it decides what "today" is
   for tasks created by AI assistants. You can also set `TZ` in a `.env` file beside `compose.yaml`.

2. Read the setup code from the log:

   ```sh
   docker compose logs duskboard
   ```

3. Open <http://localhost:8080>, enter the setup code, and choose your name and password. Only someone who can read the
   server's log can create the first account.

Without Compose:

```sh
docker run -d --name duskboard --restart unless-stopped -p 8080:8080 -e TZ=America/Toronto \
  -v duskboard-data:/data ghcr.io/pytechno/duskboard:latest
```

Images are published for `amd64` and `arm64` (such as a Raspberry Pi 4 or 5).

### HTTPS, for your phone and other computers

Duskboard's sign-in cookie only travels over HTTPS, so on any address other than `localhost`, put it behind a reverse
proxy with a certificate. With [Caddy](https://caddyserver.com), which gets the certificate for you, a `Caddyfile` of
two lines is enough:

```
board.example.com {
	reverse_proxy localhost:8080
}
```

Nginx Proxy Manager, Traefik and Cloudflare Tunnel work too. Live updates use Server-Sent Events: the server already
tells Nginx not to buffer them. If another proxy buffers responses, turn that off for `/api/events`.

Once it's on HTTPS, open the address on your phone, sign in, and add it to your home screen.

### Accounts

The first account comes from the setup code. To add someone, or to reset a password:

```sh
docker compose exec duskboard node server/index.js add-user <name>
```

It prints a new password. Resetting a password signs that account out everywhere, AI tokens and connected apps
included.

### Backups and updates

- The database is `/data/duskboard.db` in the `duskboard-data` volume. Every day the server copies it to
  `/data/backups/duskboard-YYYY-MM-DD.db` and keeps 14 days. Back up the volume somewhere else as well.
- To restore, stop the container, replace `duskboard.db` with a backup, and start it again.
- To update: `docker compose pull && docker compose up -d`. The database is brought up to date when the server starts.
  Open boards, the desktop app's included, load the new version by themselves while nobody is using them.

### Settings

| Variable | Default | What it does |
|---|---|---|
| `TZ` | `UTC` | The time zone that decides what "today" is for AI tasks |
| `DUSKBOARD_DB` | `/data/duskboard.db` | Where the database is; backups go in a `backups` folder beside it |
| `PORT` | `8080` | The port the server listens on inside the container |
| `DUSKBOARD_ORIGIN` | | Your board's public address, such as `https://board.example.com`, where apps connecting to `/mcp` sign in. Without it, the server uses the address each request came to, as your proxy forwards it |

## The desktop app

The desktop app opens your server's board in its own window, lets you drag tasks out as Markdown files, and keeps the
planning blocks in your local repos in step while it's open.

Download it from the [latest release](https://github.com/PytechNo/duskboard/releases/latest):

- **Windows:** `Duskboard-Setup-<version>.exe`. It installs for your account, with no administrator prompt.
- **macOS:** the `.dmg`, `arm64` for Apple silicon or `x64` for an Intel Mac.
- **Linux:** `Duskboard-x86_64.AppImage`. Make it executable, then run it.

It asks for your server's address once. It looks for repos in `Documents/GitHub` in your home folder. To look
elsewhere, choose other folders under **Repos → Folders**, or set `DUSKBOARD_REPOS` to one or more, joined like `PATH`.

**Repos** in its sidebar shows which of your clones are behind their remote, hold work you haven't pushed, or aren't on
this computer yet. **Update all** catches up the ones that can move forward without touching your work. See
[Repos on this computer](docs/guide.md#repos-on-this-computer).

**Updates.** The board comes from your server, so updating the server updates the board in the app too. The app
around it updates itself. It checks for a new version when it opens and every four hours, and downloads it in the
background. Then the board says the new version is ready to install, with a **Restart** button. Restart then, or the
update installs when you quit. A Mac installs updates only to a release that was signed and notarized.

**From a checkout**, to work on the app, or on a computer without a release build. You need Node.js 24:

```sh
git clone https://github.com/PytechNo/duskboard.git
cd duskboard
npm ci
npm start
```

This copy doesn't update itself. To update it, run `git pull` and restart the app. For Start menu and Desktop
shortcuts on Windows, run `electron/shortcuts.ps1`. For a Dock app on macOS, run `electron/mac-app.sh`. Both copies
share their settings and sign-in, and only one runs at a time. Installing a release replaces these shortcuts.
`npm run dist` builds the installers for your own system into `out/installers`. How to release them is in
[CONTRIBUTING.md](CONTRIBUTING.md#releasing).

## Connect your AI assistants

In the desktop app, open **Settings → Manage AI assistants**. Choose the apps you want to connect on this computer.
They share one token for the selected board. Duskboard runs the local MCP server with its own executable.

| App | Setup |
| --- | --- |
| Codex | Click **Connect** once for the desktop app, CLI and IDE on this computer. Restart Codex. |
| Claude Code | Click **Connect** for local repo detection and immediate sync. Start a new session. |
| Claude Desktop Chat, web and mobile | Set up one web connector as described below. For a private board, choose **Use local** in the desktop app and restart Claude Desktop. |
| Other local clients | Open **Other local apps and shared token**, save a token if needed and copy the MCP configuration. |

**Using Claude Code and the web connector together?** Keep Claude Code connected locally. For an older local setup,
click **Hide duplicate web tools** if offered. Start a new Code session and restart Claude Desktop if it's open.
The CLI and Desktop's **Code** tab use the local tools, even if both servers appear in the list. This hides web
tools for all Duskboard boards in Claude Code on this computer. Chat, web, mobile and Codex keep their own connections.
If Desktop Chat also has a local entry, first check the web connector works, then remove just **Claude Desktop**.

Click **Remove** next to **Claude Code** to restore web access in Code. Duskboard clears only the filters it added.
If you remove the local server outside Duskboard, cleanup runs while Duskboard is open or the next time it starts.

**By hand**, for another MCP client or a computer without the desktop app:

1. Create a token: `docker compose exec duskboard node server/index.js add-token <name> [profile]`. The profile's name
   or id, such as Work, sets where its new tasks go by default. The token still reaches every profile.
2. Get a checkout of this repo and run `npm ci` in it, as for the desktop app.
3. Add the MCP server, for example to Claude Code:

   ```sh
   claude mcp add duskboard -e DUSKBOARD_SERVER=https://board.example.com -e DUSKBOARD_TOKEN=<token> \
     -- node /path/to/duskboard/electron/mcp.js
   ```

   With the desktop app installed, you can use it instead of a checkout and Node. Run the app's executable with
   `ELECTRON_RUN_AS_NODE=1` set, on `resources/app.asar.unpacked/mcp.mjs` in its install folder.
   For Codex with a checkout and a token already saved by Duskboard, run
   `codex mcp add duskboard -- node /path/to/duskboard/electron/mcp.js`.

A new session then has the board's tools. When it's started inside a repo, new tasks link to that repo by default.

**Over the web**, for Claude on the web, on your phone and in its desktop app, or any app that takes a remote MCP
server: the server answers MCP at `/mcp`, and an app connects by signing in to your board. Your board must be on HTTPS
and reachable from the internet, since Claude connects from Anthropic's servers, not from your computer.

1. Copy the URL from **Web and mobile** in Duskboard. In Claude, add a custom web connector and paste the URL, such as `https://board.example.com/mcp`.
2. Click **Connect**. Your board opens: sign in if it asks, check the app's name, and click **Allow**.

Connectors added on claude.ai are also available in Claude's desktop and mobile apps. Claude Code can connect the same
way, also to a board on your own network: `claude mcp add --transport http duskboard https://board.example.com/mcp`,
then `/mcp` in a session to sign in. An app that can't sign in can send a token from `add-token` instead, as the
header `Authorization: Bearer <token>`.

Web tools use the prefix `duskboard_web_`, as in `duskboard_web_list_tasks`. Refresh the connector's tool list
after upgrading from a server with unprefixed names. Web tools can't reach your files or sync a repo's planning
block. Changing your password disconnects every app.

## Keep a repo's plan in step

Repos are named by their git remote, such as `github.com/owner/name`, so a task finds its repo on every computer. A
repo without a remote goes by its folder name.

To have a repo's tasks synced, add these two lines to its `TODO.md` or `PLAN.md` (one file per repo):

```md
<!-- duskboard:start -->
<!-- duskboard:end -->
```

Duskboard writes each task linked to the repo between them: its title, status and checklist. Edit them in the file or
on the board, and the other side follows. When both change the same thing, the board wins and the file's version is
kept as a note in the block. Write anything else outside the markers: Duskboard leaves it alone.

The desktop app syncs opted-in repos while running. To keep syncing after closing the window, enable **Sync planning
files when the window is closed** under **Manage AI assistants**. Quit Duskboard from the tray to stop.
The local MCP server syncs the repo its session runs in, when it
starts and after each tool call. Apps connected over the web at `/mcp` don't sync files: their changes reach a repo's
block the next time the desktop app or a local MCP server syncs it. Sync pauses while Git is in the middle of a merge,
rebase, cherry-pick, revert or bisect, and only a repo's main checkout syncs, never a linked worktree. Each block
belongs to the board it first synced with, and other boards leave it alone. The board's **Not in your planning files
yet** counts what your own copies of each repo don't show, on each of your computers, so a teammate's sync doesn't
clear it for you.

**Repo planning files** in Settings chooses where repos keep the board's tasks. **On each computer, ignored by Git**,
the default for teams, has the desktop app write them to `.duskboard/TODO.md` in each clone and add `/.duskboard/` to
the clone's `.git/info/exclude`. **In the repo's TODO.md**, the default otherwise, uses a block in a committed file. A
block already in `TODO.md` or `PLAN.md` keeps syncing either way.

## Develop

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

Duskboard is free software: you can redistribute it and modify it under the terms of the
[GNU Affero General Public License v3.0](LICENSE). If you run a modified version for others over a network, the AGPL
asks you to offer them its source.

The Duskboard name and logo are trademarks: see [TRADEMARKS.md](TRADEMARKS.md). Contributions need the
[Contributor Licence Agreement](CLA.md).
