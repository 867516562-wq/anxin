const { callCloud } = require('../../utils/api')
const { formatTime } = require('../../utils/format')
const { BIZ_CONFIG } = require('../../config/index')
const { fill } = require('../../utils/fill')
const { ensureSentenceLoaded, getSentence } = require('../../utils/sentence-runtime')
const REPORT_HOME_SNAPSHOT_PREFIX = 'anxin_report_home_snapshot_'
const ONBOARDING_GAP_RPX = 20 // 新手指引1和报平安按钮的间隔
const COACH_ARROW_HEIGHT_RPX = 20

Page({
  data: {
    r: {},
    c: {},
    reporting: false,
    guardianCount: 0,
    guardianHint: '',
    lastReportText: '',
    shareGuardianId: '',
    shareGuardianName: '',
    shareInviteChecked: false,
    shareGuardianIsMyGuardian: false,
    shareGuardianRelationReady: true,
    shareGuardianWarnAcknowledged: false,
    isGuest: true,
    onboardingVisible: false,
    onboardingStepId: '',
    onboardingTitle: '',
    onboardingContent: '',
    onboardingNextText: '下一个',
    onboardingBubbleStyle: '',
    onboardingArrowStyle: ''
  },

  onLoad(query) {
    const idKey = BIZ_CONFIG.REQUIRE_SHARE_GUARDIAN_ID_PARAM || 'guardianId'
    const nameKey = BIZ_CONFIG.REQUIRE_SHARE_GUARDIAN_NAME_PARAM || 'guardianName'
    const shareGuardianId = (query && query[idKey]) || ''
    const rawName = (query && query[nameKey]) || ''
    let shareGuardianName = rawName
    try {
      shareGuardianName = rawName ? decodeURIComponent(rawName) : ''
    } catch (e) {}
    this.setData({
      shareGuardianId,
      shareGuardianName,
      shareGuardianRelationReady: !shareGuardianId,
      shareGuardianWarnAcknowledged: false
    })
  },

  async onShow() {
    const snap = getSentence()
    if (snap && snap.report && Object.keys(snap.report).length > 0 && Object.keys(this.data.r || {}).length === 0) {
      this.setData({
        r: snap.report || {},
        c: snap.common || {}
      })
      const nav = snap.app && snap.app.nav && snap.app.nav.report
      if (nav) wx.setNavigationBarTitle({ title: nav })
    }
    this.applyLastReportFromCache()
    this.loadGuardianSnapshot()
    await Promise.all([ensureSentenceLoaded(), this.syncUser({ deferRelation: true })])
    const S = getSentence()
    this.setData({
      r: S.report || {},
      c: S.common || {}
    })
    wx.setNavigationBarTitle({ title: (S.app && S.app.nav && S.app.nav.report) || '报平安' })
    this.applyGuardianHintFromCount(this.data.guardianCount)
    this.syncOnboarding()
    setTimeout(() => {
      this.refreshGuardianAndInvite().catch(() => {})
      this.ensureShareGuardianRelationChecked().catch(() => {})
    }, 0)
  },

  async onPullDownRefresh() {
    try {
      await this.refreshReportHomeData()
    } finally {
      wx.stopPullDownRefresh()
    }
  },

  onResize() {
    if (!this.data.onboardingVisible) return
    this.updateOnboardingBubblePosition(false)
  },

  syncOnboarding() {
    const app = getApp()
    const step = app.getOnboardingStepForPage('report')
    if (!step || this.data.isGuest) {
      this.setData({
        onboardingVisible: false,
        onboardingStepId: '',
        onboardingBubbleStyle: '',
        onboardingArrowStyle: ''
      })
      return
    }
    this.setData({
      onboardingVisible: true,
      onboardingStepId: step.id,
      onboardingTitle: step.title,
      onboardingContent: step.content,
      onboardingNextText: step.nextText
    })
    this.updateOnboardingBubblePosition()
  },

  onOnboardingNext() {
    getApp().nextOnboarding('report')
    this.syncOnboarding()
  },

  onOnboardingSkip() {
    getApp().skipOnboarding()
    this.syncOnboarding()
  },

  updateOnboardingBubblePosition(retry = true) {
    if (!this.data.onboardingVisible) return
    const sys = wx.getSystemInfoSync() || {}
    const windowWidth = Number(sys.windowWidth) || 375
    const windowHeight = Number(sys.windowHeight) || 667
    const pxPerRpx = windowWidth / 750
    const gapPx = ONBOARDING_GAP_RPX * pxPerRpx
    const arrowHeightPx = COACH_ARROW_HEIGHT_RPX * pxPerRpx
    const sideMarginPx = 16 * pxPerRpx
    wx.nextTick(() => {
      const q = wx.createSelectorQuery()
      q.select('.report-btn').boundingClientRect()
      q.select('.coach-bubble-report').boundingClientRect()
      q.exec((res) => {
        const btn = res && res[0]
        const bubble = res && res[1]
        if (!btn || !bubble || !btn.width || !bubble.width || !bubble.height) return
        const btnCenterX = btn.left + btn.width / 2
        let bubbleLeft = btnCenterX - bubble.width / 2
        const maxLeft = Math.max(sideMarginPx, windowWidth - bubble.width - sideMarginPx)
        bubbleLeft = Math.min(Math.max(bubbleLeft, sideMarginPx), maxLeft)
        let bubbleTop = btn.top - bubble.height - arrowHeightPx - gapPx
        bubbleTop = Math.max(sideMarginPx, bubbleTop)
        bubbleTop = Math.min(bubbleTop, Math.max(sideMarginPx, windowHeight - bubble.height - sideMarginPx))
        const arrowHalf = 16 * pxPerRpx
        let arrowLeft = btnCenterX - bubbleLeft
        const arrowMin = arrowHalf + 8 * pxPerRpx
        const arrowMax = bubble.width - arrowHalf - 8 * pxPerRpx
        arrowLeft = Math.min(Math.max(arrowLeft, arrowMin), arrowMax)
        this.setData({
          onboardingBubbleStyle: `left:${bubbleLeft}px;top:${bubbleTop}px;transform:none;`,
          onboardingArrowStyle: `left:${arrowLeft}px;transform:translateX(-50%);`
        })
      })
    })
    if (retry) {
      setTimeout(() => {
        if (!this.data.onboardingVisible) return
        this.updateOnboardingBubblePosition(false)
      }, 80)
    }
  },

  noop() {},

  /** 文案与 guardianCount 可能先后到达，用最新 sentence 生成提示 */
  applyGuardianHintFromCount(n) {
    const sr = Object.assign({}, getSentence().report || {}, this.data.r || {})
    const count = Number(n) || 0
    this.setData({
      guardianHint: count ? fill(sr.guardianHintWithCount, { count }) : sr.guardianHintNone || ''
    })
  },

  applyLastReportFromCache() {
    const row = getApp().globalData.lastReport
    if (row && row.create_time != null) {
      const t = formatTime(row.create_time)
      const addr =
        row.address ||
        (Number.isFinite(row.lat) && Number.isFinite(row.lng)
          ? `${Number(row.lat).toFixed(5)}, ${Number(row.lng).toFixed(5)}`
          : '')
      this.setData({ lastReportText: `${t}  ${addr}` })
    } else {
      this.setData({ lastReportText: '' })
    }
  },

  async refreshLastReportDirectly() {
    const app = getApp()
    const me = app && app.globalData && app.globalData.user
    const userId = me && me._id
    if (!userId) return
    try {
      const r = await callCloud('anxin_get_charge_locations', {
        chargeId: userId,
        lookbackHours: BIZ_CONFIG.TRACK_LOOKBACK_HOURS,
        compact: true,
        limit: 1
      })
      const row = (r && r.list && r.list[0]) || null
      if (!row) {
        this.setData({ lastReportText: '' })
        return
      }
      const t = formatTime(row.create_time)
      const addr =
        row.address ||
        (Number.isFinite(row.lat) && Number.isFinite(row.lng)
          ? `${Number(row.lat).toFixed(5)}, ${Number(row.lng).toFixed(5)}`
          : '')
      this.setData({ lastReportText: `${t}  ${addr}` })
    } catch (e) {}
  },

  async refreshReportHomeData() {
    await ensureSentenceLoaded()
    await getApp().refreshUser()
    await this.syncUser()
    await this.refreshLastReportDirectly()
    await this.ensureShareGuardianRelationChecked(true)
    const S = getSentence()
    this.setData({
      r: S.report || {},
      c: S.common || {}
    })
    this.applyGuardianHintFromCount(this.data.guardianCount)
  },

  scheduleLastReportRefresh(delayMs) {
    const ms = Math.max(Number(delayMs) || 0, 0)
    setTimeout(async () => {
      await this.refreshReportHomeData()
    }, ms)
  },

  getSnapshotStorageKey(userId) {
    return `${REPORT_HOME_SNAPSHOT_PREFIX}${userId || ''}`
  },

  loadGuardianSnapshot() {
    const app = getApp()
    const userId = app && app.globalData && app.globalData.user && app.globalData.user._id
    if (!userId) return
    try {
      const snap = wx.getStorageSync(this.getSnapshotStorageKey(userId))
      const n = Number(snap && snap.guardianCount)
      if (!Number.isFinite(n) || n < 0) return
      this.setData({ guardianCount: n })
      this.applyGuardianHintFromCount(n)
    } catch (e) {}
  },

  saveGuardianSnapshot(userId, guardianCount) {
    if (!userId) return
    const n = Number(guardianCount)
    if (!Number.isFinite(n) || n < 0) return
    try {
      wx.setStorageSync(this.getSnapshotStorageKey(userId), { guardianCount: n, at: Date.now() })
    } catch (e) {}
  },

  async syncUser(options = {}) {
    const deferRelation = Boolean(options.deferRelation)
    const sr = Object.assign({}, getSentence().report || {}, this.data.r || {})
    const app = getApp()
    this.applyLastReportFromCache()
    const ok = await app.ensureAuthed()
    this.setData({ isGuest: !ok })
    if (!ok) {
      this.setData({
        guardianCount: 0,
        guardianHint: sr.guardianHintNone || '',
        shareGuardianIsMyGuardian: false,
        shareGuardianRelationReady: true
      })
      return
    }
    if (!deferRelation) await this.refreshGuardianAndInvite()
    this.applyLastReportFromCache()
  },

  async refreshGuardianAndInvite() {
    const app = getApp()
    const u = app && app.globalData && app.globalData.user
    if (!u || !u._id) return
    try {
      const res = await callCloud('anxin_relation_bind', { action: 'list_mine' })
      const n = (res.guardians && res.guardians.length) || 0
      const { shareGuardianId } = this.data
      const isMyGuardian = Boolean(
        shareGuardianId &&
          (res.guardians || []).some(
            (item) => item && item.user && item.user._id === shareGuardianId
          )
      )
      this.setData({ guardianCount: n })
      this.applyGuardianHintFromCount(n)
      this.saveGuardianSnapshot(u._id, n)
      this.setData({ shareGuardianIsMyGuardian: isMyGuardian })
    } catch (e) {
      this.setData({
        guardianCount: 0,
        guardianHint: (getSentence().report || {}).guardianHintNone || '',
        shareGuardianIsMyGuardian: false,
        shareGuardianRelationReady: true
      })
      this.saveGuardianSnapshot(u._id, 0)
    }
  },

  async ensureShareGuardianRelationChecked(force = false) {
    const { shareGuardianId, shareGuardianRelationReady } = this.data
    if (!shareGuardianId) {
      this.setData({ shareGuardianIsMyGuardian: false, shareGuardianRelationReady: true })
      return false
    }
    if (!force && shareGuardianRelationReady) {
      return Boolean(this.data.shareGuardianIsMyGuardian)
    }
    const app = getApp()
    const ok = await app.ensureAuthed()
    if (!ok) {
      this.setData({ shareGuardianIsMyGuardian: false, shareGuardianRelationReady: true })
      return false
    }
    try {
      const res = await callCloud('anxin_relation_bind', { action: 'list_mine' })
      const isMyGuardian = Boolean(
        (res.guardians || []).some((item) => item && item.user && item.user._id === shareGuardianId)
      )
      this.setData({
        shareGuardianIsMyGuardian: isMyGuardian,
        shareGuardianRelationReady: true
      })
      return isMyGuardian
    } catch (e) {
      this.setData({
        shareGuardianIsMyGuardian: false,
        shareGuardianRelationReady: true
      })
      return false
    }
  },

  promptRegister(content) {
    const c = this.data.c || {}
    wx.showModal({
      title: c.tipTitle || '提示',
      content,
      confirmText: '去注册',
      cancelText: '暂不',
      success: (res) => {
        if (!res || !res.confirm) return
        wx.navigateTo({ url: '/pages/auth/auth?from=' + encodeURIComponent('pages/report/report') })
      }
    })
  },

  async onLastReportTap() {
    const ok = await getApp().ensureAuthed()
    if (!ok) {
      this.promptRegister('需要完成授权注册后，才能查看轨迹详情。')
      return
    }
    const app = getApp()
    const me = app && app.globalData && app.globalData.user
    const userId = me && me._id
    if (!userId) {
      wx.showToast({ title: '用户信息异常，请稍后重试', icon: 'none' })
      return
    }
    const nickname = (me && me.nickname) || '我'
    wx.navigateTo({
      url: `/pages/charge-detail/charge-detail?chargeId=${encodeURIComponent(
        userId
      )}&nickname=${encodeURIComponent(nickname)}`
    })
  },

  async onReportTap() {
    const r = this.data.r || {}
    const c = this.data.c || {}
    if (this.data.reporting) return
    const ok = await getApp().ensureAuthed()
    if (!ok) {
      this.promptRegister('需要完成授权注册后，才能记录您的位置信息并向家人报平安。')
      return
    }
    const { shareGuardianId, shareGuardianName } = this.data
    if (shareGuardianId && !this.data.shareGuardianRelationReady) {
      wx.showLoading({ title: '校验关系中', mask: true })
      await this.ensureShareGuardianRelationChecked(true)
      wx.hideLoading()
    }
    const shareGuardianIsMyGuardian = Boolean(this.data.shareGuardianIsMyGuardian)
    if (shareGuardianId && !shareGuardianIsMyGuardian && !this.data.shareGuardianWarnAcknowledged) {
      const app = getApp()
      const myId = app && app.globalData && app.globalData.user && app.globalData.user._id
      if (!myId || shareGuardianId !== myId) {
        const name = shareGuardianName || r.strangerDefault || '对方'
        const contentTpl =
          r.sharedGuardianNotBoundContent ||
          '{name}（编号：{guardianId}）并不是你的监护人，无法收到你的上报信息。若需要TA收到上报，请前往「监护列表-邀请家人」先完成家人关系绑定。'
        wx.showModal({
          title: c.tipTitle || '提示',
          content: fill(contentTpl, { name, guardianId: shareGuardianId }),
          showCancel: false,
          confirmText: r.sharedGuardianNotBoundOk || '我知道了',
          success: () => {
            this.setData({ shareGuardianWarnAcknowledged: true })
          }
        })
        return
      }
    }
    this.setData({ reporting: true })
    wx.showLoading({ title: c.locating, mask: true })
    try {
      const auth = await this.ensureLocationAuth()
      if (!auth) {
        wx.hideLoading()
        return
      }
      const loc = await this.getLocationWithGuide()
      if (!loc) {
        wx.hideLoading()
        return
      }
      const res = await callCloud('anxin_report_location', {
        lat: loc.latitude,
        lng: loc.longitude,
        accuracy: loc.accuracy,
        report_type_id: 'active'
      })
      wx.hideLoading()
      wx.vibrateShort({ type: 'medium' })
      const gc = this.data.guardianCount || 0
      if (gc === 0) {
        wx.showModal({
          title: r.reportSuccessNoGuardianTitle || c.tipTitle,
          content: r.reportSuccessNoGuardianBody || r.guardianHintNone,
          showCancel: false,
          confirmText: r.reportSuccessNoGuardianOk || '知道了',
          complete: () => {
            this.scheduleLastReportRefresh(2000)
          }
        })
      } else {
        wx.showToast({ title: res.message || r.reportSuccess, icon: 'success' })
        this.scheduleLastReportRefresh(3500)
      }
      await getApp().refreshUser()
      await this.syncUser()
      const S = getSentence()
      this.setData({
        r: S.report || {},
        c: S.common || {}
      })
      this.applyGuardianHintFromCount(this.data.guardianCount)
    } catch (e) {
      wx.hideLoading()
      const msg = e && e.message ? e.message : r.reportFail
      wx.showModal({ title: c.tipTitle, content: msg, showCancel: false })
    } finally {
      this.setData({ reporting: false })
    }
  },

  ensureLocationAuth() {
    const r = this.data.r || {}
    const c = this.data.c || {}
    return new Promise((resolve) => {
      wx.getSetting({
        success: (s) => {
          if (s.authSetting['scope.userLocation']) {
            resolve(true)
            return
          }
          wx.authorize({
            scope: 'scope.userLocation',
            success: () => resolve(true),
            fail: () => {
              wx.showModal({
                title: r.needLocationTitle,
                content: r.needLocationContent,
                confirmText: r.goSettings,
                success: (res) => {
                  if (res.confirm) {
                    wx.openSetting({})
                  }
                  resolve(false)
                }
              })
            }
          })
        },
        fail: () => resolve(false)
      })
    })
  },

  getLocationWithGuide() {
    return new Promise((resolve, reject) => {
      wx.getLocation({
        type: 'gcj02',
        success: (loc) => resolve(loc),
        fail: (err) => {
          const msg = (err && err.errMsg) || ''
          const maybeSwitchOff =
            msg.includes('system permission denied') ||
            msg.includes('system deny') ||
            msg.includes('location service disabled') ||
            msg.includes('location service is disabled')
          if (maybeSwitchOff) {
            wx.hideLoading()
            this.guideEnableLocationService()
            resolve(null)
            return
          }
          reject(err)
        }
      })
    })
  },

  guideEnableLocationService() {
    const r = this.data.r || {}
    wx.showModal({
      title: r.systemLocationOffTitle,
      content: r.systemLocationOffContent,
      confirmText: r.goSettings,
      success: (res) => {
        if (!res.confirm) return
        if (wx.openAppAuthorizeSetting) {
          wx.openAppAuthorizeSetting({})
        } else {
          wx.openSetting({})
        }
      }
    })
  }
})
