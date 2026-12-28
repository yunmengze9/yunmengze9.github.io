/**
 * 前端应用总入口（main.js）
 * 统一挂载基于 data-action 的全局点击事件委托、初始化首屏渲染与 Hash 路由、
 * 激活液态玻璃滑块/高光交互、初始化双模式音乐播放器并触发首屏入场动画。
 */
import { reader } from './store.js'
import { modal, setupGlass, revealPage } from './ui.js'
import {
  layout,
  render,
  choose,
  home,
  archive,
  searchPosts,
  about,
  route,
  copyLink,
  scrollToSection,
} from './reader.js'
import { edit, profile, drafts } from './editor.js'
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
// 仅在本地离线写作版（非只读版）中挂载写作、改资料、草稿箱与导入导出动作
if (!reader)
  Object.assign(actions, {
    edit: (button) => edit(button.hasAttribute('data-id') ? Number(button.dataset.id) : undefined),
    profile,
    drafts,
    importOld,
    download,
  })
document.addEventListener('click', (event) => {
  const target = event.target.closest('button[data-action], a[data-action]')
  if (!target || !Object.hasOwn(actions, target.dataset.action)) return
  // 按住 Ctrl/Cmd/Shift/Alt 点击链接时放行浏览器原生的「新标签页打开」行为
  if (target.tagName === 'A' && (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey))
    return
  actions[target.dataset.action](target)
})
// 按顺序完成内容渲染 → 路由视图对齐 → 导航滑块测量 → 播放器挂载 → 首屏入场动效
render()
route()
window.addEventListener('hashchange', route)
setupGlass()
setupPlayer()
revealPage()
