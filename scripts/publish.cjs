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
const defaultDataDir = path.join(root, 'blog-data')
const siteUrl = 'https://yunmengze9.github.io'

/** 解析命令行参数（导出文件路径、本地数据目录、自定义提交说明、免确认 -y、预演 --dry-run、跳过下载目录扫描等） */
function parseArgs(argv) {
  const opts = {
    file: null,
    fromDir: null,
    message: null,
    yes: false,
    dryRun: false,
    noDownloads: false,
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '-y' || arg === '--yes') opts.yes = true
    else if (arg === '--dry-run' || arg === '--check') opts.dryRun = true
    else if (arg === '--no-downloads') opts.noDownloads = true
    else if (arg === '--from-dir') opts.fromDir = argv[++i] || ''
    else if (arg === '-m' || arg === '--message') opts.message = argv[++i] || ''
    else if (arg === '-h' || arg === '--help') {
      console.log(`用法：node scripts/publish.cjs [导出文件路径] [选项]

选项：
  --from-dir <目录>     直接从本地同步目录（如 blog-data/）构建并发布（自动过滤草稿）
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

/** 直接从本地目录（blog-data/blog.json + images/）组装只读阅读版 HTML 与外置图片集合（自动剔除草稿） */
function loadFromDataDir(dir) {
  const manifestPath = path.join(dir, 'blog.json')
  if (!fs.existsSync(manifestPath)) throw Error('找不到本地数据文件：' + manifestPath)
  const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  if (!raw || !Array.isArray(raw.posts)) throw Error('本地 blog.json 格式不正确')
  const publicPosts = raw.posts
    .filter((p) => !p.draft)
    .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id)
    .map(({ id, slug, title, body, date, cat, images }) => ({
      id,
      ...(slug ? { slug } : {}),
      title,
      body,
      date,
      cat,
      draft: false,
      ...(images && Object.keys(images).length ? { images: { ...images } } : {}),
    }))
  const files = new Map()
  for (const post of publicPosts) {
    if (!post.images) continue
    for (const ref of Object.values(post.images)) {
      if (typeof ref === 'string' && /^images\/[0-9a-f]{16}\.(?:png|jpg|webp|gif)$/.test(ref)) {
        const imgPath = path.join(dir, ref)
        if (!fs.existsSync(imgPath)) throw Error('本地目录缺少文章插图：' + imgPath)
        files.set(ref, fs.readFileSync(imgPath))
      }
    }
  }
  const snapshot = { name: raw.name, bio: raw.bio, about: raw.about, posts: publicPosts }
  const editorHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8')
  const readerHtml = editorHtml
    .replace(/\s*<button\s+id="write"[\s\S]*?<\/button>/, '')
    .replace(
      /(<script type="application\/json" id="published">)\s*null\s*<\/script>/,
      (_, tag) => tag + JSON.stringify(snapshot).replaceAll('<', '\\u003c') + '</script>',
    )
  const ext = externalize(readerHtml)
  for (const [k, v] of files) ext.files.set(k, v)
  return ext
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))

  // 1. 选择来源（显式 --from-dir > 命令行文件 > 下载目录更新导出页 > 更新的 blog-data/ > 现有 site/index.html）
  const siteMtime = fs.existsSync(siteFile) ? fs.statSync(siteFile).mtimeMs : 0
  let sourceFile = opts.file ? path.resolve(opts.file) : null
  let dataDir = opts.fromDir ? path.resolve(opts.fromDir) : null

  if (!sourceFile && !dataDir && !opts.noDownloads) {
    sourceFile = findNewestDownload(siteMtime)
  }
  if (!sourceFile && !dataDir && !opts.noDownloads) {
    const manifestPath = path.join(defaultDataDir, 'blog.json')
    if (fs.existsSync(manifestPath) && fs.statSync(manifestPath).mtimeMs > siteMtime + 1000) {
      dataDir = defaultDataDir
    }
  }

  let targetHtml, files, next, hero, sourceLabel
  if (dataDir) {
    ;({ html: targetHtml, files, snapshot: next, hero } = loadFromDataDir(dataDir))
    sourceLabel = dataDir
  } else {
    if (sourceFile && !fs.existsSync(sourceFile)) throw Error('找不到文件：' + sourceFile)
    const incomingHtml = fs.readFileSync(sourceFile || siteFile, 'utf8')
    readPublished(incomingHtml)
    // 插图拆成 site/images/ 下的独立文件，主视觉外置为 site/hero.webp，阅读版网页里只留文件路径
    ;({ html: targetHtml, files, snapshot: next, hero } = externalize(incomingHtml))
    sourceLabel = sourceFile
  }

  const { homePage, writePages } = require('./generate-site.cjs')
  targetHtml = homePage(fs.readFileSync(path.join(root, 'index.html'), 'utf8'), next)
  hero = {
    file: 'hero.webp',
    bytes: fs.readFileSync(path.join(root, 'src/assets/voyager-v2.webp')),
  }
  const currentHtml = fs.existsSync(siteFile) ? fs.readFileSync(siteFile, 'utf8') : ''
  const newImages = [...files.keys()].filter((file) => !fs.existsSync(path.join(siteDir, file)))
  if (opts.dryRun) {
    if (sourceLabel) console.log('[预演] 将从以下来源导入到 site/index.html：', sourceLabel)
  } else {
    fs.mkdirSync(siteDir, { recursive: true })
    writePages(siteDir, targetHtml, next)
    syncImages(siteDir, files, next, hero)
    if (sourceLabel) console.log('已导入发布源：', sourceLabel)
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

  // 首次升级时，远端旧版校验器尚不认识 posts/。列明它运行所需的文件。
  const paths = ['site']
  if (!git(['show', 'HEAD:scripts/verify-reader.cjs']).includes('verifyPages(')) {
    paths.push(
      'scripts/verify-reader.cjs',
      'scripts/generate-site.cjs',
      'src/js/pages.js',
      'src/js/package.json',
    )
    console.log('首次静态发布将同时提交以下校验依赖：', paths.slice(1).join('、'))
  }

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

  // 限定提交路径，避免夹带暂存区内的其他改动。
  git(['add', '-A', '--', ...paths])
  git(['commit', '--only', '-m', message, '--', ...paths], { inherit: true })
  console.log('\n正在推送到 GitHub...')
  git(['push'], { inherit: true })
  console.log('\n发布成功！等待约 1 分钟后刷新访问：' + siteUrl)
}

main().catch((err) => {
  console.error('\n发布失败：' + (err.message || err))
  process.exit(1)
})
