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
    const checkHero = async () => {
      const size = await p.locator('img.art').evaluate(async (img) => {
        await img.decode()
        return [img.naturalWidth, img.naturalHeight, img.src.startsWith('data:image/svg+xml;')]
      })
      if (size.join() !== '2172,724,true') throw Error('missing offline banner')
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
    await p.goto(url.pathToFileURL(process.cwd() + '/index.html').href)
    await checkHero()
    await p.waitForTimeout(450)
    await p.screenshot({ path: 'artifacts/preview.jpg', fullPage: true, quality: 93 })
    await p.setViewportSize({ width: 390, height: 850 })
    await p.screenshot({ path: 'artifacts/mobile.jpg' })
    await p.click('#listView')
    await p.locator('#posts.list').waitFor()
    await p.click('#grid')
    for (const width of [320, 390, 720, 768, 900, 1200]) {
      await p.setViewportSize({ width, height: 850 })
      if (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth))
        throw Error('overflow ' + width)
    }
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
    // A tEXt chunk stands in for metadata that must not reach the public page.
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
    const helloLink = await helloCard.getAttribute('href')
    if (!/^#post-\d+$/.test(helloLink || '')) throw Error('post link ' + helloLink)
    await click('hello')
    await checkArticle('hello')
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
    for (const width of [320, 390, 720, 768, 900, 1200, 1360]) {
      await p.setViewportSize({ width, height: 850 })
      if (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth))
        throw Error('article overflow ' + width)
    }
    await p.setViewportSize({ width: 390, height: 850 })
    await click('返回首页')
    await checkHome()
    if ((await p.title()) !== "Yun's Blog") throw Error('home title after back')
    // What the publish script does: pictures move out of the page into site/images/.
    const site = fs.mkdtempSync(path.join(os.tmpdir(), 'blog-site-'))
    try {
      const out = externalize(exportedHtml)
      if (out.files.size !== 2 || JSON.stringify(readPublished(out.html)).includes('data:image'))
        throw Error('externalize')
      fs.writeFileSync(path.join(site, 'index.html'), out.html)
      fs.copyFileSync('site/preview.jpg', path.join(site, 'preview.jpg'))
      syncImages(site, out.files, out.snapshot)
      verifyFiles(site)
      await p.goto(url.pathToFileURL(path.join(site, 'index.html')).href)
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
    if ((await p.title()) !== "Old's Blog") throw Error('legacy home title')
    // Directly loading an article address renders the article without visiting home first.
    await p.goto('about:blank')
    await p.goto(indexUrl + '#post-6')
    await checkArticle('test6')
    if ((await p.locator('#postView h1').innerText()) !== 'test6') throw Error('deep link title')
    if ((await p.locator('#postView article').innerText()) !== 'legacy')
      throw Error('deep link body')
    if (!(await p.locator('#postView [data-action="edit"]').count()))
      throw Error('local edit action')
    // Unknown ids show a friendly empty state on the article route.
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
    // Pagination follows visible() order: prev = test5, next = test3.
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
    for (const width of [320, 390, 720]) {
      await p.setViewportSize({ width, height: 850 })
      if (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth))
        throw Error('legacy article overflow ' + width)
    }
    await p.setViewportSize({ width: 390, height: 850 })
    await click('返回首页')
    await checkHome()
    if ((await p.title()) !== "Old's Blog") throw Error('legacy home title after back')
    // Archive results are links too: choosing one closes the dialog and opens the article.
    await click('归档')
    const archiveLink = p.locator('#modal .archive').filter({ hasText: 'test5' })
    if ((await archiveLink.evaluate((el) => el.tagName)) !== 'A') throw Error('archive element')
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
    await checkHero()
    if (await p.locator('#write').count()) throw Error('public editor')
    await p.setViewportSize({ width: 1360, height: 920 })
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
      // This snapshot is refreshed by `npm run build:reader`; fresh reader exports are
      // covered above, so only click through when the snapshot has the article view.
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
      // Converting the open article to a draft returns to home and clears the hash.
      await restored.getByText('编辑文章', { exact: true }).click()
      await restored.getByRole('button', { name: '转为草稿', exact: true }).click()
      await restored.locator('.hero').waitFor({ state: 'visible' })
      if (new URL(restored.url()).hash) throw Error('draft post hash')
      if (await restored.locator('#postView').isVisible()) throw Error('draft post view')
      if (await restored.locator('.post').count()) throw Error('draft still published')
      // A published article deleted while it is open also returns to home.
      await restored.getByText('写文章', { exact: true }).click()
      await restored.fill('#title', 'delete me')
      await restored.fill('#body', 'temporary')
      await restored.getByRole('button', { name: '发布文章', exact: true }).click()
      await restored.locator('.post').filter({ hasText: 'delete me' }).click()
      await restored.locator('#postView article').waitFor()
      await restored.getByText('编辑文章', { exact: true }).click()
      await restored.locator('#remove').click()
      await restored.locator('.hero').waitFor({ state: 'visible' })
      if (new URL(restored.url()).hash) throw Error('deleted article hash')
      if (await restored.locator('#postView').isVisible()) throw Error('deleted article view')
      if (await restored.locator('.post').count()) throw Error('deleted article card')
      // Deleting the draft from the draft box also leaves the home view clean.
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
    if (errors.length) throw errors[0]
    console.log('Blog smoke tests passed')
  } finally {
    await b.close()
  }
})()
