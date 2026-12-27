import { reader } from './store.js'
import { modal, setupGlass } from './ui.js'
import { layout, render, choose, home, archive, searchPosts, readPost, about } from './reader.js'
import { edit, profile, drafts } from './editor.js'
import { importOld, download } from './transfer.js'

// Delegation also handles buttons created when the dialog changes.
const actions = {
  home,
  archive,
  about,
  searchPosts,
  close: () => modal.close(),
  grid: () => layout(false),
  list: () => layout(true),
  choose: (button) => choose(button.textContent),
  readPost: (button) => readPost(Number(button.dataset.id)),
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
  const button = event.target.closest('button[data-action]')
  if (button && Object.hasOwn(actions, button.dataset.action))
    actions[button.dataset.action](button)
})
setupGlass()
render()
