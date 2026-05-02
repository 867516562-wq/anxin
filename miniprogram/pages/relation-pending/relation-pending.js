const { callCloud } = require('../../utils/api')
const { BIZ_CONFIG } = require('../../config/index')
const { ensureSentenceLoaded, getSentence } = require('../../utils/sentence-runtime')

function parseChargeCapacity(r, chargesLen) {
  const cap = r && r.charge_capacity
  const total = Number(cap && cap.total_limit)
  const active = Number(cap && cap.active_count)
  const m = Number.isFinite(total) && total > 0 ? total : BIZ_CONFIG.CHARGE_LIMIT_BASE
  const n = Number.isFinite(active) && active >= 0 ? active : chargesLen
  return { chargeSlotUsed: n, chargeSlotTotal: m }
}

Page({
  data: {
    t: {},
    c: {},
    tr: {},
    loading: true,
    pending: [],
    shareInviterId: '',
    shareInviteType: '',
    shareInviteNonce: '',
    shareInviteHandled: false,
    chargeSlotUsed: 0,
    chargeSlotTotal: BIZ_CONFIG.CHARGE_LIMIT_BASE
  },

  onLoad(query) {
    const shareInviterId = (query && query.inviterId) || ''
    const shareInviteType = (query && query.inviteType) || ''
    const shareInviteNonce = (query && query.inviteNonce) || ''
    this.setData({ shareInviterId, shareInviteType, shareInviteNonce })
  },

  async onShow() {
    await ensureSentenceLoaded()
    const S = getSentence()
    if (Object.keys(this.data.t || {}).length === 0) {
      this.setData({
        t: S.relationPending || {},
        c: S.common || {},
        tr: S.relation || {}
      })
      wx.setNavigationBarTitle({
        title: (S.app && S.app.nav && S.app.nav.relationPending) || '关系申请处理'
      })
    }
    const ok = await getApp().ensureAuthed()
    if (!ok) return
    await this.handleShareInvite()
    await this.load()
  },

  onPullDownRefresh() {
    this.load().finally(() => wx.stopPullDownRefresh())
  },

  async load() {
    const c = this.data.c || {}
    this.setData({ loading: true })
    try {
      const me = (getApp().globalData && getApp().globalData.user) || {}
      const meId = me._id || ''
      const [r, rich] = await Promise.all([
        callCloud('anxin_relation_bind', { action: 'list_pending' }),
        callCloud('anxin_relation_bind', { action: 'list_mine_rich' }).catch(() => ({
          charges: [],
          charge_capacity: null
        }))
      ])
      const charges = (rich && rich.charges) || []
      const { chargeSlotUsed, chargeSlotTotal } = parseChargeCapacity(rich, charges.length)
      const pending = (r.pending || [])
        .filter((x) => x && x.canRespond)
        .map((item) => {
          const nick = (item.other && item.other.nickname) || ''
          const otherInitial = nick ? nick.slice(0, 1) : '?'
          const raw = item.raw || {}
          const needsChargeCap = Boolean(meId && raw.guardian_id === meId)
          return Object.assign({}, item, { otherInitial, needsChargeCap })
        })
      this.setData({ pending, chargeSlotUsed, chargeSlotTotal })
    } catch (err) {
      wx.showToast({ title: (err && err.message) || c.loadFailed, icon: 'none' })
      this.setData({
        pending: [],
        chargeSlotUsed: 0,
        chargeSlotTotal: BIZ_CONFIG.CHARGE_LIMIT_BASE
      })
    } finally {
      this.setData({ loading: false })
    }
  },

  async handleShareInvite() {
    const tr = this.data.tr || {}
    const c = this.data.c || {}
    const app = getApp()
    const myId = (app.globalData && app.globalData.user && app.globalData.user._id) || ''
    const { shareInviteHandled, shareInviterId, shareInviteType, shareInviteNonce } = this.data
    if (shareInviteHandled || !shareInviterId || !shareInviteType) return
    this.setData({ shareInviteHandled: true })
    if (!myId || myId === shareInviterId) return
    try {
      const r = await callCloud('anxin_relation_bind', {
        action: 'apply_by_share',
        inviterId: shareInviterId,
        inviteType: shareInviteType,
        inviteNonce: shareInviteNonce || ''
      })
      if (r && r.code === 'INVITE_REJECTED') {
        const rel = getSentence().relation || {}
        wx.showModal({
          title: rel.inviteRejectedTitle || '提示',
          content: [r.message, rel.inviteRejectedBody].filter(Boolean).join('\n'),
          showCancel: false
        })
        return
      }
      wx.showToast({ title: r.message || tr.applyCreated, icon: 'none' })
    } catch (err) {
      const msg = (err && err.message) || ''
      if (msg.includes('已有待确认或已生效的相同关系')) return
      if (err && err.code === 'CHARGE_LIMIT_EXCEEDED') {
        wx.showModal({
          title: tr.chargeSlotFullGuideTitle,
          content: tr.chargeSlotFullInviterContent,
          showCancel: false,
          confirmText: tr.chargeSlotFullKnow
        })
        return
      }
      wx.showModal({
        title: c.tipTitle,
        content: msg || tr.applyFailContent,
        showCancel: false
      })
    }
  },

  showChargeSlotFullGuideSelf() {
    const tr = this.data.tr || {}
    wx.showModal({
      title: tr.chargeSlotFullGuideTitle,
      content: tr.chargeSlotFullGuideContent,
      confirmText: tr.chargeSlotFullGoExchange,
      cancelText: tr.chargeSlotFullKnow,
      success: (res) => {
        if (res.confirm) {
          wx.navigateTo({ url: '/pages/coin-exchange/coin-exchange' })
        }
      }
    })
  },

  onBackHome() {
    wx.switchTab({ url: '/pages/report/report' })
  },

  async onRespond(e) {
    const t = this.data.t || {}
    const c = this.data.c || {}
    const id = e.currentTarget.dataset.id
    const accept = e.currentTarget.dataset.accept === '1'
    const needsChargeCap = Number(e.currentTarget.dataset.needsChargeCap) === 1
    if (!id) return
    if (accept && needsChargeCap && this.data.chargeSlotUsed >= this.data.chargeSlotTotal) {
      this.showChargeSlotFullGuideSelf()
      return
    }
    try {
      const r = await callCloud('anxin_relation_bind', {
        action: 'respond',
        relationId: id,
        accept
      })
      wx.showToast({ title: r.message || t.processed, icon: 'none' })
      await this.load()
      getApp().refreshUser()
    } catch (err) {
      if (err && err.code === 'CHARGE_LIMIT_EXCEEDED') {
        this.showChargeSlotFullGuideSelf()
        return
      }
      wx.showModal({
        title: c.tipTitle,
        content: (err && err.message) || t.operateFail,
        showCancel: false
      })
    }
  }
})
