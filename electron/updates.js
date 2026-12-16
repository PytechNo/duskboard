// An installed Duskboard updates itself the way Discord does: it checks GitHub Releases when it opens and every few
// hours, downloads a new version in the background, and the board offers a restart (preload.cjs → onUpdateReady). An
// update nobody restarts for is installed when the app quits. The board's own page comes from the server, so this only
// updates the shell around it. Running from a checkout, there is nothing to install: git pull and restart.
import { app, ipcMain } from 'electron'
import updater from 'electron-updater'

const { autoUpdater } = updater
const every = 4 * 3600e3

export function keepUpdated(window) {
  let ready = null
  // The page asks once it loads, since a download that finished before then sent its news to no one.
  ipcMain.handle('update-ready', () => ready)
  ipcMain.handle('restart-to-update', e => {
    if (!ready || e.sender !== window()?.webContents) return
    // Silently, on Windows, as the app was installed, and opening again once it's done.
    autoUpdater.quitAndInstall(true, true)
  })
  if (!app.isPackaged) return

  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.disableWebInstaller = true
  autoUpdater.on('update-downloaded', ({ version }) => {
    ready = { version }
    const win = window()
    if (win && !win.isDestroyed()) win.webContents.send('update-ready', ready)
  })
  // Offline or rate-limited, it tries again next time; the updater logs the error itself.
  const check = () => autoUpdater.checkForUpdates().catch(() => {})
  check()
  setInterval(check, every).unref()
}
