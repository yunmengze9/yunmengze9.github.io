import { data, cats, persist } from './store.js'
import { $, modal, show, postList } from './ui.js'
import { choose, filter } from './reader.js'
import { note } from './format.js'
const templates = [
  ['开发板与环境', '问题现象', '排查过程', '关键代码', '验证结果'],
  ['项目目标', '材料与工具', '实现过程', '遇到的问题', '成品与复盘'],
  ['要解决的问题', '核心概念', '推导与例题', '易错点', '自测'],
  ['使用场景', '输入与提示词', '操作步骤', '结果核对', '局限与改进'],
  ['当时的场景', '一个细节', '现在的想法'],
]
function save(next) {
  try {
    persist(next)
  } catch {
    alert('无法保存，请检查浏览器存储权限或剩余空间。')
    return
  }
  modal.close()
  choose('全部')
}
function profile() {
  show(
    '编辑资料',
    '<form id="profileForm"><label>昵称<input id="nick" required maxlength="12"></label><label>首页简介<textarea id="intro" rows="2" maxlength="100"></textarea></label><label>关于我<textarea id="detail" rows="5"></textarea></label><button class="pill primary">保存资料</button></form>',
  )
  $('nick').value = data.name
  $('intro').value = data.bio
  $('detail').value = data.about
  $('profileForm').onsubmit = (e) => {
    e.preventDefault()
    save({
      ...data,
      name: $('nick').value.trim() || data.name,
      bio: $('intro').value,
      about: $('detail').value,
    })
  }
}
function drafts() {
  show(
    '草稿箱',
    postList(
      data.posts.filter((p) => p.draft),
      'edit',
    ) + '<button class="pill" data-action="edit">新建文章</button>',
  )
}
function edit(id) {
  const p = data.posts.find((p) => p.id === id)
  const today = new Date()
  show(
    p ? '编辑文章' : '写文章',
    '<form id="editor"><input id="title" placeholder="文章标题" required maxlength="100"><div class="row"><select aria-label="分类" id="cat">' +
      cats.map((c) => '<option>' + c + '</option>').join('') +
      '</select><input aria-label="日期" type="date" required id="date"></div><textarea id="body" rows="9" placeholder="写下此刻的想法，第一行会作为摘要…" required></textarea><small>内容仅保存在当前浏览器。导出阅读版可分享已发布文章。</small><div class="tools"><button class="pill primary">' +
      (p && !p.draft ? '更新文章' : '发布文章') +
      '</button><button class="pill" value="draft">' +
      (p && !p.draft ? '转为草稿' : '存草稿') +
      '</button>' +
      (p ? '<button class="danger" type="button" id="remove">删除</button>' : '') +
      '</div></form><div class="tools"><button class="pill" data-action="drafts">草稿箱（' +
      data.posts.filter((p) => p.draft).length +
      '）</button><button class="pill" data-action="download">导出阅读版网页</button></div>',
  )
  $('title').value = p?.title || ''
  $('body').value = p?.body || ''
  $('cat').value = p?.cat || (filter === '全部' ? cats[0] : filter)
  const area = $('body')
  area.insertAdjacentHTML(
    'beforebegin',
    '<div class="tools"><button type="button" class="pill" id="outline">插入栏目模板</button><button type="button" class="pill" id="snippet">代码块</button><button type="button" class="pill" id="toggle">预览</button></div><div id="preview" hidden></div>',
  )
  function insert(text) {
    area.setRangeText(text, area.selectionStart, area.selectionEnd, 'end')
    area.focus()
  }
  $('outline').onclick = () => {
    const sections = templates[cats.indexOf($('cat').value)]
    area.value +=
      (area.value ? '\n\n' : '一句话概括这篇文章。\n\n') +
      sections.map((s) => '## ' + s + '\n').join('\n\n')
    area.focus()
  }
  $('snippet').onclick = () => {
    const code = area.value.slice(area.selectionStart, area.selectionEnd)
    insert('\n~~~\n' + code + '\n~~~\n')
    if (!code) area.selectionEnd = area.selectionStart = area.selectionEnd - 5
  }
  $('toggle').onclick = () => {
    area.hidden = !area.hidden
    $('preview').hidden = !area.hidden
    $('preview').innerHTML = note(area.value || '尚未输入正文')
    $('toggle').textContent = area.hidden ? '继续编辑' : '预览'
    $('outline').disabled = $('snippet').disabled = area.hidden
  }
  area.oninvalid = () => {
    if (area.hidden) $('toggle').click()
  }
  $('date').value =
    p?.date || new Date(today - today.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
  const rest = data.posts.filter((a) => a.id !== id)
  if (p)
    $('remove').onclick = () => {
      if (confirm('确定删除这篇文章？')) save({ ...data, posts: rest })
    }
  $('editor').onsubmit = (e) => {
    e.preventDefault()
    const post = {
      id: id ?? Date.now(),
      title: $('title').value.trim(),
      body: $('body').value.trim(),
      date: $('date').value,
      cat: $('cat').value,
      draft: e.submitter?.value === 'draft',
    }
    if (!post.title || !post.body) return alert('请填写标题和正文')
    save({ ...data, posts: [post, ...rest] })
  }
}

export { edit, profile, drafts, save }
