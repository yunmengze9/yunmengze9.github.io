/**
 * 本地插图压缩与元数据剥离模块（image.js）
 * 在浏览器端离线完成图片校验、尺寸缩放、WebP/JPEG 阶梯压缩以及小 PNG 无损去 EXIF/文本块，
 * 既控制 localStorage 体积，又防止拍摄地理位置等隐私元数据泄露到公开页面。
 */
const ACCEPTED = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']
const MAX_INPUT_BYTES = 20 * 1024 * 1024
// 位图解码内存约为 宽 × 高 × 4 字节；5000 万像素约占 200 MB，足以覆盖主流 48MP 手机原图同时防止内存溢出
const MAX_PIXELS = 50_000_000
const MAX_WIDTH = 1600
const MAX_HEIGHT = 8000
// 兼顾线上加载速度与 GitHub Pages 空间，单张插图目标压至 250 KB 内（硬上限 1 MB，GIF 上限 2 MB）
const TARGET_BYTES = 250 * 1024
const HARD_LIMIT_BYTES = 1024 * 1024
const GIF_LIMIT_BYTES = 2 * 1024 * 1024
const FAILED = '图片压缩失败，请重试或换一张图片。'

/** 将 Blob 读取为 Base64 Data URL 字符串 */
const readDataUrl = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(new Error('无法读取图片，请重试。'))
    reader.readAsDataURL(blob)
  })

/** 通过临时 Object URL 解码图片文件，完成后立即释放句柄 */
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

/** 按给定缩放比例将图像绘制到新 Canvas 上（开启高质量平滑插值） */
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

/** 优先编码为体积更小且支持透明通道的 WebP；老旧环境不支持时自动铺白底回退为 JPEG */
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

/** 无损剔除 PNG 文件中的文本注释、EXIF 与时间戳数据块；若非合法 PNG 结构则返回 null */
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

/**
 * 编辑器插入图片的主处理入口：
 * 校验格式与尺寸 → GIF 限额直通 / 小 PNG 无损去元数据 / 照片与大图多档位压缩 → 返回安全 Data URL。
 */
async function prepareImage(file) {
  if (!ACCEPTED.includes(file.type)) throw new Error('只支持 PNG、JPEG、WebP 或 GIF 图片。')
  if (file.size > MAX_INPUT_BYTES) throw new Error('图片文件过大（超过 20 MB），请先压缩后再插入。')
  if (file.type === 'image/gif') {
    if (file.size > GIF_LIMIT_BYTES) throw new Error('GIF 图片超过 2 MB，请压缩后再插入。')
    return { dataUrl: await readDataUrl(file), bytes: file.size }
  }

  const img = await load(file)
  const width = img.naturalWidth,
    height = img.naturalHeight
  if (!width || !height) throw new Error('浏览器无法读取这张图片，请换一张图片。')
  if (width * height > MAX_PIXELS)
    throw new Error('图片分辨率过高（超过 5000 万像素），请先缩小后再插入。')
  const fit = Math.min(1, MAX_WIDTH / width, MAX_HEIGHT / height)
  // 小尺寸截图与示意图保留 PNG 无损锐度；JPEG/WebP 始终走 Canvas 重编码以彻底抹除相机 GPS 等 EXIF 信息
  const original =
    fit === 1 && file.type === 'image/png' && file.size <= HARD_LIMIT_BYTES
      ? await stripPng(file)
      : null
  if (original && original.size <= TARGET_BYTES)
    return { dataUrl: await readDataUrl(original), bytes: original.size }

  // 仅将原图按最大尺寸解码绘制一次，后续更低分辨率尝试均从此基准画布二次缩放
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
