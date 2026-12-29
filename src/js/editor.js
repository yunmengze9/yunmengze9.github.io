import { validSlug, slugOf } from './pages.js'
/**
 * 离线写作与资料编辑模块（editor.js）
 * 仅在本地离线写作版生效，负责文章新建/修改/删除、草稿与发布状态转换、草稿箱列表、
 * 栏目提纲模板插入、代码块包装、多图批量压缩插入、实时 Markdown 预览及存储容量计量。
 */
import { data, cats, templates, persist, usage, getStorageInfo } from './store.js'
import { $, modal, show, postList } from './ui.js'
import { choose, filter, currentPostId, route, home } from './reader.js'
import { note } from './format.js'
import { prepareImage, ACCEPTED } from './image.js'
/** 保存最新全站数据并同步当前路由视图（若当前打开的文章被删或转为草稿，自动安全退回首页） */
function save(next) {
  const writing = persist(next).catch(() => {
    alert('无法保存，请检查浏览器存储权限或剩余空间。')
  })
  modal.close()
  if ($('workspace')) leaveEditor(true)
  const id = currentPostId()
  if (id !== null) {
    const post = next.posts.find((p) => p.id === id)
    if (!post || post.draft) {
      // 当前正在阅读的文章已被转为草稿或删除，退出已失效的文章路由回到首页
      home()
      return writing
    }
    // 当前文章仍处于公开状态，刷新首页列表与当前文章阅读视图
    choose('全部')
    route()
    return writing
  }
  choose('全部')
  route()
  return writing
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
let cleanup
export function leaveEditor(saved = false) {
  if (!$('workspace')) return
  const back = history.state?.writingFrom || ''
  history.replaceState(null, '', location.href.split('#')[0] + back)
  cleanup(saved === true)
  if (saved !== true) route()
}
function edit(id) {
  modal.close()
  const hash = '#write' + (id == null ? '' : '-' + id)
  if (location.hash === hash) return
  const writingFrom = $('workspace') ? history.state?.writingFrom : location.hash
  if ($('workspace')) history.replaceState({ writingFrom }, '', hash)
  else history.pushState({ writingFrom }, '', hash)
  writingRoute()
}
export function writingRoute() {
  modal.close()
  cleanup?.()
  const match = location.hash.match(/^#write(?:-(-?\d+))?$/)
  if (!match) return false
  const id = match[1] == null ? undefined : Number(match[1])
  const p = data.posts.find((p) => p.id === id)
  if (id !== undefined && !p) {
    history.replaceState(null, '', location.href.split('#')[0])
    return false
  }
  openEditor(p)
  return true
}
function openEditor(p) {
  const id = p?.id
  const today = new Date()
  const page = document.createElement('main')
  page.id = 'workspace'
  const published = p && !p.draft
  document.title = (p ? '编辑文章' : '写文章') + ' · ' + data.name
  page.innerHTML = `<form id="editor">
    <div class="tools writer-top">
      <button type="button" data-action="leaveEditor">← 返回</button>
      <button type="button" data-action="drafts">草稿箱（${data.posts.filter((p) => p.draft).length}）</button>
      <button class="pill" value="draft">${published ? '转为草稿' : '存草稿'}</button>
      <button class="pill primary">${published ? '更新文章' : '发布文章'}</button>
    </div>
    <div class="writer-meta">
      <input id="title" aria-label="文章标题" placeholder="文章标题" required maxlength="100">
      <select aria-label="分类" id="cat">${cats.map((c) => '<option>' + c + '</option>').join('')}</select>
      <input aria-label="日期" type="date" required id="date">
    </div>
    <div class="tools">
      <button type="button" id="permalink">永久链接</button>
        <button type="button" id="outline">插入栏目模板</button>
      <button type="button" id="bold" title="Ctrl / ⌘ + B">加粗</button>
      <button type="button" id="snippet">代码块</button>
      <button type="button" id="image">插入图片</button>
      <button type="button" id="toggle" class="pill">预览</button>
    </div>
    <div class="writer-panes">
      <textarea id="body" aria-label="文章正文" placeholder="写下此刻的想法，第一行会作为摘要…&#10;可直接粘贴截图，选中文字按 Ctrl / ⌘ + B 加粗。" required></textarea>
      <div id="preview" aria-label="文章预览"></div>
    </div>
    <div class="tools writer-status">
      <span id="count"></span><span id="status" role="status"></span>
      <button type="button" id="recover" hidden>恢复上次编辑</button>
      <span id="quota"></span>
      <button type="button" data-action="download">导出阅读版网页</button>
      ${p ? '<button class="danger" type="button" id="remove">删除</button>' : ''}
    </div>
  </form>`
  document.body.append(page)
  let slug = p?.slug || ''
  $('permalink').onclick = () => {
    const value = prompt('文章网址 /posts/…/，留空使用文章 ID。修改后原路径将失效。', slug)
    if (value === null) return
    const next = value.trim()
    if (next && !validSlug(next))
      return alert('请使用小写英文、数字和单个连字符，最多 80 个字符，避开系统保留名。')
    if (rest.some((post) => slugOf(post) === (next || String(id))))
      return alert('这个永久链接已被使用')
    slug = next
    changed()
  }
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
  function insert(text) {
    area.setRangeText(text, area.selectionStart, area.selectionEnd, 'end')
    area.focus()
    changed()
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
      ...(slug ? { slug } : {}),
      title: $('title').value.trim(),
      body,
      date: $('date').value,
      cat: $('cat').value,
      draft,
      ...(Object.keys(used).length ? { images: used } : {}),
    }
  }
  const mb = (n) => (n / 1048576).toFixed(1)
  const capLabel = (bytes) =>
    bytes >= 1073741824 ? (bytes / 1073741824).toFixed(1) + ' GB' : mb(bytes) + ' MB'
  function meter() {
    const size = usage({ ...data, posts: [build(true), ...rest] })
    const info = getStorageInfo()
    let text
    if (info.folderState === 'connected') {
      text = '目录「' + info.folderName + '」已同步 · 已用 ' + mb(size) + ' MB'
    } else if (info.mode === 'idb') {
      text =
        'IndexedDB 已用 ' +
        mb(size) +
        ' MB（可用约 ' +
        capLabel(info.quota) +
        '）' +
        (info.folderState === 'pending' ? ' · 待恢复目录' : '')
    } else {
      text = '本地存储约已用 ' + mb(size) + ' / ' + mb(info.quota) + ' MB。'
    }
    $('quota').textContent = text
    $('quota').classList.toggle('warn', size > info.warnBytes)
    return size
  }
  $('outline').onclick = () => {
    const sections = templates[$('cat').value]
    area.value +=
      (area.value ? '\n\n' : '一句话概括这篇文章。\n\n') +
      sections.map((s) => '## ' + s + '\n').join('\n\n')
    area.focus()
    changed()
  }
  $('bold').onclick = () => {
    const start = area.selectionStart
    const text = area.value.slice(start, area.selectionEnd) || '加粗文字'
    insert('**' + text + '**')
    area.setSelectionRange(start + 2, start + 2 + text.length)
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
    picker.onchange = () => addImages([...picker.files])
    picker.click()
  }
  area.onpaste = (e) => {
    const files = [...e.clipboardData.files].filter((file) => file.type.startsWith('image/'))
    if (!files.length) return
    e.preventDefault()
    addImages(files)
  }
  async function addImages(files) {
    if (!files.length || busy || !area.isConnected) return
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
          changed()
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
    const size = meter()
    const info = getStorageInfo()
    if (info.mode === 'localStorage' && size > info.quota) {
      alert('插图后预计超出浏览器本地存储上限（约 5 MB），保存可能失败。请删减图片后再保存。')
    } else if (size > info.warnBytes) {
      alert(
        '博客总媒体体积已超过 800 MB，接近 GitHub Pages 1 GB 建议上限，建议适度精简插图或升级外置图床。',
      )
    }
  }
  const wide = matchMedia('(min-width: 960px)')
  const preview = $('preview')
  function refresh() {
    preview.innerHTML = note(area.value, images)
    let chars = [...preview.textContent.replace(/\s+/g, '')].length
    for (const head of preview.querySelectorAll('.code-head')) {
      chars -= [...head.textContent.replace(/\s+/g, '')].length
    }
    $('count').textContent = Math.max(0, chars) + ' 字'
    if (!area.value) preview.textContent = '正文预览'
  }
  function layout(toggle = false) {
    area.hidden = !wide.matches && toggle
    preview.hidden = wide.matches ? toggle : !toggle
    $('toggle').textContent = wide.matches
      ? toggle
        ? '双栏预览'
        : '专注写作'
      : toggle
        ? '继续编辑'
        : '预览'
    $('bold').disabled = $('outline').disabled = $('snippet').disabled = area.hidden
    $('image').disabled = area.hidden || busy
    refresh()
  }
  $('toggle').onclick = () => {
    layout(wide.matches ? !preview.hidden : !area.hidden)
    if (!area.hidden) area.focus()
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
    if (busy) return alert('请等待插图处理完成。')
    const post = build(e.submitter?.value === 'draft')
    if (rest.some((other) => slugOf(other) === slugOf(post))) return alert('这个永久链接已被使用')
    if (!post.title || !post.body) return alert('请填写标题和正文')
    save({ ...data, posts: [post, ...rest] })
  }
  // 临时副本独立于公开文章和草稿箱，关闭标签页前需要正式存稿。
  const key = 'yun-writing-' + (id ?? 'new')
  const status = $('status')
  const recover = $('recover')
  let pending,
    renderTimer,
    dirty = false
  function flush() {
    clearTimeout(pending)
    if (!dirty) return
    try {
      const snapshot = {
        ...build(true),
        title: $('title').value,
        body: area.value,
        cursor: area.selectionStart,
      }
      sessionStorage.setItem(key, JSON.stringify(snapshot))
      dirty = false
      status.textContent = '已暂存至当前标签页'
      recover.hidden = true
    } catch {
      status.textContent = '暂存失败，请手动存稿'
    }
  }
  function changed() {
    dirty = true
    status.textContent = '暂存中…'
    clearTimeout(renderTimer)
    clearTimeout(pending)
    renderTimer = setTimeout(refresh, 120)
    pending = setTimeout(flush, 600)
  }
  try {
    const last = JSON.parse(sessionStorage.getItem(key))
    if (last) {
      recover.hidden = false
      recover.title = last.title || last.body.slice(0, 30)
      recover.onclick = () => {
        if (dirty || busy) return
        Object.assign(images, last.images)
        slug = last.slug || ''
        for (const field of ['title', 'body', 'cat', 'date']) $(field).value = last[field]
        recover.hidden = true
        layout()
        meter()
        area.focus()
        area.setSelectionRange(last.cursor, last.cursor)
        status.textContent = '已恢复临时副本'
      }
    }
  } catch {
    status.textContent = '暂存不可用，请手动存稿'
  }
  $('editor').oninput = changed
  page.onkeydown = (e) => {
    if (e.isComposing) return
    if (e.key === 'Escape') leaveEditor()
    if (e.key === 'Enter' && e.target === $('title')) {
      e.preventDefault()
      area.focus()
    }
    if (!(e.ctrlKey || e.metaKey)) return
    if (e.key.toLowerCase() === 'b' && e.target === area) {
      e.preventDefault()
      $('bold').click()
    }
    if (e.key.toLowerCase() === 's') {
      e.preventDefault()
      flush()
    }
  }
  const resize = () => layout()
  wide.addEventListener('change', resize)
  window.addEventListener('pagehide', flush)
  cleanup = (saved) => {
    clearTimeout(renderTimer)
    clearTimeout(pending)
    if (saved) {
      try {
        sessionStorage.removeItem(key)
      } catch {
        /* 浏览器禁用存储 */
      }
    } else flush()
    wide.removeEventListener('change', resize)
    window.removeEventListener('pagehide', flush)
    page.remove()
    cleanup = undefined
  }
  layout()
  meter()
  ;(p ? area : $('title')).focus()
}

export { edit, profile, drafts, save }
