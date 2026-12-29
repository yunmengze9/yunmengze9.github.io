/**
 * 公共界面与液态玻璃动效模块（ui.js）
 * 负责首屏分组渐显动画、横/纵自适应液态玻璃导航滑块、鼠标跟随高光与按压回弹、
 * 通用模态弹窗渲染以及归档/搜索/草稿箱共用的文章列表生成器。
 */
import { date, postHref } from './pages.js'
import { esc } from './format.js'
const $ = (id) => document.getElementById(id)
const modal = $('modal')

// 只改变玻璃框高度，保持头像与标题尺寸不变。反向切换从当前帧接续。
export function foldHeader(article, ready) {
  if (document.body.classList.contains('is-article') === article) return
  const header = document.querySelector('header.glass')
  const motion =
    ready && matchMedia('(width > 960px) and (prefers-reduced-motion: no-preference)').matches
  const bio = $('bio')
  const nav = header.querySelector('nav')
  const labels = [...nav.querySelectorAll('.nav-label')]
  function measure() {
    const box = nav.getBoundingClientRect()
    return {
      height: header.getBoundingClientRect().height,
      bio: bio.getBoundingClientRect().height,
      margin:
        getComputedStyle(bio).display === 'none'
          ? '-' + getComputedStyle(header).rowGap
          : getComputedStyle(bio).marginBottom,
      opacity: getComputedStyle(bio).display === 'none' ? 0 : getComputedStyle(bio).opacity,
      nav: box.height,
      labels: labels.map((el) => {
        const rect = el.getBoundingClientRect()
        return [rect.left - box.left, rect.top - box.top]
      }),
    }
  }
  const from = motion && measure()
  for (const animation of header.getAnimations({ subtree: true })) {
    if (animation.id === 'header-fold' || animation.id === 'page-entry') animation.cancel()
  }
  document.body.classList.toggle('is-article', article)
  if (!motion) return
  const to = measure()
  const options = {
    id: 'header-fold',
    duration: article ? 280 : 340,
    easing: getComputedStyle(header).getPropertyValue('--window-ease').trim() || 'ease',
  }
  const heights = (key) => [from[key] + 'px', to[key] + 'px']
  header.animate({ height: heights('height') }, options)
  // 同时收起简介占用的间距，让导航下缘始终跟随外框。
  bio.animate(
    {
      display: ['block', 'block'],
      height: heights('bio'),
      marginBottom: [from.margin, to.margin],
      opacity: [from.opacity, to.opacity],
    },
    options,
  )
  nav.animate({ height: heights('nav') }, options)
  if (!article)
    for (const el of nav.querySelectorAll('svg, .nav-count'))
      el.animate({ opacity: [0, 0, 1] }, options)
  labels.forEach((el, i) => {
    const [x, y] = from.labels[i]
    const [left, top] = to.labels[i]
    el.animate({ translate: [`${x - left}px ${y - top}px`, '0 0'] }, options)
  })
}

const articleWindows = '.article-shell, #articleToc, .article-toc-mobile'

/** 在路由、滑块与播放器尺寸就绪后执行一次性的视口内首屏分组错峰入场动画 */
export function revealPage() {
  revealGroups(
    [
      'header.glass, .article-bar',
      '.hero, ' + articleWindows,
      '#musicPanel, .panel > .row, .article-pager, .article-foot',
      '#posts > :nth-child(-n+4)',
    ],
    'page-entry',
    320,
    36,
  )
}

// 从顶边展开玻璃框，保持文字尺寸和下方播放器的位置不变。
function revealToc(toc, options) {
  const timing = { ...options, id: 'toc-entry' }
  toc.animate(
    [
      { opacity: 0, clipPath: 'inset(0 0 100% round 22px)' },
      { opacity: 1, clipPath: 'inset(-16px -16px -16px round 22px)' },
    ],
    timing,
  )
  // 将错峰时间限制在外框动画的前半段，长目录也不会拖尾。
  const items = [...toc.querySelectorAll('.toc-title, summary, nav button')].slice(0, 11)
  const step = Math.min(16, Math.floor(timing.duration / (2 * items.length)))
  for (const [i, item] of items.entries()) {
    if (!item.offsetHeight) break
    item.animate(
      [
        { opacity: 0, translate: '-8px 0' },
        { opacity: 1, translate: '0 0' },
      ],
      { ...timing, delay: timing.delay + (i + 1) * step, duration: timing.duration / 2 },
    )
  }
}

/** 站内切换只过渡阅读区，避免重复播放导航和播放器的首屏动效。 */
export function revealRoute(article) {
  for (const animation of document.getAnimations())
    if (animation.id === 'route-entry' || animation.id === 'toc-entry') animation.cancel()
  const groups = article
    ? ['.article-bar', articleWindows, '.article-pager, .article-foot']
    : ['.hero', '.panel']
  revealGroups(groups, 'route-entry', 260, 28)
}

function revealGroups(groups, id, duration, stagger) {
  if (!matchMedia('(prefers-reduced-motion: no-preference)').matches) return
  const distance = matchMedia('(max-width: 960px)').matches ? 6 : 10
  groups.forEach((selector, index) => {
    for (const el of document.querySelectorAll(selector)) {
      for (const animation of el.getAnimations()) {
        if (animation.id === 'route-entry' || animation.id === 'page-entry') animation.cancel()
      }
      const rect = el.getBoundingClientRect()
      if (!rect.height || rect.top >= innerHeight || rect.bottom <= 0) continue
      const timing = {
        id,
        duration,
        delay: index * stagger,
        easing: 'cubic-bezier(.2,.75,.25,1)',
        fill: 'backwards',
      }
      if (el.matches('#articleToc, .article-toc-mobile')) {
        revealToc(el, timing)
        continue
      }
      el.animate(
        [
          { opacity: 0.35, translate: '0 ' + distance + 'px' },
          { opacity: 1, translate: '0 0' },
        ],
        timing,
      )
    }
  })
}

/**
 * 初始化液态玻璃交互：
 * 1. 维护主导航（桌面首页纵向 / 文章页及窄屏横向）、栏目筛选与视图切换的滑动高亮胶囊；
 * 2. 监听指针移动与按下事件，驱动按钮与卡片的局部光泽（--shine-x / --shine-y）及弹性按压反馈。
 */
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
  const controls = 'button:not(:disabled),a.pill,.post,.archive,.pager-card'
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
/** 打开通用 `<dialog>` 模态弹窗并注入标题栏与主体内容 */
function show(title, html) {
  modal.innerHTML =
    '<div class="row"><h2>' +
    esc(title) +
    '</h2><button class="circle" aria-label="关闭" data-action="close"><svg viewBox="0 0 24 24"><path d="m6 6 12 12M6 18 18 6"/></svg></button></div>' +
    html
  if (!modal.open) modal.showModal()
  modal.scrollTop = 0
}
/** 生成归档/搜索/草稿箱单行条目的内部结构（栏目小标 + 标题 + 点分日期） */
const archiveRow = (p) =>
  '<span><small>' +
  esc(p.cat) +
  '</small><br><span class="archive-title">' +
  esc(p.title) +
  '</span></span><small>' +
  date(p) +
  '</small>'
/** 渲染文章列表：阅读跳转场景输出原生 `<a>` 链接（支持新标签页打开），草稿编辑场景输出 `<button>` */
function postList(posts, action = 'readPost', online = false) {
  return (
    posts
      .map((p) =>
        action === 'readPost'
          ? '<a class="archive" href="' +
            postHref(p, online) +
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

export { $, modal, setupGlass, show, postList, date }
