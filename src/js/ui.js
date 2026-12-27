import { esc } from './format.js'
const $ = (id) => document.getElementById(id)
const modal = $('modal')
function setupGlass() {
  const glassLight = matchMedia(
    '(hover:hover) and (pointer:fine) and (prefers-reduced-motion:no-preference)',
  )
  $('posts').addEventListener('pointermove', (e) => {
    const card = e.target.closest('.post')
    if (!card || !glassLight.matches) return
    const bounds = card.getBoundingClientRect()
    card.style.setProperty('--shine-x', e.clientX - bounds.left + 'px')
    card.style.setProperty('--shine-y', e.clientY - bounds.top + 'px')
  })
}
function show(title, html) {
  modal.innerHTML =
    '<div class="row"><h2>' +
    esc(title) +
    '</h2><button class="circle" aria-label="关闭" data-action="close"><svg viewBox="0 0 24 24"><path d="m6 6 12 12M6 18 18 6"/></svg></button></div>' +
    html
  if (!modal.open) modal.showModal()
  modal.scrollTop = 0
}
const archiveRow = (p) =>
  '<span><small>' +
  esc(p.cat) +
  '</small><br>' +
  esc(p.title) +
  '</span><small>' +
  date(p) +
  '</small>'
function postList(posts, action = 'readPost') {
  return (
    posts
      .map((p) =>
        action === 'readPost'
          ? '<a class="archive" href="#post-' +
            p.id +
            '" data-action="openPost">' +
            archiveRow(p) +
            '</a>'
          : '<button class="archive" data-action="' +
            action +
            '" data-id="' +
            p.id +
            '">' +
            archiveRow(p) +
            '</button>',
      )
      .join('') || '<p class="empty">没有找到文章</p>'
  )
}
const date = (p) => p.date.replaceAll('-', '.')

export { $, modal, setupGlass, show, postList, date }
