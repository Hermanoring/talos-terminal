/* ============================================================
 * MARGIN CALL · TALOS — Electron 预加载脚本
 *   只做一件事：用 contextBridge 把「窗口壳能力」暴露成 window.talosShell
 *   （全部走 ipcRenderer.invoke，不向页面泄露任何 Node 能力）。
 *
 *   webPreferences 里是 contextIsolation:true / sandbox:true，
 *   所以这里除 require('electron') 之外不碰任何 Node API。
 *   网页侧（app/js/ui.js 的设置页）拿不到它就整体降级为纯浏览器版，
 *   不会抛错 —— 这也是 web 端能直接跑的同一个包的原因。
 * ========================================================== */
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function invoke(channel, ...args) {
  return ipcRenderer.invoke(channel, ...args);
}

const talosShell = {
  /* 改窗口尺寸（主进程会 clamp 到当前显示器工作区） */
  setSize(w, h) { return invoke('talos:setSize', Number(w) || 0, Number(h) || 0); },
  /* 全屏开关 */
  setFullscreen(on) { return invoke('talos:setFullscreen', !!on); },
  /* 窗口置顶 */
  setOnTop(on) { return invoke('talos:setOnTop', !!on); },
  /* 无边框窗口：只写配置文件，返回 { restart:true }，重启后生效 */
  setFrame(on) { return invoke('talos:setFrame', !!on); },
  /* 立刻重启（app.relaunch + app.quit） */
  relaunch() { return invoke('talos:relaunch'); },
  /* 版本 / 边框 / 全屏 / 置顶 / 尺寸 / userData / 端口 等只读信息 */
  info() { return invoke('talos:info'); }
};

try {
  contextBridge.exposeInMainWorld('talosShell', talosShell);
} catch (e) {
  /* 极老版本或被禁用 contextIsolation 时：不暴露也要让页面能跑 */
  try { window.talosShell = talosShell; } catch (e2) { /* 忽略 */ }
}
