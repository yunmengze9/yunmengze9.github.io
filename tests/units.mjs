import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { note, summary, stripImages } from '../src/js/format.js'

const require = createRequire(import.meta.url)
const { externalize, syncImages, verifyImages } = require('../scripts/site-images.cjs')
const png = 'data:image/png;base64,iVBORw0KGgo='
const count = (html, pattern) => (html.match(pattern) || []).length

// Rendering
assert.match(note('![丢失](img:nope)'), /<p class="note-missing">图片缺失：丢失<\/p>/)
assert.match(note('看 ![丢失](img:nope) 这'), /<span class="note-missing">图片缺失：丢失<\/span>/)
assert.match(note('![](img:constructor)'), /note-missing/, 'prototype keys are not images')
const nul = note('a \u00000\u0000 ![x](img:k) \u00009\u0000', { k: png })
assert.equal(count(nul, /<img /g), 1)
assert.doesNotMatch(nul, /undefined/)
const figure = note('![说明](img:k)', { k: png })
assert.match(figure, /<img src="data:image\/png;base64,iVBORw0KGgo=" alt=""/)
assert.match(figure, /<figcaption>说明<\/figcaption>/)
assert.match(
  note('![x](img:k)', { k: 'images/0123456789abcdef.webp' }),
  /src="images\/0123456789abcdef\.webp"/,
)
for (const bad of ['images/../evil.webp', 'javascript:alert(1)', 'data:image/svg+xml;base64,AA=='])
  assert.match(note('![x](img:k)', { k: bad }), /note-missing/, bad)

// Summaries and search text
assert.equal(summary('![图](img:a)\n\n## 第一段 ![小图](img:b) 正文'), '第一段 正文')
assert.equal(summary('![只有图](img:a)'), '')
assert.equal(stripImages('看 ![电路图](img:a) 吧', true), '看 电路图 吧')

// Publishing: pictures leave the HTML and become files next to it
const html =
  '<p>x</p><script type="application/json" id="published">' +
  JSON.stringify({
    name: 'a',
    posts: [
      { id: 1, body: '![](img:k)', images: { k: png, again: png } },
      { id: 2, body: 'no images' },
    ],
  }) +
  '</script><p>y</p>'
const out = externalize(html)
const ref = out.snapshot.posts[0].images.k
assert.match(ref, /^images\/[0-9a-f]{16}\.png$/)
assert.equal(out.snapshot.posts[0].images.again, ref)
assert.equal(out.files.size, 1, 'identical pictures share one file')
assert.ok(out.html.startsWith('<p>x</p>') && out.html.endsWith('<p>y</p>'))
assert.doesNotMatch(out.html, /data:image/)
assert.equal(externalize(out.html).html, out.html, 'externalize is idempotent')

const site = fs.mkdtempSync(path.join(os.tmpdir(), 'blog-units-'))
try {
  fs.mkdirSync(path.join(site, 'images'))
  fs.writeFileSync(path.join(site, 'images/0000000000000000.png'), 'stale')
  syncImages(site, out.files, out.snapshot)
  assert.deepEqual(fs.readdirSync(path.join(site, 'images')), [path.basename(ref)])
  verifyImages(site, out.snapshot)
  fs.writeFileSync(path.join(site, 'images/0000000000000000.png'), 'stale')
  assert.throws(() => verifyImages(site, out.snapshot), /没有被任何已发布文章引用/)
  fs.rmSync(path.join(site, 'images'), { recursive: true })
  assert.throws(() => verifyImages(site, out.snapshot), /缺少文章插图/)
  syncImages(site, out.files, out.snapshot)
  syncImages(site, new Map(), { posts: [] })
  assert.ok(!fs.existsSync(path.join(site, 'images')), 'empty images folder is removed')
} finally {
  fs.rmSync(site, { recursive: true, force: true })
}

console.log('Unit tests passed')
