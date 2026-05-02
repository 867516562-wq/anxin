const { callCloud } = require('../../utils/api')
const { formatTime } = require('../../utils/format')
const { COIN_CONFIG, getMembershipUi } = require('../../config/index')
const { ensureSentenceLoaded, getSentence } = require('../../utils/sentence-runtime')

const MEMBER_EXCHANGE_ITEM_IDS = ['member_short_1h', 'member_short_1d', 'member_short_7d', 'member_short_30d']
const ONBOARDING_GAP_RPX = 20
const COACH_ARROW_HEIGHT_RPX = 20
const ONBOARDING_STEP_TARGET_SELECTOR = {
  mine_profile: '.header.card',
  mine_transactions: '.coin-menu',
  mine_exchange: '.exchange-menu',
  mine_feedback: '.feedback-entry-card'
}
const NICKNAME_MAX_LEN = 6

function buildMemberExchangeOptions(exchangeList) {
  const list = exchangeList && exchangeList.length ? exchangeList : COIN_CONFIG.EXCHANGE_ITEMS
  return (list || [])
    .filter((x) => x && MEMBER_EXCHANGE_ITEM_IDS.indexOf(x.id) >= 0 && x.enabled !== false)
    .map((x) => ({
      id: x.id,
      name: x.name,
      cost: Number(x.cost) || 0,
      label: `${x.name}（${Number(x.cost) || 0}）`
    }))
}

Page({
  data: {
    t: {},
    m: {},
    c: {},
    nickname: '',
    nicknameInitial: '',
    avatarUrl: '',
    userId: '',
    planName: '',
    endText: '',
    isMember: false,
    showMemberRightsModal: false,
    showNicknameModal: false,
    nicknameDraft: '',
    nicknameCount: 0,
    nicknameMax: NICKNAME_MAX_LEN,
    nicknameOverLimit: false,
    memberExchangeItems: buildMemberExchangeOptions(COIN_CONFIG.EXCHANGE_ITEMS),
    coinBalanceText: '—',
    canCheckinToday: true,
    checkinAmount: COIN_CONFIG.CHECKIN_DAILY_AMOUNT,
    isGuest: true,
    onboardingVisible: false,
    onboardingStepId: '',
    onboardingTitle: '',
    onboardingContent: '',
    onboardingNextText: '下一个',
    onboardingBubbleStyle: '',
    onboardingArrowStyle: '',
    onboardingArrowDirection: 'up',
    onboardingTargetSelector: ''
  },

  onLoad() {},

  async onShow() {
    const snap = getSentence()
    if (Object.keys(this.data.t || {}).length === 0 && snap && snap.mine) {
      const labels = getMembershipUi().PLAN_LABELS || {}
      this.setData({
        t: snap.mine || {},
        m: snap.member || {},
        c: snap.common || {},
        nicknameInitial: (snap.common && snap.common.nicknameInitialDefault) || '',
        planName: labels.none || ''
      })
      const nav = snap.app && snap.app.nav && snap.app.nav.mine
      if (nav) wx.setNavigationBarTitle({ title: nav })
    }
    const app = getApp()
    await Promise.all([ensureSentenceLoaded(), app.ensureAuthed()])
    const S = getSentence()
    this.setData({
      t: S.mine || {},
      m: S.member || {},
      c: S.common || {}
    })
    wx.setNavigationBarTitle({ title: (S.app && S.app.nav && S.app.nav.mine) || '我的' })
    const ok = Boolean(app.globalData && app.globalData.user && !app.globalData.needAuth)
    if (!ok) {
      this.applyGuest()
      this.syncOnboarding()
      return
    }
    this.setData({ isGuest: false })
    this.applyUser(app.globalData.user)
    const results = await Promise.allSettled([
      app.refreshUser().then(() => this.applyUser(app.globalData.user)),
      this.loadCoinSummary(),
      this.loadMemberSummary()
    ])
    if (results[0].status === 'rejected') console.warn('refreshUser', results[0].reason)
    this.syncOnboarding()
  },

  syncOnboarding() {
    const app = getApp()
    const step = app.getOnboardingStepForPage('mine')
    const targetSelector = step ? ONBOARDING_STEP_TARGET_SELECTOR[step.id] || '' : ''
    if (!step || this.data.isGuest) {
      this.setData({
        onboardingVisible: false,
        onboardingStepId: '',
        onboardingBubbleStyle: '',
        onboardingArrowStyle: '',
        onboardingArrowDirection: 'up',
        onboardingTargetSelector: ''
      })
      return
    }
    this.setData({
      onboardingVisible: true,
      onboardingStepId: step.id,
      onboardingTitle: step.title,
      onboardingContent: step.content,
      onboardingNextText: step.nextText,
      onboardingTargetSelector: targetSelector
    })
    this.updateOnboardingBubblePosition()
  },

  onOnboardingNext() {
    getApp().nextOnboarding('mine')
    this.syncOnboarding()
  },

  onOnboardingSkip() {
    getApp().skipOnboarding()
    this.syncOnboarding()
  },

  onResize() {
    if (!this.data.onboardingVisible) return
    this.updateOnboardingBubblePosition(false)
  },

  updateOnboardingBubblePosition(retry = true) {
    if (!this.data.onboardingVisible) return
    const targetSelector = this.data.onboardingTargetSelector
    if (!targetSelector) return
    const sys = wx.getSystemInfoSync() || {}
    const windowWidth = Number(sys.windowWidth) || 375
    const windowHeight = Number(sys.windowHeight) || 667
    const pxPerRpx = windowWidth / 750
    const gapPx = ONBOARDING_GAP_RPX * pxPerRpx
    const arrowHeightPx = COACH_ARROW_HEIGHT_RPX * pxPerRpx
    const sideMarginPx = 16 * pxPerRpx
    wx.nextTick(() => {
      const q = wx.createSelectorQuery()
      q.select(targetSelector).boundingClientRect()
      q.select('.coach-bubble-mine').boundingClientRect()
      q.exec((res) => {
        const target = res && res[0]
        const bubble = res && res[1]
        if (!target || !bubble || !target.width || !bubble.width || !bubble.height) return
        const targetCenterX = target.left + target.width / 2
        let bubbleLeft = targetCenterX - bubble.width / 2
        const maxLeft = Math.max(sideMarginPx, windowWidth - bubble.width - sideMarginPx)
        bubbleLeft = Math.min(Math.max(bubbleLeft, sideMarginPx), maxLeft)
        const spaceBelow = windowHeight - target.bottom
        const needHeight = bubble.height + arrowHeightPx + gapPx + sideMarginPx
        const showBelow = spaceBelow >= needHeight
        let bubbleTop = showBelow
          ? target.bottom + gapPx + arrowHeightPx
          : target.top - bubble.height - gapPx - arrowHeightPx
        bubbleTop = Math.max(sideMarginPx, bubbleTop)
        bubbleTop = Math.min(bubbleTop, Math.max(sideMarginPx, windowHeight - bubble.height - sideMarginPx))
        const arrowHalf = 16 * pxPerRpx
        let arrowLeft = targetCenterX - bubbleLeft
        const arrowMin = arrowHalf + 8 * pxPerRpx
        const arrowMax = bubble.width - arrowHalf - 8 * pxPerRpx
        arrowLeft = Math.min(Math.max(arrowLeft, arrowMin), arrowMax)
        this.setData({
          onboardingBubbleStyle: `left:${bubbleLeft}px;top:${bubbleTop}px;transform:none;`,
          onboardingArrowStyle: `left:${arrowLeft}px;transform:translateX(-50%);`,
          onboardingArrowDirection: showBelow ? 'up' : 'down'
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

  applyGuest() {
    this.setData({
      isGuest: true,
      nickname: '游客',
      nicknameInitial: '游',
      avatarUrl: '',
      userId: '',
      planName: '基础版（免费）',
      endText: '',
      isMember: false,
      coinBalanceText: '0',
      canCheckinToday: true
    })
  },

  applyUser(u) {
    const c = this.data.c || {}
    const nick = (u && u.nickname) || c.userNicknameDefault || ''
    this.setData({
      isGuest: false,
      nickname: nick,
      nicknameInitial: nick.slice(0, 1) || c.nicknameInitialDefault || '',
      avatarUrl: (u && u.avatar_url) || '',
      userId: (u && u._id) || ''
    })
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
        wx.navigateTo({ url: '/pages/auth/auth?from=' + encodeURIComponent('pages/mine/mine') })
      }
    })
  },

  onNeedAuthTap() {
    this.promptRegister('需要完成授权注册后，才能设置头像昵称并使用完整功能。')
  },

  async saveProfile(partial) {
    const c = this.data.c || {}
    try {
      const ok = await getApp().ensureAuthed()
      if (!ok) {
        this.promptRegister('需要完成授权注册后，才能修改个人资料。')
        return false
      }
      await callCloud('anxin_user_login', {
        action: 'update_profile',
        profile: partial
      })
      await getApp().refreshUser()
      this.applyUser(getApp().globalData.user)
      wx.showToast({ title: c.saved, icon: 'success' })
      return true
    } catch (e) {
      wx.showModal({
        title: c.saveFailedTitle,
        content: (e && e.message) || c.saveFailedContent,
        showCancel: false
      })
      return false
    }
  },

  onNicknameTap() {
    const t = this.data.t || {}
    if (this.data.isGuest) {
      this.promptRegister('需要完成授权注册后，才能设置昵称。')
      return
    }
    const draft = this.data.nickname || ''
    const count = Array.from(draft).length
    this.setData({
      showNicknameModal: true,
      nicknameDraft: draft,
      nicknameCount: count,
      nicknameOverLimit: count > NICKNAME_MAX_LEN
    })
  },

  onNicknameInput(e) {
    const v = (e && e.detail && typeof e.detail.value === 'string' ? e.detail.value : '').trim()
    const count = Array.from(v).length
    this.setData({
      nicknameDraft: v,
      nicknameCount: count,
      nicknameOverLimit: count > NICKNAME_MAX_LEN
    })
  },

  onCloseNicknameModal() {
    this.setData({
      showNicknameModal: false
    })
  },

  async onConfirmNicknameModal() {
    const t = this.data.t || {}
    const name = (this.data.nicknameDraft || '').trim()
    const count = Array.from(name).length
    if (!name) {
      wx.showToast({ title: t.nicknameEmpty, icon: 'none' })
      return
    }
    if (count > NICKNAME_MAX_LEN) return
    const ok = await this.saveProfile({ nickName: name })
    if (ok) {
      this.setData({ showNicknameModal: false })
    }
  },

  onChooseAvatarWechat(e) {
    const t = this.data.t || {}
    if (this.data.isGuest) {
      this.promptRegister('需要完成授权注册后，才能设置头像。')
      return
    }
    const tempPath = e.detail && e.detail.avatarUrl
    if (!tempPath) {
      wx.showToast({ title: t.avatarNotChosen, icon: 'none' })
      return
    }
    this.uploadTempAvatarAndSave(tempPath)
  },

  uploadTempAvatarAndSave(tempPath) {
    const t = this.data.t || {}
    const c = this.data.c || {}
    if (this.data.isGuest) {
      this.promptRegister('需要完成授权注册后，才能设置头像。')
      return
    }
    if (!tempPath || !wx.cloud) {
      wx.showToast({ title: t.uploadDisabled, icon: 'none' })
      return
    }
    const safeId = (this.data.userId || 'user').replace(/[^a-zA-Z0-9_-]/g, '_')
    const cloudPath = `anxin_avatars/${safeId}_${Date.now()}.jpg`
    wx.showLoading({ title: c.uploading, mask: true })
    wx.cloud
      .uploadFile({ cloudPath, filePath: tempPath })
      .then((up) => {
        wx.hideLoading()
        if (up.fileID) return this.saveProfile({ avatarUrl: up.fileID })
        return Promise.resolve()
      })
      .catch((e) => {
        wx.hideLoading()
        wx.showModal({
          title: t.uploadFailTitle,
          content: (e && e.errMsg) || t.uploadFailContent,
          showCancel: false
        })
      })
  },

  onCopyId() {
    const c = this.data.c || {}
    if (this.data.isGuest) {
      this.promptRegister('需要完成授权注册后，才能查看并复制编号。')
      return
    }
    const id = this.data.userId
    if (!id) return
    wx.setClipboardData({
      data: id,
      success: () => wx.showToast({ title: c.copied, icon: 'success' })
    })
  },

  async loadCoinSummary() {
    if (this.data.isGuest) return
    try {
      const sum = await callCloud('anxin_coin', { action: 'summary' })
      const bal = Number(sum.balance) || 0
      const baseAmt = (sum.rules && sum.rules.checkinDaily) || COIN_CONFIG.CHECKIN_DAILY_AMOUNT
      const isMemberCheckinDouble = Boolean(sum && sum.memberTimedRightsUnlocked)
      const amt = isMemberCheckinDouble ? baseAmt * 2 : baseAmt
      const exList =
        Array.isArray(sum.exchangeItemsList) && sum.exchangeItemsList.length
          ? sum.exchangeItemsList
          : COIN_CONFIG.EXCHANGE_ITEMS
      this.setData({
        coinBalanceText: `${bal}`,
        canCheckinToday: Boolean(sum.canCheckinToday),
        checkinAmount: amt,
        memberExchangeItems: buildMemberExchangeOptions(exList)
      })
    } catch (e) {
      this.setData({
        coinBalanceText: '—',
        canCheckinToday: true,
        checkinAmount: COIN_CONFIG.CHECKIN_DAILY_AMOUNT
      })
    }
  },

  async loadMemberSummary() {
    if (this.data.isGuest) return
    const labels = getMembershipUi().PLAN_LABELS || {}
    const noneLabel = labels.none || ''
    try {
      const r = await callCloud('anxin_membership', { action: 'current' })
      const pt = (r && r.planType) || 'none'
      const planName = labels[pt] || (r && r.planLabel) || noneLabel
      this.setData({
        planName,
        isMember: pt !== 'none',
        endText: r && r.endDate ? formatTime(r.endDate) : ''
      })
    } catch (e) {
      this.setData({
        planName: noneLabel,
        isMember: false,
        endText: ''
      })
    }
  },

  async onMemberExchangeTap() {
    if (this.data.isGuest) {
      this.promptRegister('需要完成授权注册后，才能开通或续费会员。')
      return
    }
    const m = this.data.m || {}
    const options = this.data.memberExchangeItems || []
    if (!options.length) {
      wx.showToast({ title: m.memberExchangeFailContent, icon: 'none' })
      return
    }
    let tapIndex = -1
    try {
      const res = await new Promise((resolve, reject) => {
        wx.showActionSheet({
          itemList: options.map((x) => x.label),
          alertText: m.memberExchangeTitle,
          success: resolve,
          fail: reject
        })
      })
      tapIndex = Number(res.tapIndex)
    } catch (e) {
      return
    }
    const picked = options[tapIndex]
    if (!picked) return
    const confirmed = await new Promise((resolve) => {
      wx.showModal({
        title: m.memberExchangeConfirmTitle,
        content: `确定使用${picked.cost}积分兑换「${picked.name}」吗？`,
        confirmText: m.memberExchangeConfirmOk,
        cancelText: m.memberExchangeConfirmCancel,
        success: (res) => resolve(Boolean(res && res.confirm)),
        fail: () => resolve(false)
      })
    })
    if (!confirmed) return
    try {
      const r = await callCloud('anxin_coin', { action: 'exchange', itemId: picked.id })
      wx.showToast({ title: r.message || m.memberExchangeSuccess, icon: 'none' })
      await Promise.all([this.loadMemberSummary(), this.loadCoinSummary()])
    } catch (err) {
      wx.showModal({
        title: m.memberExchangeFailTitle,
        content: (err && err.message) || m.memberExchangeFailContent,
        showCancel: false
      })
    }
  },

  onOpenMemberRightsModal() {
    this.setData({ showMemberRightsModal: true })
  },

  onCloseMemberRightsModal() {
    this.setData({ showMemberRightsModal: false })
  },

  noop() {},

  async onCheckinTap() {
    const t = this.data.t || {}
    if (this.data.isGuest) {
      this.promptRegister('需要完成授权注册后，才能签到获取积分。')
      return
    }
    if (!this.data.canCheckinToday) {
      wx.showToast({ title: t.checkinDone, icon: 'none' })
      return
    }
    try {
      const r = await callCloud('anxin_coin', { action: 'checkin' })
      wx.showToast({ title: r.message || t.checkinSuccess, icon: 'success' })
      await this.loadCoinSummary()
    } catch (e) {
      wx.showToast({ title: (e && e.message) || t.checkinFail, icon: 'none' })
    }
  },

  goCoin() {
    if (this.data.isGuest) {
      this.promptRegister('需要完成授权注册后，才能查看积分与流水。')
      return
    }
    wx.navigateTo({ url: '/pages/coin/coin' })
  },

  goExchange() {
    if (this.data.isGuest) {
      this.promptRegister('需要完成授权注册后，才能进行积分兑换。')
      return
    }
    wx.navigateTo({ url: '/pages/coin-exchange/coin-exchange' })
  },

  goFeedback() {
    if (this.data.isGuest) {
      this.promptRegister('需要完成授权注册后，才能提交反馈与查看记录。')
      return
    }
    wx.navigateTo({ url: '/pages/feedback/feedback' })
  }
})
