/**
 * 线上阅读版发布前安检脚本（scripts/verify-reader.cjs）
 * 本地与 GitHub Actions 部署前均会运行：确保 `site/` 目录仅包含白名单文件与安全格式的媒体资源、
 * `#write` 写作按钮已被彻底移除、公开文章数据合法且绝不包含私人草稿。
 */
const fs = require('node:fs')
const path = require('node:path')
const { folder, verifyImages } = require('./site-images.cjs')
const musicFolder = 'music'
const heroFile = 'hero.webp'
const musicFile = /\.(?:mp3|m4a|ogg|wav|flac|jpe?g|png|webp|svg)$/i

/** 解析并校验阅读版 HTML 中的 `#published` 数据快照（若残留 `#write` 按钮或草稿则立即抛错拦截） */
function readPublished(html) {
  const match = html.match(/<script type="application\/json" id="published">([\s\S]*?)<\/script>/)
  if (!match || /<button\b[^>]*\bid="write"/.test(html))
    throw Error('请从写作版导出阅读版到 site/index.html')
  const snapshot = JSON.parse(match[1])
  if (!Array.isArray(snapshot?.posts) || snapshot.posts.some((post) => post.draft))
    throw Error('阅读版缺少公开数据或包含草稿')
  return snapshot
}
/** 校验可选的 `site/music/` 目录：仅允许单层普通音频与封面图片文件，防止混入脚本或子目录 */
function verifyMusic(site) {
  const dir = path.join(site, musicFolder)
  let stat
  try {
    stat = fs.lstatSync(dir)
  } catch (error) {
    if (error.code === 'ENOENT') return
    throw error
  }
  if (!stat.isDirectory()) throw Error('site/music 必须是目录')
  for (const name of fs.readdirSync(dir)) {
    const entry = fs.lstatSync(path.join(dir, name))
    if (!entry.isFile()) throw Error('site/music/' + name + ' 不是普通文件')
    if (!musicFile.test(name)) throw Error('site/music/' + name + ' 不是受支持的音频或图片格式')
  }
}
/** 校验整个 `site/` 发布目录的文件白名单、主视觉外置文件、音乐目录与文章插图引用完整性 */
function verifyFiles(site) {
  const entries = fs.readdirSync(site)
  const hasHero = entries.includes(heroFile)
  const files = entries
    .filter(
      (name) => name !== 'posts' && name !== folder && name !== musicFolder && name !== heroFile,
    )
    .sort()
  if (files.join('|') !== 'index.html|preview.jpg')
    throw Error(
      'site/ 应只包含阅读版 index.html、分享缩略图 preview.jpg、静态文章目录 posts/、可选主视觉 hero.webp、插图目录 images/ 和可选的音乐目录 music/',
    )
  const html = fs.readFileSync(path.join(site, 'index.html'), 'utf8')
  const usesHero = /<img\b[^>]*\bclass="art"[^>]*\bsrc="hero\.webp"/.test(html)
  if (usesHero && (!hasHero || !fs.lstatSync(path.join(site, heroFile)).isFile()))
    throw Error('缺少主视觉文件 site/' + heroFile)
  if (hasHero && !usesHero) throw Error('site/' + heroFile + ' 没有被 index.html 引用')
  verifyMusic(site)
  const snapshot = readPublished(html)
  verifyImages(site, snapshot)
  require('./generate-site.cjs').verifyPages(site, html, snapshot)
}
module.exports = { readPublished, verifyFiles }
if (require.main === module) {
  const site = path.resolve(__dirname, '../site')
  verifyFiles(site)
  const snapshot = readPublished(fs.readFileSync(path.join(site, 'index.html'), 'utf8'))
  console.log('阅读版检查通过，公开文章', snapshot.posts.length)
}
