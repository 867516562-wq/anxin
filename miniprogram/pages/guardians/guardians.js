const { callCloud } = require('../../utils/api')
const { ensureSentenceLoaded, getSentence } = require('../../utils/sentence-runtime')

Page({
  data: {
    g: {},
    c: {},
    list: [],
    loading: true
  },

  onLoad() {},

  async onShow() {
    await ensureSentenceLoaded()
    const S = getSentence()
    if (Object.keys(this.data.g || {}).length === 0) {
      this.setData({
        g: S.guardians || {},
        c: S.common || {}
      })
      wx.setNavigationBarTitle({ title: (S.app && S.app.nav && S.app.nav.guardians) || '我的监护人' })
    }
    this.load()
  },

  async load() {
    const c = this.data.c || {}
    this.setData({ loading: true })
    try {
      const ok = await getApp().ensureAuthed()
      if (!ok) {
        this.setData({ list: [], loading: false })
        return
      }
      const r = await callCloud('anxin_relation_bind', { action: 'list_mine' })
      const list = (r.guardians || []).map((item) => {
        const nickname = (item.user && item.user.nickname) || c.familyDefault
        return {
          relationId: item.relationId,
          nickname,
          initial: nickname.slice(0, 1),
          avatarUrl: (item.user && item.user.avatar_url) || ''
        }
      })
      this.setData({ list, loading: false })
    } catch (e) {
      wx.showToast({ title: (e && e.message) || c.loadFailed, icon: 'none' })
      this.setData({ list: [], loading: false })
    }
  }
})
