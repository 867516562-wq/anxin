const { callCloud } = require('../../utils/api')
const { ensureSentenceLoaded, getSentence } = require('../../utils/sentence-runtime')

const maxLen = 500

Page({
  data: {
    t: {},
    maxLen,
    content: '',
    submitting: false
  },

  onLoad() {},

  async onShow() {
    await ensureSentenceLoaded()
    const S = getSentence()
    if (Object.keys(this.data.t || {}).length === 0) {
      this.setData({ t: S.feedbackPage || {} })
      wx.setNavigationBarTitle({ title: (S.app && S.app.nav && S.app.nav.feedback) || '反馈' })
    }
    const app = getApp()
    const ok = await app.ensureAuthed()
    if (!ok) return
  },

  onInput(e) {
    const v = (e.detail && e.detail.value) || ''
    this.setData({ content: v.slice(0, maxLen) })
  },

  onGoRecords() {
    wx.navigateTo({ url: '/pages/feedback-list/feedback-list' })
  },

  async onSubmit() {
    const t = this.data.t || {}
    const content = (this.data.content || '').trim()
    if (!content) {
      wx.showToast({ title: t.emptyHint, icon: 'none' })
      return
    }
    if (this.data.submitting) return
    this.setData({ submitting: true })
    try {
      await callCloud('anxin_feedback', { action: 'submit', content })
      wx.showToast({ title: t.submitOk, icon: 'success' })
      this.setData({ content: '' })
    } catch (e) {
      wx.showToast({ title: (e && e.message) || t.submitFail, icon: 'none' })
    } finally {
      this.setData({ submitting: false })
    }
  }
})
