/**
 * 文本转义与轻量 Markdown 排版解析模块（format.js）
 * 负责 HTML 防注入转义、正文 Markdown 子集渲染（标题/列表/代码块/加粗/行内代码/插图）、
 * 文章卡片纯文本摘要提取以及首张有效缩略图识别。
 */
/** 转义 HTML 特殊字符，防止正文或标题中的尖括号/引号触发 XSS 注入 */
const esc = (s) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')

// 允许的内嵌 Base64 位图格式（显式排除 SVG data URL 以防内嵌脚本）
const dataImage = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*$/
// 发布脚本（scripts/site-images.cjs）将图片外置到 site/images/ 后生成的受控相对路径格式
const fileImage = /^images\/[0-9a-f]{16}\.(?:png|jpg|webp|gif)$/
// 本地 IndexedDB / 目录直写加载到内存中的受控 Blob URL（仅允许出现在 post.images 字典中，导出时统一还原为 Base64）
const blobScheme = 'blob'
const blobImage = new RegExp('^' + blobScheme + ':[A-Za-z0-9:/.+_-]+$')
const imageSyntax = new RegExp(
  '!\\[([^\\]]*)\\]\\((' + dataImage.source.slice(1, -1) + '|img:[\\w-]+)\\)',
  'g',
)
// 独占一行的图片语法会被渲染为带图注的块级 <figure>
const blockImage = new RegExp('^\\s*' + imageSyntax.source + '\\s*$')
// 匹配任意形似 Markdown 图片的标记（无论地址是否合法），用于在卡片摘要与全文搜索中剥离图片标记
const anyImage = /!\[([^\]]*)\]\([^)\s]*\)/g
const isImageData = (value) => typeof value === 'string' && dataImage.test(value)
const isImageSource = (value) =>
  isImageData(value) ||
  (typeof value === 'string' && (fileImage.test(value) || blobImage.test(value)))
/** 根据 `img:<id>` 引用键或直接 data URL 查找并校验合法图片地址（使用 Object.hasOwn 防止原型链污染） */
const imageSource = (images, target) => {
  if (!target.startsWith('img:')) return isImageData(target) ? target : ''
  const id = target.slice(4)
  const value = images && Object.hasOwn(images, id) ? images[id] : undefined
  return isImageSource(value) ? value : ''
}

/** 移除文本中的图片语法；keepCaption 为 true 时保留方括号里的图注文字供全文搜索命中 */
const stripImages = (text, keepCaption = false) => text.replace(anyImage, keepCaption ? '$1' : '')
/** 提取正文第一行非空纯文本作为文章卡片摘要（最多截取 100 字） */
function summary(body) {
  for (const line of body.split('\n')) {
    const text = stripImages(line).replace(/\s+/g, ' ').trim().replace(/^#+ /, '')
    if (text) return text.slice(0, 100)
  }
  return ''
}

/** 将轻量 Markdown 正文安全渲染为 `<article class="note">` HTML 字符串 */
function note(body, images = {}) {
  // inline() 使用 NUL (\u0000) 作为暂存占位符边界，因此先剔除原文本中可能含有的 NUL 字符
  const lines = body.replaceAll('\u0000', '').split('\n'),
    html = []
  const source = (target) => imageSource(images, target)
  const missing = (caption, tag) =>
    '<' +
    tag +
    ' class="note-missing">图片缺失' +
    (caption ? '：' + esc(caption) : '') +
    '</' +
    tag +
    '>'
  const picture = (src, alt) =>
    '<img src="' + src + '" alt="' + esc(alt) + '" loading="lazy" decoding="async">'
  const figure = (alt, target) => {
    const src = source(target),
      caption = alt.trim()
    if (!src) return missing(caption, 'p')
    // 块级图片已有 <figcaption> 描述内容，img alt 置空可避免读屏软件重复朗读两遍
    return (
      '<figure class="note-figure">' +
      picture(src, '') +
      (caption ? '<figcaption>' + esc(caption) + '</figcaption>' : '') +
      '</figure>'
    )
  }
  // 处理行内语法：先保护 `行内代码` 与行内图片，再对剩余文本做 HTML 转义和 **加粗** 替换
  const inline = (s) => {
    const kept = []
    const hold = (markup) => '\u0000' + (kept.push(markup) - 1) + '\u0000'
    let text = s.replace(/`([^`]+)`/g, (_, code) => hold('<code>' + esc(code) + '</code>'))
    text = text.replace(imageSyntax, (_, alt, target) => {
      const src = source(target)
      return hold(src ? picture(src, alt) : missing(alt.trim(), 'span'))
    })
    text = esc(text).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    return text.replace(/\u0000(\d+)\u0000/g, (_, index) => kept[Number(index)])
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i],
      block = line.match(blockImage),
      fence = line.match(/^(```|~~~)(.*)$/)
    if (fence) {
      const code = []
      const lang = fence[2].trim()
      while (++i < lines.length && lines[i].trim() !== fence[1]) code.push(lines[i])
      html.push(
        '<div class="code-block">' +
          '<div class="code-head">' +
          '<span class="code-lang">' +
          esc(lang || 'code') +
          '</span>' +
          '<button type="button" class="code-copy" data-action="copyCode">复制代码</button>' +
          '</div>' +
          '<pre>' +
          esc(code.join('\n')) +
          '</pre>' +
          '</div>',
      )
    } else if (block) html.push(figure(block[1], block[2]))
    else if (/^#{1,3} /.test(line)) html.push('<h3>' + inline(line.replace(/^#+ /, '')) + '</h3>')
    else if (line.startsWith('- ')) {
      html.push('<ul>')
      do {
        html.push('<li>' + inline(lines[i].slice(2)) + '</li>')
      } while (lines[i + 1]?.startsWith('- ') && ++i)
      html.push('</ul>')
    } else if (line.trim()) html.push('<p>' + inline(line) + '</p>')
  }
  return '<article class="note">' + html.join('') + '</article>'
}

/**
 * 提取文章正文中的第一张有效图片作为列表/卡片缩略图；
 * 严格跳过围栏代码块与行内代码中的图片示例语法，保持与 note() 渲染规则一致。
 */
function firstImage(body, images = {}) {
  // 先剔除 NUL 字符并按与 note() 完全相同的围栏代码块规则逐行扫描
  const lines = body.replaceAll('\u0000', '').split('\n')
  const inlineImage = (text) => {
    // 先用 NUL 占位符隐藏行内代码，使代码里的 `![](...)` 被忽略，而图注里的反引号仍能保留
    const code = []
    const processed = text.replace(/`([^`]+)`/g, (_, value) => {
      code.push(value)
      return '\u0000' + (code.length - 1) + '\u0000'
    })
    for (const match of processed.matchAll(imageSyntax)) {
      const src = imageSource(images, match[2])
      if (!src) continue
      const alt = match[1]
        .replace(/\u0000(\d+)\u0000/g, (_, index) => '`' + code[Number(index)] + '`')
        .trim()
      return { src, alt }
    }
    return null
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const fence = line.match(/^(```|~~~)(.*)$/)
    if (fence) {
      while (++i < lines.length && lines[i].trim() !== fence[1]) {
        // 围栏代码块内部的示例文本不参与缩略图提取
      }
      continue
    }
    // 与 note() 一致：先识别独占一行的块级图片，再回退扫描行内图片
    const block = line.match(blockImage)
    if (block) {
      const src = imageSource(images, block[2])
      if (src) return { src, alt: block[1].trim() }
      continue
    }
    const image = inlineImage(line)
    if (image) return image
  }
  return null
}

export { esc, note, isImageData, stripImages, summary, firstImage }
