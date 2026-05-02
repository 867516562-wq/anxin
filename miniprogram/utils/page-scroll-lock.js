/**
 * 禁止/恢复页面级滚动（与 page-meta 的 page-style 配合，部分端需 API 兜底）
 */
function setPageScrollLocked(locked) {
  if (typeof wx.setPageStyle !== 'function') return
  try {
    wx.setPageStyle({
      style: {
        overflow: locked ? 'hidden' : 'visible'
      }
    })
  } catch (e) {
    // 低版本或模拟器不支持时忽略
  }
}

module.exports = { setPageScrollLocked }
