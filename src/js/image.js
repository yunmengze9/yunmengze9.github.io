const ACCEPTED = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']
const MAX_INPUT_BYTES = 20 * 1024 * 1024
// Decoding is width × height × 4 bytes; 50 MP is about 200 MB and still covers 48 MP phone photos.
const MAX_PIXELS = 50_000_000
const MAX_WIDTH = 1600
const MAX_HEIGHT = 8000
// Every post lives in one localStorage entry of roughly 5 MB, so keep pictures small.
const TARGET_BYTES = 250 * 1024
const HARD_LIMIT_BYTES = 600 * 1024
const GIF_LIMIT_BYTES = 800 * 1024
const FAILED = '图片压缩失败，请重试或换一张图片。'

const readDataUrl = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(new Error('无法读取图片，请重试。'))
    reader.readAsDataURL(blob)
  })

function load(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('浏览器无法读取这张图片，请换成 PNG、JPEG、WebP 或 GIF 格式。'))
    }
    img.src = url
  })
}

const toBlob = (canvas, type, quality) =>
  new Promise((resolve) => canvas.toBlob(resolve, type, quality))

function render(source, scale) {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round((source.naturalWidth || source.width) * scale))
  canvas.height = Math.max(1, Math.round((source.naturalHeight || source.height) * scale))
  const context = canvas.getContext('2d')
  if (!context) throw new Error(FAILED)
  context.imageSmoothingEnabled = true
  context.imageSmoothingQuality = 'high'
  context.drawImage(source, 0, 0, canvas.width, canvas.height)
  return canvas
}

// Prefer WebP (smaller, keeps transparency); fall back to JPEG on older browsers.
async function encode(canvas, quality) {
  const webp = await toBlob(canvas, 'image/webp', quality)
  if (webp && webp.type === 'image/webp') return webp
  const flat = document.createElement('canvas')
  flat.width = canvas.width
  flat.height = canvas.height
  const context = flat.getContext('2d')
  if (!context) throw new Error(FAILED)
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, flat.width, flat.height)
  context.drawImage(canvas, 0, 0)
  const jpeg = await toBlob(flat, 'image/jpeg', quality)
  if (!jpeg) throw new Error(FAILED)
  return jpeg
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10]
const PNG_METADATA = new Set(['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME'])

// Returns the PNG without text/EXIF chunks, or null if the file is not a well-formed PNG.
async function stripPng(file) {
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (!PNG_SIGNATURE.every((byte, i) => bytes[i] === byte)) return null
  const view = new DataView(bytes.buffer)
  const parts = [bytes.subarray(0, 8)]
  for (let at = 8; at + 12 <= bytes.length;) {
    const end = at + 12 + view.getUint32(at)
    if (end > bytes.length) return null
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8))
    if (!PNG_METADATA.has(type)) parts.push(bytes.subarray(at, end))
    if (type === 'IEND') return new Blob(parts, { type: 'image/png' })
    at = end
  }
  return null
}

async function prepareImage(file) {
  if (!ACCEPTED.includes(file.type)) throw new Error('只支持 PNG、JPEG、WebP 或 GIF 图片。')
  if (file.size > MAX_INPUT_BYTES) throw new Error('图片文件过大（超过 20 MB），请先压缩后再插入。')
  if (file.type === 'image/gif') {
    if (file.size > GIF_LIMIT_BYTES) throw new Error('GIF 图片超过 800 KB，请压缩后再插入。')
    return { dataUrl: await readDataUrl(file), bytes: file.size }
  }

  const img = await load(file)
  const width = img.naturalWidth,
    height = img.naturalHeight
  if (!width || !height) throw new Error('浏览器无法读取这张图片，请换一张图片。')
  if (width * height > MAX_PIXELS)
    throw new Error('图片分辨率过高（超过 5000 万像素），请先缩小后再插入。')
  const fit = Math.min(1, MAX_WIDTH / width, MAX_HEIGHT / height)
  // Small screenshots and diagrams stay lossless. JPEG and WebP are always re-encoded so
  // camera metadata such as GPS location never reaches the public page.
  const original =
    fit === 1 && file.type === 'image/png' && file.size <= HARD_LIMIT_BYTES
      ? await stripPng(file)
      : null
  if (original && original.size <= TARGET_BYTES)
    return { dataUrl: await readDataUrl(original), bytes: original.size }

  // Decode the full-size source once; smaller attempts are scaled from this canvas.
  const base = render(img, fit)
  let best = original
  for (const [scale, quality] of [
    [1, 0.9],
    [1, 0.78],
    [0.8, 0.78],
    [0.6, 0.72],
  ]) {
    const blob = await encode(scale === 1 ? base : render(base, scale), quality)
    if (!best || blob.size < best.size) best = blob
    if (best.size <= TARGET_BYTES) break
  }
  if (!best || best.size > HARD_LIMIT_BYTES)
    throw new Error('图片处理后仍然过大，请换一张更小的图片。')
  return { dataUrl: await readDataUrl(best), bytes: best.size }
}

export { prepareImage, ACCEPTED }
