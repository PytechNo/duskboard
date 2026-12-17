// An installed Duskboard updates itself the way Discord does: it checks the download address it was built with when it
// opens and every few hours, downloads a new version in the background, and the board offers a restart (preload.cjs →
// onUpdateReady). An update nobody restarts for is installed when the app quits. The board's own page comes from the
// server, so this only updates the shell around it: one app for every server, hosted or self-hosted. Running from a
// checkout, there is nothing to install: git pull and restart.
import { app, ipcMain } from 'electron'
import updater from 'electron-updater'
import { existsSync } from 'node:fs'
import path from 'node:path'

const { autoUpdater } = updater
const every = 4 * 3600e3

export function keepUpdated(window, beforeRestart) {
  let ready = null
  // The page asks once it loads, since a download that finished before then sent its news to no one.
  ipcMain.handle('update-ready', () => ready)
  ipcMain.handle('restart-to-update', e => {
    if (!ready || e.sender !== window()?.webContents) return
    // Silently, on Windows, as the app was installed, and opening again once it's done.
    beforeRestart()
    autoUpdater.quitAndInstall(true, true)
  })
  if (!app.isPackaged) return
  // The address comes in app-update.yml, which a build only has when DUSKBOARD_UPDATE_URL was set (electron-builder.cjs).
  if (!existsSync(path.join(process.resourcesPath, 'app-update.yml'))) {
    console.log('This copy of Duskboard was built without a download address, so it does not update itself.')
    return
  }

  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.disableWebInstaller = true
  autoUpdater.on('update-downloaded', ({ version }) => {
    ready = { version }
    const win = window()
    if (win && !win.isDestroyed()) win.webContents.send('update-ready', ready)
  })
  // Offline, or the address unreachable, it tries again next time; the updater logs the error itself.
  const check = () => autoUpdater.checkForUpdates().catch(() => {})
  check()
  setInterval(check, every).unref()
}
