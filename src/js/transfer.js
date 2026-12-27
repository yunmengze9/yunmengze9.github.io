import { data, cats, visible, key, legacy } from './store.js'
import { save } from './editor.js'
function importOld() {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = '.json'
  input.onchange = async () => {
    if (!input.files.length) return
    try {
      const { name, bio, about, posts } = JSON.parse(await input.files[0].text())
      if (![name, bio, about].every((v) => typeof v === 'string') || !Array.isArray(posts))
        throw Error()
      const ids = new Set()
      const clean = posts.map(({ id, title, body, date, cat, draft }) => {
        if (
          !Number.isSafeInteger(id) ||
          ids.has(id) ||
          ![title, body, date, cat].every((v) => typeof v === 'string') ||
          !/^\d{4}-\d\d-\d\d$/.test(date)
        )
          throw Error()
        ids.add(id)
        if (Object.hasOwn(legacy, cat)) cat = legacy[cat]
        if (!cats.includes(cat)) throw Error()
        return { id, title, body, date, cat, draft: !!draft }
      })
      if (localStorage.getItem(key))
        return alert('当前浏览器已有博客数据，为避免覆盖，已取消导入。')
      if (confirm('导入 ' + clean.length + ' 篇文章（含草稿）及个人资料？'))
        save({ name, bio, about, posts: clean })
    } catch {
      alert('无法读取备份，请检查文件和浏览器存储权限。')
    }
  }
  input.click()
}

function download() {
  const page = document.documentElement.cloneNode(true)
  page.querySelector('dialog').replaceChildren()
  page.querySelector('dialog').removeAttribute('open')
  page.querySelector('#write').remove()
  page.querySelector('#published').textContent = JSON.stringify({
    ...data,
    posts: visible(),
  }).replaceAll('<', '\\u003c')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(
    new Blob(['<!doctype html>' + page.outerHTML], { type: 'text/html;charset=utf-8' }),
  )
  a.download = 'index.html'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
}
export { importOld, download }
