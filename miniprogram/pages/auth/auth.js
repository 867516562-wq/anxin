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
    nicknameInitial: '',
    /** 单元素数组 + wx:for，使 type=nickname 的 input 在填入微信昵称后强制重建 */
    nicknameMountTick: [0]
  },

  onLoad(query) {
    /** onShow 会多次触发，仅首次写入默认称呼首字等，避免清空用户已填内容 */
    this._profileAppliedForSession = false
    this.setData({ from: (query && query.from) || '' })
  },

  applyDefaultProfileFromCommon(cOverride) {
    const c = cOverride || this.data.c || {}
    const nickDefault =
      String(c.userNicknameDefault || '云沐用户').trim() || '云沐用户'
    const init = nickDefault.slice(0, 1) || String(c.nicknameInitialDefault || '云').trim() || '云'
    this.setData({
      avatarTempUrl: '',
      draftNickname: nickDefault,
      nicknameInitial: init,
      nicknameMountTick: [Date.now()]
    })
  },

  async onShow() {
    await ensureSentenceLoaded()
    const S = getSentence()
    const c = S.common || {}
    const a = S.auth || {}
    this.setData(
      {
        a,
        c
      },
      () => {
        if (!this._profileAppliedForSession) {
          this.applyDefaultProfileFromCommon(c)
          this._profileAppliedForSession = true
        }
      }
    )
    wx.setNavigationBarTitle({ title: (S.app && S.app.nav && S.app.nav.auth) || '授权注册' })
  },

  onChooseAvatar(e) {
    const temp = e.detail && e.detail.avatarUrl
    if (temp) this.setData({ avatarTempUrl: temp })
  },

  onNicknameInput(e) {
    const v = (e.detail && e.detail.value) || ''
    const c = this.data.c || {}
    const nickDefault =
      String(c.userNicknameDefault || '云沐用户').trim() || '云沐用户'
    const trim = v.trim()
    const initial = trim.slice(0, 1) || nickDefault.slice(0, 1)
    this.setData({ draftNickname: v, nicknameInitial: initial })
  },

  onNicknameBlur() {
    const c = this.data.c || {}
    const nickDefault =
      String(c.userNicknameDefault || '云沐用户').trim() || '云沐用户'
    if (!(this.data.draftNickname || '').trim()) {
      this.setData({
        draftNickname: nickDefault,
        nicknameInitial: nickDefault.slice(0, 1),
        nicknameMountTick: [Date.now()]
      })
    }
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
