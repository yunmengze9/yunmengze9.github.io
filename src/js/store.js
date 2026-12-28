/**
 * 数据与本地存储层（store.js）
 * 负责区分「线上只读阅读版」与「本地离线写作版」、读写 localStorage、
 * 维护 4 大栏目及对应写作提纲模板、迁移历史旧分类，并计算浏览器存储占用。
 */
import { initial } from './defaults.js'
// 整个博客（资料 + 已发布文章 + 草稿 + 内嵌图片）统一存放在同一个 localStorage 键下
const key = 'yun-blog-1'
// 若页面内嵌的 #published 脚本中存在 JSON 数据，说明当前为「只读阅读版」；否则为 null（本地写作版）
const reader = JSON.parse(document.getElementById('published').textContent)
let data = reader || initial
try {
  if (!reader) data = JSON.parse(localStorage.getItem(key)) || initial
} catch {
  /* 在部分严格限制 file:// 协议存储权限的浏览器中，降级使用内存中的默认初始数据 */
}
// 4 大核心栏目及其在编辑器「插入栏目模板」功能中生成的二级标题大纲
const templates = {
  学习笔记: ['要解决的问题', '核心概念', '推导与例题', '易错点', '自测'],
  项目开发: ['项目目标', '材料与工具', '实现过程', '遇到的问题', '成品与复盘'],
  日常生活: ['当时的场景', '一个细节', '现在的想法'],
  兴趣分享: ['这次想分享什么', '最吸引我的地方', '推荐理由'],
}
const cats = Object.keys(templates)
// 历史版本旧分类名称到现行 4 大栏目的自动映射表，确保旧备份与旧缓存无缝兼容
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
/** 返回所有对外公开（非草稿）的文章，按日期倒序排列；同日文章按 ID 倒序 */
const visible = () =>
  data.posts.filter((p) => !p.draft).sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id)

// 浏览器通常为单个源分配约 5 MB 的 localStorage 空间；用于编辑器底部容量预警计算
const quota = 5 * 1024 * 1024
/** 估算候选数据对象序列化写入 localStorage 后的字节占用 */
const usage = (next) => key.length + JSON.stringify(next).length

/** 将最新博客数据持久化写入 localStorage 并更新内存引用 */
function persist(next) {
  localStorage.setItem(key, JSON.stringify(next))
  data = next
}

export { reader, key, data, cats, templates, legacy, visible, persist, quota, usage }
