/**
 * 双模式内置音乐播放器模块（player.js）
 * - 桌面端（> 960px）：常驻左侧主控台，首页默认展开完整控制，进入文章页自动通过 FLIP 动画折叠为紧凑迷你态；
 * - 窄屏端（<= 960px）：收纳为顶栏 `#musicToggle` 触发的悬浮弹出层，支持 Escape 与外部点击关闭；
 * - 全程维护唯一的离屏 `Audio` 实例，确保跨路由切页、跨断点缩放以及导出阅读版时播放零中断，
 *   并支持内置歌单与本地音频文件临时试听（页面卸载时自动回收 blob: 句柄）。
 */
import { reader } from './store.js'
import { tracks as configuredTracks, resolveMusicAsset } from './playlist.js'

const ICON_CLOSE =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6"/></svg>'
const ICON_PREV =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6l-9 6 9 6V6z" fill="currentColor" stroke="none"/><path d="M6 5v14"/></svg>'
const ICON_NEXT =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l9 6-9 6V6z" fill="currentColor" stroke="none"/><path d="M18 5v14"/></svg>'
const ICON_PLAY =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.2v13.6L19 12z" fill="currentColor" stroke="none"/></svg>'
const ICON_PAUSE =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.5 5v14M15.5 5v14" stroke-width="2.4"/></svg>'
const ICON_VOLUME =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5v5h3.5L12 18V6L7.5 9.5z"/><path d="M15.5 9a4.2 4.2 0 0 1 0 6"/><path d="M18 6.6a7.5 7.5 0 0 1 0 10.8"/></svg>'
const ICON_MUTE =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5v5h3.5L12 18V6L7.5 9.5z"/><path d="m16 9 5 6m0-6-5 6"/></svg>'
const FALLBACK_COVER =
  '<svg class="music-cover-fallback" viewBox="0 0 64 64" aria-hidden="true">' +
  '<circle cx="32" cy="32" r="29" fill="#08102c" stroke="#86dcff" stroke-opacity="0.45"/>' +
  '<circle cx="32" cy="32" r="22" fill="none" stroke="#ff9ada" stroke-opacity="0.42" stroke-width="1.3" stroke-dasharray="2.5 5.5"/>' +
  '<circle cx="32" cy="32" r="12.5" fill="#0c163b" stroke="#c3eaff" stroke-opacity="0.55"/>' +
  '<circle cx="32" cy="32" r="3.4" fill="#ff9ada"/>' +
  '<path d="M32 20.5a11.5 11.5 0 0 1 10.8 7.8" fill="none" stroke="#88ddff" stroke-width="2" stroke-linecap="round"/>' +
  '</svg>'
const PANEL_HTML =
  '<div class="music-head">' +
  '<div class="music-cover" id="musicCover"></div>' +
  '<div class="music-info">' +
  '<p class="music-title" id="musicTitle">暂未添加曲目</p>' +
  '<p class="music-artist" id="musicArtist"></p>' +
  '<p class="music-status" id="musicStatus" role="status">可点下方选本地音频试听</p>' +
  '</div>' +
  '<button class="music-close" type="button" data-action="closeMusic" aria-label="关闭音乐播放器" title="关闭">' +
  ICON_CLOSE +
  '</button>' +
  '<button id="musicFold" class="music-fold" type="button" data-action="toggleMusic" aria-controls="musicPanel" aria-label="收起播放器" aria-expanded="true">' +
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 9 7 7 7-7"/></svg></button>' +
  '</div>' +
  '<div class="music-progress">' +
  '<span class="music-time" id="musicCurrent">00:00</span>' +
  '<input class="music-range" type="range" id="musicSeek" min="0" max="100" step="0.1" value="0" aria-label="播放进度" disabled>' +
  '<span class="music-time" id="musicDuration">00:00</span>' +
  '</div>' +
  '<div class="music-controls">' +
  '<button class="music-btn" type="button" id="musicPrev" data-action="musicPrev" aria-label="上一首" title="上一首">' +
  ICON_PREV +
  '</button>' +
  '<button class="music-btn music-play" type="button" id="musicPlay" data-action="musicPlay" aria-label="播放" title="播放" disabled>' +
  ICON_PLAY +
  '</button>' +
  '<button class="music-btn" type="button" id="musicNext" data-action="musicNext" aria-label="下一首" title="下一首">' +
  ICON_NEXT +
  '</button>' +
  '<button class="music-btn music-mute" type="button" id="musicMute" data-action="musicMute" aria-label="静音" title="静音" aria-pressed="false" disabled>' +
  ICON_VOLUME +
  '</button>' +
  '<input class="music-range music-volume" type="range" id="musicVolume" min="0" max="1" step="0.01" value="0.8" aria-label="音量" disabled>' +
  '</div>' +
  '<button class="music-drawer-toggle" type="button" id="musicListToggle" data-action="musicToggleList" aria-expanded="false" aria-controls="musicDrawer">' +
  '<span class="music-drawer-label"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h10"/></svg>歌单</span>' +
  '<span class="music-drawer-meta"><span id="musicListCount">0</span> 首<svg class="music-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></span>' +
  '</button>' +
  '<div class="music-drawer" id="musicDrawer" inert><div class="music-drawer-content">' +
  '<div class="music-picker">' +
  '<button class="pill music-pick" type="button" id="musicPick" data-action="musicPick">本地试听</button>' +
  '<button class="music-clear" type="button" data-action="musicClear" hidden>清空本地</button>' +
  '</div>' +
  '<div class="music-list" id="musicList" hidden></div>' +
  '</div></div>' +
  '<input id="musicFile" type="file" accept="audio/*" multiple hidden>'

let initialized = false
let panel = null
let toggle = null
let fold = null
let coverBox = null
let titleEl = null
let artistEl = null
let statusEl = null
let seekEl = null
let currentEl = null
let durationEl = null
let playBtn = null
let muteBtn = null
let prevBtn = null
let nextBtn = null
let volumeEl = null
let listEl = null
let listToggle = null
let listCountEl = null
let drawer = null
let fileEl = null
let clearBtn = null
let audio = null
let tracks = []
let current = -1
let coverToken = 0
const state = { error: false, played: false, playError: '' }
const mobileQuery = matchMedia('(max-width: 960px)')
const motion = matchMedia('(prefers-reduced-motion: no-preference)')
const foldAnimations = new Set()
const view = { ready: false, mobile: false, article: false, expanded: true, drawer: false }

const escapeHtml = (value) =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')

/** 将秒数格式化为 `MM:SS`（总时长可选向上取整以避免 0 秒短音频显示为 00:00） */
function formatTime(seconds, roundUp = false) {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0
  const total = roundUp ? Math.ceil(safe) : Math.floor(safe)
  const minutes = Math.floor(total / 60)
  const secs = total % 60
  return String(minutes).padStart(2, '0') + ':' + String(secs).padStart(2, '0')
}

function hasTrack() {
  return current >= 0 && current < tracks.length
}

function hasDuration() {
  return hasTrack() && Number.isFinite(audio.duration) && audio.duration > 0
}

/** 读取并规范化 `playlist.js` 中配置的内置歌单，过滤无效路径 */
function normalizeTracks() {
  const list = []
  if (!Array.isArray(configuredTracks)) return list
  for (const item of configuredTracks) {
    if (!item || typeof item !== 'object') continue
    const src = resolveMusicAsset(item.audio, reader, 'audio')
    if (!src) continue
    list.push({
      title: typeof item.title === 'string' && item.title.trim() ? item.title.trim() : '未知曲目',
      artist:
        typeof item.artist === 'string' && item.artist.trim() ? item.artist.trim() : '未知歌手',
      src,
      cover: resolveMusicAsset(item.cover, reader, 'cover'),
      local: false,
    })
  }
  return list
}

/** 异步预加载专辑封面：仅在图片成功解码且曲目未切走时替换占位黑胶图标，避免破图闪烁 */
function renderCover(track) {
  const token = ++coverToken
  coverBox.innerHTML = FALLBACK_COVER
  if (!track || !track.cover) return
  // 先离屏探测加载，确认图片有效后再插入卡片容器
  const img = new Image()
  img.className = 'music-cover-img'
  img.alt = ''
  img.decoding = 'async'
  img.addEventListener('load', () => {
    if (token === coverToken) coverBox.replaceChildren(img)
  })
  img.addEventListener('error', () => {
    /* 封面加载失败时保留默认霓虹黑胶唱片矢量占位图 */
  })
  img.src = track.cover
}

function showTrack(track) {
  titleEl.textContent = track.title
  titleEl.title = track.title
  artistEl.textContent = track.artist
  artistEl.title = track.artist
  renderCover(track)
}

function showEmpty() {
  coverToken++
  coverBox.innerHTML = FALLBACK_COVER
  titleEl.textContent = '暂未添加曲目'
  titleEl.removeAttribute('title')
  artistEl.textContent = ''
  artistEl.removeAttribute('title')
}

/** 渲染歌单曲目列表与曲目计数，并按是否存在本地试听曲目控制「清空本地」按钮显隐 */
function renderList() {
  listEl.hidden = tracks.length === 0
  if (listCountEl) listCountEl.textContent = String(tracks.length)
  listEl.innerHTML = tracks
    .map((track, index) => {
      const active = index === current
      return (
        '<button class="music-item' +
        (active ? ' is-current' : '') +
        '" type="button" data-action="musicSelect" data-index="' +
        index +
        '"' +
        (active ? ' aria-current="true"' : '') +
        '><span class="music-item-index">' +
        String(index + 1).padStart(2, '0') +
        '</span><span class="music-item-text"><span class="music-item-title">' +
        escapeHtml(track.title) +
        '</span><span class="music-item-artist">' +
        escapeHtml(track.artist) +
        '</span></span><span class="music-item-dot" aria-hidden="true"></span></button>'
      )
    })
    .join('')
  clearBtn.hidden = !tracks.some((track) => track.local)
}

function updateStatus() {
  let text
  if (state.error) text = '音频加载失败，请检查文件'
  else if (state.playError) text = state.playError
  else if (!hasTrack()) text = '可点下方选本地音频试听'
  else if (!audio.paused && !audio.ended) text = '正在播放'
  else if (state.played) text = '已暂停'
  else text = '准备播放'
  statusEl.textContent = text
  statusEl.classList.toggle('is-error', state.error || Boolean(state.playError))
}

function updatePlayState() {
  const has = hasTrack()
  const playing = has && !state.error && !audio.paused && !audio.ended
  toggle.classList.toggle('is-playing', playing)
  panel.classList.toggle('is-playing', playing)
  playBtn.disabled = !has
  prevBtn.disabled = nextBtn.disabled = muteBtn.disabled = volumeEl.disabled = !has
  seekEl.disabled = !hasDuration()
  const label = playing ? '暂停' : '播放'
  playBtn.setAttribute('aria-label', label)
  playBtn.title = label
  playBtn.innerHTML = playing ? ICON_PAUSE : ICON_PLAY
  updateStatus()
}

function updateVolumeUI() {
  if (!audio || !volumeEl) return
  const value = Math.min(1, Math.max(0, Number.isFinite(audio.volume) ? audio.volume : 0.8))
  volumeEl.value = String(value)
  volumeEl.style.setProperty('--progress', (audio.muted ? 0 : value) * 100 + '%')
  muteBtn.setAttribute('aria-pressed', String(audio.muted))
  const label = audio.muted ? '取消静音' : '静音'
  muteBtn.setAttribute('aria-label', label)
  muteBtn.title = label
  muteBtn.innerHTML = audio.muted || value === 0 ? ICON_MUTE : ICON_VOLUME
}

function syncDuration() {
  const duration = hasDuration() ? audio.duration : 0
  durationEl.textContent = formatTime(duration, true)
  seekEl.disabled = !duration
  if (!duration) {
    seekEl.value = '0'
    seekEl.style.setProperty('--progress', '0%')
    currentEl.textContent = '00:00'
  }
}

function syncProgress() {
  const duration = hasDuration() ? audio.duration : 0
  const time = Number.isFinite(audio.currentTime) && audio.currentTime > 0 ? audio.currentTime : 0
  const percent = duration ? Math.min(100, Math.max(0, (time / duration) * 100)) : 0
  seekEl.value = String(percent)
  seekEl.style.setProperty('--progress', percent.toFixed(2) + '%')
  currentEl.textContent = formatTime(time)
}

async function playAudio() {
  if (!audio || !hasTrack()) return
  state.playError = ''
  try {
    await audio.play()
  } catch (error) {
    if (error && error.name === 'AbortError') return
    state.playError =
      error && error.name === 'NotAllowedError' ? '点击播放开始试听' : '无法播放，请稍后重试'
    updatePlayState()
  }
}

function selectTrack(index, autoplay = false) {
  if (!audio || index < 0 || index >= tracks.length) return
  current = index
  const track = tracks[current]
  state.error = false
  state.played = false
  state.playError = ''
  audio.pause()
  audio.src = track.src
  audio.loop = tracks.length === 1
  audio.load()
  showTrack(track)
  renderList()
  syncDuration()
  syncProgress()
  updatePlayState()
  if (autoplay) playAudio()
}

function onEnded() {
  if (!audio || !hasTrack()) return
  if (tracks.length === 1) {
    audio.currentTime = 0
    state.played = false
    updatePlayState()
    syncProgress()
    playAudio()
    return
  }
  selectTrack((current + 1) % tracks.length, true)
}

/** 拖动进度条时实时定位播放时间点 */
function seekFromInput() {
  if (!hasDuration()) return
  const percent = Math.min(100, Math.max(0, Number(seekEl.value) || 0))
  const time = (percent / 100) * audio.duration
  seekEl.style.setProperty('--progress', percent.toFixed(2) + '%')
  currentEl.textContent = formatTime(time)
  try {
    audio.currentTime = time
  } catch {
    /* 不支持随机跳转定位的流媒体保持当前播放位置 */
  }
}

function volumeFromInput() {
  const value = Math.min(1, Math.max(0, Number(volumeEl.value) || 0))
  if (audio.muted && value > 0) audio.muted = false
  audio.volume = value
  updateVolumeUI()
}

/** 释放所有本地试听音频创建的临时 `blob:` URL，防止内存泄漏 */
function releaseLocalUrls() {
  for (const track of tracks) {
    if (!track.objectUrl) continue
    URL.revokeObjectURL(track.objectUrl)
    track.objectUrl = ''
  }
}

function clearLocalTracks() {
  if (!audio) return
  const locals = tracks.filter((track) => track.local)
  if (!locals.length) return
  const currentTrack = hasTrack() ? tracks[current] : null
  if (currentTrack && currentTrack.local) audio.pause()
  tracks = tracks.filter((track) => !track.local)
  for (const track of locals) {
    URL.revokeObjectURL(track.objectUrl)
    track.objectUrl = ''
  }
  const kept = currentTrack && !currentTrack.local ? tracks.indexOf(currentTrack) : -1
  if (kept >= 0) {
    current = kept
    audio.loop = tracks.length === 1
    renderList()
    updatePlayState()
    return
  }
  if (!tracks.length) {
    current = -1
    audio.pause()
    audio.removeAttribute('src')
    audio.loop = false
    audio.load()
    state.error = false
    state.played = false
    state.playError = ''
    showEmpty()
    renderList()
    syncDuration()
    syncProgress()
    updatePlayState()
    return
  }
  selectTrack(0, false)
}

function pickLocalFiles() {
  const files = [...fileEl.files]
  fileEl.value = ''
  if (!files.length) return
  const added = []
  for (const file of files) {
    if (!file.type.startsWith('audio/') && !/\.(?:mp3|m4a|ogg|wav|flac)$/i.test(file.name)) continue
    const url = URL.createObjectURL(file)
    added.push({
      title: file.name.replace(/\.[^.]+$/, '').trim() || '本地音频',
      artist: '本地音频',
      src: url,
      cover: '',
      local: true,
      objectUrl: url,
    })
  }
  if (!added.length) {
    state.playError = '请选择音频文件'
    updateStatus()
    return
  }
  const firstNew = tracks.length
  tracks.push(...added)
  renderList()
  selectTrack(firstNew, true)
}

/** 切换歌单抽屉开关（使用 `inert` 配合 CSS Grid 0fr/1fr 实现无障碍且可平滑过渡的折叠） */
function setDrawer(open) {
  view.drawer = open
  if (drawer) drawer.inert = !open
  if (listToggle) listToggle.setAttribute('aria-expanded', String(open))
  if (panel) panel.classList.toggle('is-list-open', open)
}

function stopFold() {
  for (const animation of foldAnimations) animation.cancel()
  foldAnimations.clear()
}

// 先采样动画进行中的实时几何位置再取消旧动画，确保用户在折叠中途连点第二次也能丝滑反向衔接（FLIP 动画）
function animateFold(expanded) {
  const parts = [coverBox, titleEl, seekEl, prevBtn, playBtn, nextBtn]
  const before = parts.map((el) => el.getBoundingClientRect())
  const start = panel.getBoundingClientRect()
  stopFold()
  panel.classList.toggle('is-compact', !expanded)
  const end = panel.getBoundingClientRect()
  const after = parts.map((el) => el.getBoundingClientRect())
  const duration = expanded ? 340 : 280
  const easing = getComputedStyle(panel).getPropertyValue('--window-ease').trim() || 'ease'
  function move(el, from, to) {
    const animation = el.animate([from, to], {
      duration,
      easing,
    })
    foldAnimations.add(animation)
    animation.onfinish = () => foldAnimations.delete(animation)
  }
  move(panel, { height: start.height + 'px' }, { height: end.height + 'px' })
  parts.forEach((el, i) => {
    const a = before[i]
    const b = after[i]
    if (!a.width || !b.width) return
    const x =
      a.left - start.left - (b.left - end.left) + (el === titleEl ? 0 : (a.width - b.width) / 2)
    const y = a.top - start.top - (b.top - end.top) + (a.height - b.height) / 2
    const scale = el === titleEl ? '1' : a.width / b.width + ' ' + a.height / b.height
    move(el, { translate: x + 'px ' + y + 'px', scale }, { translate: '0 0', scale: '1' })
  })
}

function setExpanded(expanded, animate = false) {
  if (!panel || !toggle) return
  view.expanded = expanded
  panel.hidden = false
  if (animate && motion.matches) animateFold(expanded)
  else {
    stopFold()
    panel.classList.toggle('is-compact', !expanded)
  }
  fold.setAttribute('aria-expanded', String(expanded))
  fold.title = expanded ? '收起播放器' : '展开播放器'
  fold.setAttribute('aria-label', fold.title)
}

function closePopup() {
  if (!panel || !toggle) return
  panel.hidden = true
  toggle.setAttribute('aria-expanded', 'false')
}

/** 根据当前视口断点（桌面/窄屏）与路由状态（首页/文章页）同步播放器的驻留形态 */
function applyLayout(routeChanged = false) {
  if (!panel || !toggle) return
  const mobile = mobileQuery.matches
  const article = document.body.classList.contains('is-article')
  const wasMobile = view.mobile
  const wasArticle = view.article
  if (mobile) {
    stopFold()
    panel.classList.remove('is-compact')
    if (!wasMobile || !view.ready) closePopup()
    else toggle.setAttribute('aria-expanded', String(!panel.hidden))
  } else {
    toggle.setAttribute('aria-expanded', 'false')
    if (wasMobile || !view.ready) view.expanded = !article
    else if (routeChanged && article !== wasArticle) view.expanded = !article
    setExpanded(view.expanded, view.ready && !wasMobile && article !== wasArticle)
  }
  view.mobile = mobile
  view.article = article
  view.ready = true
  placePanel()
}

function placePanel() {
  if (!panel || !toggle) return
  if (!mobileQuery.matches) {
    panel.style.removeProperty('--music-top')
    return
  }
  const headerEl = toggle.closest('header')
  if (!headerEl) return
  const top = Math.round(headerEl.getBoundingClientRect().bottom + 10)
  panel.style.setProperty('--music-top', Math.max(8, top) + 'px')
}

export function setupPlayer() {
  if (initialized) return
  panel = document.getElementById('musicPanel')
  toggle = document.getElementById('musicToggle')
  if (!panel || !toggle) return
  initialized = true
  panel.innerHTML = PANEL_HTML
  fold = document.getElementById('musicFold')
  coverBox = document.getElementById('musicCover')
  titleEl = document.getElementById('musicTitle')
  artistEl = document.getElementById('musicArtist')
  statusEl = document.getElementById('musicStatus')
  seekEl = document.getElementById('musicSeek')
  currentEl = document.getElementById('musicCurrent')
  durationEl = document.getElementById('musicDuration')
  playBtn = document.getElementById('musicPlay')
  muteBtn = document.getElementById('musicMute')
  prevBtn = document.getElementById('musicPrev')
  nextBtn = document.getElementById('musicNext')
  volumeEl = document.getElementById('musicVolume')
  listEl = document.getElementById('musicList')
  listToggle = document.getElementById('musicListToggle')
  listCountEl = document.getElementById('musicListCount')
  drawer = document.getElementById('musicDrawer')
  fileEl = document.getElementById('musicFile')
  clearBtn = panel.querySelector('[data-action="musicClear"]')

  audio = new Audio()
  audio.preload = 'metadata'
  audio.volume = 0.8

  audio.addEventListener('loadedmetadata', () => {
    syncDuration()
    syncProgress()
    updateStatus()
  })
  audio.addEventListener('durationchange', () => {
    syncDuration()
    syncProgress()
  })
  audio.addEventListener('timeupdate', syncProgress)
  audio.addEventListener('play', () => {
    state.played = true
    state.playError = ''
    updatePlayState()
  })
  audio.addEventListener('playing', updatePlayState)
  audio.addEventListener('pause', updatePlayState)
  audio.addEventListener('ended', onEnded)
  audio.addEventListener('volumechange', updateVolumeUI)
  audio.addEventListener('error', () => {
    if (!hasTrack()) return
    state.error = true
    state.played = false
    state.playError = ''
    audio.pause()
    syncDuration()
    updatePlayState()
  })

  seekEl.addEventListener('input', seekFromInput)
  seekEl.addEventListener('change', seekFromInput)
  volumeEl.addEventListener('input', volumeFromInput)
  volumeEl.addEventListener('change', volumeFromInput)
  fileEl.addEventListener('change', pickLocalFiles)

  document.addEventListener('click', (event) => {
    if (!mobileQuery.matches || panel.hidden) return
    // 使用 composedPath() 判断点击路径，避免按钮点击后重绘内部 SVG 图标导致 target 脱离面板被误判为外部点击
    const path = event.composedPath()
    if (path.includes(panel) || path.includes(toggle)) return
    closePopup()
  })
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !mobileQuery.matches || panel.hidden) return
    if (document.getElementById('modal')?.open) return
    closePopup()
  })
  window.addEventListener('resize', placePanel)
  mobileQuery.addEventListener('change', () => applyLayout())
  motion.addEventListener('change', stopFold)
  document.addEventListener('blog:route', () => applyLayout(true))
  window.addEventListener('beforeunload', releaseLocalUrls)
  window.addEventListener('pagehide', (event) => {
    if (!event.persisted) releaseLocalUrls()
  })

  tracks = normalizeTracks()
  if (tracks.length) selectTrack(0, false)
  else {
    showEmpty()
    renderList()
    syncDuration()
    syncProgress()
    updatePlayState()
  }
  updateVolumeUI()
  setDrawer(false)
  applyLayout()
}

export function toggleMusic() {
  if (!initialized || !panel || !toggle) return
  if (mobileQuery.matches) {
    const open = panel.hidden
    if (open) {
      panel.hidden = false
      toggle.setAttribute('aria-expanded', 'true')
      placePanel()
    } else {
      closePopup()
    }
  } else {
    setExpanded(!view.expanded, true)
  }
}

export function closeMusic() {
  if (!panel) return
  if (mobileQuery.matches) closePopup()
  else setExpanded(false)
}

export function musicPlay() {
  if (!initialized || !hasTrack()) return
  if (audio.paused) playAudio()
  else audio.pause()
}

export function musicPrev() {
  if (!initialized || !tracks.length) return
  if (current < 0) return selectTrack(0, true)
  selectTrack((current - 1 + tracks.length) % tracks.length, true)
}

export function musicNext() {
  if (!initialized || !tracks.length) return
  if (current < 0) return selectTrack(0, true)
  selectTrack((current + 1) % tracks.length, true)
}

export function musicMute() {
  if (!initialized || !audio || !hasTrack()) return
  audio.muted = !audio.muted
  updateVolumeUI()
}

export function musicSelect(button) {
  if (!initialized || !button) return
  const index = Number(button.dataset.index)
  if (Number.isInteger(index)) selectTrack(index, true)
}

export function musicPick() {
  if (!fileEl) return
  fileEl.value = ''
  fileEl.click()
}

export function musicClear() {
  clearLocalTracks()
}

export function musicToggleList() {
  if (!initialized || !panel) return
  setDrawer(!view.drawer)
}
