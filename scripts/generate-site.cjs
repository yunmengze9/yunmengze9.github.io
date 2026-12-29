// 只用公开快照生成 HTML。浏览器与 Node 共用排版和链接规则。
const fs = require('node:fs')
const path = require('node:path')
const { cards, articleHtml, validSlug, slugOf } = require('../src/js/pages.js')
const { esc } = require('../src/js/format.js')
const marker = '<base data-blog href="./">'
const generated = '<!-- MyBlog static article -->'
function sortedPosts(snapshot) {
  const ids = new Set(),
    names = new Set()
  for (const p of snapshot.posts) {
    const name = slugOf(p)
    if (
      p.draft ||
      !Number.isSafeInteger(p.id) ||
      ids.has(p.id) ||
      names.has(name) ||
      (p.slug && !validSlug(p.slug))
    )
      throw Error('文章编号或永久链接无效、重复，或含有草稿：' + p.id)
    ids.add(p.id)
    names.add(name)
  }
  return [...snapshot.posts].sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id)
}
function homePage(editor, snapshot) {
  const posts = sortedPosts(snapshot)
  const title = esc(snapshot.name + "'s Blog")
  const html = editor
    .replace(/\s*<button\s+id="write"[\s\S]*?<\/button>/, '')
    .replace(/(<img\b[^>]*\bclass="art"[^>]*\bsrc=")[^"]+(")/, '$1hero.webp$2')
    .replace(
      /(<script type="application\/json" id="published">)\s*null\s*<\/script>/,
      (_, tag) => tag + JSON.stringify(snapshot).replaceAll('<', '\\u003c') + '</script>',
    )
    .replace('<head>', '<head>\n    ' + marker)
    .replace(/<title>.*?<\/title>/, () => '<title>' + title + '</title>')
    .replace('<span id="brand"></span>', () => '<span id="brand">' + title + '</span>')
    .replace('id="bio"></p>', () => 'id="bio">' + esc(snapshot.bio) + '</p>')
    .replace('id="navCount">0', 'id="navCount">' + posts.length)
    .replace(
      '<div id="posts"></div>',
      () => '<div id="posts">' + cards(posts, '全部', true) + '</div>',
    )
  if (!html.includes(marker) || !html.includes('id="posts">') || !html.includes('id="published">{'))
    throw Error('请先重新构建写作版')
  return html
}
function articlePage(home, posts, i) {
  const p = posts[i]
  return home
    .replace(marker, generated + '<base data-blog href="../../">')
    .replace(
      /<title>(.*?)<\/title>/,
      (_, title) => '<title>' + esc(p.title) + ' · ' + title + '</title>',
    )
    .replace('<section class="hero">', '<section class="hero" hidden>')
    .replace('<section class="panel">', '<section class="panel" hidden>')
    .replace(
      '<section id="postView" hidden></section>',
      () => '<section id="postView">' + articleHtml(posts, i, true, true) + '</section>',
    )
}
// 只管理本生成器写出的单层目录。遇到未知文件或符号链接立即停止。
function existing(site) {
  const dir = path.join(site, 'posts')
  if (!fs.readdirSync(site).includes('posts')) return []
  if (!fs.lstatSync(dir).isDirectory()) throw Error('posts 必须是普通目录')
  const names = fs.readdirSync(dir)
  for (const name of names) {
    const sub = path.join(dir, name),
      file = path.join(sub, 'index.html')
    if (
      (!validSlug(name) && !/^-\d+$/.test(name)) ||
      !fs.lstatSync(sub).isDirectory() ||
      fs.readdirSync(sub).join('|') !== 'index.html' ||
      !fs.lstatSync(file).isFile() ||
      !fs.readFileSync(file, 'utf8').includes(generated)
    )
      throw Error('发现非生成的文章目录：' + sub)
  }
  return names
}
function writePages(site, home, snapshot) {
  const posts = sortedPosts(snapshot)
  const stale = new Set(existing(site))
  posts.forEach((p, i) => {
    const name = slugOf(p),
      dir = path.join(site, 'posts', name)
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'index.html'), articlePage(home, posts, i))
    stale.delete(name)
  })
  for (const name of stale) {
    const dir = path.join(site, 'posts', name)
    fs.unlinkSync(path.join(dir, 'index.html'))
    fs.rmdirSync(dir)
  }
  fs.writeFileSync(path.join(site, 'index.html'), home)
}
function verifyPages(site, home, snapshot) {
  const names = existing(site)
  if (!home.includes(marker)) {
    if (fs.readdirSync(site).includes('posts')) throw Error('首页缺少静态路由配置')
    return
  }
  const posts = sortedPosts(snapshot)
  if (
    names.length !== posts.length ||
    !home.includes('<div id="posts">' + cards(posts, '全部', true) + '</div>')
  )
    throw Error('静态文章与首页不一致')
  posts.forEach((p, i) => {
    const file = path.join(site, 'posts', slugOf(p), 'index.html')
    if (!names.includes(slugOf(p)) || fs.readFileSync(file, 'utf8') !== articlePage(home, posts, i))
      throw Error('请重新生成文章：' + file)
  })
}
module.exports = { homePage, writePages, verifyPages }
