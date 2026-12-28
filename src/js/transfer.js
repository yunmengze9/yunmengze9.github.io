import { data, cats, visible, key, legacy } from './store.js'
import { save } from './editor.js'
import { isImageData } from './format.js'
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
      const clean = posts.map(({ id, title, body, date, cat, draft, images }) => {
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
        const kept = {}
        if (images !== undefined) {
          if (!images || typeof images !== 'object' || Array.isArray(images)) throw Error()
          for (const [name, value] of Object.entries(images)) {
            if (!/^[A-Za-z0-9][\w-]*$/.test(name) || !isImageData(value)) throw Error()
            kept[name] = value
          }
        }
        return {
          id,
          title,
          body,
          date,
          cat,
          draft: !!draft,
          ...(Object.keys(kept).length ? { images: kept } : {}),
        }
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
  page.querySelector('body')?.classList.remove('is-article')
  page.querySelector('dialog').replaceChildren()
  page.querySelector('dialog').removeAttribute('open')
  page.querySelector('#write')?.remove()
  for (const marker of page.querySelectorAll('.current-dialog')) {
    marker.classList.remove('current-dialog')
  }
  // The downloaded page always opens on the home view, even when exporting from an article.
  const articleToc = page.querySelector('#articleToc')
  articleToc?.replaceChildren()
  articleToc?.setAttribute('hidden', '')
  const readProgress = page.querySelector('#readProgress')
  readProgress?.replaceChildren()
  readProgress?.setAttribute('hidden', '')
  const postView = page.querySelector('#postView')
  postView?.replaceChildren()
  postView?.setAttribute('hidden', '')
  for (const view of page.querySelectorAll('.hero, .panel')) view.removeAttribute('hidden')
  page.querySelector('nav [data-action="home"]')?.classList.add('active')
  page.querySelector('title').textContent = data.name + "'s Blog"
  const musicPanel = page.querySelector('#musicPanel')
  musicPanel?.replaceChildren()
  musicPanel?.setAttribute('hidden', '')
  musicPanel?.classList.remove('is-playing', 'is-compact', 'is-expanded', 'is-open', 'is-list-open')
  musicPanel?.removeAttribute('style')
  const musicToggle = page.querySelector('#musicToggle')
  musicToggle?.classList.remove('is-playing')
  musicToggle?.setAttribute('aria-expanded', 'false')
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
