/**
 * 前端应用总入口（main.js）
 * 统一挂载基于 data-action 的全局点击事件委托、初始化首屏渲染与阅读路由、
 * 激活液态玻璃滑块/高光交互、初始化双模式音乐播放器并触发首屏入场动画。
 */
import {
  reader,
  initStore,
  bindFolder,
  reconnectFolder,
  syncFolderNow,
  unbindFolder,
} from './store.js'
import { modal, setupGlass, revealPage } from './ui.js'
import {
  online,
  layout,
  render,
  choose,
  home,
  archive,
  searchPosts,
  about,
  route,
  copyLink,
  copyCode,
  scrollToSection,
} from './reader.js'
import { edit, profile, drafts, writingRoute, leaveEditor } from './editor.js'
import { importOld, download } from './transfer.js'
import {
  setupPlayer,
  toggleMusic,
  closeMusic,
  musicPrev,
  musicPlay,
  musicNext,
  musicMute,
  musicSelect,
  musicPick,
  musicClear,
  musicToggleList,
} from './player.js'

// 全局动作路由表：采用事件委托统一分发，弹窗与文章视图动态重绘出的按钮无需重复绑事件
const actions = {
  home,
  archive,
  about,
  searchPosts,
  close: () => modal.close(),
  openPost: () => modal.close(),
  copyLink,
  copyCode,
  grid: () => layout(false),
  list: () => layout(true),
  choose: (button) => choose(button.textContent),
  toggleMusic,
  closeMusic,
  musicPrev,
  musicPlay,
  musicNext,
  musicMute,
  musicSelect,
  musicPick,
  musicClear,
  musicToggleList,
  scrollToSection,
}
// 仅在本地离线写作版（非只读版）中挂载写作、改资料、草稿箱、本地目录同步与导入导出动作
async function runFolderAction(fn, emptyNotice) {
  try {
    const result = await fn()
    if (!result || result.cancelled) return
    if (result.denied) {
      alert('未获得目录读写权限，仍将使用 IndexedDB 保存。')
    } else if (result.action === 'loaded') {
      render()
      navigate()
      alert('已从本地目录「' + result.folderName + '」加载 ' + result.count + ' 篇文章。')
    } else if (result.action === 'saved' || result.action === 'synced') {
      alert(
        '已同步到目录「' +
          result.folderName +
          '」（' +
          result.count +
          ' 篇文章，' +
          result.images +
          ' 张图片）。',
      )
    } else if (emptyNotice) {
      alert(emptyNotice)
    }
    if (modal.open && modal.querySelector('.storage-card')) about()
  } catch (error) {
    alert(error?.message || '本地目录操作失败，请重试。')
  }
}
if (!reader)
  Object.assign(actions, {
    edit: (button) => edit(button.hasAttribute('data-id') ? Number(button.dataset.id) : undefined),
    profile,
    drafts,
    leaveEditor,
    importOld,
    download,
    bindFolder: () => runFolderAction(bindFolder),
    reconnectFolder: () => runFolderAction(reconnectFolder),
    syncFolder: () => runFolderAction(syncFolderNow),
    unbindFolder: () =>
      runFolderAction(async () => {
        if (!confirm('解除目录绑定？硬盘上的文件不会被删除，后续继续使用 IndexedDB 保存。'))
          return { cancelled: true }
        await unbindFolder()
        return { unbound: true }
      }, '已解除本地目录绑定。'),
  })
document.addEventListener('click', (event) => {
  if (online && !event.defaultPrevented && event.button === 0) {
    const link = event.target.closest('a.post, a.pager-card, a.archive, a[data-action="home"]')
    if (link) {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || link.target) return
      event.preventDefault()
      if (modal.open) modal.close()
      if (link.dataset.action === 'home') return home()
      if (location.href !== link.href) history.pushState(null, '', link.href)
      navigate()
      return
    }
  }
  const target = event.target.closest('button[data-action], a[data-action]')
  if (!target || !Object.hasOwn(actions, target.dataset.action)) return
  // 按住 Ctrl/Cmd/Shift/Alt 点击链接时放行浏览器原生的「新标签页打开」行为
  if (target.tagName === 'A' && (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey))
    return
  actions[target.dataset.action](target)
})
// 按顺序完成内容渲染 → 路由视图对齐 → 导航滑块测量 → 播放器挂载 → 首屏入场动效
render()
function navigate() {
  if (reader || !writingRoute()) route()
}
navigate()
if (online)
  window.addEventListener('popstate', () => {
    if (modal.open) modal.close()
    navigate()
  })
else window.addEventListener('hashchange', navigate)
setupGlass()
setupPlayer()
revealPage()
// 本地写作模式下异步从 IndexedDB（及已授权本地目录）还原二进制图片与完整文章，若有增量则无感刷新视图
if (!reader) {
  initStore().then((changed) => {
    if (changed) {
      render()
      navigate()
    }
    if (modal.open && modal.querySelector('.storage-card')) about()
  })
}
