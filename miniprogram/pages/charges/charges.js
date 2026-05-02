const { callCloud } = require('../../utils/api')
const { formatTime } = require('../../utils/format')
const { BIZ_CONFIG, getRequireShareTitleTemplate } = require('../../config/index')
const { fill } = require('../../utils/fill')
const { ensureSentenceLoaded, getSentence, getChargesGuideSteps } = require('../../utils/sentence-runtime')
const chargesGuideSession = require('../../utils/charges-guide-session')
const { setPageScrollLocked } = require('../../utils/page-scroll-lock')
const ONBOARDING_GAP_RPX = 20
const COACH_ARROW_HEIGHT_RPX = 20

const CHARGES_GUIDE_SELECTORS = {
  cg_remark: '.charges-guide-name-row-first',
  cg_unbind: '.charges-guide-del-first',
  cg_require: '.charges-guide-require-first',
  cg_track: '.charges-guide-track-anchor'
}

function isCloudFileId(s) {
  return typeof s === 'string' && /^cloud:\/\//i.test(s.trim())
}

/** 仅云存储换链后的 HTTPS，或配置里已为 http(s) 的非 cloud 地址（不再使用包内本地图） */
function pickShareCoverImage(resolved, raw) {
  const r0 = resolved != null ? String(resolved).trim() : ''
  if (r0) return r0
  const rawTrim = raw != null ? String(raw).trim() : ''
  if (rawTrim && !isCloudFileId(rawTrim)) return rawTrim
  return ''
}

function parseChargeCapacity(r, chargesLen) {
  const cap = r && r.charge_capacity
  const total = Number(cap && cap.total_limit)
  const active = Number(cap && cap.active_count)
  const m = Number.isFinite(total) && total > 0 ? total : BIZ_CONFIG.CHARGE_LIMIT_BASE
  const n = Number.isFinite(active) && active >= 0 ? active : chargesLen
  return { chargeSlotUsed: n, chargeSlotTotal: m }
}

const GUEST_EXAMPLE_FILE_IDS = [
  'cloud://cloud1-0gkgc8ln48cc5f76.636c-cloud1-0gkgc8ln48cc5f76-1411778525/anxin_images/example2.jpg',
  'cloud://cloud1-0gkgc8ln48cc5f76.636c-cloud1-0gkgc8ln48cc5f76-1411778525/anxin_images/example1.jpg'
]

Page({
  data: {
    t: {},
    c: {},
    relationT: {},
    showInviteModal: false,
    guardiansExpanded: true,
    chargesExpanded: true,
    guardians: [],
    charges: [],
    chargeSlotUsed: 0,
    chargeSlotTotal: BIZ_CONFIG.CHARGE_LIMIT_BASE,
    loading: true,
    hasPendingConfirm: false,
    isGuest: true,
    showExampleModal: false,
    exampleLoading: false,
    exampleImages: [],
    /** 分享封面：云 fileID 需换临时 HTTPS，否则卡片图为空白 */
    shareCoverRelation: '',
    shareCoverRequire: '',
    onboardingVisible: false,
    onboardingStepId: '',
    onboardingTitle: '',
    onboardingContent: '',
    onboardingNextText: '下一个',
    onboardingBubbleStyle: '',
    onboardingArrowStyle: '',
    showChargesHelpModal: false,
    chargesGuideVisible: false,
    chargesGuideStepId: '',
    chargesGuideTitle: '',
    chargesGuideContent: '',
    chargesGuideNextText: '下一个',
    chargesGuideBubbleStyle: '',
    chargesGuideArrowStyle: '',
    chargesGuideArrowDirection: 'up',
    chargesGuideTargetSelector: ''
  },

  onLoad() {},

  onHide() {
    setPageScrollLocked(false)
  },

  _applyChargesGuidePageScrollLock() {
    wx.nextTick(() => {
      setPageScrollLocked(Boolean(this.data.chargesGuideVisible))
    })
  },

  async onShow() {
    const snap = getSentence()
    if (Object.keys(this.data.t || {}).length === 0 && snap && snap.charges) {
      this.setData({
        t: snap.charges || {},
        c: snap.common || {},
        relationT: snap.relation || {}
      })
      const nav = snap.app && snap.app.nav && snap.app.nav.charges
      if (nav) wx.setNavigationBarTitle({ title: nav })
    }
    await Promise.all([ensureSentenceLoaded(), this.load(), this.ensureShareCoverUrls().catch(() => {})])
    const S = getSentence()
    this.setData({
      t: S.charges || {},
      c: S.common || {},
      relationT: S.relation || {}
    })
    wx.setNavigationBarTitle({ title: (S.app && S.app.nav && S.app.nav.charges) || '监护列表' })
    this.syncOnboarding()
    this.syncChargesGuide()
  },

  syncOnboarding() {
    if (chargesGuideSession.isActive()) {
      this.setData({
        onboardingVisible: false,
        onboardingStepId: '',
        onboardingBubbleStyle: '',
        onboardingArrowStyle: ''
      })
      return
    }
    const app = getApp()
    const step = app.getOnboardingStepForPage('charges')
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

  syncChargesGuide() {
    const steps = getChargesGuideSteps()
    const hideGuide = {
      chargesGuideVisible: false,
      chargesGuideStepId: '',
      chargesGuideBubbleStyle: '',
      chargesGuideArrowStyle: '',
      chargesGuideArrowDirection: 'up',
      chargesGuideTargetSelector: ''
    }
    const afterLock = () => this._applyChargesGuidePageScrollLock()
    if (!chargesGuideSession.isActive() || !steps.length || this.data.isGuest) {
      this.setData(hideGuide, afterLock)
      return
    }
    const { index } = chargesGuideSession.getSession()
    const step = steps[index]
    if (!step || step.page !== 'charges') {
      this.setData(hideGuide, afterLock)
      return
    }
    const targetSelector = CHARGES_GUIDE_SELECTORS[step.id] || ''
    const nextText = index >= steps.length - 1 ? '完成' : '下一个'
    this.setData(
      {
        chargesGuideVisible: true,
        chargesGuideStepId: step.id,
        chargesGuideTitle: step.title,
        chargesGuideContent: step.content,
        chargesGuideNextText: nextText,
        chargesGuideTargetSelector: targetSelector
      },
      afterLock
    )
    this.updateChargesGuideBubblePosition()
  },

  onChargesHelpIconTap() {
    if (this.data.charges.length <= 0 || this.data.isGuest) return
    const app = getApp()
    if (app.getOnboardingStepForPage('charges')) {
      wx.showToast({
        title: '请先完成或跳过页面上的新手指引',
        icon: 'none'
      })
      return
    }
    this.setData({ showChargesHelpModal: true })
  },

  onCloseChargesHelpModal() {
    this.setData({ showChargesHelpModal: false })
  },

  onStartChargesGuideTap() {
    const steps = getChargesGuideSteps()
    if (!steps.length) {
      wx.showToast({ title: '指引内容加载中，请稍后再试', icon: 'none' })
      return
    }
    const ch = this.data.charges && this.data.charges[0]
    if (!ch || !ch.userId) {
      this.setData({ showChargesHelpModal: false })
      return
    }
    this.setData({
      showChargesHelpModal: false,
      chargesExpanded: true
    })
    chargesGuideSession.start({
      chargeUserId: ch.userId,
      nickname: ch.nickname || ''
    })
    this.syncOnboarding()
    this.syncChargesGuide()
  },

  onChargesGuideNext() {
    const steps = getChargesGuideSteps()
    if (!chargesGuideSession.isActive() || !steps.length) {
      this.setData({ chargesGuideVisible: false }, () => this._applyChargesGuidePageScrollLock())
      return
    }
    const { index, chargeUserId, nickname } = chargesGuideSession.getSession()
    const step = steps[index]
    if (!step || step.page !== 'charges') return
    const nextIdx = index + 1
    if (nextIdx >= steps.length) {
      chargesGuideSession.clear()
      this.setData(
        {
          chargesGuideVisible: false,
          chargesGuideStepId: '',
          chargesGuideBubbleStyle: '',
          chargesGuideArrowStyle: ''
        },
        () => this._applyChargesGuidePageScrollLock()
      )
      this.syncOnboarding()
      return
    }
    const nextStep = steps[nextIdx]
    if (nextStep && nextStep.page === 'charge-detail') {
      chargesGuideSession.setIndex(nextIdx)
      wx.navigateTo({
        url: `/pages/charge-detail/charge-detail?chargeId=${encodeURIComponent(
          chargeUserId
        )}&nickname=${encodeURIComponent(nickname || '')}`
      })
      this.setData({ chargesGuideVisible: false }, () => this._applyChargesGuidePageScrollLock())
      return
    }
    chargesGuideSession.bumpIndex()
    this.syncChargesGuide()
  },

  onChargesGuideSkip() {
    chargesGuideSession.clear()
    this.setData(
      {
        chargesGuideVisible: false,
        chargesGuideStepId: '',
        chargesGuideBubbleStyle: '',
        chargesGuideArrowStyle: ''
      },
      () => this._applyChargesGuidePageScrollLock()
    )
    this.syncOnboarding()
  },

  onOnboardingNext() {
    getApp().nextOnboarding('charges')
    this.syncOnboarding()
  },

  onOnboardingSkip() {
    getApp().skipOnboarding()
    this.syncOnboarding()
  },

  onResize() {
    if (this.data.onboardingVisible) this.updateOnboardingBubblePosition(false)
    if (this.data.chargesGuideVisible) this.updateChargesGuideBubblePosition(false)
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
      q.select('.relation-entry').boundingClientRect()
      q.select('.coach-bubble-charges').boundingClientRect()
      q.exec((res) => {
        const target = res && res[0]
        const bubble = res && res[1]
        if (!target || !bubble || !target.width || !bubble.width || !bubble.height) return
        const targetCenterX = target.left + target.width / 2
        let bubbleLeft = targetCenterX - bubble.width / 2
        const maxLeft = Math.max(sideMarginPx, windowWidth - bubble.width - sideMarginPx)
        bubbleLeft = Math.min(Math.max(bubbleLeft, sideMarginPx), maxLeft)
        let bubbleTop = target.bottom + gapPx + arrowHeightPx
        bubbleTop = Math.max(sideMarginPx, bubbleTop)
        bubbleTop = Math.min(bubbleTop, Math.max(sideMarginPx, windowHeight - bubble.height - sideMarginPx))
        const arrowHalf = 16 * pxPerRpx
        let arrowLeft = targetCenterX - bubbleLeft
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

  updateChargesGuideBubblePosition(retry = true) {
    if (!this.data.chargesGuideVisible) return
    const targetSelector = this.data.chargesGuideTargetSelector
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
      q.select('.coach-bubble-charges-guide').boundingClientRect()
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
          chargesGuideBubbleStyle: `left:${bubbleLeft}px;top:${bubbleTop}px;transform:none;`,
          chargesGuideArrowStyle: `left:${arrowLeft}px;transform:translateX(-50%);`,
          chargesGuideArrowDirection: showBelow ? 'up' : 'down'
        })
      })
    })
    if (retry) {
      setTimeout(() => {
        if (!this.data.chargesGuideVisible) return
        this.updateChargesGuideBubblePosition(false)
      }, 80)
    }
  },

  async ensureShareCoverUrls() {
    const relRaw = (BIZ_CONFIG.RELATION_SHARE_IMAGE_URL || '').trim()
    const reqRaw = (BIZ_CONFIG.REQUIRE_SHARE_IMAGE_URL || '').trim()
    const curRel = this.data.shareCoverRelation
    const curReq = this.data.shareCoverRequire
    if (
      curRel &&
      curReq &&
      !isCloudFileId(curRel) &&
      !isCloudFileId(curReq)
    ) {
      return
    }
    if (!wx.cloud) {
      this.setData({
        shareCoverRelation: pickShareCoverImage('', relRaw),
        shareCoverRequire: pickShareCoverImage('', reqRaw)
      })
      return
    }
    const resolveOne = async (raw) => {
      if (!raw) return ''
      if (!isCloudFileId(raw)) return raw
      try {
        const r = await wx.cloud.getTempFileURL({ fileList: [raw.trim()] })
        const item = r.fileList && r.fileList[0]
        if (item && item.status === 0 && item.tempFileURL) return item.tempFileURL
      } catch (e) {}
      return ''
    }
    const relResolved = isCloudFileId(relRaw) ? await resolveOne(relRaw) : relRaw
    const reqResolved = isCloudFileId(reqRaw) ? await resolveOne(reqRaw) : reqRaw
    this.setData({
      shareCoverRelation: pickShareCoverImage(relResolved, relRaw),
      shareCoverRequire: pickShareCoverImage(reqResolved, reqRaw)
    })
  },

  onPullDownRefresh() {
    if (chargesGuideSession.isActive()) {
      wx.stopPullDownRefresh()
      return
    }
    this.load().finally(() => wx.stopPullDownRefresh())
  },

  async load() {
    const t = this.data.t || {}
    const c = this.data.c || {}
    this.setData({ loading: true })
    try {
      const ok = await getApp().ensureAuthed()
      if (!ok) {
        this.setData(
          {
            guardians: [],
            charges: [],
            hasPendingConfirm: false,
            chargeSlotUsed: 0,
            chargeSlotTotal: BIZ_CONFIG.CHARGE_LIMIT_BASE,
            isGuest: true,
            onboardingVisible: false,
            onboardingStepId: '',
            chargesGuideVisible: false
          },
          () => this._applyChargesGuidePageScrollLock()
        )
        return
      }
      this.setData({ isGuest: false })
      const r = await callCloud('anxin_relation_bind', { action: 'list_mine_rich' })
      const guardians = (r.guardians || []).map((item) => {
        const rawNickname = (item.user && item.user.nickname) || c.familyDefault
        const remark = (item.remark || '').trim()
        const nickname = remark || rawNickname
        return {
          relationId: item.relationId,
          rawNickname,
          remark,
          nickname,
          initial: nickname.slice(0, 1),
          avatarUrl: (item.user && item.user.avatar_url) || ''
        }
      })
      const charges = (r.charges || []).map((item) => {
        const lr = item.lastReport
        let lastText = t.noReportYet
        if (lr && lr.create_time != null) {
          const timeStr = formatTime(lr.create_time)
          const addr =
            lr.address ||
            (Number.isFinite(lr.lat) && Number.isFinite(lr.lng)
              ? `${Number(lr.lat).toFixed(5)}, ${Number(lr.lng).toFixed(5)}`
              : '')
          lastText = `${timeStr}  ${addr}`
        }
        const rawNickname = (item.user && item.user.nickname) || c.familyDefault
        const remark = (item.remark || '').trim()
        const nickname = remark || rawNickname
        return {
          relationId: item.relationId,
          userId: item.user && item.user._id,
          rawNickname,
          remark,
          nickname,
          initial: nickname.slice(0, 1),
          avatarUrl: (item.user && item.user.avatar_url) || '',
          lastText
        }
      })
      const hasPendingConfirm = Boolean(r && r.hasPendingConfirm)
      const { chargeSlotUsed, chargeSlotTotal } = parseChargeCapacity(r, charges.length)
      this.setData({ guardians, charges, hasPendingConfirm, chargeSlotUsed, chargeSlotTotal })
    } catch (e) {
      wx.showToast({ title: (e && e.message) || c.loadFailed, icon: 'none' })
      this.setData({
        guardians: [],
        charges: [],
        hasPendingConfirm: false,
        chargeSlotUsed: 0,
        chargeSlotTotal: BIZ_CONFIG.CHARGE_LIMIT_BASE
      })
    } finally {
      this.setData({ loading: false })
      this.syncOnboarding()
      this.syncChargesGuide()
    }
  },

  onChargeTap(e) {
    if (chargesGuideSession.isActive()) {
      wx.showToast({ title: '请先完成或跳过当前指引', icon: 'none' })
      return
    }
    const t = this.data.t || {}
    const id = e.currentTarget.dataset.id
    const nickname = e.currentTarget.dataset.nickname || ''
    if (!id) {
      wx.showToast({ title: t.openDetailFailed, icon: 'none' })
      return
    }
    wx.navigateTo({
      url: `/pages/charge-detail/charge-detail?chargeId=${encodeURIComponent(
        id
      )}&nickname=${encodeURIComponent(nickname)}`
    })
  },

  onRequireTap() {},

  toggleGuardians() {
    if (chargesGuideSession.isActive()) {
      wx.showToast({ title: '请先完成或跳过当前指引', icon: 'none' })
      return
    }
    this.setData({ guardiansExpanded: !this.data.guardiansExpanded })
  },

  toggleCharges() {
    if (chargesGuideSession.isActive()) {
      wx.showToast({ title: '请先完成或跳过当前指引', icon: 'none' })
      return
    }
    this.setData({ chargesExpanded: !this.data.chargesExpanded })
  },

  async goRelation() {
    if (chargesGuideSession.isActive()) {
      wx.showToast({ title: '请先完成或跳过当前指引', icon: 'none' })
      return
    }
    const ok = await getApp().ensureAuthed()
    if (!ok) {
      const c = this.data.c || {}
      wx.showModal({
        title: c.tipTitle || '提示',
        content: '需要完成授权注册后，才能绑定家人关系并邀请家人。',
        confirmText: '去注册',
        cancelText: '暂不',
        success: (res) => {
          if (res && res.confirm) {
            wx.navigateTo({
              url: '/pages/auth/auth?from=' + encodeURIComponent('pages/charges/charges')
            })
          }
        }
      })
      return
    }
    this.setData({ showInviteModal: true })
  },

  async onOpenGuestExample() {
    if (!this.data.isGuest) return
    if (this.data.exampleImages && this.data.exampleImages.length) {
      this.setData({ showExampleModal: true })
      return
    }
    this.setData({ exampleLoading: true })
    try {
      if (!wx.cloud) throw new Error('cloud_not_ready')
      const r = await wx.cloud.getTempFileURL({ fileList: GUEST_EXAMPLE_FILE_IDS })
      const rows = r.fileList || []
      const map = {}
      for (let i = 0; i < rows.length; i += 1) {
        const row = rows[i]
        if (row && row.fileID && row.status === 0 && row.tempFileURL) {
          map[row.fileID] = row.tempFileURL
        }
      }
      const urls = GUEST_EXAMPLE_FILE_IDS.map((id) => map[id]).filter(Boolean)
      if (!urls.length) throw new Error('empty_urls')
      this.setData({ exampleImages: urls, showExampleModal: true })
    } catch (e) {
      const c = this.data.c || {}
      wx.showModal({
        title: c.tipTitle || '提示',
        content: '示例图加载失败，请稍后重试',
        showCancel: false
      })
    } finally {
      this.setData({ exampleLoading: false })
    }
  },

  onCloseGuestExample() {
    this.setData({ showExampleModal: false })
  },

  onCloseInviteModal() {
    this.setData({ showInviteModal: false })
  },

  showChargeSlotFullGuideModal() {
    const relationT = this.data.relationT || {}
    wx.showModal({
      title: relationT.chargeSlotFullGuideTitle,
      content: relationT.chargeSlotFullGuideContent,
      confirmText: relationT.chargeSlotFullGoExchange,
      cancelText: relationT.chargeSlotFullKnow,
      success: (res) => {
        if (res.confirm) {
          this.onCloseInviteModal()
          wx.navigateTo({ url: '/pages/coin-exchange/coin-exchange' })
        }
      }
    })
  },

  onTapInviteBeChargeWhenFull() {
    this.showChargeSlotFullGuideModal()
  },

  noop() {},

  goPendingList() {
    wx.navigateTo({ url: '/pages/relation-pending/relation-pending' })
  },

  onDeleteRelationTap(e) {
    if (chargesGuideSession.isActive()) {
      wx.showToast({ title: '请先完成或跳过当前指引', icon: 'none' })
      return
    }
    const t = this.data.t || {}
    const c = this.data.c || {}
    const relationId = e.currentTarget.dataset.relationId
    const nickname = e.currentTarget.dataset.nickname || c.counterpartyDefault
    const kind = e.currentTarget.dataset.kind || ''
    if (!relationId) {
      wx.showToast({ title: t.unbindFailed, icon: 'none' })
      return
    }
    const detail = kind === 'charge' ? t.unbindDetailCharge : t.unbindDetailGuardian
    wx.showModal({
      title: t.unbindModalTitle,
      content: fill(t.unbindModalContent, { nickname, detail }),
      confirmText: t.unbindConfirm,
      confirmColor: '#c62828',
      success: async (res) => {
        if (!res.confirm) return
        try {
          await callCloud('anxin_relation_bind', {
            action: 'unbind',
            relationId
          })
          wx.showToast({ title: t.unbindSuccess, icon: 'success' })
          this.load()
        } catch (err) {
          wx.showModal({
            title: c.tipTitle,
            content: (err && err.message) || t.unbindFail,
            showCancel: false
          })
        }
      }
    })
  },

  onEditRemarkTap(e) {
    if (chargesGuideSession.isActive()) {
      wx.showToast({ title: '请先完成或跳过当前指引', icon: 'none' })
      return
    }
    const t = this.data.t || {}
    const c = this.data.c || {}
    const relationId = e.currentTarget.dataset.relationId
    const currentRemark = e.currentTarget.dataset.currentRemark || ''
    if (!relationId) return
    wx.showModal({
      title: t.remarkModalTitle,
      editable: true,
      placeholderText: t.remarkPlaceholder,
      content: currentRemark,
      success: async (res) => {
        if (!res.confirm) return
        const remark = ((res.content || '').trim() || '').slice(0, 30)
        try {
          await callCloud('anxin_relation_bind', {
            action: 'update_remark',
            relationId,
            remark
          })
          wx.showToast({ title: t.remarkSaved, icon: 'success' })
          this.load()
        } catch (err) {
          wx.showModal({
            title: c.tipTitle,
            content: (err && err.message) || c.saveFailedContent,
            showCancel: false
          })
        }
      }
    })
  },

  async onShareAppMessage(res) {
    await this.ensureShareCoverUrls()
    const shareType =
      res && res.from === 'button' && res.target && res.target.dataset
        ? res.target.dataset.shareType
        : ''
    if (shareType === 'be_my_guardian' || shareType === 'be_my_charge') {
      return this.buildInviteShareContent(shareType)
    }
    return this.buildRequireShareContent()
  },

  buildInviteShareContent(shareType) {
    const tr = getSentence().relation || {}
    const c = this.data.c || {}
    const app = getApp()
    const me = (app.globalData && app.globalData.user) || {}
    const inviterId = me._id || ''
    const inviterName = (me.nickname && me.nickname.trim()) || c.familyDefault
    const inviteType = shareType === 'be_my_charge' ? 'be_my_charge' : 'be_my_guardian'
    const title =
      inviteType === 'be_my_charge'
        ? fill(tr.shareTitleBeCharge, { name: inviterName })
        : fill(tr.shareTitleBeGuardian, { name: inviterName })
    const inviteNonce = `${Date.now()}_${Math.random().toString(36).slice(2, 11)}`
    const query = `inviterId=${encodeURIComponent(inviterId)}&inviteType=${encodeURIComponent(
      inviteType
    )}&inviterName=${encodeURIComponent(inviterName)}&inviteNonce=${encodeURIComponent(inviteNonce)}`
    return {
      title,
      path: `/pages/relation-pending/relation-pending?${query}`,
      imageUrl: pickShareCoverImage(
        this.data.shareCoverRelation,
        BIZ_CONFIG.RELATION_SHARE_IMAGE_URL
      )
    }
  },

  buildRequireShareContent() {
    const c = this.data.c || {}
    const app = getApp()
    const guardianId =
      (app.globalData && app.globalData.user && app.globalData.user._id) || ''
    const guardianName =
      (app.globalData &&
        app.globalData.user &&
        app.globalData.user.nickname &&
        app.globalData.user.nickname.trim()) ||
      c.familyDefault
    const title = fill(getRequireShareTitleTemplate(), {
      guardianName
    })
    const basePath = BIZ_CONFIG.REQUIRE_SHARE_PATH || '/pages/report/report'
    const idKey = BIZ_CONFIG.REQUIRE_SHARE_GUARDIAN_ID_PARAM || 'guardianId'
    const nameKey = BIZ_CONFIG.REQUIRE_SHARE_GUARDIAN_NAME_PARAM || 'guardianName'
    const imageUrl = pickShareCoverImage(
      this.data.shareCoverRequire,
      BIZ_CONFIG.REQUIRE_SHARE_IMAGE_URL
    )
    const query = `${idKey}=${encodeURIComponent(guardianId)}&${nameKey}=${encodeURIComponent(
      guardianName
    )}`
    return {
      title,
      path: `${basePath}?${query}`,
      imageUrl
    }
  }
})
