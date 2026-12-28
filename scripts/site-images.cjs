/**
 * 公开阅读版插图外置与同步模块（scripts/site-images.cjs）
 * 本地写作器将插图以 Base64 Data URL 嵌入文章数据；发布到公网前，本模块将其拆分为
 * `site/images/<sha256前16位>.<ext>` 独立文件，使访客只需按需加载当前阅读文章的插图，并自动清理孤立旧图。
 */
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

const folder = 'images'
const heroFile = 'hero.webp'
const dataImage = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/]+=*)$/
const fileImage = /^images\/[0-9a-f]{16}\.(?:png|jpg|webp|gif)$/
const publishedTag = /(<script type="application\/json" id="published">)([\s\S]*?)(<\/script>)/
const heroTag =
  /(<img\b[^>]*\bclass="art"[^>]*\bsrc=")(data:image\/webp;base64,([A-Za-z0-9+/]+=*))(")/

/** 收集快照中所有已外置为 `images/...` 相对路径的图片文件名集合 */
function imageFiles(snapshot) {
  const files = new Set()
  for (const post of snapshot.posts)
    for (const value of Object.values(post.images || {}))
      if (typeof value === 'string' && fileImage.test(value)) files.add(value)
  return files
}

/** 将阅读版 HTML 中内嵌的 Base64 插图与主视觉提取为独立二进制文件，并原地回写相对路径（幂等操作） */
function externalize(html) {
  const match = html.match(publishedTag)
  if (!match) throw Error('找不到阅读版文章数据')
  const snapshot = JSON.parse(match[2])
  const files = new Map()
  for (const post of snapshot.posts) {
    if (!post.images || typeof post.images !== 'object') continue
    for (const [name, value] of Object.entries(post.images)) {
      const data = typeof value === 'string' && value.match(dataImage)
      if (!data) continue
      const bytes = Buffer.from(data[2], 'base64')
      const hash = crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 16)
      const file = folder + '/' + hash + '.' + (data[1] === 'jpeg' ? 'jpg' : data[1])
      files.set(file, bytes)
      post.images[name] = file
    }
  }
  const json = JSON.stringify(snapshot).replaceAll('<', '\\u003c')
  let outHtml =
    html.slice(0, match.index) +
    match[1] +
    json +
    match[3] +
    html.slice(match.index + match[0].length)
  let hero = null
  const heroMatch = outHtml.match(heroTag)
  if (heroMatch) {
    hero = { file: heroFile, bytes: Buffer.from(heroMatch[3], 'base64') }
    outHtml = outHtml.replace(heroTag, '$1' + heroFile + '$4')
  }
  return {
    html: outHtml,
    files,
    snapshot,
    hero,
  }
}

/** 将新提取的图片（含主视觉 hero.webp）写入发布目录，删除不再被任何公开文章引用的旧图；若无任何插图则移除空目录 */
function syncImages(site, files, snapshot, hero = null) {
  if (hero?.file && hero?.bytes) {
    fs.writeFileSync(path.join(site, hero.file), hero.bytes)
  }
  const dir = path.join(site, folder)
  const wanted = imageFiles(snapshot)
  if (wanted.size) fs.mkdirSync(dir, { recursive: true })
  for (const [file, bytes] of files) {
    const target = path.join(site, file)
    if (!fs.existsSync(target)) fs.writeFileSync(target, bytes)
  }
  if (!fs.existsSync(dir)) return
  for (const name of fs.readdirSync(dir))
    if (!wanted.has(folder + '/' + name)) fs.rmSync(path.join(dir, name), { recursive: true })
  if (!fs.readdirSync(dir).length) fs.rmdirSync(dir)
}

/** 双向校验 `site/images/` 目录下的物理文件与公开文章引用的插图是否严格一一对应 */
function verifyImages(site, snapshot) {
  const dir = path.join(site, folder)
  const wanted = imageFiles(snapshot)
  const present = fs.existsSync(dir) ? fs.readdirSync(dir).map((name) => folder + '/' + name) : []
  for (const file of present)
    if (!wanted.has(file) || !fs.statSync(path.join(site, file)).isFile())
      throw Error('site/' + file + ' 没有被任何已发布文章引用')
  for (const file of wanted) if (!present.includes(file)) throw Error('缺少文章插图 site/' + file)
}

module.exports = { folder, externalize, syncImages, verifyImages }
