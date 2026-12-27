import { esc } from './format.js'
const $ = (id) => document.getElementById(id)
const modal = $('modal')
function setupGlass() {
  const motion = matchMedia('(prefers-reduced-motion:no-preference)')
  const nav = document.querySelector('header nav')
  const groups = [nav, $('filters'), document.querySelector('.switch')]
  function sync() {
    for (const group of groups) {
      const selected =
        group === nav && modal.open
          ? group.querySelector('.current-dialog') || group.querySelector('.active')
          : group.querySelector('.active,[aria-pressed=true]')
      if (!group.offsetWidth) continue
      if (!selected) {
        group.classList.remove('has-selection')
        continue
      }
      group.style.setProperty('--width', selected.offsetWidth + 'px')
      const left = selected.offsetLeft + 'px'
      const previous = group.style.getPropertyValue('--left')
      group.style.setProperty('--left', left)
      group.classList.add('has-selection')
      if (
        motion.matches &&
        previous &&
        previous !== left &&
        'pseudoElement' in KeyframeEffect.prototype
      ) {
        group.animate(
          [
            { scale: '1' },
            { scale: '1.19 .88', offset: 0.24 },
            { scale: '.95 1.06' },
            { scale: '1' },
          ],
          { pseudoElement: '::before', duration: 460, easing: 'ease-out' },
        )
      }
    }
  }
  for (const group of [nav, $('filters')]) {
    if (group.offsetWidth) group.querySelector('.active')?.classList.add('initial-selection')
  }
  sync()
  const observer = new ResizeObserver(sync)
  for (const group of groups) observer.observe(group)
  document.addEventListener('click', (e) => {
    const target = e.target.closest('[data-action]')
    if (!target) return
    if (modal.open) {
      for (const button of nav.children)
        button.classList.toggle('current-dialog', button.dataset.action === target.dataset.action)
    }
    sync()
  })
  modal.addEventListener('close', () => {
    nav.querySelector('.current-dialog')?.classList.remove('current-dialog')
    sync()
  })
  window.addEventListener('hashchange', sync)
  const controls = 'button:not(:disabled),.post,.archive,.pager-card'
  function shine(e) {
    const el = e.target.closest(controls)
    if (!el || !motion.matches) return
    const rect = el.getBoundingClientRect()
    el.style.setProperty('--shine-x', e.clientX - rect.left + 'px')
    el.style.setProperty('--shine-y', e.clientY - rect.top + 'px')
    return el
  }
  document.addEventListener('pointermove', shine, { passive: true })
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (!e.isPrimary || e.button !== 0) return
      const el = shine(e)
      if (!el) return
      const compact = el.offsetWidth < 240
      el.animate(
        [
          { scale: '1' },
          { scale: compact ? '.93 .89' : '.99 .975' },
          { scale: compact ? '1.035 1.06' : '1.005 1.01' },
          { scale: '1' },
        ],
        { duration: 420, easing: 'ease-out' },
      )
    },
    { passive: true },
  )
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
