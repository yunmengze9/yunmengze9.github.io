/**
 * Playwright 端到端全流程回归测试（tests/blog.cjs）
 * 启动无头浏览器验证：离线 3:1 主视觉与夜景背景、桌面左常驻栏/窄屏顶栏自适应、液态玻璃滑块与首屏错峰动效、
 * 320～1360px 全断点零横向溢出、4 大栏目筛选与写作模板、草稿隔离、插图压缩/去隐私块/缩略图、
 * 阅读版导出与插图外置、旧分类自动迁移、深链与上下篇翻页、备份导入恢复、文章目录 TOC/阅读进度条，
 * 以及双模式音乐播放器的 FLIP 折叠、跨路由不断音与导出零状态泄漏。
 */
const { chromium } = require('playwright')
const fs = require('fs'),
  os = require('os'),
  path = require('path'),
  url = require('url'),
  zlib = require('zlib')
const { externalize, syncImages } = require('../scripts/site-images.cjs')
const { readPublished, verifyFiles } = require('../scripts/verify-reader.cjs')
;(async () => {
  fs.mkdirSync('artifacts', { recursive: true })
  const errors = []
  const b = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
  })
  try {
    const p = await b.newPage({ viewport: { width: 1360, height: 920 } })
    const checkHero = async (expectExternal = false) => {
      const size = await p.locator('img.art').evaluate(async (img) => {
        await img.decode()
        const rawSrc = img.getAttribute('src') || ''
        return [
          img.naturalWidth,
          img.naturalHeight,
          rawSrc.startsWith('data:image/webp;base64,'),
          rawSrc === 'hero.webp',
        ]
      })
      const okSrc = expectExternal ? size[3] : size[2]
      if (size[0] !== 2172 || size[1] !== 724 || !okSrc)
        throw Error('missing hero banner ' + JSON.stringify(size))
      const hero = await p.locator('.hero').evaluate((section) => {
        const art = section.querySelector('img.art')
        const box = section.getBoundingClientRect()
        const artBox = art.getBoundingClientRect()
        return {
          ratio: box.width / box.height,
          fill: artBox.width / box.width,
          heightGap: box.height - artBox.height,
        }
      })
      if (Math.abs(hero.ratio - 3) > 0.06) throw Error('hero ratio ' + hero.ratio)
      if (hero.fill < 0.99) throw Error('hero art not full width ' + hero.fill)
      if (Math.abs(hero.heightGap - 2) > 1) throw Error('hero height ' + hero.heightGap)
      const offline = await p.evaluate(() =>
        getComputedStyle(document.body, '::before').backgroundImage.includes(
          'data:image/jpeg;base64,',
        ),
      )
      if (!offline) throw Error('missing offline night background')
    }
    const indexUrl = url.pathToFileURL(process.cwd() + '/index.html').href
    const checkHome = async () => {
      await p.locator('.hero').waitFor({ state: 'visible' })
      await p.locator('.panel').waitFor({ state: 'visible' })
      if (await p.locator('#postView').isVisible()) throw Error('post view visible at home')
      if (new URL(p.url()).hash) throw Error('home still has a hash ' + p.url())
      if (await p.evaluate(() => document.body.classList.contains('is-article')))
        throw Error('article body class at home')
      if (!(await p.locator('#readProgress').isHidden())) throw Error('progress visible at home')
      if (!(await p.locator('#articleToc').isHidden())) throw Error('toc visible at home')
      if (
        !(await p
          .locator('nav button[data-action="home"]')
          .evaluate((button) => button.classList.contains('active')))
      )
        throw Error('home nav inactive')
    }
    const checkArticle = async (title) => {
      await p.locator('#postView article').waitFor()
      await p.waitForFunction((expected) => document.title.includes(expected), title)
      if (!(await p.locator('#postView').isVisible())) throw Error('post view hidden')
      if (await p.locator('.hero').isVisible()) throw Error('hero visible on article page')
      if (await p.locator('.panel').isVisible()) throw Error('panel visible on article page')
      if (!(await p.evaluate(() => document.body.classList.contains('is-article'))))
        throw Error('article body class missing')
      if (await p.locator('#readProgress').isHidden()) throw Error('progress hidden on article')
      if (!/约 \d+ 分钟阅读/.test(await p.locator('.article-head .meta').innerText()))
        throw Error('reading time missing')
      if (!/^#post-\d+$/.test(new URL(p.url()).hash)) throw Error('article hash ' + p.url())
      if (!(await p.title()).includes(title)) throw Error('article title ' + (await p.title()))
      if (
        await p
          .locator('nav button[data-action="home"]')
          .evaluate((button) => button.classList.contains('active'))
      )
        throw Error('home nav active on article page')
    }
    p.setDefaultTimeout(4000)
    p.on('pageerror', (e) => errors.push(e))
    await p.addInitScript(() => {
      document.addEventListener(
        'DOMContentLoaded',
        () => {
          window.entryDelays = document
            .getAnimations()
            .filter((animation) => animation.id === 'page-entry')
            .map((animation) => animation.effect.getTiming().delay)
        },
        { once: true },
      )
    })
    await p.emulateMedia({ reducedMotion: 'no-preference' })
    await p.goto(url.pathToFileURL(process.cwd() + '/index.html').href)
    await checkHero()
    if (await p.locator('#musicPanel').isHidden()) throw Error('desktop music panel hidden')
    if ((await p.locator('#musicFold').getAttribute('aria-expanded')) !== 'true')
      throw Error('desktop music aria')
    if (!(await p.locator('#musicPanel').evaluate((panel) => panel.closest('.rail') !== null)))
      throw Error('music panel not in rail')
    const desktopRail = await p.locator('.rail').boundingBox()
    const desktopStage = await p.locator('.stage').boundingBox()
    if (!desktopRail || !desktopStage || desktopStage.x <= desktopRail.x + desktopRail.width - 1)
      throw Error('desktop two column layout')
    if (!(await p.evaluate(() => new Set(window.entryDelays).size > 1)))
      throw Error('missing staggered page entry')
    await p.evaluate(() =>
      Promise.all(
        document
          .getAnimations()
          .filter((animation) => animation.id === 'page-entry')
          .map((animation) => animation.finished),
      ),
    )
    await p.screenshot({ path: 'artifacts/preview.jpg', fullPage: true, quality: 93 })
    await p.click('#write')
    if (new URL(p.url()).hash !== '#write' || (await p.locator('.app-shell').isVisible()))
      throw Error('writing route')
    await p.fill('#body', '继续写')
    await p.keyboard.press('Control+a')
    await p.keyboard.press('Control+b')
    await p.locator('#preview strong', { hasText: '继续写' }).waitFor()
    if ((await p.innerText('#count')) !== '3 字') throw Error('markdown word count')
    await p.keyboard.press('Control+s')
    await p.reload()
    await p.click('#recover')
    if ((await p.inputValue('#body')) !== '**继续写**') throw Error('writing recovery')
    await p.click('#toggle')
    const writingBox = await p.locator('#body').boundingBox()
    if (writingBox.width < 1100 || writingBox.height < 500) throw Error('small writing area')
    await p.screenshot({ path: 'artifacts/writer.jpg' })
    await p.locator('#body').evaluate(async (area) => {
      const canvas = document.createElement('canvas')
      const png = await new Promise((resolve) => canvas.toBlob(resolve))
      const clipboardData = new DataTransfer()
      clipboardData.items.add(new File([png], 'paste.png', { type: 'image/png' }))
      area.dispatchEvent(new ClipboardEvent('paste', { clipboardData }))
    })
    await p.waitForFunction(() => document.querySelector('#body').value.includes('![](img:'))
    const writerExport = p.waitForEvent('download')
    await p.click('#workspace [data-action="download"]')
    const html = fs.readFileSync(await (await writerExport).path(), 'utf8')
    if (html.includes('继续写') || html.includes('<main id="workspace"'))
      throw Error('writer export')
    await p.goBack()
    await p.locator('.app-shell').waitFor()
    await p.setViewportSize({ width: 390, height: 850 })
    await p.locator('#musicPanel').waitFor({ state: 'hidden' })
    if (!(await p.locator('#musicPanel').isHidden())) throw Error('mobile music panel visible')
    if ((await p.locator('#musicToggle').getAttribute('aria-expanded')) !== 'false')
      throw Error('mobile music aria')
    if (
      !(await p.locator('.rail').evaluate((rail) => getComputedStyle(rail).display === 'contents'))
    )
      throw Error('mobile rail not display contents')
    await p.screenshot({ path: 'artifacts/mobile.jpg' })
    await p.click('#listView')
    await p.locator('#posts.list').waitFor()
    await p.click('#grid')
    await p.emulateMedia({ reducedMotion: 'reduce' })
    await p.reload()
    if (await p.evaluate(() => window.entryDelays.length))
      throw Error('motion on reduced-motion reload')
    if ((await p.locator('[data-action="about"]').count()) !== 1)
      throw Error('duplicate about entry')
    for (const width of [320, 390, 720, 768, 900, 959, 960, 961, 962, 1200, 1360]) {
      await p.setViewportSize({ width, height: 850 })
      await checkHero()
      await p.waitForFunction(() => {
        const footer = document.querySelector('#footer')
        const box = footer.getBoundingClientRect()
        const desktop = innerWidth > 960
        return (
          footer.parentElement === document.body &&
          Math.abs(box.left + box.width / 2 - innerWidth / 2) < 1 &&
          Math.abs(box.bottom + scrollY - document.documentElement.scrollHeight) < 2 &&
          Boolean(document.querySelector('#musicToggle').offsetWidth) !== desktop &&
          Boolean(document.querySelector('#musicPanel #musicFold').offsetWidth) === desktop
        )
      })
      await p.waitForFunction(() =>
        ['header nav', '#filters', '.switch'].every((selector) => {
          const group = document.querySelector(selector)
          const selected = group.querySelector('.active,[aria-pressed=true]')
          const vertical = selector === 'header nav' && innerWidth > 960
          const style = getComputedStyle(group, '::before')
          const [x, y] = style.translate.split(' ').map(parseFloat)
          return (
            group.classList.contains('is-vertical') === vertical &&
            Math.abs((vertical ? y : x) - (vertical ? selected.offsetTop : selected.offsetLeft)) <=
              1 &&
            Math.abs(parseFloat(style.width) - selected.offsetWidth) <= 1 &&
            Math.abs(parseFloat(style.height) - selected.offsetHeight) <= 1
          )
        }),
      )
      if (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth))
        throw Error('overflow ' + width)
    }
    await p.emulateMedia({ reducedMotion: 'no-preference' })
    await p.setViewportSize({ width: 390, height: 850 })
    const click = (t) => p.getByText(t, { exact: true }).first().click()
    const categories = ['学习笔记', '项目开发', '日常生活', '兴趣分享']
    const filters = await p.locator('#filters button').allTextContents()
    if (filters.join() !== ['全部', ...categories].join()) throw Error('category order')
    for (const category of categories) {
      await p.locator('#filters button').getByText(category, { exact: true }).click()
      if (!(await p.locator('.post, .empty').count())) throw Error(category)
      await click('归档')
      if ((await p.inputValue('#scope')) !== category) throw Error('scope')
      await p.keyboard.press('Escape')
      await click('写文章')
      if ((await p.inputValue('#cat')) !== category) throw Error('category')
      await click('插入栏目模板')
      await click('代码块')
      await p.keyboard.insertText('a < b')
      await click('预览')
      if ((await p.locator('#preview pre').innerText()) !== 'a < b') throw Error('code')
      await p.keyboard.press('Escape')
    }
    await click('全部')
    await click('写文章')
    await p.fill('#title', 'secret123')
    await p.fill('#body', 'onlydraft')
    await click('存草稿')
    await p.reload()
    await click('写文章')
    await click('草稿箱（1）')
    await p.locator('.archive').click()
    await p.fill('#title', 'hello')
    await p.fill('#body', '<test>')
    const [banner, png] = (
      await p.evaluate(async () => {
        const encode = async (width, height, draw) => {
          const canvas = document.createElement('canvas')
          canvas.width = width
          canvas.height = height
          draw(canvas.getContext('2d'))
          const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
          const bytes = new Uint8Array(await blob.arrayBuffer())
          let binary = ''
          for (const byte of bytes) binary += String.fromCharCode(byte)
          return btoa(binary)
        }
        return [
          await encode(2400, 600, (context) => {
            const gradient = context.createLinearGradient(0, 0, 2400, 600)
            gradient.addColorStop(0, '#38bdf8')
            gradient.addColorStop(1, '#f472b6')
            context.fillStyle = gradient
            context.fillRect(0, 0, 2400, 600)
          }),
          await encode(320, 80, (context) => {
            context.fillStyle = '#38bdf8'
            context.fillRect(0, 0, 320, 80)
            context.fillStyle = '#0f172a'
            context.fillRect(16, 16, 288, 48)
          }),
        ]
      })
    ).map((data) => Buffer.from(data, 'base64'))
    // 构造一个携带模拟 GPS 隐私信息的 PNG tEXt 文本块，验证插入编辑器后隐私块被彻底剥离
    const secret = Buffer.from('Comment\0GPS 31.2N 121.4E')
    const chunk = Buffer.alloc(12 + secret.length)
    chunk.writeUInt32BE(secret.length, 0)
    chunk.write('tEXt', 4, 'latin1')
    secret.copy(chunk, 8)
    chunk.writeUInt32BE(zlib.crc32(chunk.subarray(4, 8 + secret.length)), 8 + secret.length)
    const tagged = Buffer.concat([png.subarray(0, 33), chunk, png.subarray(33)])
    const chooser = p.waitForEvent('filechooser')
    await click('插入图片')
    await (
      await chooser
    ).setFiles([
      { name: 'banner.png', mimeType: 'image/png', buffer: banner },
      { name: 'diagram.png', mimeType: 'image/png', buffer: tagged },
    ])
    await p.waitForFunction(
      () => document.querySelector('#body').value.match(/!\[\]\(img:[\w-]+\)/g)?.length === 2,
    )
    if ((await p.inputValue('#body')).includes('data:image/'))
      throw Error('image data leaked into editor')
    if (!(await p.locator('#quota').innerText()).includes('MB')) throw Error('storage meter')
    await p.keyboard.insertText('示意图')
    if (!/!\[\]\(img:[\w-]+\)\n\n!\[示意图\]\(img:[\w-]+\)$/.test(await p.inputValue('#body')))
      throw Error('caption cursor')
    await click('预览')
    const figures = p.locator('#preview .note-figure')
    if ((await figures.count()) !== 2) throw Error('preview figures')
    const resized = await figures
      .nth(0)
      .locator('img')
      .evaluate(async (img) => {
        await img.decode()
        return [img.naturalWidth, img.src.slice(0, 15), img.alt].join()
      })
    if (resized !== '1600,data:image/webp,') throw Error('resized image ' + resized)
    if ((await figures.nth(1).locator('figcaption').innerText()) !== '示意图')
      throw Error('preview caption')
    const kept = await figures
      .nth(1)
      .locator('img')
      .evaluate(async (img) => {
        await img.decode()
        return img.alt === '' && img.src
      })
    if (
      !kept?.startsWith('data:image/png;base64,') ||
      Buffer.from(kept.split(',')[1], 'base64').includes('GPS')
    )
      throw Error('small PNG should stay lossless without metadata')
    await click('继续编辑')
    await click('发布文章')
    const helloCard = p.locator('.post').filter({ hasText: 'hello' })
    if ((await helloCard.evaluate((el) => el.tagName)) !== 'A') throw Error('post card link')
    if (!(await helloCard.evaluate((el) => el.classList.contains('has-thumb'))))
      throw Error('post card has-thumb')
    const helloThumb = helloCard.locator('.post-thumb img')
    if ((await helloThumb.count()) !== 1) throw Error('post thumb')
    await helloThumb.scrollIntoViewIfNeeded()
    const helloThumbInfo = await helloThumb.evaluate(async (img) => {
      await img.decode()
      return {
        src: img.getAttribute('src'),
        alt: img.getAttribute('alt'),
        width: img.naturalWidth,
      }
    })
    if (helloThumbInfo.width !== 1600 || !helloThumbInfo.src.startsWith('data:image/webp'))
      throw Error('thumb is not the first image')
    if (helloThumbInfo.alt !== '') throw Error('thumb alt')
    // 验证卡片网格与列表两种视图在所有常见视口宽度下均正常显示缩略图且不产生横向溢出
    for (const width of [320, 390, 720, 900, 960, 1200]) {
      await p.setViewportSize({ width, height: 850 })
      const thumb = p.locator('.post').filter({ hasText: 'hello' }).locator('.post-thumb img')
      if (!(await thumb.isVisible())) throw Error('grid thumb hidden ' + width)
      await thumb.evaluate((img) => img.decode())
      if (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth))
        throw Error('thumb grid overflow ' + width)
      await p.click('#listView')
      await p.locator('#posts.list').waitFor()
      if (!(await thumb.isVisible())) throw Error('list thumb hidden ' + width)
      const listThumb = p.locator('.post').filter({ hasText: 'hello' }).locator('.post-thumb')
      const box = await listThumb.boundingBox()
      const size = width > 960 ? [128, 80] : [84, 58]
      if (!box || Math.abs(box.width - size[0]) > 1 || Math.abs(box.height - size[1]) > 1)
        throw Error('list thumb size ' + width + ' ' + JSON.stringify(box))
      await thumb.evaluate((img) => img.decode())
      if (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth))
        throw Error('thumb list overflow ' + width)
      await p.click('#grid')
      await p.waitForFunction(() => !document.querySelector('#posts').classList.contains('list'))
    }
    await p.setViewportSize({ width: 390, height: 850 })
    const helloLink = await helloCard.getAttribute('href')
    if (!/^#post-\d+$/.test(helloLink || '')) throw Error('post link ' + helloLink)
    await click('hello')
    await checkArticle('hello')
    if (!(await p.locator('#articleToc').evaluate((toc) => toc.hidden)))
      throw Error('toc shown without headings')
    if ((await p.locator('.article-toc-mobile').count()) !== 0)
      throw Error('mobile toc rendered without headings')
    if (new URL(p.url()).hash !== helloLink) throw Error('post hash mismatch')
    if (!(await p.locator('#postView article').innerText()).includes('<test>'))
      throw Error('article body')
    if ((await p.locator('#postView .note-figure').count()) !== 2) throw Error('article figures')
    await p.locator('#postView [data-action="copyLink"]').click()
    await p.locator('#postView [data-action="copyLink"]', { hasText: '已复制' }).waitFor()
    await p.waitForFunction(
      () =>
        document.querySelector('#postView [data-action="copyLink"]')?.textContent === '复制链接',
      null,
      { timeout: 4000 },
    )
    const postHash = new URL(p.url()).hash
    await click('编辑文章')
    await p.fill('#title', 'updated')
    await click('更新文章')
    await p.locator('#postView h1', { hasText: 'updated' }).waitFor()
    if (new URL(p.url()).hash !== postHash) throw Error('edit left the article page')
    await checkArticle('updated')
    if (!(await p.locator('#postView article').innerText()).includes('<test>'))
      throw Error('updated article body')
    await click('写文章')
    await p.fill('#title', 'secret123')
    await p.fill('#body', 'onlydraft')
    await click('存草稿')
    await checkArticle('updated')
    await click('关于')
    const d = p.waitForEvent('download')
    await click('导出阅读版网页')
    const f = await (await d).path()
    const exportedHtml = fs.readFileSync(f, 'utf8')
    if (exportedHtml.includes('secret123')) throw Error('private')
    if (/<body[^>]*class="[^"]*is-article/.test(exportedHtml))
      throw Error('exported body keeps is-article')
    const exportedToc = exportedHtml.match(/<section id="articleToc"[^>]*>([\s\S]*?)<\/section>/)
    if (!exportedToc) throw Error('exported toc missing')
    if (exportedToc[1].trim()) throw Error('exported toc not cleared')
    if (!/\bhidden(?:="")?(?:\s|>)/.test(exportedToc[0])) throw Error('exported toc not hidden')
    const exportedProgress = exportedHtml.match(/<div id="readProgress"[^>]*>([\s\S]*?)<\/div>/)
    if (!exportedProgress) throw Error('exported progress missing')
    if (exportedProgress[1].trim()) throw Error('exported progress not cleared')
    if (!/\bhidden(?:="")?(?:\s|>)/.test(exportedProgress[0]))
      throw Error('exported progress not hidden')
    if (!exportedHtml.includes("<title>Yun's Blog</title>")) throw Error('exported title')
    if (!exportedHtml.includes('<section id="postView" hidden=""></section>'))
      throw Error('exported post view')
    if (
      !exportedHtml.includes('<section class="hero">') ||
      !exportedHtml.includes('<section class="panel">')
    )
      throw Error('exported home hidden')
    await p.goto('about:blank')
    await p.setContent(exportedHtml)
    await checkHero()
    await checkHome()
    if ((await p.title()) !== "Yun's Blog") throw Error('home title')
    await p.click('[aria-label="搜索文章"]')
    await p.fill('#query', 'updated')
    if ((await p.locator('.archive').count()) !== 1) throw Error('search')
    const searchLink = await p.locator('.archive').getAttribute('href')
    if ((await p.locator('.archive').evaluate((el) => el.tagName)) !== 'A')
      throw Error('archive link')
    await p.locator('.archive').click()
    if (await p.locator('#modal').evaluate((dialog) => dialog.open))
      throw Error('search dialog stayed open')
    await checkArticle('updated')
    if (new URL(p.url()).hash !== searchLink) throw Error('search post hash')
    const exported = p.locator('#postView article')
    const exportedText = await exported.innerText()
    if (!exportedText.includes('<test>') || !exportedText.includes('示意图'))
      throw Error('exported text')
    const exportedImage = exported.locator('figure', { hasText: '示意图' }).locator('img')
    await exportedImage.evaluate((img) => img.decode())
    const exportedSrc = await exportedImage.getAttribute('src')
    if (!exportedSrc.startsWith('data:image/png;base64,')) throw Error('exported image')
    for (const width of [320, 390, 720, 768, 900, 960, 1200, 1360]) {
      await p.setViewportSize({ width, height: 850 })
      if (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth))
        throw Error('article overflow ' + width)
    }
    await p.setViewportSize({ width: 390, height: 850 })
    await click('返回首页')
    await checkHome()
    if ((await p.title()) !== "Yun's Blog") throw Error('home title after back')
    const exportedThumb = p
      .locator('.post')
      .filter({ hasText: 'updated' })
      .locator('.post-thumb img')
    if ((await exportedThumb.count()) !== 1) throw Error('exported home thumb')
    await exportedThumb.scrollIntoViewIfNeeded()
    await exportedThumb.evaluate((img) => img.decode())
    // 模拟 scripts/publish.cjs 的线上发布流程：将内嵌 Base64 插图与主视觉拆分到临时 site/ 目录并校验只读页
    const site = fs.mkdtempSync(path.join(os.tmpdir(), 'blog-site-'))
    try {
      const out = externalize(exportedHtml)
      if (
        out.files.size !== 2 ||
        out.hero?.file !== 'hero.webp' ||
        JSON.stringify(readPublished(out.html)).includes('data:image')
      )
        throw Error('externalize')
      fs.writeFileSync(path.join(site, 'index.html'), out.html)
      fs.copyFileSync('site/preview.jpg', path.join(site, 'preview.jpg'))
      syncImages(site, out.files, out.snapshot, out.hero)
      verifyFiles(site)
      await p.goto(url.pathToFileURL(path.join(site, 'index.html')).href)
      await checkHero(true)
      const siteThumb = p.locator('.post').filter({ hasText: 'updated' }).locator('.post-thumb img')
      if ((await siteThumb.count()) !== 1) throw Error('published thumb')
      await siteThumb.scrollIntoViewIfNeeded()
      const siteThumbInfo = await siteThumb.evaluate(async (img) => {
        await img.decode()
        return {
          src: img.getAttribute('src'),
          alt: img.getAttribute('alt'),
          width: img.naturalWidth,
        }
      })
      if (!/^images\/[0-9a-f]{16}\.webp$/.test(siteThumbInfo.src || ''))
        throw Error('published thumb path ' + siteThumbInfo.src)
      if (!siteThumbInfo.width || siteThumbInfo.alt !== '') throw Error('published thumb decode')
      await click('updated')
      await checkArticle('updated')
      if (new URL(p.url()).hash !== searchLink) throw Error('published deep link')
      if (await p.locator('#postView [data-action="edit"]').count())
        throw Error('reader edit action')
      const checkPictures = async () => {
        const pictures = await p.locator('#postView article img').all()
        if (pictures.length !== 2) throw Error('published pictures')
        for (const picture of pictures) {
          const src = await picture.evaluate(async (img) => {
            await img.decode()
            return img.getAttribute('src')
          })
          if (!src.startsWith('images/')) throw Error('published picture file ' + src)
        }
      }
      await checkPictures()
      await p.reload()
      await checkArticle('updated')
      if (!(await p.evaluate(() => window.entryDelays.length))) throw Error('missing article entry')
      await checkPictures()
      await p.goBack()
      await checkHome()
    } finally {
      fs.rmSync(site, { recursive: true, force: true })
    }
    await p.goto(indexUrl)
    await p.evaluate(() =>
      localStorage.setItem(
        'yun-blog-1',
        JSON.stringify({
          name: 'Old',
          bio: 'test',
          about: 'test',
          posts: ['技术', '生活', '随笔', '嵌入式开发', '项目实战', 'AI 与工具', '生活随笔'].map(
            (cat, id) => ({
              cat,
              id,
              body: 'legacy',
              date: '2025-01-01',
              title: 'test' + id,
              draft: id === 2,
            }),
          ),
        }),
      ),
    )
    await p.reload()
    for (const [title, cat] of [
      ['test0', '项目开发'],
      ['test1', '日常生活'],
      ['test3', '项目开发'],
      ['test4', '项目开发'],
      ['test5', '学习笔记'],
      ['test6', '日常生活'],
    ]) {
      if ((await p.locator('.post').filter({ hasText: title }).locator('.tag').innerText()) !== cat)
        throw Error('migration')
    }
    if (await p.locator('.post-thumb').count()) throw Error('thumb on text-only post')
    if ((await p.title()) !== "Old's Blog") throw Error('legacy home title')
    await p.setViewportSize({ width: 1360, height: 920 })
    // 在切换当帧采样，避免等待浏览器操作时短动画已结束。
    await p.evaluate(() => {
      document.addEventListener('blog:route', () => {
        queueMicrotask(() => {
          window.headerMotion = document
            .querySelector('header.glass')
            .getAnimations()
            .some((a) => a.id === 'header-fold')
          window.routeTargets = document
            .getAnimations()
            .filter((animation) => animation.id === 'route-entry')
            .map((animation) => animation.effect.target.classList[0])
        })
      })
    })
    await p.emulateMedia({ reducedMotion: 'no-preference' })
    const fullHeight = (await p.locator('header.glass').boundingBox()).height
    await p.evaluate(() => {
      document.addEventListener(
        'blog:route',
        () => {
          for (const a of document.getAnimations().filter((a) => a.id === 'header-fold')) {
            a.pause()
            a.currentTime = a.effect.getTiming().duration * 0.4
          }
        },
        { once: true },
      )
    })
    await p.locator('.post[href="#post-6"]').click()
    await checkArticle('test6')
    if (!(await p.evaluate(() => window.headerMotion))) throw Error('header did not fold')
    const midway = await p.locator('header.glass').boundingBox()
    await p.screenshot({ path: 'artifacts/fold.png', clip: midway })
    await p.evaluate(() =>
      document
        .getAnimations()
        .filter((a) => a.id === 'header-fold')
        .forEach((a) => a.finish()),
    )
    const compactHeight = (await p.locator('header.glass').boundingBox()).height
    if (!(fullHeight > midway.height && midway.height > compactHeight))
      throw Error('header geometry')
    if (!(await p.evaluate(() => window.routeTargets.includes('article-shell'))))
      throw Error('missing article entry')
    await p.locator('.article-bar [data-action="home"]').click()
    await checkHome()
    if (!(await p.evaluate(() => window.routeTargets.includes('hero'))))
      throw Error('missing home entry')
    await p.emulateMedia({ reducedMotion: 'reduce' })
    await p.locator('.post[href="#post-6"]').click()
    await checkArticle('test6')
    if (await p.evaluate(() => window.routeTargets.length)) throw Error('reduced route motion')
    if (await p.evaluate(() => window.headerMotion)) throw Error('reduced header motion')
    await p.setViewportSize({ width: 390, height: 850 })
    await p.locator('.article-bar [data-action="home"]').click()
    await checkHome()
    await p.emulateMedia({ reducedMotion: 'no-preference' })
    // 验证直接访问带 `#post-<id>` 的深链地址时，无需先经过首页即可直接渲染目标文章
    await p.goto('about:blank')
    await p.goto(indexUrl + '#post-6')
    await checkArticle('test6')
    if ((await p.locator('#postView h1').innerText()) !== 'test6') throw Error('deep link title')
    if ((await p.locator('#postView article').innerText()) !== 'legacy')
      throw Error('deep link body')
    if (!(await p.locator('#postView [data-action="edit"]').count()))
      throw Error('local edit action')
    // 访问不存在的文章编号时，在文章路由内展示友好的 404 空状态提示
    await p.evaluate(() => {
      location.hash = '#post-999999'
    })
    await p.locator('.article-missing').waitFor()
    if (!(await p.locator('.article-missing').innerText()).includes('没有找到这篇文章'))
      throw Error('missing post message')
    if (!(await p.locator('#postView').isVisible())) throw Error('missing post view hidden')
    if (await p.locator('.hero').isVisible()) throw Error('hero visible for missing post')
    if (errors.length) throw errors[0]
    await p.evaluate(() => {
      location.hash = '#post-4'
    })
    await checkArticle('test4')
    // 上下篇翻页顺序严格遵循 visible() 的日期/编号倒序：上一篇为 test5，下一篇为 test3
    const pager = p.locator('.article-pager a')
    if ((await pager.count()) !== 2) throw Error('pager count')
    const pagerHrefs = await pager.evaluateAll((links) => links.map((a) => a.getAttribute('href')))
    if (pagerHrefs.join() !== '#post-5,#post-3') throw Error('pager order ' + pagerHrefs)
    if (!(await pager.first().innerText()).includes('test5')) throw Error('prev pager')
    if (!(await pager.last().innerText()).includes('test3')) throw Error('next pager')
    const pagerBox = await p.locator('.article-pager').boundingBox()
    const footBox = await p.locator('.article-foot').boundingBox()
    if (!pagerBox || !footBox || footBox.y < pagerBox.y + pagerBox.height - 1)
      throw Error('pager overlaps article footer')
    await pager.last().click()
    await checkArticle('test3')
    await p.goBack()
    await checkArticle('test4')
    for (const width of [320, 390, 720, 768, 900, 960, 1200, 1360]) {
      await p.setViewportSize({ width, height: 850 })
      if (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth))
        throw Error('legacy article overflow ' + width)
    }
    await p.setViewportSize({ width: 390, height: 850 })
    await click('返回首页')
    await checkHome()
    if ((await p.title()) !== "Old's Blog") throw Error('legacy home title after back')
    // 归档弹窗中的文章条目同样为原生链接：点击后自动关闭弹窗并跳转打开目标文章
    await click('归档')
    const archiveLink = p.locator('#modal .archive').filter({ hasText: 'test5' })
    if ((await archiveLink.evaluate((el) => el.tagName)) !== 'A') throw Error('archive element')
    for (const width of [320, 1200, 390]) {
      await p.setViewportSize({ width, height: 850 })
      const aligned = await archiveLink.evaluate((link) => {
        const dialog = link.closest('dialog')
        const box = dialog.getBoundingClientRect()
        const [category, date] = [...link.querySelectorAll('small')].map((el) =>
          el.getBoundingClientRect(),
        )
        const title = link.querySelector('.archive-title').getBoundingClientRect()
        return (
          Math.abs(box.left + box.width / 2 - innerWidth / 2) < 1 &&
          Math.abs(category.top - date.top) < 2 &&
          Math.abs(category.left - title.left) < 1 &&
          title.top >= date.bottom &&
          dialog.scrollWidth <= dialog.clientWidth
        )
      })
      if (!aligned) throw Error('archive alignment ' + width)
    }
    const archiveHref = await archiveLink.getAttribute('href')
    await archiveLink.click()
    if (await p.locator('#modal').evaluate((dialog) => dialog.open))
      throw Error('archive dialog stayed open')
    await checkArticle('test5')
    if (new URL(p.url()).hash !== archiveHref) throw Error('archive hash mismatch')
    await click('← 返回首页')
    await checkHome()
    await click('写文章')
    await click('草稿箱（1）')
    await p.locator('.archive').click()
    if ((await p.inputValue('#body')) !== 'legacy' || (await p.inputValue('#cat')) !== '日常生活')
      throw Error('draft')
    await p.goto(url.pathToFileURL(process.cwd() + '/site/index.html').href)
    await checkHero(true)
    if (await p.locator('#write').count()) throw Error('public editor')
    await p.screenshot({
      path: 'artifacts/reader-mobile.jpg',
      fullPage: true,
      animations: 'disabled',
      quality: 93,
    })
    await p.setViewportSize({ width: 1360, height: 920 })
    await p.screenshot({
      path: 'artifacts/reader.jpg',
      fullPage: true,
      animations: 'disabled',
      quality: 93,
    })
    const first = p.locator('.post').first()
    if (await first.count()) {
      await first.hover()
      if (
        (await p.evaluate(
          () =>
            matchMedia(
              '(hover:hover) and (pointer:fine) and (prefers-reduced-motion:no-preference)',
            ).matches,
        )) &&
        !(await first.evaluate((card) => card.style.getPropertyValue('--shine-x')))
      )
        throw Error('glass highlight')
      // site/index.html 由 `npm run build:reader` 同步刷新；当存在公开文章时验证点击进入只读文章页且不含编辑入口
      if (await p.locator('#postView').count()) {
        const href = await first.getAttribute('href')
        const title = (await first.locator('h3').innerText()).trim()
        await first.click()
        await checkArticle(title)
        if (new URL(p.url()).hash !== href) throw Error('site post hash')
        if (await p.getByText('编辑文章', { exact: true }).count())
          throw Error('reader edit action')
        if (await p.locator('#postView [data-action="edit"]').count())
          throw Error('reader edit button')
        await p.goBack()
        await checkHome()
      }
    }
    const backup = JSON.stringify({
      name: 'Restore',
      bio: 'backup',
      about: 'backup',
      posts: [
        {
          id: 99,
          title: 'restored image',
          body: '从备份恢复\n\n![恢复图](img:saved)',
          date: '2026-12-27',
          cat: '项目开发',
          draft: false,
          images: { saved: exportedSrc },
        },
      ],
    })
    const context = await b.newContext()
    try {
      const restored = await context.newPage()
      restored.setDefaultTimeout(4000)
      restored.on('dialog', (dialog) => dialog.accept())
      restored.on('pageerror', (e) => errors.push(e))
      await restored.goto(url.pathToFileURL(process.cwd() + '/index.html').href)
      await restored.getByText('关于', { exact: true }).first().click()
      const importChooser = restored.waitForEvent('filechooser')
      await restored.getByText('导入旧博客', { exact: true }).click()
      await (
        await importChooser
      ).setFiles({
        name: 'backup.json',
        mimeType: 'application/json',
        buffer: Buffer.from(backup),
      })
      await restored.locator('.post').first().waitFor()
      const restoredCard = restored.locator('.post').first()
      const restoredThumb = restoredCard.locator('.post-thumb img')
      if ((await restoredThumb.count()) !== 1) throw Error('imported thumb')
      await restoredThumb.scrollIntoViewIfNeeded()
      const restoredThumbInfo = await restoredThumb.evaluate(async (img) => {
        await img.decode()
        return { src: img.getAttribute('src'), alt: img.getAttribute('alt') }
      })
      if (restoredThumbInfo.src !== exportedSrc || restoredThumbInfo.alt !== '')
        throw Error('imported thumb source')
      const restoredHref = await restoredCard.getAttribute('href')
      if (!/^#post-\d+$/.test(restoredHref || '')) throw Error('imported post link')
      await restored.getByText('restored image', { exact: true }).click()
      await restored.locator('#postView article').waitFor()
      if (new URL(restored.url()).hash !== restoredHref) throw Error('imported post hash')
      if (await restored.locator('.hero').isVisible()) throw Error('imported hero')
      if (!(await restored.title()).includes('restored image')) throw Error('imported title')
      const restoredImage = restored.locator('#postView article figure')
      await restoredImage.locator('img').evaluate((img) => img.decode())
      if ((await restoredImage.locator('figcaption').innerText()) !== '恢复图')
        throw Error('imported image')
      // 将正在阅读的文章转为草稿后，应自动退回首页并清空地址栏中的失效 Hash
      await restored.getByText('编辑文章', { exact: true }).click()
      await restored.getByRole('button', { name: '转为草稿', exact: true }).click()
      await restored.locator('.hero').waitFor({ state: 'visible' })
      if (new URL(restored.url()).hash) throw Error('draft post hash')
      if (await restored.locator('#postView').isVisible()) throw Error('draft post view')
      if (await restored.locator('.post').count()) throw Error('draft still published')
      // 在阅读页直接删除已发布文章后，同样应自动退回干净的首页视图
      await restored.getByText('写文章', { exact: true }).click()
      await restored.fill('#title', 'delete me')
      await restored.fill('#body', 'temporary')
      await restored.getByRole('button', { name: '发布文章', exact: true }).click()
      const deleteCard = restored.locator('.post').filter({ hasText: 'delete me' })
      if (await deleteCard.locator('.post-thumb').count()) throw Error('thumb on plain card')
      await restored.locator('.post').filter({ hasText: 'delete me' }).click()
      await restored.locator('#postView article').waitFor()
      await restored.getByText('编辑文章', { exact: true }).click()
      await restored.locator('#remove').click()
      await restored.locator('.hero').waitFor({ state: 'visible' })
      if (new URL(restored.url()).hash) throw Error('deleted article hash')
      if (await restored.locator('#postView').isVisible()) throw Error('deleted article view')
      if (await restored.locator('.post').count()) throw Error('deleted article card')
      // 从草稿箱中删除草稿后，弹窗关闭且首页保持干净无残留
      await restored.getByText('写文章', { exact: true }).click()
      await restored.getByText('草稿箱（1）', { exact: true }).click()
      const draftArchive = restored.locator('#modal .archive')
      if ((await draftArchive.evaluate((el) => el.tagName)) !== 'BUTTON')
        throw Error('draft archive element')
      await draftArchive.click()
      await restored.locator('#remove').click()
      await restored.locator('#modal').waitFor({ state: 'hidden' })
      if (new URL(restored.url()).hash) throw Error('deleted post hash')
      if (await restored.locator('.post').count()) throw Error('deleted post card')
    } finally {
      await context.close()
    }
    // 音乐播放器与长文阅读目录专项测试：覆盖内置歌单、本地音频试听、FLIP 折叠动画、跨页不断音与导出零泄漏
    const wav = (() => {
      const sampleRate = 8000
      const samples = sampleRate * 60
      const data = Buffer.alloc(samples, 0x80)
      const header = Buffer.alloc(44)
      header.write('RIFF', 0)
      header.writeUInt32LE(36 + data.length, 4)
      header.write('WAVE', 8)
      header.write('fmt ', 12)
      header.writeUInt32LE(16, 16)
      header.writeUInt16LE(1, 20)
      header.writeUInt16LE(1, 22)
      header.writeUInt32LE(sampleRate, 24)
      header.writeUInt32LE(sampleRate, 28)
      header.writeUInt16LE(1, 32)
      header.writeUInt16LE(8, 34)
      header.write('data', 36)
      header.writeUInt32LE(data.length, 40)
      return Buffer.concat([header, data])
    })()
    const tocParagraphs = (section, count) =>
      Array.from(
        { length: count },
        (_, index) =>
          section + '正文段落 ' + (index + 1) + '，用于测试长文章滚动、阅读进度与目录跳转。',
      )
    const tocArticleBody = [
      '### 第一节 起点',
      ...tocParagraphs('第一节', 14),
      '### 第二节 推进',
      ...tocParagraphs('第二节', 14),
      '### 第三节 收束',
      ...tocParagraphs('第三节', 10),
    ].join('\n\n')
    const musicContext = await b.newContext({ viewport: { width: 1360, height: 920 } })
    try {
      const music = await musicContext.newPage()
      music.setDefaultTimeout(4000)
      music.on('pageerror', (e) => errors.push(e))
      await music.addInitScript(() => {
        const NativeAudio = window.Audio
        window.__musicAudios = []
        window.Audio = function (...args) {
          const audio = new NativeAudio(...args)
          window.__musicAudios.push(audio)
          return audio
        }
        window.Audio.prototype = NativeAudio.prototype
      })
      await music.goto(indexUrl)
      await music.evaluate(
        (body) =>
          localStorage.setItem(
            'yun-blog-1',
            JSON.stringify({
              name: 'Music',
              bio: 'music test',
              about: 'music test',
              posts: [
                {
                  id: 501,
                  title: '音乐测试文章',
                  body,
                  date: '2026-12-27',
                  cat: '学习笔记',
                  draft: false,
                },
                {
                  id: 502,
                  title: '同名章节',
                  body: [
                    '### 重复',
                    ...body.split('### 第二节')[0].split('\n').slice(1),
                    '### 重复',
                    '结束。',
                  ].join('\n'),
                  date: '2026-12-26',
                  cat: '学习笔记',
                },
                {
                  id: 503,
                  title: '短文',
                  body: '正文',
                  date: '2026-12-25',
                  cat: '学习笔记',
                },
              ],
            }),
          ),
        tocArticleBody,
      )
      await music.reload()
      await music.locator('.post').first().waitFor()
      // 在路由渲染和刷新首帧采样，确认目录外框和各章节分别入场。
      const tocPage = await musicContext.newPage()
      await tocPage.addInitScript(() => {
        function sample() {
          window.shellTiming = document
            .querySelector('.article-shell')
            ?.getAnimations()
            .find((a) => ['route-entry', 'page-entry'].includes(a.id))
            ?.effect.getTiming()
          window.tocEntry = document
            .getAnimations()
            .filter((a) => a.id === 'toc-entry')
            .map((a) => ({
              delay: a.effect.getTiming().delay,
              duration: a.effect.getTiming().duration,
              target: a.effect.target.tagName,
              clip: a.effect.getKeyframes()[0].clipPath,
            }))
        }
        document.addEventListener('DOMContentLoaded', sample)
        document.addEventListener('blog:route', () => queueMicrotask(sample))
      })
      await tocPage.emulateMedia({ reducedMotion: 'no-preference' })
      await tocPage.goto(indexUrl)
      await tocPage.click('.post[href="#post-501"]')
      await tocPage.locator('#articleToc').waitFor()
      async function checkTocEntry() {
        const frames = await tocPage.evaluate(() => window.tocEntry)
        const shell = await tocPage.evaluate(() => window.shellTiming)
        const panel = frames.find((frame) => frame.target === 'SECTION')
        if (
          !shell ||
          panel?.delay !== shell.delay ||
          panel.duration !== shell.duration ||
          frames.some((frame) => frame.delay + frame.duration > shell.delay + shell.duration)
        )
          throw Error('toc not aligned with article')
        const items = frames.filter((frame) => frame.target === 'BUTTON')
        if (
          !frames.some((frame) => frame.target === 'SECTION' && frame.clip) ||
          items.length !== 3 ||
          !(items[0].delay < items[1].delay && items[1].delay < items[2].delay)
        )
          throw Error('missing staggered toc entry')
      }
      await checkTocEntry()
      await tocPage.reload()
      await checkTocEntry()
      // 跨过第二节时，目录应始终指向第三节，不能闪回途经的章节。
      await tocPage.evaluate(() => {
        window.tocChanges = []
        document.addEventListener('scrollend', () => {
          if (window.scrollY > 100) window.jumpEnded = true
        })
        const toc = document.querySelector('#articleToc')
        new MutationObserver(() => {
          window.tocChanges.push(toc.querySelector('.active')?.dataset.target)
        }).observe(toc, { subtree: true, attributeFilter: ['aria-current'] })
      })
      await tocPage.evaluate(() =>
        Promise.all(
          document
            .getAnimations()
            .filter((a) => a.id === 'page-entry' || a.id === 'toc-entry')
            .map((a) => a.finished),
        ),
      )
      await tocPage.click('#articleToc [data-target="sec-2"]')
      await tocPage.waitForFunction(() => window.jumpEnded && window.scrollY > 100)
      const landing = await tocPage.locator('#sec-2').boundingBox()
      if (landing.y < 0 || landing.y > 460)
        throw Error(
          'last section outside reading area: y=' +
            landing.y +
            ' scrollY=' +
            (await tocPage.evaluate(() => window.scrollY)),
        )
      if ((await tocPage.evaluate(() => window.tocChanges.join())) !== 'sec-2')
        throw Error('toc flicker during jump')
      await tocPage.emulateMedia({ reducedMotion: 'reduce' })
      await tocPage.reload()
      if (await tocPage.evaluate(() => window.tocEntry.length)) throw Error('reduced toc motion')
      await tocPage.close()
      const audioState = () =>
        music.evaluate(() => {
          const audio = window.__musicAudios?.[0]
          return audio
            ? {
                paused: audio.paused,
                src: audio.currentSrc,
                duration: audio.duration,
                currentTime: audio.currentTime,
                muted: audio.muted,
                volume: audio.volume,
              }
            : null
        })

      // 1. 桌面端左栏常驻播放器：默认收起歌单抽屉、异步解码专辑封面、展开歌单后显示「本地试听」
      if ((await music.locator('#musicToggle').count()) !== 1) throw Error('music toggle')
      if (await music.locator('#musicPanel').isHidden()) throw Error('desktop music panel hidden')
      if ((await music.locator('#musicFold').getAttribute('aria-expanded')) !== 'true')
        throw Error('music desktop expanded')
      if (
        !(await music.locator('#musicPanel').evaluate((panel) => panel.closest('.rail') !== null))
      )
        throw Error('music panel outside rail')
      const firstTitle = await music.locator('#musicTitle').innerText()
      if (!firstTitle || firstTitle === '暂未添加曲目') throw Error('configured playlist missing')
      const coverImg = music.locator('#musicPanel .music-cover-img')
      await coverImg.waitFor({ state: 'visible' })
      await coverImg.evaluate((img) => img.decode())
      if ((await music.locator('#musicList .music-item').count()) < 4)
        throw Error('configured playlist count')
      if (await music.locator('#musicDrawer').isVisible()) throw Error('music drawer initial open')
      if ((await music.locator('#musicListToggle').getAttribute('aria-expanded')) !== 'false')
        throw Error('music drawer initial expanded')
      if (await music.locator('#musicPick').isVisible())
        throw Error('music picker visible while collapsed')
      await music.click('#musicListToggle')
      await music.locator('#musicDrawer').waitFor({ state: 'visible' })
      if (!(await music.locator('#musicDrawer').isVisible()))
        throw Error('music drawer does not open')
      if ((await music.locator('#musicListToggle').getAttribute('aria-expanded')) !== 'true')
        throw Error('music drawer expanded')
      if (await music.locator('#musicPick').isHidden()) throw Error('music picker hidden')
      const pickButton = music.getByRole('button', { name: '本地试听', exact: true })
      if ((await pickButton.count()) !== 1) throw Error('music pick button')
      if (await music.locator('audio').count()) throw Error('audio element in DOM')
      // 桌面端点击 #musicFold 仅切换展开/紧凑迷你形态，绝不会把左栏播放器整块隐藏；且连点中途可平滑反向折叠
      const fold = music.locator('#musicPanel .music-head #musicFold')
      if ((await fold.getAttribute('aria-label')) !== '收起播放器') throw Error('fold label')
      const foldPosition = () =>
        fold.evaluate((button) => [button.offsetLeft, button.offsetTop].join())
      const expandedPosition = await foldPosition()
      await music.click('#musicFold')
      if (
        (await fold.getAttribute('aria-label')) !== '展开播放器' ||
        (await foldPosition()) !== expandedPosition
      )
        throw Error('fold control moved or mislabeled')
      if (await music.locator('#musicPanel').isHidden()) throw Error('desktop toggle hid the panel')
      if (
        !(await music
          .locator('#musicPanel')
          .evaluate((panel) => panel.classList.contains('is-compact')))
      )
        throw Error('desktop compact mode')
      if ((await music.locator('#musicFold').getAttribute('aria-expanded')) !== 'false')
        throw Error('desktop compact expanded')
      await music.click('#musicFold')
      if (
        await music
          .locator('#musicPanel')
          .evaluate((panel) => panel.classList.contains('is-compact'))
      )
        throw Error('desktop expand mode')
      if ((await music.locator('#musicFold').getAttribute('aria-expanded')) !== 'true')
        throw Error('desktop expanded')
      // 在歌单打开的状态下中途打断并反向触发折叠动画，验证圆角、最终高度与 inert 状态均无异常
      await fold.evaluate(async (button) => {
        const panel = button.closest('#musicPanel')
        const settle = () => Promise.all(panel.getAnimations().map((a) => a.finished))
        await settle()
        const height = panel.offsetHeight
        const radius = () => getComputedStyle(panel).borderRadius
        const expandedRadius = radius()
        button.click()
        await settle()
        if (radius() !== expandedRadius || panel.offsetHeight >= height)
          throw Error('compact player geometry')
        button.click()
        await settle()
        button.click()
        await new Promise(requestAnimationFrame)
        if (radius() !== expandedRadius) throw Error('player radius changed during fold')
        button.click()
        await settle()
        if (
          panel.offsetHeight !== height ||
          panel.scrollHeight > panel.clientHeight + 1 ||
          button.getAttribute('aria-expanded') !== 'true' ||
          document.querySelector('#musicDrawer').inert
        )
          throw Error('interrupted player fold')
      })

      // 2. 注入内存生成的 60 秒静音 WAV 音频，在后续所有路由跳转、断点缩放与页面导出过程中持续播放不中断
      const chooserPromise = music.waitForEvent('filechooser')
      await pickButton.click()
      const chooser = await chooserPromise
      if (!chooser.isMultiple()) throw Error('music picker multiple')
      await chooser.setFiles({ name: 'chime.wav', mimeType: 'audio/wav', buffer: wav })
      await music.waitForFunction(
        () => document.querySelector('#musicTitle')?.textContent === 'chime',
      )
      await music.waitForFunction(() => {
        const audio = window.__musicAudios?.[0]
        return audio && Number.isFinite(audio.duration) && audio.duration > 0
      })
      await music.waitForFunction(() => !document.querySelector('#musicSeek').disabled)
      if (!(await music.locator('#musicArtist').innerText()).includes('本地音频'))
        throw Error('music local artist')
      if (!(await music.locator('#musicDuration').innerText()).includes('01:00'))
        throw Error('music duration label')
      if ((await music.locator('#musicList .music-item.is-current').count()) !== 1)
        throw Error('music playlist highlight')
      if (!(await audioState()).paused) {
        await music.click('#musicPlay')
        await music.waitForFunction(() => window.__musicAudios?.[0]?.paused)
      }
      await music.waitForFunction(
        () => !document.querySelector('#musicToggle').classList.contains('is-playing'),
      )
      await music.click('#musicPlay')
      await music.waitForFunction(
        () => window.__musicAudios?.[0] && !window.__musicAudios[0].paused,
      )
      await music.locator('#musicPanel.is-playing').waitFor()
      if ((await music.locator('#musicPlay').getAttribute('aria-label')) !== '暂停')
        throw Error('music pause label')
      if (await music.locator('audio').count()) throw Error('audio element inserted')
      await music.click('#musicPlay')
      await music.waitForFunction(() => window.__musicAudios?.[0]?.paused)
      await music.waitForFunction(
        () => !document.querySelector('#musicToggle').classList.contains('is-playing'),
      )
      if ((await music.locator('#musicPlay').getAttribute('aria-label')) !== '播放')
        throw Error('music play label')

      // 3. 验证进度条拖拽定位、静音切换与音量滑块联动
      await music.locator('#musicSeek').evaluate((el) => {
        el.value = '50'
        el.dispatchEvent(new Event('input', { bubbles: true }))
      })
      const seekState = await music.evaluate(() => {
        const audio = window.__musicAudios[0]
        const seek = document.querySelector('#musicSeek')
        return {
          currentTime: audio.currentTime,
          duration: audio.duration,
          progress: seek.style.getPropertyValue('--progress'),
          value: Number(seek.value),
        }
      })
      if (Math.abs(seekState.currentTime - seekState.duration / 2) > 0.06)
        throw Error('music seek time ' + seekState.currentTime)
      if (seekState.value < 49 || parseFloat(seekState.progress) < 49)
        throw Error('music seek progress ' + JSON.stringify(seekState))
      await music.click('#musicMute')
      if (!(await audioState()).muted) throw Error('music mute')
      if ((await music.locator('#musicMute').getAttribute('aria-pressed')) !== 'true')
        throw Error('music mute pressed')
      await music.click('#musicMute')
      if ((await audioState()).muted) throw Error('music unmute')
      await music.locator('#musicVolume').evaluate((el) => {
        el.value = '0.35'
        el.dispatchEvent(new Event('input', { bubbles: true }))
      })
      if (Math.abs((await audioState()).volume - 0.35) > 0.02) throw Error('music volume')
      if (Number(await music.locator('#musicVolume').inputValue()) !== 0.35)
        throw Error('music volume slider')

      // 4. 切入文章路由：验证播放器自动折叠为紧凑态、桌面左栏与移动端折叠目录跳转、阅读进度条推进且全程不断音
      await music.click('#musicPlay')
      await music.waitForFunction(
        () => window.__musicAudios?.[0] && !window.__musicAudios[0].paused,
      )
      const beforeNavigation = await audioState()
      await music.evaluate(() => {
        window.__musicAudios[0].addEventListener('pause', () => {
          window.__unexpectedPause = true
        })
      })
      await music.getByText('音乐测试文章', { exact: true }).click()
      await music.locator('#postView article').waitFor()
      if (new URL(music.url()).hash !== '#post-501') throw Error('music article route')
      if ((await audioState()).paused) throw Error('music paused in article')
      if ((await music.evaluate(() => window.__musicAudios.length)) !== 1)
        throw Error('multiple audio instances')
      if (!(await music.evaluate(() => document.body.classList.contains('is-article'))))
        throw Error('music article body class')
      if (await music.locator('#musicPanel').isHidden()) throw Error('article music panel hidden')
      if (
        !(await music
          .locator('#musicPanel')
          .evaluate((panel) => panel.classList.contains('is-compact')))
      )
        throw Error('article music not compact')
      if ((await music.locator('#musicFold').getAttribute('aria-expanded')) !== 'false')
        throw Error('article compact expanded')
      if (!/约 \d+ 分钟阅读/.test(await music.locator('.article-head .meta').innerText()))
        throw Error('article reading time')
      if (
        !(await music
          .locator('#musicToggle')
          .evaluate((button) => button.classList.contains('is-playing')))
      )
        throw Error('music toggle in article')
      // 验证桌面端根据正文 h3 小节自动渲染左栏目录，点击章节平滑滚动到位并更新激活高亮
      if (await music.locator('#articleToc').isHidden()) throw Error('desktop toc hidden')
      const tocButtons = music.locator('#articleToc [data-action="scrollToSection"]')
      if ((await tocButtons.count()) !== 3) throw Error('desktop toc count')
      if (!(await tocButtons.nth(1).innerText()).includes('第二节'))
        throw Error('desktop toc label')
      if (await music.locator('.article-toc-mobile').isVisible())
        throw Error('mobile toc visible on desktop')
      if (await music.locator('#readProgress').isHidden()) throw Error('article progress hidden')
      await music.evaluate(() => scrollTo(0, 0))
      await tocButtons.nth(1).click()
      await music.waitForFunction(
        () => Math.abs(document.getElementById('sec-1').getBoundingClientRect().top - 18) < 2,
      )
      await music.waitForFunction(
        () => document.querySelector('#articleToc button.active')?.dataset.target === 'sec-1',
      )
      const progressWidth = await music
        .locator('#readProgress span')
        .evaluate((bar) => parseFloat(bar.style.width))
      if (!(progressWidth > 0)) throw Error('progress did not advance ' + progressWidth)
      const activeHeading = await music.locator('#postView .note h3#sec-1').evaluate((heading) => ({
        top: heading.getBoundingClientRect().top,
        viewport: innerHeight,
      }))
      if (activeHeading.top < 0 || activeHeading.top > activeHeading.viewport * 0.6)
        throw Error('toc jump did not land on section ' + activeHeading.top)
      await music.click('#musicFold')
      if (
        await music
          .locator('#musicPanel')
          .evaluate((panel) => panel.classList.contains('is-compact'))
      )
        throw Error('article player did not expand')
      if ((await music.locator('#musicFold').getAttribute('aria-expanded')) !== 'true')
        throw Error('article expanded aria')
      // 跨 960px 断点缩放到移动端视口：左栏播放器自动切为隐藏弹出层、目录切为移动端折叠抽屉，音频实例保持播放
      await music.setViewportSize({ width: 390, height: 850 })
      await music.locator('#musicPanel').waitFor({ state: 'hidden' })
      if (!(await music.locator('#musicPanel').isHidden()))
        throw Error('mobile popup visible after resize')
      if ((await audioState()).paused) throw Error('music paused after mobile resize')
      if ((await music.evaluate(() => window.__musicAudios.length)) !== 1)
        throw Error('multiple audio instances after resize')
      if (await music.locator('#articleToc').isVisible())
        throw Error('desktop toc visible on mobile')
      const mobileToc = music.locator('.article-toc-mobile')
      if (!(await mobileToc.isVisible())) throw Error('mobile toc hidden')
      await mobileToc.locator('summary').click()
      if (!(await mobileToc.evaluate((details) => details.open)))
        throw Error('mobile toc did not open')
      const mobileTocButtons = mobileToc.locator('[data-action="scrollToSection"]')
      if ((await mobileTocButtons.count()) !== 3) throw Error('mobile toc count')
      await music.evaluate(() => scrollTo(0, 0))
      await mobileTocButtons.nth(2).click()
      await music.waitForFunction(() => window.scrollY > 100)
      await music.waitForFunction(
        () =>
          document.querySelector('.article-toc-mobile button.active')?.dataset.target === 'sec-2',
      )
      if (await mobileToc.evaluate((details) => details.open))
        throw Error('mobile toc stayed open after jump')
      // 移动端悬浮播放器交互：点击音符打开、按 Escape 关闭、重开、点关闭叉号及点击面板外部关闭
      await music.evaluate(() => scrollTo(0, 0))
      await music.click('#musicToggle')
      if (await music.locator('#musicPanel').isHidden()) throw Error('mobile music did not open')
      if ((await music.locator('#musicToggle').getAttribute('aria-expanded')) !== 'true')
        throw Error('mobile music expanded')
      if (
        await music
          .locator('#musicPanel')
          .evaluate((panel) => panel.classList.contains('is-compact'))
      )
        throw Error('mobile panel compact')
      await music.keyboard.press('Escape')
      await music.locator('#musicPanel').waitFor({ state: 'hidden' })
      if (!(await music.locator('#musicPanel').isHidden())) throw Error('music escape close')
      if ((await music.locator('#musicToggle').getAttribute('aria-expanded')) !== 'false')
        throw Error('music escape expanded')
      if ((await audioState()).paused) throw Error('music paused after escape')
      if (
        !(await music
          .locator('#musicToggle')
          .evaluate((button) => button.classList.contains('is-playing')))
      )
        throw Error('music toggle after escape')
      await music.click('#musicToggle')
      if (!(await music.locator('#musicPanel').isVisible())) throw Error('music mobile reopen')
      if (await fold.isVisible()) throw Error('duplicate mobile fold button')
      await music.click('#musicPanel .music-close')
      await music.locator('#musicPanel').waitFor({ state: 'hidden' })
      if (await music.locator('#musicPanel').isVisible()) throw Error('mobile close button')
      await music.click('#musicToggle')
      await music.locator('header.glass').click({ position: { x: 120, y: 5 } })
      await music.locator('#musicPanel').waitFor({ state: 'hidden' })
      if (!(await music.locator('#musicPanel').isHidden())) throw Error('music outside close')
      if ((await audioState()).paused) throw Error('music paused after outside click')
      // 切回桌面端视口后，文章页播放器自动恢复为左栏紧凑迷你形态
      await music.setViewportSize({ width: 1360, height: 920 })
      await music.locator('#musicPanel').waitFor({ state: 'visible' })
      if (await music.locator('#musicPanel').isHidden()) throw Error('desktop article panel hidden')
      if (
        !(await music
          .locator('#musicPanel')
          .evaluate((panel) => panel.classList.contains('is-compact')))
      )
        throw Error('desktop article panel not compact')
      if ((await music.locator('#musicFold').getAttribute('aria-expanded')) !== 'false')
        throw Error('desktop article compact aria')
      await music.getByText('返回首页', { exact: true }).click()
      await music.locator('.hero').waitFor({ state: 'visible' })
      if ((await audioState()).paused) throw Error('music paused back home')
      if (
        !(await music
          .locator('#musicToggle')
          .evaluate((button) => button.classList.contains('is-playing')))
      )
        throw Error('music toggle back home')
      if (await music.locator('#articleToc').isVisible()) throw Error('toc visible back home')
      if (await music.locator('#readProgress').isVisible())
        throw Error('progress visible back home')
      if (
        await music
          .locator('#musicPanel')
          .evaluate((panel) => panel.classList.contains('is-compact'))
      )
        throw Error('home player still compact')
      if ((await music.locator('#musicFold').getAttribute('aria-expanded')) !== 'true')
        throw Error('home player not expanded')

      // 在包含重复同名标题与无标题的文章间来回快速切换，验证目录不会残留旧条目且进度条随异步图片撑高自动重算
      for (const id of [502, 503, 502, 503]) {
        await music.evaluate((id) => {
          location.hash = 'post-' + id
        }, id)
        await music.locator('#postView h1', { hasText: id === 502 ? '同名章节' : '短文' }).waitFor()
        if ((await tocButtons.count()) !== (id === 502 ? 2 : 0)) throw Error('stale toc')
      }
      await music.waitForFunction(
        () => document.querySelector('#readProgress span').style.width === '100%',
      )
      await music.evaluate(() => {
        const img = new Image()
        document.querySelector('.note').append(img)
        img.src =
          'data:image/svg+xml,' +
          encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="1800"/>')
      })
      await music.waitForFunction(
        () => document.querySelector('#readProgress span').style.width === '0%',
      )
      await music.evaluate(() => {
        location.hash = 'post-502'
      })
      await tocButtons.nth(1).click()
      await music.waitForFunction(
        () =>
          document.querySelector('#readProgress span').style.width === '100%' &&
          document.querySelector('#articleToc button.active')?.dataset.target === 'sec-1',
      )
      await music.locator('header [data-action="about"]').click()
      const tocDownload = music.waitForEvent('download')
      await music.getByText('导出阅读版网页', { exact: true }).click()
      const tocHtml = fs.readFileSync(await (await tocDownload).path(), 'utf8')
      if (
        !/<section id="articleToc"[^>]*hidden[^>]*><\/section>/.test(tocHtml) ||
        !tocHtml.includes('<section id="postView" hidden=""></section>')
      )
        throw Error('live toc leaked into export')
      await music.keyboard.press('Escape')
      await music.locator('header nav [data-action="home"]').click()

      // 5. 验证桌面常驻态与移动端展开态在各种横竖屏尺寸下均保持在视口之内且无横向溢出
      for (const width of [1200, 1360]) {
        await music.setViewportSize({ width, height: 850 })
        if (await music.locator('#musicPanel').isHidden())
          throw Error('desktop music hidden ' + width)
        if (await music.evaluate(() => document.documentElement.scrollWidth > innerWidth))
          throw Error('music overflow ' + width)
      }
      await music.setViewportSize({ width: 390, height: 850 })
      await music.locator('#musicPanel').waitFor({ state: 'hidden' })
      await music.click('#musicToggle')
      await music.locator('#musicPanel').waitFor({ state: 'visible' })
      if (await music.locator('#musicDrawer').isHidden()) await music.click('#musicListToggle')
      for (const [width, height] of [
        [320, 568],
        [375, 667],
        [667, 320],
        ...[320, 390, 720, 768, 900, 960].map((w) => [w, 850]),
      ]) {
        await music.setViewportSize({ width, height })
        await music.waitForFunction(() => {
          const box = document.querySelector('#musicPanel').getBoundingClientRect()
          return box.top >= 0 && box.bottom <= innerHeight - 10 && box.height > 0
        })
        if (await music.locator('#musicPanel').isHidden()) throw Error('music hidden ' + width)
        if (await music.evaluate(() => document.documentElement.scrollWidth > innerWidth))
          throw Error('music overflow ' + width)
      }
      await music.setViewportSize({ width: 1360, height: 920 })
      await music.locator('#musicPanel').waitFor({ state: 'visible' })

      // 6. 在播放器处于紧凑态且加载了本地 blob 音频时导出阅读版：验证导出 HTML 纯净无运行态类名或 blob: 泄漏，且不打断当前播放
      await music.click('#musicFold')
      if (
        !(await music
          .locator('#musicPanel')
          .evaluate((panel) => panel.classList.contains('is-compact')))
      )
        throw Error('music compact before export')
      await music.getByText('关于', { exact: true }).first().click()
      await music.locator('#modal').waitFor()
      if (!(await music.locator('#musicPanel').isVisible())) throw Error('music visible for export')
      const musicDownload = music.waitForEvent('download')
      await music.getByText('导出阅读版网页', { exact: true }).click()
      const musicExport = fs.readFileSync(await (await musicDownload).path(), 'utf8')
      const musicExportPanel = musicExport.match(/<aside id="musicPanel"[^>]*>([\s\S]*?)<\/aside>/)
      if (!musicExportPanel) throw Error('music panel missing from export')
      if (musicExportPanel[1].trim()) throw Error('music panel not cleared in export')
      if (!/\bhidden(?:="")?(?:\s|>)/.test(musicExportPanel[0]))
        throw Error('music panel not hidden in export')
      if (/is-playing|is-compact|is-expanded|is-list-open|is-open/.test(musicExportPanel[0]))
        throw Error('music panel state leaked in export')
      const musicExportToggle = musicExport.match(/<button[^>]*id="musicToggle"[^>]*>/)
      if (!musicExportToggle) throw Error('music toggle missing from export')
      if (/is-playing/.test(musicExportToggle[0])) throw Error('music toggle playing in export')
      if (!/aria-expanded="false"/.test(musicExportToggle[0]))
        throw Error('music toggle expanded in export')
      if (musicExport.includes('blob:')) throw Error('export still contains a blob URL')
      if ((await audioState()).paused) throw Error('music paused by export')
      const afterNavigation = await audioState()
      if (
        afterNavigation.src !== beforeNavigation.src ||
        afterNavigation.currentTime <= beforeNavigation.currentTime ||
        (await music.evaluate(() => window.__unexpectedPause || window.__musicAudios.length !== 1))
      )
        throw Error('playback interrupted during navigation')
    } finally {
      await musicContext.close()
    }
    // 7. IndexedDB 二进制持久化、旧数据迁移与本地目录直写（File System Access API）端到端测试
    const storageContext = await b.newContext({ viewport: { width: 1360, height: 920 } })
    try {
      const sp = await storageContext.newPage()
      sp.setDefaultTimeout(4000)
      sp.on('dialog', (dialog) => dialog.accept())
      sp.on('pageerror', (e) => errors.push(e))
      await sp.addInitScript(() => {
        // 内存模拟 FileSystemDirectoryHandle，完整验证 bindFolder / writeFolderData / readFolderData 闭环
        const makeDir = (name, store) => ({
          kind: 'directory',
          name,
          async queryPermission() {
            return 'granted'
          },
          async requestPermission() {
            return 'granted'
          },
          async getDirectoryHandle(sub, opts) {
            if (!store.dirs.has(sub)) {
              if (!opts?.create) throw new DOMException('NotFound', 'NotFoundError')
              store.dirs.set(sub, { files: new Map(), dirs: new Map() })
            }
            return makeDir(sub, store.dirs.get(sub))
          },
          async getFileHandle(fileName, opts) {
            if (!store.files.has(fileName)) {
              if (!opts?.create) throw new DOMException('NotFound', 'NotFoundError')
              store.files.set(fileName, new Blob([]))
            }
            return {
              kind: 'file',
              name: fileName,
              async getFile() {
                const blob = store.files.get(fileName)
                return new File([blob], fileName, { type: blob.type || 'application/octet-stream' })
              },
              async createWritable() {
                const chunks = []
                return {
                  async write(chunk) {
                    chunks.push(chunk instanceof Blob ? chunk : new Blob([chunk]))
                  },
                  async close() {
                    store.files.set(fileName, new Blob(chunks, { type: chunks[0]?.type || '' }))
                  },
                }
              },
            }
          },
          async *entries() {
            for (const [k] of store.files) yield [k, { kind: 'file', name: k }]
            for (const [k] of store.dirs) yield [k, { kind: 'directory', name: k }]
          },
          async removeEntry(entryName) {
            store.files.delete(entryName)
            store.dirs.delete(entryName)
          },
        })
        window.__mockFs = { files: new Map(), dirs: new Map() }
        window.showDirectoryPicker = async () => makeDir('blog-data', window.__mockFs)
      })
      await sp.goto(indexUrl)
      // 注入旧版 localStorage 带图数据，刷新后验证自动迁移至 IndexedDB 并清空旧键
      await sp.evaluate((src) => {
        localStorage.setItem(
          'yun-blog-1',
          JSON.stringify({
            name: 'IDBUser',
            bio: 'idb bio',
            about: 'idb about',
            posts: [
              {
                id: 701,
                title: 'IDB迁移文章',
                body: '带图正文\n\n![迁移图](img:m1)',
                date: '2026-12-28',
                cat: '学习笔记',
                draft: false,
                images: { m1: src },
              },
            ],
          }),
        )
      }, exportedSrc)
      await sp.reload()
      await sp.waitForFunction(() => localStorage.getItem('yun-blog-1') === null)
      const idbState = await sp.evaluate(
        () =>
          new Promise((resolve, reject) => {
            const req = indexedDB.open('yun-blog-db', 1)
            req.onsuccess = () => {
              const db = req.result
              const tx = db.transaction(['state', 'blobs'], 'readonly')
              const stateReq = tx.objectStore('state').get('blog')
              const keysReq = tx.objectStore('blobs').getAllKeys()
              tx.oncomplete = () =>
                resolve({
                  postCount: stateReq.result?.posts?.length || 0,
                  blobCount: keysReq.result?.length || 0,
                })
              tx.onerror = () => reject(tx.error)
            }
            req.onerror = () => reject(req.error)
          }),
      )
      if (idbState.postCount !== 1 || idbState.blobCount !== 1)
        throw Error('IDB migration failed ' + JSON.stringify(idbState))
      // 再刷新一次：验证冷启动直接从 IndexedDB 恢复二进制 Blob，通过 blob: URL 正常渲染缩略图
      await sp.reload()
      const idbThumb = sp
        .locator('.post')
        .filter({ hasText: 'IDB迁移文章' })
        .locator('.post-thumb img')
      await idbThumb.waitFor({ state: 'visible' })
      const thumbDecoded = await idbThumb.evaluate(async (img) => {
        await img.decode()
        return img.naturalWidth > 0 && img.getAttribute('src')?.startsWith('blob:')
      })
      if (!thumbDecoded) throw Error('IDB blob thumb did not decode')
      await sp.getByText('关于', { exact: true }).first().click()
      if (!(await sp.locator('.storage-card').innerText()).includes('IndexedDB'))
        throw Error('storage card missing IndexedDB status')
      // 绑定模拟本地目录，验证 blog.json 与二进制 images/* 文件均已直写落盘
      await sp.getByRole('button', { name: '绑定本地目录', exact: true }).click()
      await sp.waitForFunction(() => window.__mockFs.files.has('blog.json'))
      const fsCheck = await sp.evaluate(async () => {
        const json = JSON.parse(await window.__mockFs.files.get('blog.json').text())
        const imgDir = window.__mockFs.dirs.get('images')
        return {
          posts: json.posts.length,
          imgRef: json.posts[0]?.images?.m1 || '',
          imgFileCount: imgDir ? imgDir.files.size : 0,
        }
      })
      if (
        fsCheck.posts !== 1 ||
        !/^images\/[0-9a-f]{16}\.png$/.test(fsCheck.imgRef) ||
        fsCheck.imgFileCount !== 1
      )
        throw Error('local folder write failed ' + JSON.stringify(fsCheck))
      // 在 IDB blob 模式下导出阅读版：必须将 blob: 图片还原为 data:image/png;base64,... 且不含任何 blob:
      const idbExport = sp.waitForEvent('download')
      await sp.getByRole('button', { name: '导出阅读版网页', exact: true }).click()
      const idbExportHtml = fs.readFileSync(await (await idbExport).path(), 'utf8')
      if (idbExportHtml.includes('blob:')) throw Error('IDB export leaked blob URL')
      if (!idbExportHtml.includes('data:image/png;base64,'))
        throw Error('IDB export missing resolved base64 image')
      await sp.keyboard.press('Escape')

      // 8. 代码窗口专项测试：短代码紧凑自适应、长代码固定最大高度横纵滚动、顶部栏固定不滚走、一键复制纯代码
      const longLines = Array.from(
        { length: 28 },
        (_, i) =>
          `const line_${String(i + 1).padStart(2, '0')} = "${'A'.repeat(110)}" // 横向与纵向滚动测试`,
      ).join('\n')
      await sp.click('#write')
      await sp.fill('#title', '代码窗口测试')
      await sp.fill(
        '#body',
        '短代码：\n\n```python\nx = 1\n```\n\n长代码：\n\n```js\n' + longLines + '\n```',
      )
      await sp.getByRole('button', { name: '发布文章', exact: true }).click()
      await sp.getByText('代码窗口测试', { exact: true }).click()
      await sp.locator('#postView .code-block').nth(1).waitFor()
      const codeMetrics = await sp.evaluate(() => {
        const [shortBlock, longBlock] = [...document.querySelectorAll('#postView .code-block')]
        const shortPre = shortBlock.querySelector('pre')
        const longPre = longBlock.querySelector('pre')
        const head = longBlock.querySelector('.code-head')
        const beforeHead = head.getBoundingClientRect()
        longPre.scrollTop = 140
        longPre.scrollLeft = 90
        const afterHead = head.getBoundingClientRect()
        return {
          shortHeight: shortPre.clientHeight,
          shortVScroll: shortPre.scrollHeight > shortPre.clientHeight + 1,
          longHeight: longPre.clientHeight,
          longScrollHeight: longPre.scrollHeight,
          longScrollWidth: longPre.scrollWidth,
          longClientWidth: longPre.clientWidth,
          scrolledTop: longPre.scrollTop,
          scrolledLeft: longPre.scrollLeft,
          headPinned:
            Math.abs(beforeHead.top - afterHead.top) < 0.5 &&
            Math.abs(beforeHead.left - afterHead.left) < 0.5,
          langLabel: head.querySelector('.code-lang').textContent,
        }
      })
      if (codeMetrics.shortHeight > 90 || codeMetrics.shortVScroll)
        throw Error('short code block not compact ' + JSON.stringify(codeMetrics))
      if (
        codeMetrics.longHeight > 322 ||
        codeMetrics.longHeight < 280 ||
        codeMetrics.longScrollHeight <= codeMetrics.longHeight + 150 ||
        codeMetrics.longScrollWidth <= codeMetrics.longClientWidth + 80 ||
        codeMetrics.scrolledTop < 100 ||
        codeMetrics.scrolledLeft < 50 ||
        !codeMetrics.headPinned ||
        codeMetrics.langLabel !== 'js'
      )
        throw Error(
          'long code window scroll or pinned header failed ' + JSON.stringify(codeMetrics),
        )
      const copyBtn = sp
        .locator('#postView .code-block')
        .first()
        .locator('[data-action="copyCode"]')
      await copyBtn.click()
      await sp
        .locator('#postView .code-block')
        .first()
        .locator('[data-action="copyCode"].is-copied', { hasText: '已复制' })
        .waitFor()
    } finally {
      await storageContext.close()
    }
    if (errors.length) throw errors[0]
    console.log('Blog smoke tests passed')
  } finally {
    await b.close()
  }
})()
