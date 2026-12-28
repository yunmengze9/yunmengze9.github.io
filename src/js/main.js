import { reader } from './store.js'
import { modal, setupGlass, revealPage } from './ui.js'
import {
  layout,
  render,
  choose,
  home,
  archive,
  searchPosts,
  about,
  route,
  copyLink,
  scrollToSection,
} from './reader.js'
import { edit, profile, drafts } from './editor.js'
import { importOld, download } from './transfer.js'
import {
  setupPlayer,
  toggleMusic,
  closeMusic,
  musicPrev,
  musicPlay,
  musicNext,
  musicMute,
  musicSelect,
  musicPick,
  musicClear,
  musicToggleList,
} from './player.js'

// Delegation also handles controls created when the dialog or the article view changes.
const actions = {
  home,
  archive,
  about,
  searchPosts,
  close: () => modal.close(),
  openPost: () => modal.close(),
  copyLink,
  grid: () => layout(false),
  list: () => layout(true),
  choose: (button) => choose(button.textContent),
  toggleMusic,
  closeMusic,
  musicPrev,
  musicPlay,
  musicNext,
  musicMute,
  musicSelect,
  musicPick,
  musicClear,
  musicToggleList,
  scrollToSection,
}
if (!reader)
  Object.assign(actions, {
    edit: (button) => edit(button.hasAttribute('data-id') ? Number(button.dataset.id) : undefined),
    profile,
    drafts,
    importOld,
    download,
  })
document.addEventListener('click', (event) => {
  const target = event.target.closest('button[data-action], a[data-action]')
  if (!target || !Object.hasOwn(actions, target.dataset.action)) return
  // Ctrl/Cmd/Shift-clicks on links keep their native "open in a new tab" behavior.
  if (target.tagName === 'A' && (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey))
    return
  actions[target.dataset.action](target)
})
render()
route()
window.addEventListener('hashchange', route)
setupGlass()
setupPlayer()
revealPage()
