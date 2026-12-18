const { contextBridge, ipcRenderer, webUtils } = require('electron')

contextBridge.exposeInMainWorld('leagueCoach', {
  invoke: (channel, payload) => ipcRenderer.invoke(channel, payload),
  onUpdate: callback => {
    const listener = () => callback()
    ipcRenderer.on('coach:updated', listener)
    return () => ipcRenderer.removeListener('coach:updated', listener)
  },
  onWindowState: callback => {
    const listener = (_event, state) => callback(state)
    ipcRenderer.on('coach:window-state', listener)
    return () => ipcRenderer.removeListener('coach:window-state', listener)
  },
  pathForFile: file => webUtils.getPathForFile(file),
  mediaUrl: (id, key) => 'media://clip/' + encodeURIComponent(id) + '/' + encodeURIComponent(key)
})
