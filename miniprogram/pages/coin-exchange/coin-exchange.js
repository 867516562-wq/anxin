const { callCloud } = require('../../utils/api')
const { COIN_CONFIG } = require('../../config/index')
const { fill } = require('../../utils/fill')
const { formatTime } = require('../../utils/format')
const { ensureSentenceLoaded, getSentence } = require('../../utils/sentence-runtime')

function mergeSummaryNav(sum, mem) {
  const m = mem && typeof mem === 'object' ? mem : {}
  const s = sum && typeof sum === 'object' ? sum : {}
  return Object.assign({}, s, {
    pointNavAccessUntil: s.pointNavAccessUntil || m.pointNavAccessUntil || null,
    memberTimedRightsUnlocked: Boolean(s.memberTimedRightsUnlocked || m.timedRightsUnlocked),
    memberTimedRightsUntil: s.memberTimedRightsUntil || m.timedRightsUntil || null
  })
}

Page({
  data: {
    t: {},
    c: {},
    loading: true,
    balance: 0,
    exchangeItems: [],
    submittingId: ''
  },

  enrichExchangeItems(sum, items) {
    const t = this.data.t || {}
    const remarks = t.exchangeItemRemark || {}
    const trackUntilMap = {
      temp_trajectory_7d: sum.track7Until || '',
      temp_trajectory_14d: sum.track14Until || '',
      temp_trajectory_30d: sum.track30Until || ''
    }
    const pnUntil = sum.pointNavAccessUntil
    const slotExtra = Number(sum.chargeSlotExtra) || 0
    const memberTimedRightsUnlocked = Boolean(sum.memberTimedRightsUnlocked)
    const memberTimedRightsUntil = sum.memberTimedRightsUntil || ''
    return (items || []).map((row) => {
      const id = row.id
      const remark = remarks[id] || ''
      let activeLine = ''
      let btnText = t.exchangeBtn
      let disabled = false
      if (id.startsWith('temp_trajectory_')) {
        const until = trackUntilMap[id]
        if (until) {
          activeLine = fill(t.exchangeItemActiveUntilTrajectory, {
            until: formatTime(until)
          })
        }
      } else if (id === 'point_nav_1h' && pnUntil) {
        activeLine = fill(t.exchangeItemActiveUntilPointNav, { until: formatTime(pnUntil) })
      } else if (id === 'add_charge_slot_once' && slotExtra > 0) {
        activeLine = t.exchangeItemActiveSlotPermanent
      }
      if (memberTimedRightsUnlocked && (id.indexOf('temp_trajectory_') === 0 || id === 'point_nav_1h')) {
        activeLine = fill(t.exchangeItemIncludedByMember, {
          suffix: memberTimedRightsUntil ? `（至 ${formatTime(memberTimedRightsUntil)}）` : ''
        })
        btnText = t.exchangeBtnIncluded
        disabled = true
      }
      return Object.assign({}, row, { remark, activeLine, btnText, disabled })
    })
  },

  onLoad() {},

  async onShow() {
    await ensureSentenceLoaded()
    const S = getSentence()
    if (Object.keys(this.data.t || {}).length === 0) {
      this.setData({
        t: S.coinExchange || {},
        c: S.common || {}
      })
      wx.setNavigationBarTitle({ title: (S.app && S.app.nav && S.app.nav.coinExchange) || '积分兑换' })
    }
    this.load()
  },

  onPullDownRefresh() {
    this.load().finally(() => wx.stopPullDownRefresh())
  },

  async load() {
    const c = this.data.c || {}
    this.setData({ loading: true })
    try {
      await getApp().ensureAuthed()
      const pair = await Promise.all([
        callCloud('anxin_coin', { action: 'summary' }),
        callCloud('anxin_membership', { action: 'current' }).catch(() => ({}))
      ])
      const merged = mergeSummaryNav(pair[0], pair[1])
      const exchangeList =
        Array.isArray(merged.exchangeItemsList) && merged.exchangeItemsList.length
          ? merged.exchangeItemsList
          : COIN_CONFIG.EXCHANGE_ITEMS
      this.setData({
        balance: Number(merged.balance) || 0,
        exchangeItems: this.enrichExchangeItems(merged, exchangeList),
        loading: false
      })
    } catch (e) {
      wx.showToast({ title: (e && e.message) || c.loadFailed, icon: 'none' })
      this.setData({ loading: false })
    }
  },

  async onExchangeTap(e) {
    const t = this.data.t || {}
    const itemId = e.currentTarget.dataset.id
    const item = (this.data.exchangeItems || []).find((x) => x.id === itemId)
    if (!item) return
    if (item.disabled) return
    if (this.data.submittingId) return
    const confirm = await new Promise((resolve) => {
      wx.showModal({
        title: t.confirmTitle,
        content: fill(t.confirmContent, { cost: item.cost, name: item.name }),
        confirmText: t.confirmOk,
        cancelText: t.confirmCancel,
        success: (res) => resolve(Boolean(res && res.confirm)),
        fail: () => resolve(false)
      })
    })
    if (!confirm) return
    this.setData({ submittingId: itemId })
    try {
      const r = await callCloud('anxin_coin', { action: 'exchange', itemId })
      wx.showToast({ title: r.message || t.exchangeSuccess, icon: 'none' })
      const pair = await Promise.all([
        callCloud('anxin_coin', { action: 'summary' }),
        callCloud('anxin_membership', { action: 'current' }).catch(() => ({}))
      ])
      const merged = mergeSummaryNav(pair[0], pair[1])
      const exchangeList =
        Array.isArray(merged.exchangeItemsList) && merged.exchangeItemsList.length
          ? merged.exchangeItemsList
          : COIN_CONFIG.EXCHANGE_ITEMS
      this.setData({
        balance: Number(merged.balance) || 0,
        exchangeItems: this.enrichExchangeItems(merged, exchangeList)
      })
    } catch (err) {
      wx.showModal({
        title: t.failTitle,
        content: (err && err.message) || t.failContent,
        showCancel: false
      })
    } finally {
      this.setData({ submittingId: '' })
    }
  }
})
