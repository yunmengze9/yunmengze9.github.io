/**
 * 本地目录直写模块（fs-store.js）
 * 基于浏览器 File System Access API，将博客文章元数据（`blog.json`）与二进制插图（`images/<hash>.<ext>`）
 * 直接持久化到本地硬盘目录，彻底摆脱浏览器缓存清理丢稿与容量配额焦虑。
 */

const DATA_SUBDIR = 'blog-data'
const MANIFEST = 'blog.json'
const IMAGES_DIR = 'images'
const SAFE_IMAGE = /^images\/[0-9a-f]{16}\.(?:png|jpg|webp|gif)$/

const EXT_TO_MIME = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
}

/** 当前浏览器是否暴露 File System Access API 目录选择器 */
function isFsSupported() {
  return typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function'
}

/** 若用户选择了项目根目录（包含 package.json），自动进入/创建 `blog-data/` 子目录以免污染源码与公开目录 */
async function resolveDataDir(rootHandle) {
  try {
    await rootHandle.getFileHandle('package.json')
    return await rootHandle.getDirectoryHandle(DATA_SUBDIR, { create: true })
  } catch {
    return rootHandle
  }
}

/** 非交互查询目录读写权限状态：'granted' | 'prompt' | 'denied' */
async function queryFolderPermission(handle) {
  if (!handle?.queryPermission) return 'denied'
  try {
    return await handle.queryPermission({ mode: 'readwrite' })
  } catch {
    return 'denied'
  }
}

/** 在用户点击触发的手势中申请目录读写权限 */
async function requestFolderPermission(handle) {
  if (!handle?.requestPermission) return 'denied'
  try {
    return await handle.requestPermission({ mode: 'readwrite' })
  } catch {
    return 'denied'
  }
}

/** 弹出系统目录选择器并返回目标数据目录句柄 */
async function pickDataFolder() {
  if (!isFsSupported()) {
    throw new Error(
      '当前浏览器不支持本地目录直写，请使用新版 Edge / Chrome，或继续使用 IndexedDB 存储。',
    )
  }
  let picked
  try {
    picked = await window.showDirectoryPicker({ id: 'yun-blog-data', mode: 'readwrite' })
  } catch (error) {
    if (error?.name === 'AbortError') return null
    if (error?.name === 'SecurityError') {
      throw new Error(
        '当前页面环境限制了本地目录访问（file:// 协议下部分浏览器会拦截）。可运行 npm run dev 在本地地址打开写作版，或继续使用内置 IndexedDB 大容量存储。',
      )
    }
    throw error
  }
  return resolveDataDir(picked)
}

/** 从已授权的本地目录读取 `blog.json` 与关联的 `images/*` 二进制文件；目录为空时返回 null */
async function readFolderData(dirHandle) {
  let manifestHandle
  try {
    manifestHandle = await dirHandle.getFileHandle(MANIFEST)
  } catch (error) {
    if (error?.name === 'NotFoundError') return null
    throw error
  }
  const file = await manifestHandle.getFile()
  const raw = JSON.parse(await file.text())
  if (
    !raw ||
    typeof raw.name !== 'string' ||
    typeof raw.bio !== 'string' ||
    typeof raw.about !== 'string' ||
    !Array.isArray(raw.posts)
  ) {
    throw new Error('本地目录中的 blog.json 格式不合法')
  }
  const blobs = new Map()
  let imagesHandle = null
  try {
    imagesHandle = await dirHandle.getDirectoryHandle(IMAGES_DIR)
  } catch {
    imagesHandle = null
  }
  const posts = []
  for (const post of raw.posts) {
    const nextImages = {}
    if (post.images && typeof post.images === 'object') {
      for (const [id, ref] of Object.entries(post.images)) {
        if (typeof ref === 'string' && SAFE_IMAGE.test(ref) && imagesHandle) {
          const filename = ref.slice(IMAGES_DIR.length + 1)
          const key = filename
          if (!blobs.has(key)) {
            try {
              const fh = await imagesHandle.getFileHandle(filename)
              const f = await fh.getFile()
              const ext = filename.split('.').pop().toLowerCase()
              const mime = f.type || EXT_TO_MIME[ext] || 'application/octet-stream'
              blobs.set(key, f.type ? f : new Blob([await f.arrayBuffer()], { type: mime }))
            } catch {
              /* 若单张图片丢失，交由渲染层显示「图片缺失」提示 */
            }
          }
          if (blobs.has(key)) nextImages[id] = 'idb:' + key
        }
      }
    }
    posts.push({
      id: post.id,
      ...(post.slug ? { slug: post.slug } : {}),
      title: post.title,
      body: post.body,
      date: post.date,
      cat: post.cat,
      draft: !!post.draft,
      ...(Object.keys(nextImages).length ? { images: nextImages } : {}),
    })
  }
  return {
    snapshot: {
      name: raw.name,
      bio: raw.bio,
      about: raw.about,
      posts,
      updatedAt: Number(raw.updatedAt) || file.lastModified || Date.now(),
    },
    blobs,
  }
}

/** 将序列化后的博客数据与二进制图片增量写入本地目录，并清理不再被引用的旧图 */
async function writeFolderData(dirHandle, snapshot, blobs) {
  const wanted = new Set()
  const diskPosts = snapshot.posts.map((post) => {
    const out = {
      id: post.id,
      ...(post.slug ? { slug: post.slug } : {}),
      title: post.title,
      body: post.body,
      date: post.date,
      cat: post.cat,
      draft: !!post.draft,
    }
    if (post.images && Object.keys(post.images).length) {
      const imgs = {}
      for (const [id, ref] of Object.entries(post.images)) {
        if (typeof ref === 'string' && ref.startsWith('idb:')) {
          const filename = ref.slice(4)
          wanted.add(filename)
          imgs[id] = IMAGES_DIR + '/' + filename
        }
      }
      if (Object.keys(imgs).length) out.images = imgs
    }
    return out
  })

  if (wanted.size > 0) {
    const imagesHandle = await dirHandle.getDirectoryHandle(IMAGES_DIR, { create: true })
    const existing = new Set()
    for await (const [name, entry] of imagesHandle.entries()) {
      if (entry.kind === 'file') existing.add(name)
    }
    for (const filename of wanted) {
      if (existing.has(filename)) continue
      const blob = blobs.get(filename)
      if (!blob) continue
      const fh = await imagesHandle.getFileHandle(filename, { create: true })
      const writable = await fh.createWritable()
      await writable.write(blob)
      await writable.close()
    }
    for (const name of existing) {
      if (!wanted.has(name)) {
        await imagesHandle.removeEntry(name)
      }
    }
  } else {
    try {
      const imagesHandle = await dirHandle.getDirectoryHandle(IMAGES_DIR)
      for await (const [name] of imagesHandle.entries()) {
        await imagesHandle.removeEntry(name, { recursive: true })
      }
    } catch {
      /* images 目录不存在时无需清理 */
    }
  }

  const payload = {
    version: 1,
    updatedAt: snapshot.updatedAt || Date.now(),
    name: snapshot.name,
    bio: snapshot.bio,
    about: snapshot.about,
    posts: diskPosts,
  }
  const fh = await dirHandle.getFileHandle(MANIFEST, { create: true })
  const writable = await fh.createWritable()
  await writable.write(JSON.stringify(payload, null, 2))
  await writable.close()
}

export {
  isFsSupported,
  queryFolderPermission,
  requestFolderPermission,
  pickDataFolder,
  readFolderData,
  writeFolderData,
}
