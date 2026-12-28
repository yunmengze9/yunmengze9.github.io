/**
 * 数据与本地存储层（store.js）
 * 负责区分「线上只读阅读版」与「本地离线写作版」、维护 4 大栏目与历史分类迁移，
 * 并在本地写作模式下使用 IndexedDB 大容量二进制存储（自动无损迁移旧 localStorage 数据）
 * 与可选的本地硬盘目录直写（File System Access API），同时计算真实存储占用。
 */
import { initial } from './defaults.js'
import { isImageData } from './format.js'
import {
  isFsSupported,
  queryFolderPermission,
  requestFolderPermission,
  pickDataFolder,
  readFolderData,
  writeFolderData,
} from './fs-store.js'

// 旧版 localStorage 键名（用于启动时自动无损迁移及受限环境兜底）与轻量文本启动缓存键名
const key = 'yun-blog-1'
const fastKey = 'yun-blog-1-fast'
const DB_NAME = 'yun-blog-db'
const DB_VERSION = 1
const LEGACY_QUOTA = 5 * 1024 * 1024
// GitHub Pages 线上站点单站上限为 1 GB；预留约 200 MB 给页面与音乐后，800 MB 作为媒体体积预警线
const SITE_WARN_BYTES = 800 * 1024 * 1024

const MIME_TO_EXT = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
}

// 4 大核心栏目及其在编辑器「插入栏目模板」功能中生成的二级标题大纲
const templates = {
  学习笔记: ['要解决的问题', '核心概念', '推导与例题', '易错点', '自测'],
  项目开发: ['项目目标', '材料与工具', '实现过程', '遇到的问题', '成品与复盘'],
  日常生活: ['当时的场景', '一个细节', '现在的想法'],
  兴趣分享: ['这次想分享什么', '最吸引我的地方', '推荐理由'],
}
const cats = Object.keys(templates)

// 历史版本旧分类名称到现行 4 大栏目的自动映射表，确保旧备份与旧缓存无缝兼容
const legacy = {
  嵌入式开发: '项目开发',
  项目实战: '项目开发',
  技术: '项目开发',
  'AI 与工具': '学习笔记',
  生活随笔: '日常生活',
  生活: '日常生活',
  随笔: '日常生活',
}

/** 规范化文章列表中的历史旧分类名称 */
function migrateCategories(target) {
  if (!target?.posts) return target
  for (const p of target.posts) if (Object.hasOwn(legacy, p.cat)) p.cat = legacy[p.cat]
  return target
}

/** 克隆并剥离仅用于同步缓存的临时字段，避免污染导出与持久化对象 */
function cleanBlog(src) {
  return {
    name: src.name,
    bio: src.bio,
    about: src.about,
    posts: src.posts.map(({ id, title, body, date, cat, draft, images }) => ({
      id,
      title,
      body,
      date,
      cat,
      draft: !!draft,
      ...(images && Object.keys(images).length ? { images: { ...images } } : {}),
    })),
  }
}

// 若页面内嵌的 #published 脚本中存在 JSON 数据，说明当前为「只读阅读版」；否则为 null（本地写作版）
const reader = JSON.parse(document.getElementById('published').textContent)
let data = reader || initial
let updatedAt = 0

if (!reader) {
  try {
    const legacyRaw = localStorage.getItem(key)
    if (legacyRaw) {
      data = JSON.parse(legacyRaw) || initial
    } else {
      const fastRaw = localStorage.getItem(fastKey)
      if (fastRaw) {
        const parsed = JSON.parse(fastRaw)
        if (parsed && Array.isArray(parsed.posts)) {
          data = cleanBlog(parsed)
          updatedAt = Number(parsed.updatedAt) || 0
        }
      }
    }
  } catch {
    /* 在部分严格限制 file:// 协议存储权限的浏览器中，降级使用内存中的默认初始数据 */
  }
}
migrateCategories(data)

// 运行时存储状态：mode 为 'idb' | 'localStorage' | 'memory'
let storageMode = reader ? 'reader' : 'localStorage'
let dbPromise = null
let folderHandle = null
let folderState = 'unbound' // 'unbound' | 'pending' | 'connected'
let folderName = ''
let estimatedQuota = LEGACY_QUOTA
let mutationCount = 0
let writeQueue = Promise.resolve()

/** 生成用于判断启动异步加载是否改变了视图数据的轻量签名 */
function viewSignature(blog) {
  return JSON.stringify({
    name: blog.name,
    bio: blog.bio,
    about: blog.about,
    posts: blog.posts.map((p) => [
      p.id,
      p.title,
      p.date,
      p.cat,
      !!p.draft,
      p.body.length,
      Object.keys(p.images || {}).length,
    ]),
  })
}

// 内存中维护图片源与二进制 Blob、内容哈希键的映射，便于零冗余写入 IDB / 本地目录 / 导出
const urlToBlob = new Map() // srcUrl -> { blob, key }
const keyToBlob = new Map() // blobKey -> { blob, url }
const keyToDataUrl = new Map() // blobKey -> dataUrl（仅导出时按需缓存）

/** 返回所有对外公开（非草稿）的文章，按日期倒序排列；同日文章按 ID 倒序 */
const visible = () =>
  data.posts.filter((p) => !p.draft).sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id)

/** 将 data:image/... Base64 转为二进制 Blob */
function dataUrlToBlob(dataUrl) {
  const match = dataUrl.match(/^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/]+=*)$/)
  if (!match) return null
  const bin = atob(match[2])
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return new Blob([bytes], { type: match[1] })
}

/** 将二进制 Blob 转为 Base64 Data URL */
function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(r.result)
    r.onerror = () => reject(new Error('无法编码图片数据'))
    r.readAsDataURL(blob)
  })
}

/** 计算二进制内容的前 16 位 SHA-256 十六进制哈希（与 scripts/site-images.cjs 命名完全一致） */
async function hashBlobKey(blob) {
  const ext = MIME_TO_EXT[blob.type] || 'bin'
  const buf = await blob.arrayBuffer()
  if (globalThis.crypto?.subtle?.digest) {
    const digest = await crypto.subtle.digest('SHA-256', buf)
    const hex = [...new Uint8Array(digest)]
      .slice(0, 8)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
    return hex + '.' + ext
  }
  // 极少数非安全上下文无 crypto.subtle 时的纯 JS 64 位 FNV 回退哈希
  const bytes = new Uint8Array(buf)
  let h1 = 0x811c9dc5
  let h2 = 0x01000193
  for (let i = 0; i < bytes.length; i++) {
    h1 = Math.imul(h1 ^ bytes[i], 0x01000193) >>> 0
    h2 = Math.imul(h2 ^ bytes[i], 0x85ebca6b) >>> 0
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0') + '.' + ext
}

/** 将某张图片引用规范化为 { key, blob }，并登记到内存映射表 */
async function normalizeImage(value) {
  if (typeof value !== 'string') return null
  const cached = urlToBlob.get(value)
  if (cached) return cached
  if (value.startsWith('idb:')) {
    const k = value.slice(4)
    const entry = keyToBlob.get(k)
    if (!entry) return null
    const { blob } = entry
    return { key: k, blob }
  }
  if (isImageData(value)) {
    const blob = dataUrlToBlob(value)
    if (!blob) return null
    const k = await hashBlobKey(blob)
    const item = { key: k, blob }
    urlToBlob.set(value, item)
    keyToDataUrl.set(k, value)
    if (!keyToBlob.has(k)) keyToBlob.set(k, { blob, url: value })
    return item
  }
  return null
}

/** 将任意博客图片引用异步还原为标准 Base64 Data URL（用于导出独立 HTML） */
async function resolveImageDataUrl(value) {
  if (isImageData(value)) return value
  const entry =
    urlToBlob.get(value) ||
    (typeof value === 'string' && value.startsWith('idb:')
      ? (() => {
          const k = value.slice(4)
          const b = keyToBlob.get(k)
          if (!b) return null
          const { blob } = b
          return { key: k, blob }
        })()
      : null)
  if (!entry) return value
  if (keyToDataUrl.has(entry.key)) return keyToDataUrl.get(entry.key)
  const dataUrl = await blobToDataUrl(entry.blob)
  keyToDataUrl.set(entry.key, dataUrl)
  return dataUrl
}

/** 打开 IndexedDB 数据库（`state` 存文章与资料，`blobs` 存二进制图片，`handles` 存本地目录句柄） */
function openDB() {
  if (dbPromise) return dbPromise
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains('state')) db.createObjectStore('state')
        if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs')
        if (!db.objectStoreNames.contains('handles')) db.createObjectStore('handles')
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
  return dbPromise
}

function idbGet(db, storeName, k) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly')
    const req = tx.objectStore(storeName).get(k)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

function idbPut(db, storeName, k, value) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite')
    tx.objectStore(storeName).put(value, k)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

function idbDelete(db, storeName, k) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite')
    tx.objectStore(storeName).delete(k)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

/** 将博客对象拆分为可存储快照（images 字段替换为 `idb:<hash>.<ext>`）与二进制 Blob 映射 */
async function dehydrate(blog, ts) {
  const blobs = new Map()
  const posts = []
  for (const post of blog.posts) {
    const nextImages = {}
    if (post.images && typeof post.images === 'object') {
      for (const [id, value] of Object.entries(post.images)) {
        const normalized = await normalizeImage(value)
        if (normalized) {
          nextImages[id] = 'idb:' + normalized.key
          blobs.set(normalized.key, normalized.blob)
        }
      }
    }
    posts.push({
      id: post.id,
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
      name: blog.name,
      bio: blog.bio,
      about: blog.about,
      posts,
      updatedAt: ts,
    },
    blobs,
  }
}

/** 将 `idb:<key>` 引用与二进制 Blob 映射还原为可直接渲染的博客对象（复用既有 URL 避免重复分配） */
function hydrate(snapshot, blobs) {
  for (const [k, blob] of blobs) {
    const existing = keyToBlob.get(k)
    if (!existing) {
      const url = URL.createObjectURL(blob)
      keyToBlob.set(k, { blob, url })
      urlToBlob.set(url, { blob, key: k })
    }
  }
  const hydrated = {
    name: snapshot.name,
    bio: snapshot.bio,
    about: snapshot.about,
    posts: snapshot.posts.map((post) => {
      const images = {}
      if (post.images && typeof post.images === 'object') {
        for (const [id, ref] of Object.entries(post.images)) {
          if (typeof ref === 'string' && ref.startsWith('idb:')) {
            const k = ref.slice(4)
            const entry = keyToBlob.get(k)
            if (entry) images[id] = entry.url
          } else if (isImageData(ref)) {
            images[id] = ref
          }
        }
      }
      return {
        id: post.id,
        title: post.title,
        body: post.body,
        date: post.date,
        cat: post.cat,
        draft: !!post.draft,
        ...(Object.keys(images).length ? { images } : {}),
      }
    }),
  }
  return migrateCategories(hydrated)
}

/** 将快照与二进制图片写入 IndexedDB，并自动清理孤立的旧图片 Blob */
async function saveToIdb(db, snapshot, blobs) {
  await new Promise((resolve, reject) => {
    const tx = db.transaction(['state', 'blobs'], 'readwrite')
    const stateStore = tx.objectStore('state')
    const blobStore = tx.objectStore('blobs')
    stateStore.put(snapshot, 'blog')
    for (const [k, blob] of blobs) blobStore.put(blob, k)
    const keysReq = blobStore.getAllKeys()
    keysReq.onsuccess = () => {
      for (const existingKey of keysReq.result) {
        if (!blobs.has(existingKey)) blobStore.delete(existingKey)
      }
    }
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error || new Error('IndexedDB 写入被中止'))
  })
}

/** 从 IndexedDB 读取完整快照与二进制图片 */
async function loadFromIdb(db) {
  const snapshot = await idbGet(db, 'state', 'blog')
  if (!snapshot || !Array.isArray(snapshot.posts)) return null
  const wanted = new Set()
  for (const post of snapshot.posts) {
    if (!post.images) continue
    for (const ref of Object.values(post.images)) {
      if (typeof ref === 'string' && ref.startsWith('idb:')) wanted.add(ref.slice(4))
    }
  }
  const blobs = new Map()
  if (wanted.size) {
    await new Promise((resolve, reject) => {
      const tx = db.transaction('blobs', 'readonly')
      const blobStore = tx.objectStore('blobs')
      for (const k of wanted) {
        const req = blobStore.get(k)
        req.onsuccess = () => {
          if (req.result instanceof Blob) blobs.set(k, req.result)
        }
      }
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
  }
  return { snapshot, blobs }
}

/** 同步写入轻量文本启动缓存（不含图片数据，仅用于刷新首帧零闪烁渲染；超限时静默忽略） */
function writeFastCache(blog, ts) {
  try {
    const textOnly = {
      updatedAt: ts,
      name: blog.name,
      bio: blog.bio,
      about: blog.about,
      posts: blog.posts.map(({ id, title, body, date, cat, draft }) => ({
        id,
        title,
        body,
        date,
        cat,
        draft: !!draft,
      })),
    }
    localStorage.setItem(fastKey, JSON.stringify(textOnly))
  } catch {
    /* 文本超 5 MB 或禁用 localStorage 时静默忽略，IndexedDB 与本地目录仍完整可用 */
  }
}

/** 刷新浏览器存储配额估算值 */
async function refreshQuota() {
  if (navigator.storage?.estimate) {
    try {
      const est = await navigator.storage.estimate()
      if (est?.quota && est.quota > LEGACY_QUOTA) estimatedQuota = est.quota
    } catch {
      /* 保持默认估算值 */
    }
  }
}

/**
 * 异步初始化本地存储：
 * 1. 打开 IndexedDB 并获取浏览器可用空间估算；
 * 2. 若检测到旧版 localStorage（yun-blog-1）存在数据，自动无损迁移到 IndexedDB 并释放 localStorage；
 * 3. 加载已保存的本地目录句柄（若有），在权限仍有效时自动同步；
 * 返回 true 表示数据相对首帧有更新，调用方应重新渲染。
 */
let initPromise = null
function initStore() {
  if (reader) return Promise.resolve(false)
  if (initPromise) return initPromise
  const beforeSig = viewSignature(data)
  const startMutations = mutationCount
  initPromise = (async () => {
    const db = await openDB()
    if (!db) {
      storageMode = 'localStorage'
      return false
    }
    storageMode = 'idb'
    await refreshQuota()

    // 1. 优先检查并迁移旧版 localStorage 中的数据（兼顾老用户升级与脚本注入）
    let legacyData = null
    try {
      const raw = localStorage.getItem(key)
      if (raw) legacyData = JSON.parse(raw)
    } catch {
      legacyData = null
    }

    if (legacyData && Array.isArray(legacyData.posts)) {
      migrateCategories(legacyData)
      const ts = Date.now()
      const { snapshot, blobs } = await dehydrate(legacyData, ts)
      await saveToIdb(db, snapshot, blobs)
      if (mutationCount === startMutations) {
        data = hydrate(snapshot, blobs)
        updatedAt = ts
        writeFastCache(data, ts)
      }
      try {
        localStorage.removeItem(key)
      } catch {
        /* 忽略清理失败 */
      }
    } else if (mutationCount === startMutations) {
      // 2. 从 IndexedDB 恢复完整文章与图片 Blob
      const stored = await loadFromIdb(db)
      if (stored && mutationCount === startMutations) {
        const idbTs = Number(stored.snapshot.updatedAt) || 0
        // 若同标签页刚同步写入了更新的 fastCache（例如存草稿后瞬间刷新），保留较新的一份并补写回 IDB
        if (updatedAt > idbTs && data.posts.length) {
          const { snapshot, blobs } = await dehydrate(data, updatedAt)
          await saveToIdb(db, snapshot, blobs)
        } else {
          data = hydrate(stored.snapshot, stored.blobs)
          updatedAt = idbTs
          writeFastCache(data, idbTs)
        }
      }
    }

    // 3. 恢复上次绑定的本地目录句柄（若权限仍为 granted 则直接同步）
    try {
      const savedHandle = await idbGet(db, 'handles', 'folder')
      if (savedHandle) {
        folderHandle = savedHandle
        folderName = savedHandle.name || '本地目录'
        const perm = await queryFolderPermission(savedHandle)
        if (perm === 'granted') {
          folderState = 'connected'
          const disk = await readFolderData(savedHandle)
          if (disk && disk.snapshot.updatedAt > updatedAt && mutationCount === startMutations) {
            await saveToIdb(db, disk.snapshot, disk.blobs)
            data = hydrate(disk.snapshot, disk.blobs)
            updatedAt = disk.snapshot.updatedAt
            writeFastCache(data, updatedAt)
          }
        } else {
          folderState = 'pending'
        }
      }
    } catch {
      folderHandle = null
      folderState = 'unbound'
      folderName = ''
    }

    return mutationCount === startMutations && viewSignature(data) !== beforeSig
  })()
  return initPromise
}

/** 估算候选博客数据对象的字节占用（图片按真实二进制大小计算，无 Base64 膨胀） */
function usage(next) {
  let bytes = 0
  const seen = new Set()
  const textClone = {
    name: next.name,
    bio: next.bio,
    about: next.about,
    posts: next.posts.map(({ id, title, body, date, cat, draft, images }) => {
      if (images) {
        for (const value of Object.values(images)) {
          if (typeof value !== 'string' || seen.has(value)) continue
          seen.add(value)
          const cached = urlToBlob.get(value)
          if (cached) bytes += cached.blob.size
          else if (isImageData(value)) {
            const comma = value.indexOf(',')
            bytes += comma > 0 ? Math.floor(((value.length - comma - 1) * 3) / 4) : value.length
          }
        }
      }
      return { id, title, body, date, cat, draft }
    }),
  }
  bytes += new TextEncoder().encode(JSON.stringify(textClone)).length
  return bytes
}

/** 将最新博客数据持久化到 IndexedDB（以及已绑定的本地目录），并更新内存引用 */
function persist(next) {
  mutationCount++
  const cleaned = migrateCategories(cleanBlog(next))
  const ts = Date.now()
  data = cleaned
  updatedAt = ts
  writeFastCache(cleaned, ts)

  if (reader) return Promise.resolve()

  const task = writeQueue.then(async () => {
    const db = await openDB()
    if (db) {
      storageMode = 'idb'
      const { snapshot, blobs } = await dehydrate(cleaned, ts)
      await saveToIdb(db, snapshot, blobs)
      if (folderHandle && folderState === 'connected') {
        try {
          await writeFolderData(folderHandle, snapshot, blobs)
        } catch (error) {
          // 目录权限失效或目录被移除时降级为待重连，不阻断 IndexedDB 保存
          folderState = 'pending'
          console.warn('本地目录写入失败，已安全保存到 IndexedDB：', error)
        }
      }
      refreshQuota()
      return
    }

    // 兜底：不支持 IndexedDB 的极旧环境回退 localStorage
    storageMode = 'localStorage'
    localStorage.setItem(key, JSON.stringify(cleaned))
  })
  writeQueue = task.catch(() => {})
  return task
}

/** 绑定新的本地硬盘目录：自动判断是从目录加载还是将当前浏览器数据写入目录 */
async function bindFolder() {
  await initStore()
  const handle = await pickDataFolder()
  if (!handle) return { cancelled: true }
  const db = await openDB()
  if (db) {
    try {
      await idbPut(db, 'handles', 'folder', handle)
    } catch {
      /* 忽略句柄持久化失败，当前会话仍可正常读写本地目录 */
    }
  }
  folderHandle = handle
  folderName = handle.name || '本地目录'
  folderState = 'connected'

  const disk = await readFolderData(handle)
  if (disk && disk.snapshot.posts.length > 0) {
    const useDisk =
      data.posts.length === 0 ||
      confirm(
        '本地目录「' +
          folderName +
          '」已有 ' +
          disk.snapshot.posts.length +
          ' 篇文章。\n点击「确定」从目录加载；\n点击「取消」用当前浏览器中的 ' +
          data.posts.length +
          ' 篇文章覆盖目录。',
      )
    if (useDisk) {
      if (db) await saveToIdb(db, disk.snapshot, disk.blobs)
      data = hydrate(disk.snapshot, disk.blobs)
      updatedAt = disk.snapshot.updatedAt || Date.now()
      writeFastCache(data, updatedAt)
      return { action: 'loaded', count: data.posts.length, folderName }
    }
  }

  const ts = Date.now()
  updatedAt = ts
  const { snapshot, blobs } = await dehydrate(data, ts)
  await writeFolderData(handle, snapshot, blobs)
  if (db) await saveToIdb(db, snapshot, blobs)
  return { action: 'saved', count: data.posts.length, images: blobs.size, folderName }
}

/** 刷新页面后一键重新授权并恢复上次绑定的本地目录同步 */
async function reconnectFolder() {
  await initStore()
  if (!folderHandle) return bindFolder()
  const perm = await requestFolderPermission(folderHandle)
  if (perm !== 'granted') return { denied: true, folderName }
  folderState = 'connected'
  const db = await openDB()
  const disk = await readFolderData(folderHandle)
  if (disk && disk.snapshot.updatedAt > updatedAt) {
    if (db) await saveToIdb(db, disk.snapshot, disk.blobs)
    data = hydrate(disk.snapshot, disk.blobs)
    updatedAt = disk.snapshot.updatedAt
    writeFastCache(data, updatedAt)
    return { action: 'loaded', count: data.posts.length, folderName }
  }
  const ts = Date.now()
  updatedAt = ts
  const { snapshot, blobs } = await dehydrate(data, ts)
  await writeFolderData(folderHandle, snapshot, blobs)
  if (db) await saveToIdb(db, snapshot, blobs)
  return { action: 'synced', count: data.posts.length, images: blobs.size, folderName }
}

/** 手动立即将当前数据写入已绑定的本地目录 */
async function syncFolderNow() {
  await initStore()
  if (!folderHandle) return { unbound: true }
  if (folderState !== 'connected') return reconnectFolder()
  const ts = Date.now()
  updatedAt = ts
  const { snapshot, blobs } = await dehydrate(data, ts)
  await writeFolderData(folderHandle, snapshot, blobs)
  const db = await openDB()
  if (db) await saveToIdb(db, snapshot, blobs)
  return { action: 'synced', count: data.posts.length, images: blobs.size, folderName }
}

/** 解除本地目录绑定（不会删除硬盘上已保存的文件，后续继续使用 IndexedDB） */
async function unbindFolder() {
  const db = await openDB()
  if (db) await idbDelete(db, 'handles', 'folder')
  folderHandle = null
  folderState = 'unbound'
  folderName = ''
}

/** 返回当前存储后端、容量与本地目录连接状态，供编辑器与关于弹窗展示 */
function getStorageInfo() {
  return {
    mode: storageMode,
    quota: storageMode === 'idb' ? estimatedQuota : LEGACY_QUOTA,
    warnBytes: storageMode === 'idb' ? SITE_WARN_BYTES : LEGACY_QUOTA * 0.8,
    fsSupported: isFsSupported(),
    folderState,
    folderName,
  }
}

/** 判断当前本地是否已有用户数据（用于导入旧博客防覆盖保护） */
function hasSavedData() {
  return data.posts.length > 0 || Boolean(localStorage.getItem(key))
}

const quota = LEGACY_QUOTA

export {
  reader,
  key,
  data,
  cats,
  templates,
  legacy,
  visible,
  persist,
  quota,
  usage,
  initStore,
  resolveImageDataUrl,
  bindFolder,
  reconnectFolder,
  syncFolderNow,
  unbindFolder,
  getStorageInfo,
  hasSavedData,
}
