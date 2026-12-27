const fs = require('node:fs')
const path = require('node:path')
const { folder, verifyImages } = require('./site-images.cjs')

function readPublished(html) {
  const match = html.match(/<script type="application\/json" id="published">([\s\S]*?)<\/script>/)
  if (!match || /<button\b[^>]*\bid="write"/.test(html))
    throw Error('请从写作版导出阅读版到 site/index.html')
  const snapshot = JSON.parse(match[1])
  if (!Array.isArray(snapshot?.posts) || snapshot.posts.some((post) => post.draft))
    throw Error('阅读版缺少公开数据或包含草稿')
  return snapshot
}
function verifyFiles(site) {
  const files = fs
    .readdirSync(site)
    .filter((name) => name !== folder)
    .sort()
  if (files.join('|') !== 'index.html|preview.jpg')
    throw Error('site/ 应只包含阅读版 index.html、分享缩略图 preview.jpg 和插图目录 images/')
  verifyImages(site, readPublished(fs.readFileSync(path.join(site, 'index.html'), 'utf8')))
}
module.exports = { readPublished, verifyFiles }
if (require.main === module) {
  const site = path.resolve(__dirname, '../site')
  verifyFiles(site)
  const snapshot = readPublished(fs.readFileSync(path.join(site, 'index.html'), 'utf8'))
  console.log('阅读版检查通过，公开文章', snapshot.posts.length)
}
