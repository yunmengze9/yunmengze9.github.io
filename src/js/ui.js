import { esc } from './format.js'
const $ = (id) => document.getElementById(id)
const modal = $('modal')

// Run once after the route, indicators and player have their final dimensions.
export function revealPage() {
  if (!matchMedia('(prefers-reduced-motion: no-preference)').matches) return
  const groups = [
    'header.glass, .article-bar',
    '.hero, #articleToc, .article-toc-mobile, .article-shell',
    '#musicPanel, .panel > .row, .article-pager, .article-foot',
    '#posts > :nth-child(-n+4)',
  ]
  const distance = matchMedia('(max-width: 960px)').matches ? 6 : 10
  groups.forEach((selector, index) => {
    for (const el of document.querySelectorAll(selector)) {
      const rect = el.getBoundingClientRect()
      if (!rect.height || rect.top >= innerHeight || rect.bottom <= 0) continue
      el.animate(
        [
          { opacity: 0.35, translate: '0 ' + distance + 'px' },
          { opacity: 1, translate: '0 0' },
        ],
        {
          id: 'page-entry',
          duration: 320,
          delay: index * 36,
          easing: 'cubic-bezier(.2,.75,.25,1)',
          fill: 'backwards',
        },
      )
    }
  })
}

function setupGlass() {
  const motion = matchMedia('(prefers-reduced-motion:no-preference)')
  const nav = document.querySelector('header nav')
  const groups = [nav, $('filters'), document.querySelector('.switch')]
  const positions = new WeakMap()
  function sync(animate = false) {
    for (const group of groups) {
      if (!group) continue
      const previous = positions.get(group)
      const selected =
        group === nav && modal.open
          ? group.querySelector('.current-dialog') || group.querySelector('.active')
          : group.querySelector('.active,[aria-pressed=true]')
      if (!group.offsetWidth || !selected) {
        previous?.animation?.cancel()
        group.classList.remove('has-selection')
        positions.delete(group)
        continue
      }
      const vertical = group === nav && getComputedStyle(nav).flexDirection === 'column'
      group.classList.toggle('is-vertical', vertical)
      const position = {
        vertical,
        offset: vertical ? selected.offsetTop : selected.offsetLeft,
        size: vertical ? selected.offsetHeight : selected.offsetWidth,
      }
      if (vertical) {
        group.style.setProperty('--top', selected.offsetTop + 'px')
        group.style.setProperty('--height', selected.offsetHeight + 'px')
        group.style.removeProperty('--left')
        group.style.removeProperty('--width')
      } else {
        group.style.setProperty('--left', selected.offsetLeft + 'px')
        group.style.setProperty('--width', selected.offsetWidth + 'px')
        group.style.removeProperty('--top')
        group.style.removeProperty('--height')
      }
      group.classList.add('has-selection')
      if (
        previous?.vertical === vertical &&
        previous.offset === position.offset &&
        previous.size === position.size
      )
        continue
      previous?.animation?.cancel()
      positions.set(group, position)
      if (
        animate === true &&
        motion.matches &&
        previous?.vertical === vertical &&
        previous.offset !== position.offset &&
        window.KeyframeEffect &&
        'pseudoElement' in KeyframeEffect.prototype
      ) {
        const start = vertical
          ? { translate: '0 ' + previous.offset + 'px', height: previous.size + 'px' }
          : { translate: previous.offset + 'px -50%', width: previous.size + 'px' }
        position.animation = group.animate(
          [
            { ...start, scale: '1' },
            { scale: vertical ? '.97 1.1' : '1.1 .97', offset: 0.3 },
            { scale: '1' },
          ],
          { pseudoElement: '::before', duration: 340, easing: 'cubic-bezier(.22,1.12,.36,1)' },
        )
      }
    }
  }
  sync()
  const observer = new ResizeObserver(sync)
  for (const group of groups) if (group) observer.observe(group)
  document.addEventListener('click', (e) => {
    const target = e.target.closest('[data-action]')
    if (!target) return
    if (modal.open) {
      for (const button of nav.children)
        button.classList.toggle('current-dialog', button.dataset.action === target.dataset.action)
    }
    sync(true)
  })
  modal.addEventListener('close', () => {
    nav.querySelector('.current-dialog')?.classList.remove('current-dialog')
    sync(true)
  })
  window.addEventListener('hashchange', sync)
  window.addEventListener('resize', sync)
  matchMedia('(max-width: 960px)').addEventListener('change', sync)
  document.addEventListener('blog:route', sync)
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
          { scale: compact ? '.94' : '.985' },
          { scale: compact ? '1.025' : '1.005' },
          { scale: '1' },
        ],
        { duration: 290, easing: 'ease-out' },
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
  '</small><br><span class="archive-title">' +
  esc(p.title) +
  '</span></span><small>' +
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
