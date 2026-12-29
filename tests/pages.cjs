const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { homePage, writePages, verifyPages } = require('../scripts/generate-site.cjs')
const editor = fs.readFileSync('index.html', 'utf8')
const sample = {
  name: 'Yun',
  bio: 'test',
  about: '',
  posts: [
    {
      id: 42,
      slug: 'ai-lab',
      title: 'A & B',
      body: 'Hello <script>你好',
      date: '2026-12-01',
      cat: '学习笔记',
    },
    { id: 3, title: '第二篇', body: '测试正文', date: '2026-11-01', cat: '项目开发' },
  ],
}
async function test() {
  const site = fs.mkdtempSync(path.join(os.tmpdir(), 'blog-pages-'))
  const home = homePage(editor, sample)
  writePages(site, home, sample)
  verifyPages(site, home, sample)
  for (const invalid of [{ slug: '../secret' }, { slug: '3' }, { draft: true }, { id: 3 }]) {
    assert.throws(() =>
      homePage(editor, { ...sample, posts: [{ ...sample.posts[0], ...invalid }, sample.posts[1]] }),
    )
  }
  const browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || (process.platform === 'win32' ? 'msedge' : undefined),
  })
  const root = 'https://blog.test/'
  try {
    for (const javaScriptEnabled of [false, true]) {
      const page = await browser.newPage({ javaScriptEnabled })
      page.setDefaultTimeout(5000)
      const errors = []
      page.on('pageerror', (e) => errors.push(e.message))
      await page.route('**/*', (route) => {
        const address = new URL(route.request().url())
        const rel = address.pathname.slice(1)
        if (address.origin + '/' !== root || !['', 'posts/ai-lab/', 'posts/3/'].includes(rel))
          return route.abort()
        return route.fulfill({ path: path.join(site, rel, 'index.html') })
      })
      await page.goto(root)
      assert.equal(await page.locator('a.post').count(), 2)
      if (javaScriptEnabled) await page.evaluate(() => (window.pageToken = 42))
      await page.locator('a.post').first().click()
      await page.waitForURL(root + 'posts/ai-lab/')
      await page.locator('article.note').waitFor()
      assert.equal(await page.locator('h1').innerText(), 'A & B')
      if (javaScriptEnabled) {
        const line = await page
          .locator('.article-bar a.pill')
          .evaluate((el) => getComputedStyle(el).textDecorationLine)
        assert.equal(line, 'none')
      }
      assert.match(await page.locator('article.note').innerText(), /Hello <script>你好/)
      await page.locator('a.pager-card').click()
      await page.waitForURL(root + 'posts/3/')
      if (javaScriptEnabled) {
        assert.equal(await page.evaluate(() => window.pageToken), 42)
        await page.goBack()
        await page.waitForURL(root + 'posts/ai-lab/')
        await page.goForward()
        await page.waitForURL(root + 'posts/3/')
      }
      await page.reload()
      assert.equal(await page.locator('article.note').innerText(), '测试正文')
      await page.locator('.article-bar [data-action="home"]').click()
      await page.waitForURL(root)
      if (javaScriptEnabled) {
        await page.goto(root + '#post-42')
        await page.waitForURL(root + 'posts/ai-lab/')
        await page.reload()
        assert.equal(await page.locator('h1').innerText(), 'A & B')
        await page.locator('nav [data-action="archive"]').click()
        await page.locator('a.archive').last().click()
        await page.waitForURL(root + 'posts/3/')
      }
      assert.deepEqual(errors, [])
      await page.close()
    }
    const empty = { ...sample, posts: [] }
    writePages(site, homePage(editor, empty), empty)
    assert.deepEqual(fs.readdirSync(path.join(site, 'posts')), [])
    console.log('Static pages and navigation passed')
  } finally {
    await browser.close()
    fs.rmSync(site, { recursive: true, force: true })
  }
}
test().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
