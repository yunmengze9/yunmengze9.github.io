/**
 * 首页浏览与独立文章阅读模块（reader.js）
 * 负责首页列表/网格渲染、栏目筛选、文章路由切换、文章阅读时长估算、
 * 顶部阅读进度条更新、`h3` 章节目录（桌面左栏 + 移动折叠抽屉）生成与滚动定位，
 * 以及归档、全文搜索、关于弹窗和文章链接复制。
 */
import { data, reader, cats, visible, usage, getStorageInfo } from './store.js'
import { $, show, postList, revealRoute, foldHeader } from './ui.js'
import { esc, stripImages } from './format.js'
import { cards, articleHtml, postHref } from './pages.js'
const base = document.querySelector('base[data-blog]')
const online = !!(reader && base && /^https?:$/.test(location.protocol))
// pushState 后固定资源根目录，保持图片与音乐路径有效。
if (base) base.href = online ? base.href : new URL('index.html', base.href).href
let filter = '全部'
const copyTimers = new WeakMap()
const hero = document.querySelector('.hero')
const panel = document.querySelector('.panel')
const postView = $('postView')
const homeNav = document.querySelector('nav [data-action="home"]')
const articleToc = $('articleToc')
const readProgress = $('readProgress')
let reading = false
let tocHeadings = []
let readingFrame = 0
const articleResize = new ResizeObserver(scheduleReadingUpdate)
let activeSection = ''
let jumpTimer = 0
let indicatorMotion
/** 切换首页文章区「卡片网格（false）」与「紧凑列表（true）」视图 */
function layout(list) {
  $('posts').classList.toggle('list', list)
  $('grid').setAttribute('aria-pressed', String(!list))
  $('listView').setAttribute('aria-pressed', String(list))
}
/** 获取或补建顶部阅读进度条内部的填充 `<span>` 元素 */
function progressBar() {
  if (!readProgress) return null
  return (
    readProgress.querySelector('span') || readProgress.appendChild(document.createElement('span'))
  )
}
/** 渲染品牌标题、简介、页脚、文章数徽标、栏目筛选条与当前筛选下的文章卡片流 */
function render() {
  $('brand').textContent = data.name + "'s Blog"
  $('bio').textContent = data.bio
  $('footer').textContent = '© ' + new Date().getFullYear() + ' ' + data.name
  $('navCount').textContent = String(visible().length)
  if (reader) $('write')?.remove()
  $('filters').innerHTML = ['全部', ...cats]
    .map(
      (c) =>
        '<button aria-pressed="' +
        (filter === c) +
        '" class="' +
        (filter === c ? 'active' : '') +
        '" data-action="choose">' +
        c +
        '</button>',
    )
    .join('')
  $('posts').innerHTML = cards(visible(), filter, online)
}
function choose(c) {
  filter = c
  render()
}
function currentPostId() {
  const match = location.hash.match(/^#post-(-?\d+)$/)
  if (match) {
    const id = Number(match[1])
    const post = online && visible().find((p) => p.id === id)
    if (post) history.replaceState(null, '', new URL(postHref(post, true), base.href))
    return id
  }
  if (!base?.isConnected) return null
  const path = location.pathname.replace(/index\.html$/, '')
  return visible().find((p) => new URL(postHref(p, true), base.href).pathname === path)?.id ?? null
}
/** 同步桌面左栏与移动端折叠目录中的当前激活章节高亮及 aria-current 状态 */
function setActiveSection(id) {
  if (!id || activeSection === id) return
  const previous = articleToc.querySelector('button.active')
  // 连续点选时从高亮此刻的位置接续，避免回跳到上一次动画的终点。
  const progress = indicatorMotion?.effect.getComputedTiming().progress ?? 1
  const offset = (indicatorMotion?.distance ?? 0) * (1 - progress)
  indicatorMotion?.cancel()
  indicatorMotion = undefined
  activeSection = id
  for (const button of document.querySelectorAll(
    '#articleToc [data-target], .article-toc-mobile [data-target]',
  )) {
    const active = button.dataset.target === id
    button.classList.toggle('active', active)
    if (active) button.setAttribute('aria-current', 'true')
    else button.removeAttribute('aria-current')
  }
  const current = articleToc.querySelector('button.active')
  if (
    previous &&
    current?.offsetHeight &&
    matchMedia('(prefers-reduced-motion: no-preference)').matches &&
    window.KeyframeEffect &&
    'pseudoElement' in KeyframeEffect.prototype
  ) {
    const distance = previous.offsetTop + offset - current.offsetTop
    indicatorMotion = current.animate(
      [
        {
          translate: '0 ' + distance + 'px',
          scale: '1 ' + previous.offsetHeight / current.offsetHeight,
          transformOrigin: 'top',
        },
        { translate: '0 0', scale: '1', transformOrigin: 'top' },
      ],
      { pseudoElement: '::after', duration: 190, easing: 'cubic-bezier(.22,.75,.25,1)' },
    )
    indicatorMotion.distance = distance
  }
}
// 跳转途中只更新进度条。滚动停止或用户主动接管时再跟随阅读位置。
function resumeTracking() {
  if (!jumpTimer) return
  clearTimeout(jumpTimer)
  jumpTimer = 0
  scheduleReadingUpdate()
}
function holdSection() {
  clearTimeout(jumpTimer)
  jumpTimer = setTimeout(resumeTracking, 140)
}
/** 使用 requestAnimationFrame 节流合并高频滚动与尺寸变化回调 */
function scheduleReadingUpdate() {
  if (reading && !readingFrame) readingFrame = requestAnimationFrame(updateScrollUI)
}
/** 根据当前滚动位置实时刷新顶部阅读进度条宽度，并用二分查找定位当前阅读章节 */
function updateScrollUI() {
  readingFrame = 0
  if (!reading) return
  const max = document.documentElement.scrollHeight - window.innerHeight
  const atEnd = max > 0 && window.scrollY >= max - 1
  const ratio = max <= 0 || atEnd ? 1 : Math.max(0, window.scrollY / max)
  progressBar()?.style.setProperty('width', (ratio * 100).toFixed(1) + '%')
  if (jumpTimer) return holdSection()
  if (!tocHeadings.length) return
  // 二分查找阅读参考线（视口高度 28% 处）上方的最后一个小节标题；触底时直接高亮最后一节以兼容末尾短章节
  const line = window.innerHeight * 0.28
  let low = 0
  let high = tocHeadings.length
  while (low < high) {
    const mid = Math.floor((low + high) / 2)
    if (tocHeadings[mid].getBoundingClientRect().top <= line) low = mid + 1
    else high = mid
  }
  const current = atEnd ? tocHeadings.at(-1) : tocHeadings[Math.max(0, low - 1)]
  if (current.id !== activeSection) setActiveSection(current.id)
}
function sectionButton(heading, index) {
  return (
    '<button type="button" data-action="scrollToSection" data-target="' +
    heading.id +
    '"><span class="toc-index">' +
    String(index + 1).padStart(2, '0') +
    '</span><span>' +
    esc(heading.textContent) +
    '</span></button>'
  )
}
/** 扫描已渲染文章中的 `h3` 小节，分配锚点 ID 并同步挂载桌面左栏目录与移动端折叠目录 */
function setupArticleToc() {
  const headings = [...postView.querySelectorAll('.note h3')]
  headings.forEach((heading, index) => {
    heading.id = 'sec-' + index
  })
  if (!headings.length) {
    articleToc?.replaceChildren()
    articleToc?.setAttribute('hidden', '')
    return
  }
  const items = headings.map(sectionButton).join('')
  articleToc.innerHTML =
    '<p class="toc-title">目录</p><nav aria-label="文章目录">' + items + '</nav>'
  articleToc.hidden = false
  postView
    .querySelector('.article-shell')
    ?.insertAdjacentHTML(
      'beforebegin',
      '<details class="article-toc-mobile glass"><summary><span>文章目录</span><small>' +
        headings.length +
        ' 个章节</small></summary><nav aria-label="文章目录">' +
        items +
        '</nav></details>',
    )
  tocHeadings = headings
}
/** 离开或重绘文章页时清理尺寸观察器、滚动监听、目录节点与进度条状态，防止跨页残留与内存泄漏 */
function clearArticleChrome() {
  clearTimeout(jumpTimer)
  jumpTimer = 0
  indicatorMotion?.cancel()
  indicatorMotion = undefined
  window.removeEventListener('wheel', resumeTracking)
  window.removeEventListener('touchmove', resumeTracking)
  articleResize.disconnect()
  window.removeEventListener('scroll', scheduleReadingUpdate)
  window.removeEventListener('resize', scheduleReadingUpdate)
  cancelAnimationFrame(readingFrame)
  readingFrame = 0
  tocHeadings = []
  activeSection = ''
  reading = false
  articleToc?.replaceChildren()
  articleToc?.setAttribute('hidden', '')
  readProgress?.replaceChildren()
  readProgress?.setAttribute('hidden', '')
  for (const toc of postView.querySelectorAll('.article-toc-mobile')) toc.remove()
}
/** 点击目录项时平滑滚动到目标章节（在移动端点击后自动收起折叠目录抽屉） */
function scrollToSection(button) {
  const target = button && document.getElementById(button.dataset.target || '')
  if (!target || !postView.contains(target)) return
  for (const animation of postView.getAnimations({ subtree: true })) {
    if (animation.id === 'page-entry' || animation.id === 'route-entry') animation.finish()
  }
  const details = button.closest('details')
  if (details) details.open = false
  const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
  if (behavior === 'smooth') holdSection()
  target.scrollIntoView({ behavior, block: 'start' })
  setActiveSection(target.id)
}
// undefined 表示首次加载，null 表示首页。首屏和原地保存文章无需重播转场。
let renderedId
function route() {
  const id = currentPostId()
  const changed = renderedId !== undefined && renderedId !== id
  renderRoute(id)
  renderedId = id
  document.dispatchEvent(new Event('blog:route'))
  if (changed) revealRoute(id !== null)
}
function renderRoute(id) {
  foldHeader(id !== null, renderedId !== undefined)
  if (id === null) {
    clearArticleChrome()
    hero.hidden = false
    panel.hidden = false
    postView.hidden = true
    homeNav.classList.add('active')
    document.title = data.name + "'s Blog"
    return
  }
  hero.hidden = true
  panel.hidden = true
  postView.hidden = false
  homeNav.classList.remove('active')
  clearArticleChrome()
  const posts = visible()
  const index = posts.findIndex((p) => p.id === id)
  if (index === -1) {
    document.title = '没有找到这篇文章 · ' + data.name + "'s Blog"
    postView.innerHTML =
      '<div class="article-shell glass article-missing">' +
      '<p class="missing-code">404 // NOT FOUND</p>' +
      '<h1>没有找到这篇文章</h1>' +
      '<p>它可能已被删除、转为草稿，或者链接里的编号有误。</p>' +
      '<button class="pill primary" data-action="home">返回首页</button>' +
      '</div>'
    scrollTo(0, 0)
  } else {
    const p = posts[index]
    document.title = p.title + ' · ' + data.name + "'s Blog"
    postView.innerHTML = articleHtml(posts, index, reader, online)
    setupArticleToc()
    reading = true
    articleResize.observe(postView)
    window.addEventListener('scroll', scheduleReadingUpdate, { passive: true })
    window.addEventListener('wheel', resumeTracking, { passive: true })
    window.addEventListener('touchmove', resumeTracking, { passive: true })
    window.addEventListener('resize', scheduleReadingUpdate)
    if (readProgress) readProgress.hidden = false
    scrollTo(0, 0)
    updateScrollUI()
  }
}
/** 返回首页并清空地址栏 Hash（兼容 file:// 本地协议对 pushState 的限制） */
function home() {
  // 在 http(s) 下用 pushState 无刷新抹除 # 号；部分浏览器在 file:// 下拒绝 pushState，自动回退直接清空 hash
  if (online) {
    if (location.pathname !== new URL(base.href).pathname || location.hash)
      history.pushState(null, '', base.href)
  } else if (base && location.pathname !== new URL(base.href).pathname) {
    location.assign(new URL('index.html', base.href))
    return
  } else if (location.hash)
    try {
      history.pushState(null, '', location.pathname + location.search)
    } catch {
      location.hash = ''
    }
  choose('全部')
  scrollTo(0, 0)
  route()
}
function archive() {
  show(
    '文章归档',
    '<div class="archive-filter"><select id="scope" aria-label="归档栏目">' +
      ['全部', ...cats].map((c) => '<option>' + c + '</option>').join('') +
      '</select></div><div id="results"></div>',
  )
  const scope = $('scope')
  scope.value = filter
  scope.onchange = () =>
    ($('results').innerHTML = postList(
      visible().filter((p) => scope.value === '全部' || p.cat === scope.value),
      'readPost',
      online,
    ))
  scope.onchange()
}
function searchPosts() {
  show(
    '搜索文章',
    '<input type="search" id="query" placeholder="输入标题、分类或正文关键词"><div id="results"></div>',
  )
  const q = $('query')
  q.oninput = () =>
    ($('results').innerHTML = postList(
      visible().filter((p) =>
        (p.title + p.cat + stripImages(p.body, true))
          .toLowerCase()
          .includes(q.value.trim().toLowerCase()),
      ),
      'readPost',
      online,
    ))
  q.focus()
  q.oninput()
}
/** 将文本写入系统剪贴板（优先 Clipboard API，受限环境下回退隐藏 textarea 选区复制） */
async function writeClipboard(text) {
  if (navigator.clipboard?.writeText)
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      /* 剪贴板权限受限时自动回退到下方的选区复制方案 */
    }
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.position = 'fixed'
  area.style.opacity = '0'
  area.style.pointerEvents = 'none'
  document.body.append(area)
  area.select()
  let copied = false
  try {
    copied = document.execCommand('copy')
  } catch {
    copied = false
  }
  area.remove()
  return copied
}
/** 闪烁按钮复制成功状态并在 1.5 秒后恢复原标签（多按钮独立计时互不干扰） */
function flashCopied(button, idleLabel) {
  button.textContent = '已复制'
  button.classList.add('is-copied')
  clearTimeout(copyTimers.get(button))
  copyTimers.set(
    button,
    setTimeout(() => {
      if (button.isConnected) {
        button.textContent = idleLabel
        button.classList.remove('is-copied')
      }
    }, 1500),
  )
}
/** 复制当前文章完整链接到剪贴板 */
async function copyLink(button) {
  if (await writeClipboard(location.href)) flashCopied(button, '复制链接')
}
/** 复制代码块中的纯代码内容（不含顶部语言标签与按钮文字） */
async function copyCode(button) {
  const pre = button?.closest('.code-block')?.querySelector('pre')
  if (!pre) return
  if (await writeClipboard(pre.textContent)) flashCopied(button, '复制代码')
}
function storageCard() {
  const info = getStorageInfo()
  const usedMb = (usage(data) / 1048576).toFixed(2)
  const cap =
    info.quota >= 1073741824
      ? (info.quota / 1073741824).toFixed(1) + ' GB'
      : (info.quota / 1048576).toFixed(1) + ' MB'
  let badge = info.mode === 'idb' ? 'IndexedDB 大容量存储' : 'localStorage 兼容存储'
  let detail = '当前博客数据约 ' + usedMb + ' MB · 浏览器可用约 ' + cap
  let buttons = ''
  if (info.folderState === 'connected') {
    badge = '已连接本地目录：' + esc(info.folderName)
    detail = '保存时自动写入硬盘与 IndexedDB · 共 ' + usedMb + ' MB'
    buttons =
      '<button class="pill" data-action="syncFolder">立即同步目录</button>' +
      '<button class="pill" data-action="bindFolder">更换目录</button>' +
      '<button class="pill" data-action="unbindFolder">解除绑定</button>'
  } else if (info.folderState === 'pending') {
    badge = '待恢复本地目录：' + esc(info.folderName)
    detail = '页面刷新后需一键重新授权写盘 · 当前数据 ' + usedMb + ' MB'
    buttons =
      '<button class="pill primary" data-action="reconnectFolder">恢复目录同步</button>' +
      '<button class="pill" data-action="unbindFolder">解除绑定</button>'
  } else if (info.fsSupported) {
    buttons = '<button class="pill" data-action="bindFolder">绑定本地目录</button>'
  }
  return (
    '<div class="storage-card">' +
    '<div class="storage-meta"><strong>' +
    badge +
    '</strong><small>' +
    detail +
    '</small></div>' +
    (buttons ? '<div class="tools">' + buttons + '</div>' : '') +
    '</div>'
  )
}
function about() {
  show(
    '关于 ' + data.name,
    '<article>' +
      esc(data.bio) +
      '\n\n' +
      esc(data.about) +
      '</article>' +
      (reader
        ? ''
        : storageCard() +
          '<div class="tools"><button class="pill" data-action="profile">编辑资料</button><button class="pill" data-action="importOld">导入旧博客</button><button class="pill" data-action="download">导出阅读版网页</button></div>'),
  )
}
export {
  online,
  layout,
  filter,
  render,
  choose,
  home,
  archive,
  searchPosts,
  about,
  currentPostId,
  route,
  copyLink,
  copyCode,
  scrollToSection,
}
