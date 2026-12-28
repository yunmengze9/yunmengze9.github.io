/**
 * 一键发布脚本（scripts/publish.cjs）
 * 自动扫描系统「下载」文件夹中最新导出的只读阅读版网页（或指定文件），写入 `site/index.html`，
 * 拆分插图到 `site/images/`，运行发布安检，打印文章增删改摘要，经确认后自动提交并推送到 GitHub。
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const readline = require('node:readline')
const { execFileSync } = require('node:child_process')
const { readPublished, verifyFiles } = require('./verify-reader.cjs')
const { externalize, syncImages } = require('./site-images.cjs')

const root = path.resolve(__dirname, '..')
const siteDir = path.join(root, 'site')
const siteFile = path.join(siteDir, 'index.html')
const siteUrl = 'https://yunmengze9.github.io'

/** 解析命令行参数（导出文件路径、自定义提交说明、免确认 -y、预演 --dry-run、跳过下载目录扫描等） */
function parseArgs(argv) {
  const opts = { file: null, message: null, yes: false, dryRun: false, noDownloads: false }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '-y' || arg === '--yes') opts.yes = true
    else if (arg === '--dry-run' || arg === '--check') opts.dryRun = true
    else if (arg === '--no-downloads') opts.noDownloads = true
    else if (arg === '-m' || arg === '--message') opts.message = argv[++i] || ''
    else if (arg === '-h' || arg === '--help') {
      console.log(`用法：node scripts/publish.cjs [导出文件路径] [选项]

选项：
  -m, --message <文本>  自定义 Git 提交信息（默认自动根据文章变化生成）
  -y, --yes             跳过发布前确认，直接提交并推送
  --dry-run             仅检查并预览将要发布的变化，不提交也不推送
  --no-downloads        不自动扫描系统「下载」目录，直接使用当前 site/index.html
  -h, --help            显示此帮助`)
      process.exit(0)
    } else if (!arg.startsWith('-') && !opts.file) {
      opts.file = arg
    } else {
      throw Error('未知参数：' + arg)
    }
  }
  return opts
}

/** 在项目根目录同步执行 Git 子命令 */
function git(args, options = {}) {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
    stdio: options.inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'],
  })
}

/** 判断候选 HTML 文件是否为合法导出的博客只读阅读版 */
function isBlogExport(html) {
  if (!html.includes('yun-blog-1')) return false
  try {
    readPublished(html)
    return true
  } catch {
    return false
  }
}

/** 在系统「下载」目录中查找比当前 `site/index.html` 更新的最新博客导出文件（支持 `index (1).html` 等重命名） */
function findNewestDownload(sinceMs) {
  const downloadsDir = path.join(os.homedir(), 'Downloads')
  if (!fs.existsSync(downloadsDir)) return null
  const candidates = fs
    .readdirSync(downloadsDir)
    .filter((name) => /^index(\s*\(\d+\))?\.html$/i.test(name))
    .map((name) => {
      const full = path.join(downloadsDir, name)
      const stat = fs.statSync(full)
      return { full, mtimeMs: stat.mtimeMs, size: stat.size }
    })
    .filter((item) => item.mtimeMs > sinceMs + 1000 && item.size > 0)
    .sort((a, b) => b.mtimeMs - a.mtimeMs)

  for (const item of candidates) {
    const html = fs.readFileSync(item.full, 'utf8')
    if (isBlogExport(html)) return item.full
  }
  return null
}

/** 读取 Git 最新提交中的 `site/index.html` 文章快照，用于对比生成发布变更摘要 */
function readCommittedSnapshot() {
  try {
    const prevHtml = git(['show', 'HEAD:site/index.html'])
    return readPublished(prevHtml)
  } catch {
    return null
  }
}

/** 对比新旧两份公开快照，汇总新增、修改、删除的文章标题及个人资料变更标记 */
function diffSnapshots(prev, next) {
  if (!prev) {
    return {
      added: next.posts.map((p) => p.title),
      updated: [],
      removed: [],
      profileChanged: true,
    }
  }
  const prevMap = new Map(prev.posts.map((p) => [p.id, p]))
  const nextMap = new Map(next.posts.map((p) => [p.id, p]))
  const added = []
  const updated = []
  const removed = []

  for (const post of next.posts) {
    const old = prevMap.get(post.id)
    if (!old) added.push(post.title)
    else if (JSON.stringify(old) !== JSON.stringify(post)) updated.push(post.title)
  }
  for (const post of prev.posts) {
    if (!nextMap.has(post.id)) removed.push(post.title)
  }
  const profileChanged =
    prev.name !== next.name || prev.bio !== next.bio || prev.about !== next.about

  return { added, updated, removed, profileChanged }
}

/** 根据文章与资料的变化情况自动生成语义清晰的默认 Git 提交说明 */
function defaultCommitMessage(diff, total) {
  if (diff.added.length === 1 && !diff.updated.length && !diff.removed.length)
    return '发布文章：《' + diff.added[0] + '》'
  if (diff.updated.length === 1 && !diff.added.length && !diff.removed.length)
    return '更新文章：《' + diff.updated[0] + '》'
  if (diff.removed.length === 1 && !diff.added.length && !diff.updated.length)
    return '删除文章：《' + diff.removed[0] + '》'
  if (!diff.added.length && !diff.updated.length && !diff.removed.length && diff.profileChanged)
    return '更新博客资料'
  return '更新博客文章（共 ' + total + ' 篇）'
}

function askConfirm(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
    rl.question(question, (answer) => {
      rl.close()
      const text = answer.trim().toLowerCase()
      resolve(text === '' || text === 'y' || text === 'yes')
    })
  })
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))

  // 1. 选择来源文件（命令行指定 > 下载目录中更新的导出页 > 现有 site/index.html）
  let sourceFile = opts.file ? path.resolve(opts.file) : null
  if (!sourceFile && !opts.noDownloads) {
    const siteMtime = fs.existsSync(siteFile) ? fs.statSync(siteFile).mtimeMs : 0
    sourceFile = findNewestDownload(siteMtime)
  }

  if (sourceFile && !fs.existsSync(sourceFile)) throw Error('找不到文件：' + sourceFile)
  const incomingHtml = fs.readFileSync(sourceFile || siteFile, 'utf8')
  readPublished(incomingHtml)
  // 插图拆成 site/images/ 下的独立文件，阅读版网页里只留文件路径
  const { html: targetHtml, files, snapshot: next } = externalize(incomingHtml)
  const currentHtml = fs.existsSync(siteFile) ? fs.readFileSync(siteFile, 'utf8') : ''
  const newImages = [...files.keys()].filter((file) => !fs.existsSync(path.join(siteDir, file)))
  if (opts.dryRun) {
    if (sourceFile) console.log('[预演] 将从以下文件导入到 site/index.html：', sourceFile)
  } else {
    fs.mkdirSync(siteDir, { recursive: true })
    fs.writeFileSync(siteFile, targetHtml, 'utf8')
    syncImages(siteDir, files, next)
    if (sourceFile) console.log('已导入导出页：', sourceFile)
  }
  if (newImages.length)
    console.log(
      (opts.dryRun ? '[预演] 将新增' : '已新增') +
        '插图 ' +
        newImages.length +
        ' 张到 site/images/',
    )

  // 2. 校验阅读版内容与发布目录
  verifyFiles(siteDir)

  const prev = readCommittedSnapshot()

  // 3. 检查是否真有改动（包括 site/images/ 里的插图）
  const siteChanged =
    (opts.dryRun && (targetHtml !== currentHtml || newImages.length > 0)) ||
    Boolean(git(['status', '--porcelain', '--', 'site']).trim())

  if (!siteChanged) {
    console.log('site/index.html 与线上最新提交一致，没有需要发布的新内容。')
    console.log('提示：写完文章后，请先在本地浏览器点「关于 → 导出阅读版网页」，再运行本脚本。')
    return
  }

  // 4. 展示变更摘要
  const diff = diffSnapshots(prev, next)
  const message = opts.message || defaultCommitMessage(diff, next.posts.length)
  console.log('\n阅读版安检通过，即将发布到：' + siteUrl)
  console.log('公开文章总数：' + next.posts.length + ' 篇')
  if (diff.added.length) console.log('  + 新增：' + diff.added.join('、'))
  if (diff.updated.length) console.log('  ~ 修改：' + diff.updated.join('、'))
  if (diff.removed.length) console.log('  - 删除：' + diff.removed.join('、'))
  if (diff.profileChanged) console.log('  * 个人资料有更新')
  console.log('提交说明：' + message + '\n')

  if (opts.dryRun) {
    console.log('[预演完成] 未执行提交和推送。')
    return
  }

  if (!opts.yes) {
    const ok = await askConfirm('确认提交并推送到线上博客？[回车确认 / 输入 n 取消] ')
    if (!ok) {
      console.log('已取消发布（site/index.html 已保留在本地）。')
      return
    }
  }

  // 5. 仅提交并推送 site/（index.html 与插图，避免误提交未改完的源码）
  git(['add', '-A', '--', 'site'])
  git(['commit', '-m', message], { inherit: true })
  console.log('\n正在推送到 GitHub...')
  git(['push'], { inherit: true })
  console.log('\n发布成功！等待约 1 分钟后刷新访问：' + siteUrl)
}

main().catch((err) => {
  console.error('\n发布失败：' + (err.message || err))
  process.exit(1)
})
