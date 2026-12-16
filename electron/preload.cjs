const { contextBridge, ipcRenderer } = require('electron')

// The board itself comes from the server; the desktop app adds dragging tasks out as Markdown files, asking for the
// server's address, and connecting the AI assistants on this computer.
contextBridge.exposeInMainWorld('duskboard', {
  dragTask: (task, project) => ipcRenderer.send('drag-task', { task, project }),
  setServer: address => ipcRenderer.invoke('set-server', address),
  onRepoSyncErrors: callback => {
    const listener = (_event, errors) => callback(errors)
    ipcRenderer.on('repo-sync-errors', listener)
    return () => ipcRenderer.removeListener('repo-sync-errors', listener)
  },
  connectAI: token => ipcRenderer.invoke('connect-ai', token),
})
