import { initial } from './defaults.js'
const key = 'yun-blog-1'
const reader = JSON.parse(document.getElementById('published').textContent)
let data = reader || initial
try {
  if (!reader) data = JSON.parse(localStorage.getItem(key)) || initial
} catch {
  /* Storage may be unavailable for local files. */
}
const templates = {
  学习笔记: ['要解决的问题', '核心概念', '推导与例题', '易错点', '自测'],
  项目开发: ['项目目标', '材料与工具', '实现过程', '遇到的问题', '成品与复盘'],
  日常生活: ['当时的场景', '一个细节', '现在的想法'],
  兴趣分享: ['这次想分享什么', '最吸引我的地方', '推荐理由'],
}
const cats = Object.keys(templates)
const legacy = {
  嵌入式开发: '项目开发',
  项目实战: '项目开发',
  技术: '项目开发',
  'AI 与工具': '学习笔记',
  生活随笔: '日常生活',
  生活: '日常生活',
  随笔: '日常生活',
}
for (const p of data.posts) if (Object.hasOwn(legacy, p.cat)) p.cat = legacy[p.cat]
const visible = () =>
  data.posts.filter((p) => !p.draft).sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id)

// Browsers give each site roughly 5 MB of localStorage; the whole blog is one entry.
const quota = 5 * 1024 * 1024
const usage = (next) => key.length + JSON.stringify(next).length

function persist(next) {
  localStorage.setItem(key, JSON.stringify(next))
  data = next
}

export { reader, key, data, cats, templates, legacy, visible, persist, quota, usage }
