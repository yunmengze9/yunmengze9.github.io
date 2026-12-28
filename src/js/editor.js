/**
 * 离线写作与资料编辑模块（editor.js）
 * 仅在本地离线写作版生效，负责文章新建/修改/删除、草稿与发布状态转换、草稿箱列表、
 * 栏目提纲模板插入、代码块包装、多图批量压缩插入、实时 Markdown 预览及存储容量计量。
 */
import { data, cats, templates, persist, quota, usage } from './store.js'
import { $, modal, show, postList } from './ui.js'
import { choose, filter, currentPostId, route, home } from './reader.js'
import { note } from './format.js'
import { prepareImage, ACCEPTED } from './image.js'
/** 保存最新全站数据并同步当前路由视图（若当前打开的文章被删或转为草稿，自动安全退回首页） */
function save(next) {
  try {
    persist(next)
  } catch {
    alert('无法保存，请检查浏览器存储权限或剩余空间（插图较多时可能超出本地存储上限）。')
    return
  }
  modal.close()
  const id = currentPostId()
  if (id !== null) {
    const post = next.posts.find((p) => p.id === id)
    if (!post || post.draft) {
      // 当前正在阅读的文章已被转为草稿或删除，退出已失效的文章路由回到首页
      home()
      return
    }
    // 当前文章仍处于公开状态，刷新首页列表与当前文章阅读视图
    choose('全部')
    route()
    return
  }
  choose('全部')
}
/** 打开「编辑资料」弹窗，支持修改站点昵称、首页简介与「关于我」详情 */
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
/** 打开「草稿箱」弹窗，列出所有未公开草稿以便继续编辑 */
function drafts() {
  show(
    '草稿箱',
    postList(
      data.posts.filter((p) => p.draft),
      'edit',
    ) + '<button class="pill" data-action="edit">新建文章</button>',
  )
}
/** 打开文章写作/编辑弹窗（传入文章 id 为编辑已有文章，不传为新建文章） */
function edit(id) {
  const p = data.posts.find((p) => p.id === id)
  const today = new Date()
  show(
    p ? '编辑文章' : '写文章',
    '<form id="editor"><input id="title" placeholder="文章标题" required maxlength="100"><div class="row"><select aria-label="分类" id="cat">' +
      cats.map((c) => '<option>' + c + '</option>').join('') +
      '</select><input aria-label="日期" type="date" required id="date"></div><textarea id="body" rows="9" placeholder="写下此刻的想法，第一行会作为摘要…" required></textarea><small>内容仅保存在当前浏览器，插图会压缩后嵌入文章。导出阅读版可分享已发布文章。<span id="quota"></span></small><div class="tools"><button class="pill primary">' +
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
  // 汇总全站所有文章的图片字典，使从另一篇文章复制过来的 `![](img:...)` 标记也能正常解析保留
  const images = Object.create(null)
  for (const post of data.posts) Object.assign(images, post.images)
  Object.assign(images, p?.images)
  const rest = data.posts.filter((a) => a.id !== id)
  let busy = false
  area.insertAdjacentHTML(
    'beforebegin',
    '<div class="tools"><button type="button" class="pill" id="outline">插入栏目模板</button><button type="button" class="pill" id="snippet">代码块</button><button type="button" class="pill" id="image" title="插入后可在方括号里写图片说明">插入图片</button><button type="button" class="pill" id="toggle">预览</button></div><div id="preview" hidden></div>',
  )
  function insert(text) {
    area.setRangeText(text, area.selectionStart, area.selectionEnd, 'end')
    area.focus()
  }
  // 将文本作为独立段落插入光标处（自动补齐前后空行），并返回新文本起始下标
  function insertBlock(text) {
    const start = area.selectionStart,
      end = area.selectionEnd,
      before = area.value.slice(0, start),
      after = area.value.slice(end)
    const lead = before && !before.endsWith('\n\n') ? (before.endsWith('\n') ? '\n' : '\n\n') : ''
    const tail = after && !after.startsWith('\n\n') ? (after.startsWith('\n') ? '\n' : '\n\n') : ''
    area.setRangeText(lead + text + tail, start, end, 'end')
    return start + lead.length
  }
  // 仅收集当前正文中实际引用到的 `img:<id>` 图片，自动丢弃已被删掉的冗余图片数据
  function collect(body) {
    const used = Object.create(null)
    for (const [, imageId] of body.matchAll(/!\[[^\]]*\]\(img:([\w-]+)\)/g))
      if (Object.hasOwn(images, imageId)) used[imageId] = images[imageId]
    return used
  }
  function build(draft) {
    const body = area.value.trim()
    const used = collect(body)
    return {
      id: id ?? Date.now(),
      title: $('title').value.trim(),
      body,
      date: $('date').value,
      cat: $('cat').value,
      draft,
      ...(Object.keys(used).length ? { images: used } : {}),
    }
  }
  const mb = (n) => (n / 1048576).toFixed(1)
  function meter() {
    const size = usage({ ...data, posts: [build(true), ...rest] })
    $('quota').textContent = '本地存储约已用 ' + mb(size) + ' / ' + mb(quota) + ' MB。'
    $('quota').classList.toggle('warn', size > quota * 0.8)
    return size
  }
  $('outline').onclick = () => {
    const sections = templates[$('cat').value]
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
  $('image').onclick = () => {
    const picker = document.createElement('input')
    picker.type = 'file'
    picker.accept = ACCEPTED.join(',')
    picker.multiple = true
    picker.onchange = async () => {
      const files = [...picker.files]
      if (!files.length) return
      const button = $('image')
      busy = button.disabled = true
      button.textContent = '正在处理图片…'
      let last = null
      try {
        for (const file of files) {
          try {
            const { dataUrl } = await prepareImage(file)
            if (!area.isConnected) return
            let imageId
            do imageId = 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
            while (Object.hasOwn(images, imageId))
            images[imageId] = dataUrl
            const marker = '![](img:' + imageId + ')'
            last = { at: insertBlock(marker), marker }
          } catch (error) {
            alert(file.name + '：' + (error?.message || '无法读取图片。'))
          }
        }
      } finally {
        busy = false
        if (button.isConnected) {
          button.disabled = area.hidden
          button.textContent = '插入图片'
        }
      }
      if (!last) return
      // 插图完成后把光标精准停在最后一张图的 `![` 与 `]` 之间，方便直接输入图注说明
      if (!area.hidden && area.value.startsWith(last.marker, last.at)) {
        area.setSelectionRange(last.at + 2, last.at + 2)
        area.focus()
      }
      if (meter() > quota)
        alert('插图后预计超出浏览器本地存储上限（约 5 MB），保存可能失败。请删减图片后再保存。')
    }
    picker.click()
  }
  $('toggle').onclick = () => {
    area.hidden = !area.hidden
    $('preview').hidden = !area.hidden
    $('preview').innerHTML = note(area.value || '尚未输入正文', images)
    $('toggle').textContent = area.hidden ? '继续编辑' : '预览'
    $('outline').disabled = $('snippet').disabled = area.hidden
    $('image').disabled = area.hidden || busy
  }
  area.oninvalid = () => {
    if (area.hidden) $('toggle').click()
  }
  $('date').value =
    p?.date || new Date(today - today.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
  if (p)
    $('remove').onclick = () => {
      if (confirm('确定删除这篇文章？')) save({ ...data, posts: rest })
    }
  $('editor').onsubmit = (e) => {
    e.preventDefault()
    const post = build(e.submitter?.value === 'draft')
    if (!post.title || !post.body) return alert('请填写标题和正文')
    save({ ...data, posts: [post, ...rest] })
  }
  if (p?.images) meter()
}

export { edit, profile, drafts, save }
