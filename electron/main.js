import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, shell, Tray } from 'electron'
import { fileURLToPath } from 'node:url'
import { existsSync, mkdirSync, readFileSync, statSync, watchFile, writeFileSync } from 'node:fs'
import { assistantFiles, assistants } from './assistants.js'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { dayKey, taskFileName, taskMarkdown } from '../src/model.ts'
import { cloneRepo, fetchRepos, repoStatuses, updateRepos } from './git.js'
import { moved, movedTo } from './moved.js'
import { chooseRoots, localClones, localRepos, roots } from './repos.js'
import { claimBlock, localFile, planningFiles, syncTodos } from './todo.js'
import { keepUpdated } from './updates.js'

// One window is enough: opening Duskboard again brings it forward.
if (!app.requestSingleInstanceLock()) process.exit(0)

// The board lives on Duskboard's server (server/index.js). This window shows it, like a browser tab that stays signed in.
// Its address, asked once, and the AI token from Settings are kept in this file, which the MCP server (mcp.js) reads too.
const connection = path.join(app.getPath('userData'), 'connection.json')
const saved = () => { try { return JSON.parse(readFileSync(connection, 'utf8')) } catch { return {} } }
const save = change => writeFileSync(connection, JSON.stringify({ ...saved(), ...change }, null, 2), { mode: 0o600 })
let server = process.env.DUSKBOARD_SERVER || saved().server
chooseRoots(() => saved().folders)
const here = path.dirname(fileURLToPath(import.meta.url))

ipcMain.handle('set-server', (e, address) => {
  if (!e.senderFrame.url.startsWith('data:')) throw new Error('Only the address page sets the address.')
  const url = new URL(address)
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Use an http or https address.')
  server = url.origin
  save({ server })
  win.loadURL(server)
  follow()
})
// A board that moved for good is followed there, and its new address replaces the old one, for the AI assistants too.
// The sign-in belongs to the address, so the board asks for it once at the new one. An address set by DUSKBOARD_SERVER
// is followed but not saved over.
function relocate(to) {
  if (!to || to === server) return
  console.log(`Duskboard moved from ${server} to ${to}.`)
  server = to
  if (!process.env.DUSKBOARD_SERVER) {
    try { save({ server }) } catch (error) { console.error('Could not save the new address:', error.message) }
  }
  stamp = ''
  claims = []
  if (win && !win.isDestroyed()) win.loadURL(server)
}
// Asked when the window opens an address: until it answers, the page there may be a website rather than the board.
function follow() {
  const from = server
  if (from) moved(from).then(to => { if (server === from) relocate(to) }, () => { /* the board says when it can't be reached */ })
}
// How AI apps start the MCP server. From a checkout: Node, on electron/mcp.js. Installed: the app's own executable,
// acting as Node, so Node needn't be installed, on the bundled mcp.mjs (electron/build.mjs), unpacked from app.asar
// for other programs to read. An AppImage is mounted somewhere new each time it runs, so it is started through the
// AppImage file, on a copy in the settings folder that each launch refreshes.
const mcp = (() => {
  if (!app.isPackaged) return { command: 'node', args: [path.join(here, 'mcp.js')], env: {} }
  const env = { ELECTRON_RUN_AS_NODE: '1' }
  const unpacked = path.join(here, 'mcp.mjs').replace(/app\.asar(?=[\\/])/, 'app.asar.unpacked')
  if (!process.env.APPIMAGE) return { command: process.execPath, args: [unpacked], env }
  const copy = path.join(app.getPath('userData'), 'mcp.mjs')
  try { mkdirSync(path.dirname(copy), { recursive: true }); writeFileSync(copy, readFileSync(unpacked)) }
  catch (error) { console.error('Could not copy the MCP server:', error) }
  return { command: process.env.APPIMAGE, args: [copy], env }
})()
// Only the board's top frame may manage these fixed per-user configuration files.
const files = assistantFiles()
function checkClaude() {
  if (!server) return
  try { assistants({ files, mcp, connection, address: server }).reconcile() }
  catch (error) { console.error('Could not check Claude Code settings:', error.message) }
}
function fromBoard(e) {
  if (!server || e.sender !== win?.webContents || e.senderFrame !== e.sender.mainFrame ||
      new URL(e.senderFrame.url).origin !== new URL(server).origin) throw new Error('Only the board connects.')
}
function localAI(e) {
  fromBoard(e)
  return assistants({ files, mcp, connection, address: server })
}
const aiStatus = e => ({ ...localAI(e).status(), background: !!tray })
ipcMain.handle('ai-status', aiStatus)
ipcMain.handle('ai-update', (e, id, enable, token) => {
  const ai = localAI(e)
  if (id === 'background' && typeof enable === 'boolean') {
    const previous = !!tray
    setTray(enable)
    try { save({ background: enable }) } catch (error) { setTray(previous); throw error }
  } else ai.update(id, enable, token)
  return aiStatus(e)
})

// Older board pages have one Connect button. Keep the old reply and leave Codex opt-in.
ipcMain.handle('connect-ai', (e, token) => {
  if (typeof token !== 'string' || !token) throw new Error('Missing AI token.')
  localAI(e).update('other', true, token)
  const connected = []
  for (const [id, name] of [['code', 'Claude Code'], ['desktop', 'Claude Desktop']]) {
    try {
      const ai = localAI(e)
      if (!['available', 'local'].includes(ai.status().apps[id])) continue
      ai.update(id, true)
      connected.push(name)
    } catch (error) { console.error(`Could not add Duskboard to ${name}:`, error.message) }
  }
  const variables = Object.entries(mcp.env).map(([name, value]) => `${name}=${value}`)
  const command = [mcp.command, ...mcp.args].map(part => part === 'node' ? part : `"${part}"`).join(' ')
  return { connected, command: command + (variables.length ? `, with the environment variable ${variables.join(', ')}` : '') }
})
const ask = `<form style="font: 15px system-ui; padding: 24px; display: grid; gap: 12px; max-width: 440px">
  <label>Duskboard's address<input name="address" type="url" required autofocus placeholder="https://duskboard.example.com"
    style="display: block; box-sizing: border-box; width: 100%; margin-top: 6px; padding: 8px; font: inherit"></label>
  <button style="justify-self: start; padding: 8px 16px; font: inherit">Open</button>
  <p id="error" role="alert"></p>
</form>
<script>
  document.querySelector('form').onsubmit = e => {
    e.preventDefault()
    duskboard.setServer(e.target.address.value)
      .catch(() => { document.getElementById('error').textContent = "Enter the board's address, such as https://duskboard.example.com." })
  }
</script>`

// Dragging a task out of the board: it's written to a Markdown file, and the system drags that file into other apps.
ipcMain.on('drag-task', (e, { task, project }) => {
  try {
    const dir = path.join(app.getPath('temp'), 'duskboard')
    mkdirSync(dir, { recursive: true })
    const file = path.join(dir, taskFileName(task.title))
    const repos = localRepos()
    writeFileSync(file, taskMarkdown(task, project, repo => repos.get(repo) ?? 'not found on this computer'))
    // A PNG, not icon.ico: macOS can't read .ico, and it refuses a drag with an empty image.
    e.sender.startDrag({ file, icon: nativeImage.createFromPath(path.join(here, 'icon.png')).resize({ width: 32 }) })
  } catch (error) { console.error('Could not drag the task out:', error) }
})

// Use the desktop window's sign-in to sync opted-in files every ten seconds.
let stamp = ''
let syncing = false
// Blocks the last sync found with tasks that aren't on this board. The board page may claim only these, by their folder
// and file: a repo may have one in its TODO.md and one in its own .duskboard/TODO.md.
let claims = []
ipcMain.handle('claim-planning-block', async (e, dir, file) => {
  fromBoard(e)
  const claim = claims.find(claim => claim.path === dir && (file === undefined || claim.file === file))
  if (!claim) throw new Error('That planning file has no choice waiting.')
  const [session] = await win.webContents.session.cookies.get({ url: server, name: 'duskboard' })
  if (!session) throw new Error('Sign in to choose a board for a planning file.')
  const message = await claimBlock({ address: server, cookie: `duskboard=${session.value}` }, claim.path, claim.file)
  claims = claims.filter(other => other !== claim)
  stamp = ''
  showSyncErrors([])
  return message
})
setInterval(async () => {
  if (!server || !win || win.isDestroyed() || syncing || updating) return
  syncing = true
  try {
    const address = server
    const [session] = await win.webContents.session.cookies.get({ url: address, name: 'duskboard' })
    if (!session) { stamp = ''; return }
    const repos = localClones()
    const up = new URL('/up', address)
    const response = await fetch(up, { signal: AbortSignal.timeout(10000), redirect: 'manual',
      headers: { cookie: `duskboard=${session.value}` } })
    const to = movedTo(up, response)
    if (to) { if (server === address) relocate(to); return }
    if (!response.ok) throw new Error(`Duskboard answered ${response.status}.`)
    const { version, planningFiles: mode } = await response.json()
    const today = dayKey()
    const mtime = file => statSync(file, { throwIfNoEntry: false })?.mtimeMs
    const now = JSON.stringify([address, session.value, version, mode, today, repos.map(({ path: dir, names }) =>
      [dir, names, mtime(localFile(dir)), ...planningFiles(dir).map(name => [name, mtime(path.join(dir, name))])])])
    if (now === stamp) return
    const result = await syncTodos({ address, cookie: `duskboard=${session.value}` }, repos, today)
    for (const line of result.messages) console.log(line)
    // A claim waits for the person, not for a retry: a change to the file or the board runs the next sync.
    claims = result.claims
    showSyncErrors(result.failures)
    stamp = result.failures.length ? '' : now
  } catch (error) {
    stamp = ''
    showSyncErrors([error.message])
  } finally { syncing = false }
}, 10e3).unref()

// The Repos page (src/Repos.tsx): where each clone on this computer stands against its remote. Nothing of it goes to the
// server. Checks and updates take turns, since two of them in one clone would trip over Git's locks.
let turn = Promise.resolve()
const inTurn = job => turn = turn.then(job, job)
let checking = 0
let updating = false
const repoStatus = async () => ({ folders: roots(), fixed: !!process.env.DUSKBOARD_REPOS,
  background: saved().checkRepos !== false, checking: checking > 0, repos: await repoStatuses() })
async function showRepos() {
  const status = await repoStatus()
  if (win && !win.isDestroyed() && server && win.webContents.getURL().startsWith(new URL(server).origin + '/'))
    win.webContents.send('repo-status', status)
}
async function checkRepos(age) {
  checking++
  try { return await inTurn(() => fetchRepos(age)) } finally { checking-- }
}
// Once an hour for each clone, unless turned off on the page. Looking every ten minutes catches up after a night asleep.
async function checkInBackground() {
  if (!server || checking || updating || saved().checkRepos === false) return
  try { if (await checkRepos(3600e3)) await showRepos() } catch (error) { console.error('Could not check the repos:', error.message) }
}
setTimeout(checkInBackground, 20e3).unref()
setInterval(checkInBackground, 600e3).unref()

// Files move under the planning-file sync while a clone updates, so it waits.
const update = clones => inTurn(async () => {
  updating = true
  try {
    while (syncing) await delay(50)
    return await updateRepos(clones)
  } finally { updating = false }
})
// The page comes from the server, so it only names clones and folders this computer already has. cloneRepo checks ids.
const repoActions = {
  check: async () => { await checkRepos(0) },
  update: async paths => {
    const { updated, failures } = await update(localClones().filter(clone => Array.isArray(paths) && paths.includes(clone.path)))
    return { message: updated ? `Updated ${updated === 1 ? '1 repo' : updated + ' repos'}` : undefined, failures }
  },
  clone: async id => {
    if (typeof id !== 'string') throw new Error('Choose a repo to clone.')
    try { return { message: 'Cloned into ' + await cloneRepo(id) } } catch (error) { return { failures: { [id]: error.message } } }
  },
  open: async dir => {
    const clone = localClones().find(clone => clone.path === dir)
    const error = clone && await shell.openPath(clone.path)
    if (error) return { message: error }
  },
  'add-folder': async () => {
    const { filePaths: [folder] } = await dialog.showOpenDialog(win, { title: 'Folder that holds your repositories', properties: ['openDirectory'] })
    if (!folder || roots().includes(folder)) return
    if (existsSync(path.join(folder, '.git'))) return { message: `${path.basename(folder)} is a repository itself. Choose the folder that holds it.` }
    save({ folders: [...roots(), folder] })
  },
  'remove-folder': async folder => {
    const rest = roots().filter(other => other !== folder)
    if (rest.length) save({ folders: rest })
  },
  background: async on => { if (typeof on === 'boolean') save({ checkRepos: on }) },
}
ipcMain.handle('repo-status', e => { fromBoard(e); return repoStatus() })
ipcMain.handle('repo-action', async (e, action, value) => {
  fromBoard(e)
  if (!Object.hasOwn(repoActions, action)) throw new Error('Update the desktop app to do that.')
  if (action.endsWith('-folder') && process.env.DUSKBOARD_REPOS) throw new Error('DUSKBOARD_REPOS sets the folders.')
  const result = await repoActions[action](value)
  return { failures: {}, ...result, status: await repoStatus() }
})

// Board pages from before claims show only the errors, so each claim is listed there too, saying how else to settle it.
function showSyncErrors(errors) {
  if (win && !win.isDestroyed() && win.webContents.getURL().startsWith(new URL(server).origin + '/')) {
    win.webContents.send('repo-sync-errors', [...errors, ...claims.map(claim => claim.message)])
    win.webContents.send('planning-claims', claims)
  }
}

let win, tray
let quitting = false
function showBoard() {
  if (!win || win.isDestroyed()) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}
// Hiding keeps the same signed-in window and ten-second sync loop. An explicit Quit always stops both.
function setTray(enabled) {
  if (enabled === !!tray) return
  if (!enabled) { tray.destroy(); tray = undefined; return }
  const icon = nativeImage.createFromPath(path.join(here, 'icon.png')).resize({ width: 18, height: 18 })
  const item = new Tray(icon)
  item.setToolTip('Duskboard')
  item.setContextMenu(Menu.buildFromTemplate([
    { label: 'Show Duskboard', click: showBoard },
    { label: 'Quit Duskboard', click: () => app.quit() },
  ]))
  item.on('click', showBoard)
  tray = item
}
function open() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 380, autoHideMenuBar: true, backgroundColor: '#ffffff',
    icon: path.join(here, 'icon.ico'), webPreferences: { preload: path.join(here, 'preload.cjs') },
  })
  // The preload script's drag-out reaches only the server's own pages: no new windows, no other sites.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e, url) => { if (!server || new URL(url).origin !== new URL(server).origin) e.preventDefault() })
  // A freshly loaded page knows nothing of sync yet, and an unchanged stamp would skip telling it.
  win.webContents.on('did-finish-load', () => { stamp = '' })
  win.on('close', e => {
    if (tray && !quitting) { e.preventDefault(); win.hide() }
  })
  if (saved().background === true) {
    try { setTray(true) } catch (error) { console.error('Could not start the tray:', error.message) }
  }
  win.loadURL(server || 'data:text/html,' + encodeURIComponent(ask))
}
app.on('second-instance', showBoard)
app.on('activate', showBoard)
app.on('before-quit', () => { quitting = true })
app.on('window-all-closed', () => app.quit())
app.whenReady().then(() => {
  // Claude replaces its config file on save. Follow its path across replacements.
  watchFile(files.code, { persistent: false, interval: 2500 }, checkClaude)
  checkClaude()
  open()
  follow()
  keepUpdated(() => win, () => { quitting = true })
})
