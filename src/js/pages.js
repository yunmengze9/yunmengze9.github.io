import { esc, note, stripImages, summary, firstImage } from './format.js'
const templates = {
  学习笔记: ['要解决的问题', '核心概念', '推导与例题', '易错点', '自测'],
  项目开发: ['项目目标', '材料与工具', '实现过程', '遇到的问题', '成品与复盘'],
  日常生活: ['当时的场景', '一个细节', '现在的想法'],
  兴趣分享: ['这次想分享什么', '最吸引我的地方', '推荐理由'],
}
const cats = Object.keys(templates)

function slugOf(p) {
  return p.slug || String(p.id)
}
function validSlug(value) {
  return (
    typeof value === 'string' &&
    value.length <= 80 &&
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) &&
    !/^(con|prn|aux|nul|com\d|lpt\d)$/.test(value)
  )
}
function postHref(post, online) {
  if (online) return 'posts/' + slugOf(post) + '/'
  return '#post-' + post.id
}
const date = (p) => esc(p.date.replaceAll('-', '.'))
/** 按去空白后的有效字符数（约 400 字/分钟）估算文章阅读时长，最少显示 1 分钟 */
function readingMinutes(body) {
  const text = stripImages(body).replace(/^#+ /gm, '').replace(/\s+/g, '')
  return Math.max(1, Math.ceil([...text].length / 400))
}
const meta = (p, withReading = false) =>
  '<div class="meta"><span class="tag" data-category="' +
  cats.indexOf(p.cat) +
  '">' +
  esc(p.cat) +
  '</span>' +
  date(p) +
  (withReading
    ? '<span class="read-time">· 约 ' + readingMinutes(p.body) + ' 分钟阅读</span>'
    : '') +
  '</div>'

function cards(posts, filter, online) {
  return (
    posts
      .filter((p) => filter === '全部' || p.cat === filter)
      .map((p) => {
        const thumb = firstImage(p.body, p.images)
        return (
          '<a class="post glass' +
          (thumb ? ' has-thumb' : '') +
          '" href="' +
          postHref(p, online) +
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
  )
}
/** 生成文章底部的「上一篇 / 下一篇」导航卡片；无对应文章时输出占位节点维持双列对齐 */
function pagerLink(post, direction, label, online) {
  return post
    ? '<a class="pager-card glass ' +
        direction +
        '" href="' +
        postHref(post, online) +
        '"><small>' +
        label +
        '</small><span>' +
        esc(post.title) +
        '</span></a>'
    : '<span class="pager-card pager-empty" aria-hidden="true"></span>'
}
function articleHtml(posts, index, reader, online) {
  const p = posts[index]
  const back = (label) =>
    online
      ? '<a class="pill" href="./" data-action="home">' + label + '</a>'
      : '<button class="pill" data-action="home">' + label + '</button>'
  const prev = posts[index - 1]
  const next = posts[index + 1]
  return (
    '<div class="article-bar">' +
    back('← 返回首页') +
    '<div class="article-actions">' +
    '<button class="pill" data-action="copyLink">复制链接</button>' +
    (reader
      ? ''
      : '<button class="pill" data-action="edit" data-id="' + p.id + '">编辑文章</button>') +
    '</div>' +
    '</div>' +
    '<div class="article-shell glass">' +
    '<div class="article-head">' +
    meta(p, true) +
    '<h1>' +
    esc(p.title) +
    '</h1>' +
    '</div>' +
    note(p.body, p.images) +
    '</div>' +
    '<nav class="article-pager' +
    (prev || next ? '' : ' article-pager-empty') +
    '" aria-label="文章导航">' +
    pagerLink(prev, 'prev', '← 上一篇', online) +
    pagerLink(next, 'next', '下一篇 →', online) +
    '</nav>' +
    '<div class="article-foot">' +
    back('返回首页') +
    '</div>'
  )
}
export { cats, templates, date, cards, articleHtml, slugOf, validSlug, postHref }
