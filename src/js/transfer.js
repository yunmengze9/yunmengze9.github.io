import { validSlug } from './pages.js'
/**
 * 数据导入与只读阅读版导出模块（transfer.js）
 * - importOld()：从 JSON 备份文件校验并恢复文章、草稿、插图与个人资料（含防误覆盖保护）
 * - download()：克隆当前 DOM，彻底剥离写作入口、草稿、运行态类名与临时音频，生成纯净的阅读版 index.html
 */
import { data, cats, visible, legacy, resolveImageDataUrl, hasSavedData } from './store.js'
import { save } from './editor.js'
import { isImageData } from './format.js'
/** 选择并校验旧博客 `.json` 备份文件，安全迁移分类与图片后写入本地存储 */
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
      const clean = posts.map(({ id, slug, title, body, date, cat, draft, images }) => {
        if (
          !Number.isSafeInteger(id) ||
          ids.has(id) ||
          (slug !== undefined && !validSlug(slug)) ||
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
          ...(slug ? { slug } : {}),
          title,
          body,
          date,
          cat,
          draft: !!draft,
          ...(Object.keys(kept).length ? { images: kept } : {}),
        }
      })
      if (hasSavedData()) return alert('当前浏览器已有博客数据，为避免覆盖，已取消导入。')
      if (confirm('导入 ' + clean.length + ' 篇文章（含草稿）及个人资料？'))
        await save({ name, bio, about, posts: clean })
    } catch {
      alert('无法读取备份，请检查文件和浏览器存储权限。')
    }
  }
  input.click()
}

/** 导出可公开部署的只读阅读版 `index.html`（自动剔除草稿、编辑器与一切浏览器运行态痕迹，并将 Blob 图片还原为内嵌 Base64） */
async function download() {
  const page = document.documentElement.cloneNode(true)
  page.querySelector('#workspace')?.remove()
  page.querySelector('body')?.classList.remove('is-article')
  page.querySelector('dialog').replaceChildren()
  page.querySelector('dialog').removeAttribute('open')
  page.querySelector('#write')?.remove()
  for (const marker of page.querySelectorAll('.current-dialog')) {
    marker.classList.remove('current-dialog')
  }
  // 无论是在首页还是某篇文章阅读页点击导出，生成的阅读版初始状态始终回到干净的首页视图
  const articleToc = page.querySelector('#articleToc')
  articleToc?.replaceChildren()
  articleToc?.setAttribute('hidden', '')
  const readProgress = page.querySelector('#readProgress')
  readProgress?.replaceChildren()
  readProgress?.setAttribute('hidden', '')
  const postView = page.querySelector('#postView')
  postView?.replaceChildren()
  postView?.setAttribute('hidden', '')
  // 清空运行期动态渲染的首页文章卡片，避免本地 IndexedDB 生成的临时图片地址残留在导出 HTML 中
  page.querySelector('#posts')?.replaceChildren()
  for (const view of page.querySelectorAll('.hero, .panel')) view.removeAttribute('hidden')
  page.querySelector('nav [data-action="home"]')?.classList.add('active')
  page.querySelector('title').textContent = data.name + "'s Blog"
  // 清空音乐播放器运行期 DOM 与状态类，确保本地试听产生的 blob: 地址绝不泄漏到导出文件中
  const musicPanel = page.querySelector('#musicPanel')
  musicPanel?.replaceChildren()
  musicPanel?.setAttribute('hidden', '')
  musicPanel?.classList.remove('is-playing', 'is-compact', 'is-expanded', 'is-open', 'is-list-open')
  musicPanel?.removeAttribute('style')
  const musicToggle = page.querySelector('#musicToggle')
  musicToggle?.classList.remove('is-playing')
  musicToggle?.setAttribute('aria-expanded', 'false')

  // 将所有公开文章中的 IndexedDB/目录 Blob 图片转为自包含的 Base64 Data URL，绝不泄漏临时地址
  const exportedPosts = await Promise.all(
    visible().map(async (post) => {
      if (!post.images || !Object.keys(post.images).length) return post
      const resolved = {}
      for (const [name, value] of Object.entries(post.images)) {
        const dataUrl = await resolveImageDataUrl(value)
        if (isImageData(dataUrl) || (typeof dataUrl === 'string' && dataUrl.startsWith('images/')))
          resolved[name] = dataUrl
      }
      return Object.keys(resolved).length
        ? { ...post, images: resolved }
        : { ...post, images: undefined }
    }),
  )

  page.querySelector('#published').textContent = JSON.stringify({
    ...data,
    posts: exportedPosts,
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
