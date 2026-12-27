const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

// The editor embeds pictures as data URLs. On the public site they become files next to
// index.html, so readers only download the pictures of the post they open.
const folder = 'images'
const dataImage = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/]+=*)$/
const fileImage = /^images\/[0-9a-f]{16}\.(?:png|jpg|webp|gif)$/
const publishedTag = /(<script type="application\/json" id="published">)([\s\S]*?)(<\/script>)/

function imageFiles(snapshot) {
  const files = new Set()
  for (const post of snapshot.posts)
    for (const value of Object.values(post.images || {}))
      if (typeof value === 'string' && fileImage.test(value)) files.add(value)
  return files
}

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
  return {
    html:
      html.slice(0, match.index) +
      match[1] +
      json +
      match[3] +
      html.slice(match.index + match[0].length),
    files,
    snapshot,
  }
}

// Writes new pictures and deletes the ones no published post refers to any more.
function syncImages(site, files, snapshot) {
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
