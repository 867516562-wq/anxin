const { callCloud } = require('../../utils/api')
const { ensureSentenceLoaded, getSentence } = require('../../utils/sentence-runtime')

Page({
  data: {
    a: {},
    c: {},
    loading: false,
    from: '',
    avatarTempUrl: '',
    draftNickname: '',
    nicknameInitial: ''
  },

  onLoad(query) {
    this.setData({ from: (query && query.from) || '' })
  },

  async onShow() {
    await ensureSentenceLoaded()
    const S = getSentence()
    if (Object.keys(this.data.a || {}).length === 0) {
      const c = S.common || {}
      const init = (this.data.draftNickname || '').trim().slice(0, 1) || c.nicknameInitialDefault || '安'
      this.setData({
        a: S.auth || {},
        c,
        nicknameInitial: init
      })
      wx.setNavigationBarTitle({ title: (S.app && S.app.nav && S.app.nav.auth) || '授权注册' })
    }
  },

  onChooseAvatar(e) {
    const temp = e.detail && e.detail.avatarUrl
    if (temp) this.setData({ avatarTempUrl: temp })
  },

  onNicknameInput(e) {
    const v = (e.detail && e.detail.value) || ''
    const c = this.data.c || {}
    const initial = v.trim().slice(0, 1) || c.nicknameInitialDefault || ''
    this.setData({ draftNickname: v, nicknameInitial: initial })
  },

  async onAuthorize() {
    const a = this.data.a || {}
    const c = this.data.c || {}
    if (this.data.loading) return
    this.setData({ loading: true })
    try {
      let avatarUrl = ''
      const tempPath = this.data.avatarTempUrl
      if (tempPath && wx.cloud) {
        wx.showLoading({ title: c.uploading, mask: true })
        try {
          const cloudPath = `anxin_avatars/reg_${Date.now()}_${Math.random()
            .toString(36)
            .slice(2, 9)}.jpg`
          const up = await wx.cloud.uploadFile({ cloudPath, filePath: tempPath })
          if (up && up.fileID) avatarUrl = up.fileID
        } finally {
          wx.hideLoading()
        }
      }
      const nickTrim = (this.data.draftNickname || '').trim()
      const nickDefault = c.userNicknameDefault || '云沐用户'
      const nickName = nickTrim || nickDefault
      const res = await callCloud('anxin_user_login', {
        action: 'register',
        profile: { nickName, avatarUrl }
      })
      if (!res || !res.registered) {
        throw new Error(a.registerFailed)
      }
      await getApp().refreshUser()
      wx.showToast({ title: a.registerSuccess, icon: 'success' })
      const pages = getCurrentPages()
      if (pages.length > 1) {
        wx.navigateBack()
      } else {
        wx.switchTab({ url: '/pages/report/report' })
      }
    } catch (e) {
      const msg = (e && e.errMsg) || (e && e.message) || a.authIncompleteContent
      wx.showModal({ title: a.authIncompleteTitle, content: msg, showCancel: false })
    } finally {
      this.setData({ loading: false })
    }
  }
})
