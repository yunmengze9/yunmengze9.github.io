const { chromium } = require('playwright')
const fs = require('fs'),
  url = require('url')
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
    await click('发布文章')
    await click('hello')
    await click('编辑文章')
    await p.fill('#title', 'updated')
    await click('更新文章')
    await click('写文章')
    await p.fill('#title', 'secret123')
    await p.fill('#body', 'onlydraft')
    await click('存草稿')
    await click('关于')
    const d = p.waitForEvent('download')
    await click('导出阅读版网页')
    const f = await (await d).path()
    if (fs.readFileSync(f, 'utf8').includes('secret123')) throw Error('private')
    await p.goto('about:blank')
    await p.setContent(fs.readFileSync(f, 'utf8'))
    await checkHero()
    await p.click('[aria-label="搜索文章"]')
    await p.fill('#query', 'updated')
    if ((await p.locator('.archive').count()) !== 1) throw Error('search')
    await p.locator('.archive').click()
    if ((await p.locator('dialog article').innerText()) !== '<test>') throw Error('exported text')
    await p.goBack()
    await p.goto(url.pathToFileURL(process.cwd() + '/index.html').href)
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
      await first.click()
      await p.locator('dialog article').waitFor()
      if (await p.getByText('编辑文章', { exact: true }).count()) throw Error('reader edit action')
    }
    if (errors.length) throw errors[0]
    console.log('Blog smoke tests passed')
  } finally {
    await b.close()
  }
})()
