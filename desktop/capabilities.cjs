'use strict'

const ownerId = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u

function createDesktopCapabilities({ platform, packaged, setTray, reveal, readLogin, writeLogin, closing, renderTrayActions, sendTrayAction }) {
  const supportsLogin = packaged && (platform === 'win32' || platform === 'darwin')
  let owner
  let trayItems = []
  let tray = false
  let closeToTray = false
  let trayError = false
  let loginError = false

  function loginState() {
    if (!supportsLogin) return 'unsupported'
    try {
      const current = readLogin()
      if (current.requiresApproval) return 'requires-approval'
      if (loginError) return 'error'
      return current.enabled ? 'enabled' : 'disabled'
    } catch { return 'error' }
  }

  function status() {
    return { platform, tray, closeToTray, login: loginState(), trayError, ...(renderTrayActions && { trayActions: true }) }
  }

  function acceptsOwner(candidate) {
    return !closing() && !!owner && candidate === owner
  }

  function renderActions() {
    const currentItems = trayItems
    const registeredOwner = owner
    renderTrayActions?.(tray ? currentItems.map(({ id, label }) => ({
      label, click() {
        if (tray && currentItems === trayItems && acceptsOwner(registeredOwner)) sendTrayAction(registeredOwner, id)
      },
    })) : [])
  }

  function configureTray(enabled, hide) {
    trayError = false
    try {
      tray = setTray(enabled)
      trayError = enabled && !tray
    } catch {
      tray = false
      trayError = enabled
    }
    closeToTray = tray && hide
    renderActions()
    if (!closeToTray) reveal()
  }

  function configureLogin(enabled) {
    if (!supportsLogin) return
    loginError = false
    try {
      if (readLogin().registered !== enabled) writeLogin(enabled)
      const current = readLogin()
      loginError = current.registered !== enabled && !current.requiresApproval
    } catch { loginError = true }
  }

  function receive(message) {
    if (!message || message.type !== 'mas-desktop-request' || !Number.isSafeInteger(message.id) || message.id <= 0) return
    const reply = { type: 'mas-desktop-response', id: message.id }
    if (message.action === 'status') return { ...reply, status: status() }
    if (closing() || typeof message.owner !== 'string' || !ownerId.test(message.owner)) return reply
    if (message.action === 'apply') {
      const preferences = message.preferences
      if (!preferences || typeof preferences.tray !== 'boolean' || typeof preferences.closeToTray !== 'boolean' ||
          typeof preferences.openAtLogin !== 'boolean') return reply
      if (owner !== message.owner) trayItems = []
      owner = message.owner
      configureTray(preferences.tray, preferences.closeToTray)
      configureLogin(preferences.openAtLogin)
    } else if (message.action === 'release') {
      if (owner === message.owner) {
        owner = undefined
        trayItems = []
        configureTray(false, false)
        configureLogin(false)
      }
    } else if (message.action === 'tray-actions') {
      const { items } = message
      if (!renderTrayActions || !acceptsOwner(message.owner) || !Array.isArray(items) || items.length > 12 ||
          items.some(item => !item || typeof item.id !== 'string' || !/^[a-z][a-z0-9-]{0,47}$/u.test(item.id) ||
            typeof item.label !== 'string' || !item.label.trim() || item.label.length > 80 || /[\r\n\0]/u.test(item.label)) ||
          new Set(items.map(item => item.id)).size !== items.length) return reply
      trayItems = items
      renderActions()
      return { ...reply, accepted: true }
    } else return reply
    return { ...reply, status: status() }
  }

  return {
    receive,
    acceptsOwner,
    shouldHideOnClose: () => closeToTray,
    enableAttachedTray: () => configureTray(true, true),
  }
}

module.exports = { createDesktopCapabilities }
