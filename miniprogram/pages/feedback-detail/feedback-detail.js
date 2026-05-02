const { callCloud } = require('../../utils/api')
const { formatTime } = require('../../utils/format')
const { ensureSentenceLoaded, getSentence } = require('../../utils/sentence-runtime')

Page({
  data: {
    t: {},
    c: {},
    loading: true,
    errorText: '',
    detail: {},
    timeText: ''
  },

  onLoad(q) {
    this.feedbackId = (q && q.id) || ''
  },

  async onShow() {
    await ensureSentenceLoaded()
    const S = getSentence()
    if (Object.keys(this.data.t || {}).length === 0) {
      this.setData({
        t: S.feedbackDetailPage || {},
        c: S.common || {}
      })
      wx.setNavigationBarTitle({
        title: (S.app && S.app.nav && S.app.nav.feedbackDetail) || '反馈详情'
      })
    }
    if (!this.feedbackId) {
      const t = this.data.t || {}
      this.setData({ loading: false, errorText: t.missingId })
      return
    }
    this.loadDetail()
  },

  async loadDetail() {
    const c = this.data.c || {}
    this.setData({ loading: true, errorText: '' })
    try {
      const r = await callCloud('anxin_feedback', {
        action: 'detail',
        feedbackId: this.feedbackId
      })
      const timeText = formatTime(r.createdAt ? new Date(r.createdAt) : '')
      this.setData({
        loading: false,
        detail: {
          content: r.content || '',
          status: r.status,
          adminReply: r.adminReply || ''
        },
        timeText
      })
      const pages = getCurrentPages()
      if (pages.length >= 2) {
        const prev = pages[pages.length - 2]
        if (prev && prev.route === 'pages/feedback-list/feedback-list' && typeof prev.loadList === 'function') {
          prev.loadList()
        }
      }
    } catch (e) {
      this.setData({
        loading: false,
        errorText: (e && e.message) || c.loadFailed
      })
    }
  }
})
