const esc = (s) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
function note(body) {
  const lines = body.split('\n'),
    html = []
  const inline = (s) =>
    esc(s)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i],
      fence = line.match(/^(```|~~~)(.*)$/)
    if (fence) {
      const block = []
      while (++i < lines.length && lines[i].trim() !== fence[1]) block.push(lines[i])
      html.push(
        '<pre>' +
          (fence[2] ? '<small>' + esc(fence[2]) + '</small>' : '') +
          esc(block.join('\n')) +
          '</pre>',
      )
    } else if (/^#{1,3} /.test(line)) html.push('<h3>' + inline(line.replace(/^#+ /, '')) + '</h3>')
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

export { esc, note }
