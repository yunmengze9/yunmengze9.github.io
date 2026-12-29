/**
 * 轻量本地写作静态服务（scripts/dev.cjs）
 * 当浏览器在 file:// 协议下限制 File System Access API 目录直写时，
 * 运行 `npm run dev` 在 127.0.0.1 本地安全上下文中打开写作版 `index.html`，无任何外部依赖。
 */
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const { spawn } = require('node:child_process')

const root = path.resolve(__dirname, '..')
const port = Number(process.env.PORT) || 4173
const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
}

const server = http.createServer((req, res) => {
  const cleanUrl = (req.url || '/').split('?')[0]
  const rel = decodeURIComponent(cleanUrl === '/' ? '/index.html' : cleanUrl)
  const full = path.resolve(root, '.' + rel + (rel.endsWith('/') ? 'index.html' : ''))
  if (!full.startsWith(root + path.sep) && full !== root) {
    res.writeHead(403)
    return res.end('Forbidden')
  }
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
    res.writeHead(404)
    return res.end('Not Found')
  }
  const ext = path.extname(full).toLowerCase()
  res.writeHead(200, { 'Content-Type': mimeTypes[ext] || 'application/octet-stream' })
  fs.createReadStream(full).pipe(res)
})

server.listen(port, '127.0.0.1', () => {
  const address = 'http://127.0.0.1:' + server.address().port + '/'
  console.log('本地写作服务已启动：' + address)
  console.log('提示：在该地址中打开「关于 → 绑定本地目录」即可直写硬盘目录，按 Ctrl+C 退出。')
  if (process.platform === 'win32' && !process.env.NO_OPEN) {
    spawn('cmd', ['/c', 'start', '', address], { stdio: 'ignore', detached: true }).unref()
  }
})
