import { data, reader, cats, visible } from './store.js'
import { $, show, postList, date } from './ui.js'
import { esc, note } from './format.js'
let filter = '全部'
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
  document.title = data.name + ' 的博客'
  $('name').textContent = data.name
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
      .map(
        (p) =>
          '<button class="post glass" data-action="readPost" data-id="' +
          p.id +
          '"><div>' +
          meta(p) +
          '<h3>' +
          esc(p.title) +
          '</h3><p class="summary">' +
          esc(p.body.split('\n')[0].replace(/^#+ /, '').slice(0, 100)) +
          '</p></div><span class="circle arrow"><svg viewBox="0 0 24 24"><path d="M6 18 18 6M6 6h12v12"/></svg></span></button>',
      )
      .join('') || '<p class="empty">这里还没有文章</p>'
}
function choose(c) {
  filter = c
  render()
}
function home() {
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
        (p.title + p.cat + p.body).toLowerCase().includes(q.value.trim().toLowerCase()),
      ),
    ))
  q.focus()
  q.oninput()
}
function readPost(id) {
  const p = data.posts.find((p) => p.id === id)
  show(
    p.title,
    meta(p) +
      note(p.body) +
      (reader
        ? ''
        : '<button class="pill" data-action="edit" data-id="' + id + '">编辑文章</button>'),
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
        : '<div class="tools"><button class="pill" data-action="profile">编辑资料</button><button class="pill" data-action="importOld">导入旧博客</button><button class="pill" data-action="download">导出阅读版网页</button></div>'),
  )
}

export { layout, filter, render, choose, home, archive, searchPosts, readPost, about }
