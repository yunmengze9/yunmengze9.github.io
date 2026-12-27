const esc = (s) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')

const dataImage = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*$/
// The publish script moves pictures next to the reader page (scripts/site-images.cjs).
const fileImage = /^images\/[0-9a-f]{16}\.(?:png|jpg|webp|gif)$/
const imageSyntax = new RegExp(
  '!\\[([^\\]]*)\\]\\((' + dataImage.source.slice(1, -1) + '|img:[\\w-]+)\\)',
  'g',
)
const blockImage = new RegExp('^\\s*' + imageSyntax.source + '\\s*$')
// Any image-like marker, valid or not; used to keep markup out of summaries and search.
const anyImage = /!\[([^\]]*)\]\([^)\s]*\)/g
const isImageData = (value) => typeof value === 'string' && dataImage.test(value)
const isImageSource = (value) =>
  isImageData(value) || (typeof value === 'string' && fileImage.test(value))

const stripImages = (text, keepCaption = false) => text.replace(anyImage, keepCaption ? '$1' : '')
function summary(body) {
  for (const line of body.split('\n')) {
    const text = stripImages(line).replace(/\s+/g, ' ').trim().replace(/^#+ /, '')
    if (text) return text.slice(0, 100)
  }
  return ''
}

function note(body, images = {}) {
  // NUL marks placeholders in inline(), so it must not come from the text itself.
  const lines = body.replaceAll('\u0000', '').split('\n'),
    html = []
  const source = (target) => {
    if (!target.startsWith('img:')) return isImageData(target) ? target : ''
    const id = target.slice(4)
    const value = images && Object.hasOwn(images, id) ? images[id] : undefined
    return isImageSource(value) ? value : ''
  }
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
    // The caption already describes the picture; repeating it as alt makes screen readers say it twice.
    return (
      '<figure class="note-figure">' +
      picture(src, '') +
      (caption ? '<figcaption>' + esc(caption) + '</figcaption>' : '') +
      '</figure>'
    )
  }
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
      while (++i < lines.length && lines[i].trim() !== fence[1]) code.push(lines[i])
      html.push(
        '<pre>' +
          (fence[2] ? '<small>' + esc(fence[2]) + '</small>' : '') +
          esc(code.join('\n')) +
          '</pre>',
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

export { esc, note, isImageData, stripImages, summary }
