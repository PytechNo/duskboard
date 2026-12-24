# Using Duskboard

How the board works day to day. To install it, see the [README](../README.md).

## Working with tasks

- Select **All tasks** or a project in the sidebar. Use **Board**, **List** or **Calendar** to change the view.
- **Profiles** are separate boards, such as Work and Personal, each with its own projects. Switch, rename or add them
  from the menu at the top of the sidebar. A new profile starts with an Inbox project. A profile can be deleted once its
  projects have no tasks. AI assistants see every profile.
- To move a project to another profile, with all its tasks, edit it (the **…** by its name in the sidebar, or the
  pencil by its title) and choose its **Profile**. **+ New** there makes a profile that starts with that project. A
  profile can't have two projects with the same name, so rename one to move it into a profile that has its name. A
  profile left without projects keeps an empty Inbox, since every profile needs one.
- Click **New task** or press **N**. Click a task title to edit its project, priority, notes, date and checklist. Use
  the **+** by Projects to add a project.
- Drag cards between columns, or use the **…** menu to change status. **Group by** changes what dragging does: moving a
  card between project columns reassigns it. Choose **Sort by → Manual** to reorder cards within a column.
- In the calendar, drag a task to another day to change its date. It stays a **Deadline** or **Planned** task. Tasks under
  **No date** can be dragged onto a day too.
- Press **/** to search task titles, projects, notes and checklist items within the current view. **Filter** combines
  project, priority, status and date. Select **All tasks** to clear the search and filters across projects.
- **Repos** lists the repositories a task concerns by id, separated by commas (for example
  `github.com/you/app, github.com/you/site`), or by folder name for a repo without a remote. Cards show each one's last
  part, with the full ids on hover, and search includes them.
- Choose **Deadline** for a due date or **Planned** for a day you want to work on the task. **Today** and **Upcoming**
  show unfinished tasks with either date type. Only unfinished tasks past a deadline appear in **Overdue**. Unfinished
  **Planned** tasks from past days stay in **Today**, marked **Carried over**, with the planned day on hover.
- Boards and lists show finished tasks for 14 days after they're done. Older ones are kept, in **Completed**, the
  calendar and search results.
- **Sign out** is under the gear → **Settings**. After five wrong passwords for one name, that name is blocked for
  15 minutes.

Two people editing at once keep each other's work, because each change sends only what it did. If both change the same
field at the same moment, the later one wins. When the server can't be reached, the board says so and undoes the change
on screen rather than losing it later.

After the server is updated, open boards, the desktop app's included, load the new version by themselves the next time
nobody is looking at them: hidden, minimized or behind another window. They wait while a dialog is open or a change is
still being saved, and come back on the same view, filters and search. A board in use shows **A new version of
Duskboard is ready** with a **Reload** button instead.

## The desktop app

The desktop app is a window on your server's board. The first time, it asks for the board's address
(`DUSKBOARD_SERVER`, when set, comes first), then signs in and stays signed in. Only one window runs at a time.

When a board moves for good and its old address sends everything on to the new one, as a server's `DUSKBOARD_SITE`
address does, the app follows. It saves the new address in place of the old one and asks you to sign in there once. The
AI assistants on this computer follow too. The app never keeps a board of its own: at an address that shows a website
rather than a board, it says so instead.

To hand a task to another app, drag the file icon on its card (it appears on hover) or in the task editor. It drops as
a Markdown file named after the task, with its project, status, priority, date, repos and their folders on this
computer, notes, checklist and id, so an AI chat can read it and update the task through the MCP tools. A drop in a file
manager saves the file.

While you're signed in and the app is open, it syncs each opted-in repository's planning block on this computer: see
[Keeping repos in step with the board](#keeping-repos-in-step-with-the-board).

## Repos on this computer

**Repos**, in the desktop app's sidebar, shows where each repository on this computer stands against its remote, so you
don't start work, or an AI session, on an old copy. The number beside it counts the ones that are behind.

- **Behind** repos have new commits on their remote. **Update** adds them, and **Update all** does it for every repo that
  can move forward by itself: one with no uncommitted changes, no commits of its own and nothing in progress. The others
  say what stands in the way, and stay as they are until you sort that out. Duskboard never merges, rebases, stashes or
  pushes. An update runs the repo's own Git hooks, as `git pull` does.
- **Not on this computer** lists the repos your unfinished tasks name that no folder here holds. **Clone** gets one, over
  SSH if that's how your other repos on the same host are cloned.
- **Unfinished work** has uncommitted changes, commits you haven't pushed, or a branch that isn't linked to one on the
  remote. That work may be only on this computer.
- **Not checked** repos have no answer from their remote in the last day, with the reason when there is one. Duskboard
  doesn't call a repo up to date without asking.

While it's open, the desktop app asks each remote for new commits every hour, and **Check now** asks right away. A check
is a `git fetch`: it changes no files and no branches. It uses the sign-in Git has saved and never opens a sign-in
window, so sign in with Git once for a repo that says it can't. **Clone** may open one.

**Folders** chooses where Duskboard looks for repos, by default `Documents/GitHub` in your home folder, and turns the
hourly check off. Planning files and AI assistants use the same folders. When `DUSKBOARD_REPOS` is set, it comes first and
the page can't change the folders. What this page shows stays on this computer: the server never gets it.

## AI assistants (MCP)

`electron/mcp.js` is an MCP server. It lets Codex, Claude and other MCP clients list, create, update, close and delete
tasks. It works through the server with a token, even when no board is open: changes appear on every open board at
once, with an **Undo** notice.

The server also answers MCP itself at `/mcp`, with the same tools, for apps that reach it over the web, such as Claude
on the web and the phone. Those apps sign in with OAuth: the app sends you to your board, you sign in and click
**Allow**, and the app gets access tokens that open `/mcp` only. They last an hour and the app renews them, for as long
as it is used at least every 90 days. The app can't reach your files, so results don't list local folders, and it
doesn't sync planning blocks. A new password disconnects every app. Each tool is marked as only reading
(**list_tasks**, **repo_changes**), only adding (**create_task**, **create_project**, **create_profile**,
**mark_synced**), or able to
change or remove what you wrote (the others), so the app can ask you before those.

**Manage AI assistants**, in the desktop app's Settings, saves the board's address and a shared token in the app's folder
(`connection.json` in `%APPDATA%\Duskboard` on Windows, `~/Library/Application Support/Duskboard` on macOS,
`~/.config/Duskboard` on Linux), where `mcp.js` reads them at each call. `DUSKBOARD_SERVER` and `DUSKBOARD_TOKEN`,
when set, come first. Choosing **Use this board** after switching workspaces redirects all assistants sharing the
saved token. **Remove** unregisters one app. **Remove shared token** forgets the local copy and hides local tools
until you restore access. Changing your password revokes all tokens on the server.

Open an app once before connecting it. Duskboard adds the `duskboard` server only to the clients you select.

- **Codex** shares a `[mcp_servers.duskboard]` entry in `~/.codex/config.toml` (or `CODEX_HOME`) between desktop,
  CLI and IDE. It runs in the session's working directory. Restart Codex after changing the entry.
- **Claude Code** reads the local server from `~/.claude.json`. Click **Connect**, or **Hide duplicate web tools**
  if offered for an older local setup. Start a new Code session and restart Claude Desktop if it's open.
- **Claude Desktop** can use the account's web connector. **Use local** adds an entry to `claude_desktop_config.json`
  for boards that Claude's servers cannot reach. If you switch Chat to a web connector, remove just **Claude Desktop**
  to keep local repo features in Code. Restart Claude Desktop after changing it.

**How Claude Code handles duplicates.** The CLI skips the board's `/mcp` URL through `deniedMcpServers`.
Desktop's Code tab can receive an account connector separately under a generated name. A `permissions.deny`
rule, `mcp__*__duskboard_web_*`, hides web tools for all Duskboard boards in Claude Code on this computer.
Both server names may still appear. Both rules live in `~/.claude/settings.json`. This file and `.claude.json`
respect `CLAUDE_CONFIG_DIR`. Chat, mobile and other connectors keep working independently.

Removing Claude Code, switching both Claude apps to web only, or removing the shared token clears the rules
Duskboard added. Any matching rules you already had stay in place. If you remove the server outside the app,
Duskboard checks for that change while running and at startup. Start a new Code session after disconnecting.
For an invalid settings warning, fix the file in the app and reopen the panel. The panel shows local settings
and cannot see your Claude account's connectors.

The following are the local tool names. Over HTTP each name starts with `duskboard_web_`, for example
`duskboard_web_list_tasks`. Refresh cached tool lists after upgrading the server. Every token reaches every profile: a
token made for one profile with `add-token <name> [profile]`, by the profile's name or id, only puts new tasks and
projects there by default, so it can still create profiles and move any project.

- **list_tasks**: projects (with their profile and the repos their tasks use) and unfinished tasks across every
  profile, optionally for one project or status.
- **create_task**: title, plus optional project (name or id), status, priority, date, date type, notes, checklist and
  repos. In a session inside a repository, repos defaults to that repository. Without a project, the task joins the
  project of other tasks on the same repos, else the first project of the token's profile. Duskboard adds it to each
  opted-in repo's planning block.
- **update_task**: changes only the fields given. Status **Done** closes the task.
- **delete_task**: removes a task. Undo in the app brings it back.
- **create_project**: name, plus optional profile (name or id, by default the token's), icon and color from the app's
  lists.
- **update_project**: renames a project, changes its icon or color, or moves it with its tasks to another profile
  (name or id); only the fields given change. A profile can't have two projects with the same name, so a move into a
  profile that has the project's name needs a new name too. A profile left without projects gets an empty Inbox.
- **create_profile**: name. Like a new profile in the app, it starts with an Inbox project.
- **repo_changes**: the task changes a repository's files may not show yet, for one repo or all of them. Duskboard
  acknowledges changes after syncing the repo's block.
- **mark_synced**: marks those changes as handled.
- **rename_repo**: gives a repository a new id on every task and in its change log, for example after it was renamed or
  moved to another owner.

A repository is named by its git remote, lowercased, without the scheme, credentials, port or `.git`:
`github.com/owner/name`, whether it was cloned over HTTPS or SSH. So the same repo matches on every computer and for
everyone, whatever its folder is called. A repo without a remote goes by its folder name. Every result maps each repo it
mentions to its local folder and the Markdown files at its top level (`TODO.md`, `PLAN.md` and so on), plus the
clone's own `.duskboard/TODO.md` when it has one, so a session knows where to read. `mcp.js` finds them in the session's own repository, worktrees included, and in the folders inside
`Documents/GitHub` in your home folder, where a linked worktree is left out so the main checkout keeps the repo's id. To
look in other folders instead, choose them under **Repos → Folders** in the desktop app, or set `DUSKBOARD_REPOS`,
several joined like `PATH`. A repo it can't find is marked missing.

## Keeping repos in step with the board

**Repo planning files** in Settings says where repos keep the board's tasks, for everyone on the board:

- **On each computer, ignored by Git**: the desktop app writes each repo's tasks to `.duskboard/TODO.md` in your own
  clone, and syncs it like any block. It first adds `/.duskboard/` to the clone's `.git/info/exclude`, which Git never
  commits, so the file is in no commit, no teammate's pull, and no `git status`. Each computer keeps its own copy. This
  is the default for team workspaces, where a block in a committed file would change on every teammate's computer at
  once, and every pull would have to merge it.
- **In the repo's TODO.md**: tasks go in a block in the repo's committed `TODO.md` or `PLAN.md`, so they travel with
  the repo, and AI sessions add the block where there is none. This is the default for personal workspaces and
  self-hosted servers.

On a team, only the owner can change it. Changing it moves nothing: a block already in `TODO.md` or `PLAN.md` keeps
syncing either way, and a repo can have both. The desktop app creates `.duskboard/TODO.md` only in a repo with tasks on
the board whose `TODO.md` or `PLAN.md` has no block of this board. Delete the folder to stop it; it comes back while the
setting stays and the repo has tasks. Notes outside its block stay, as in any planning file.

To opt in to a block in a tracked file, add these two lines where you want the board's tasks, in either `TODO.md` or
`PLAN.md` at the repository root. Duskboard also recognizes names such as `todo.md` and keeps the spelling on disk.

```markdown
<!-- duskboard:start -->
<!-- duskboard:end -->
```

Use one file per repository. If both files have markers, sync pauses for that repo until you remove one pair. Duskboard
leaves repositories without markers alone, and keeps everything outside the block. AI sessions are told to add the
markers to `TODO.md` in a repository that has tasks but no block, unless the board keeps planning files on each
computer. Move the entire block, including its task comments, if you switch files.

The block shows unfinished tasks and those finished in the last 14 days. Edit task titles, statuses and checklist items
in the block to update the board; create new tasks on the board. The comments store the last synced values for a
three-way merge. Changes to different fields and checklist items merge. When edits conflict on the same field, the
board's value stays and the file's value is recorded in a conflict note.

Repeated checklist labels are matched in order: ticking the second "Review" updates the second "Review" on the board.
If the planning file contains Git conflict markers, or Git lists it as unmerged, Duskboard pauses sync for that repo.
Resolve the conflict and stage the file to resume. Sync also pauses while Git is in the middle of a merge, rebase,
cherry-pick, revert or bisect, because the file may then hold an older commit's block. Duskboard then neither reads the
block's edits, rewrites it, nor acknowledges changes, and resumes by itself once Git is done.

Only a repository's main checkout syncs. Duskboard never writes a planning file in a linked worktree, so a branch made
there doesn't carry the board's changes to its block, and AI sessions in a worktree are told to leave blocks alone.
Git never touches `.duskboard/TODO.md`, so it syncs during a merge or rebase too.

### One board per block

Each board has an id. A block's first sync writes it into the opening line, as
`<!-- duskboard:start v2 board=…: … -->`, and from then on only that board syncs it. Another board, such as your
personal workspace while a team repo's block belongs to the team, leaves it alone, so switching workspaces, or an AI
session whose token is for another board, can't drop tasks from the block. Duskboard 0.2.4 and earlier don't recognize
that opening line and leave the file alone; update every computer that syncs the repo. If one of them adds empty
markers beside a bound block, sync pauses until you remove one block.

A block from before boards had ids goes to the first board that has every task in it, and an empty block goes to the
first board that syncs it. A block with tasks that aren't on the signed-in board may be another board's, so sync pauses
for it and the board says so. Open the board it belongs to, or choose **Sync it with this board**: its other tasks then
leave the file, and stay on their own board. You can also empty the block to start again. To move a bound block to
another board, replace its opening line with `<!-- duskboard:start -->` and choose again.

The signed-in desktop app checks for changes every ten seconds while running. **Sync planning files when the window
is closed** in **Manage AI assistants** keeps the app in the tray when you close its window. This is off by default.
Use **Show Duskboard** to reopen it and **Quit Duskboard** to stop background sync. It shows sync failures on the board
and retries on the next check. The MCP server syncs its session's own checkout when it starts and after each tool call,
unless it's a linked worktree. You decide when to commit planning file changes.

**Not in your planning files yet** on the board counts, for each repository, the board changes that your own copies
of it don't show. Each copy of a repo that syncs, on each of your computers, records the board version its planning
files show, so a copy whose desktop app is closed, or whose sync is paused, keeps its count until it catches up, whoever
else has synced. Teammates' copies don't count toward yours. A copy that hasn't synced in 30 days stops counting, and
so does one whose planning files no longer have a block of this board. The server gets each copy as a hash of its
computer and folder, never their names.

A repo none of your copies sync counts the changes that no sync has reflected and no AI has marked handled, as before.
Repos without a block can still use **repo_changes** and **mark_synced** to handle changes by hand.

## Without a server

`npm run build` also makes `site/index.html`, a single file with the landing page, a demo and a board that keeps its
tasks in that browser: add `#app` to the file's address to open the board. It doesn't sync with a server, repo files or
other devices. Use the gear beside your name and choose **Export backup** before moving the file, changing browsers or
clearing browser data; **Import** in another board replaces that whole board with the backup. A backup imported into a
server's board moves it there.
