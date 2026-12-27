import { initial } from './defaults.js'
const key = 'yun-blog-1'
const reader = JSON.parse(document.getElementById('published').textContent)
let data = reader || initial
try {
  if (!reader) data = JSON.parse(localStorage.getItem(key)) || initial
} catch {
  /* Storage may be unavailable for local files. */
}
const cats = ['嵌入式开发', '项目实战', '学习笔记', 'AI 与工具', '生活随笔']
const legacy = { 技术: '项目实战', 生活: '生活随笔', 随笔: '生活随笔' }
for (const p of data.posts) if (Object.hasOwn(legacy, p.cat)) p.cat = legacy[p.cat]
const visible = () =>
  data.posts.filter((p) => !p.draft).sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id)

function persist(next) {
  localStorage.setItem(key, JSON.stringify(next))
  data = next
}

export { reader, key, data, cats, legacy, visible, persist }
