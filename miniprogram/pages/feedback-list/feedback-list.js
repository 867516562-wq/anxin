const { callCloud } = require('../../utils/api')
const { formatTime } = require('../../utils/format')
const { ensureSentenceLoaded, getSentence } = require('../../utils/sentence-runtime')

Page({
  data: {
    t: {},
    c: {},
    loading: true,
    list: []
  },

  onLoad() {},

  async onShow() {
    await ensureSentenceLoaded()
    const S = getSentence()
    if (Object.keys(this.data.t || {}).length === 0) {
      this.setData({
        t: S.feedbackListPage || {},
        c: S.common || {}
      })
      wx.setNavigationBarTitle({ title: (S.app && S.app.nav && S.app.nav.feedbackList) || '反馈记录' })
    }
    this.loadList()
  },

  onPullDownRefresh() {
    this.loadList().finally(() => wx.stopPullDownRefresh())
  },

  async loadList() {
    const c = this.data.c || {}
    this.setData({ loading: true })
    try {
      const r = await callCloud('anxin_feedback', { action: 'list', limit: 50 })
      const rows = (r.list || []).map((x) => ({
        ...x,
        timeText: formatTime(x.createdAt ? new Date(x.createdAt) : '')
      }))
      this.setData({ list: rows, loading: false })
    } catch (e) {
      this.setData({ list: [], loading: false })
      wx.showToast({ title: (e && e.message) || c.loadFailed, icon: 'none' })
    }
  },

  onItemTap(e) {
    const id = e.currentTarget.dataset.id
    if (!id) return
    wx.navigateTo({ url: `/pages/feedback-detail/feedback-detail?id=${encodeURIComponent(id)}` })
  }
})
