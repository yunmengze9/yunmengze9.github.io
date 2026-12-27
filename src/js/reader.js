import { data, reader, cats, visible } from './store.js'
import { $, show, postList, date } from './ui.js'
import { esc, note, stripImages, summary, firstImage } from './format.js'
let filter = '全部'
let copyTimer
const hero = document.querySelector('.hero')
const panel = document.querySelector('.panel')
const postView = $('postView')
const homeNav = document.querySelector('nav [data-action="home"]')
function layout(list) {
  $('posts').classList.toggle('list', list)
  $('grid').setAttribute('aria-pressed', String(!list))
  $('listView').setAttribute('aria-pressed', String(list))
}
const meta = (p) =>
  '<div class="meta"><span class="tag" data-category="' +
  cats.indexOf(p.cat) +
  '">' +
  esc(p.cat) +
  '</span>' +
  date(p) +
  '</div>'
function render() {
  $('brand').textContent = data.name + "'s Blog"
  $('bio').textContent = data.bio
  $('footer').textContent = '© ' + new Date().getFullYear() + ' ' + data.name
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
  $('posts').innerHTML =
    visible()
      .filter((p) => filter === '全部' || p.cat === filter)
      .map((p) => {
        const thumb = firstImage(p.body, p.images)
        return (
          '<a class="post glass' +
          (thumb ? ' has-thumb' : '') +
          '" href="#post-' +
          p.id +
          '">' +
          (thumb
            ? '<div class="post-thumb"><img src="' +
              thumb.src +
              '" alt="" loading="lazy" decoding="async"></div>'
            : '') +
          '<div>' +
          meta(p) +
          '<h3>' +
          esc(p.title) +
          '</h3><p class="summary">' +
          esc(summary(p.body)) +
          '</p></div><span class="circle arrow"><svg viewBox="0 0 24 24"><path d="M6 18 18 6M6 6h12v12"/></svg></span></a>'
        )
      })
      .join('') || '<p class="empty">这里还没有文章</p>'
}
function choose(c) {
  filter = c
  render()
}
// `#post-<id>` is the only article route; any other hash stays on the home page.
function currentPostId() {
  const match = location.hash.match(/^#post-(\d+)$/)
  return match ? Number(match[1]) : null
}
function pagerLink(post, direction, label) {
  return post
    ? '<a class="pager-card glass ' +
        direction +
        '" href="#post-' +
        post.id +
        '"><small>' +
        label +
        '</small><span>' +
        esc(post.title) +
        '</span></a>'
    : '<span class="pager-card pager-empty" aria-hidden="true"></span>'
}
function route() {
  const id = currentPostId()
  if (id === null) {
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
  } else {
    const p = posts[index]
    document.title = p.title + ' · ' + data.name + "'s Blog"
    const prev = posts[index - 1]
    const next = posts[index + 1]
    postView.innerHTML =
      '<div class="article-bar">' +
      '<button class="pill" data-action="home">← 返回首页</button>' +
      '<div class="article-actions">' +
      '<button class="pill" data-action="copyLink">复制链接</button>' +
      (reader
        ? ''
        : '<button class="pill" data-action="edit" data-id="' + p.id + '">编辑文章</button>') +
      '</div>' +
      '</div>' +
      '<div class="article-shell glass">' +
      '<div class="article-head">' +
      meta(p) +
      '<h1>' +
      esc(p.title) +
      '</h1>' +
      '</div>' +
      note(p.body, p.images) +
      '</div>' +
      '<nav class="article-pager' +
      (prev || next ? '' : ' article-pager-empty') +
      '" aria-label="文章导航">' +
      pagerLink(prev, 'prev', '← 上一篇') +
      pagerLink(next, 'next', '下一篇 →') +
      '</nav>' +
      '<div class="article-foot"><button class="pill" data-action="home">返回首页</button></div>'
  }
  scrollTo(0, 0)
}
function home() {
  // Clearing the hash this way works on http(s) pages; some file:// browsers reject
  // pushState, so fall back to a plain hash change and let the hashchange handler route.
  if (location.hash)
    try {
      history.pushState(null, '', location.pathname + location.search)
    } catch {
      location.hash = ''
    }
  route()
  choose('全部')
  scrollTo(0, 0)
}
function archive() {
  show(
    '文章归档',
    '<select id="scope" aria-label="归档栏目">' +
      ['全部', ...cats].map((c) => '<option>' + c + '</option>').join('') +
      '</select><div id="results"></div>',
  )
  const scope = $('scope')
  scope.value = filter
  scope.onchange = () =>
    ($('results').innerHTML = postList(
      visible().filter((p) => scope.value === '全部' || p.cat === scope.value),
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
    ))
  q.focus()
  q.oninput()
}
async function copyLink(button) {
  const link = location.href
  let copied = false
  if (navigator.clipboard?.writeText)
    try {
      await navigator.clipboard.writeText(link)
      copied = true
    } catch {
      /* Fall back to the selection-based copy below. */
    }
  if (!copied) {
    const area = document.createElement('textarea')
    area.value = link
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.opacity = '0'
    area.style.pointerEvents = 'none'
    document.body.append(area)
    area.select()
    try {
      copied = document.execCommand('copy')
    } catch {
      copied = false
    }
    area.remove()
  }
  if (!copied) return
  button.textContent = '已复制'
  clearTimeout(copyTimer)
  copyTimer = setTimeout(() => {
    if (button.isConnected) button.textContent = '复制链接'
  }, 1500)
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
        : '<div class="tools"><button class="pill" data-action="profile">编辑资料</button><button class="pill" data-action="importOld">导入旧博客</button><button class="pill" data-action="download">导出阅读版网页</button></div>'),
  )
}

export {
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
}
