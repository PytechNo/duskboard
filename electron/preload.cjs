const { contextBridge, ipcRenderer } = require('electron')

// The board itself comes from the server; the desktop app adds dragging tasks out as Markdown files, asking for the
// server's address, connecting the AI assistants on this computer, looking after its repositories, and restarting into
// an update it has downloaded.
contextBridge.exposeInMainWorld('duskboard', {
  dragTask: (task, project) => ipcRenderer.send('drag-task', { task, project }),
  setServer: address => ipcRenderer.invoke('set-server', address),
  onRepoSyncErrors: callback => {
    const listener = (_event, errors) => callback(errors)
    ipcRenderer.on('repo-sync-errors', listener)
    return () => ipcRenderer.removeListener('repo-sync-errors', listener)
  },
  // Planning blocks with tasks that aren't on this board, and choosing this board for one of them.
  onPlanningClaims: callback => {
    const listener = (_event, claims) => callback(claims)
    ipcRenderer.on('planning-claims', listener)
    return () => ipcRenderer.removeListener('planning-claims', listener)
  },
  claimPlanningBlock: (dir, file) => ipcRenderer.invoke('claim-planning-block', dir, file),
  connectAI: token => ipcRenderer.invoke('connect-ai', token),
  aiStatus: () => ipcRenderer.invoke('ai-status'),
  aiUpdate: (id, enable, token) => ipcRenderer.invoke('ai-update', id, enable, token),
  // The Repos page: where each clone on this computer stands, and what to do about it (electron/main.js).
  repoStatus: () => ipcRenderer.invoke('repo-status'),
  repoAction: (action, value) => ipcRenderer.invoke('repo-action', action, value),
  onRepoStatus: callback => {
    const listener = (_event, status) => callback(status)
    ipcRenderer.on('repo-status', listener)
    return () => ipcRenderer.removeListener('repo-status', listener)
  },
  // Calls back with { version } once a new version has downloaded, at once if it already has (electron/updates.js).
  onUpdateReady: callback => {
    const listener = (_event, update) => callback(update)
    ipcRenderer.on('update-ready', listener)
    ipcRenderer.invoke('update-ready').then(update => { if (update) callback(update) })
    return () => ipcRenderer.removeListener('update-ready', listener)
  },
  restartToUpdate: () => ipcRenderer.invoke('restart-to-update'),
})
