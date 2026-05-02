const { callCloud } = require('../../utils/api')
const { formatTime } = require('../../utils/format')
const { COIN_CONFIG, getMembershipUi } = require('../../config/index')
const { fill } = require('../../utils/fill')
const { ensureSentenceLoaded, getSentence } = require('../../utils/sentence-runtime')

function txTypeLabel(type) {
  try {
    const app = getApp()
    const s = (app && app.globalData && app.globalData.sentence) || {}
    const m = (s.coin && s.coin.transactionType) || {}
    if (type === 'checkin') return m.checkin || '签到'
    if (type === 'ad_reward') return m.ad_reward || '看视频奖励'
    if (type === 'exchange') return m.exchange || '兑换消费'
    if (type === 'gift') return m.gift || '系统赠送'
    if (type === 'refund') return m.refund || '退回'
    return type || m.other || '变动'
  } catch (e) {
    return type || '变动'
  }
}

function monthCopy(months, t) {
  return {
    txIntroTitle: fill(t.introTitle, { months }),
    txEmptyText: fill(t.emptyTx, { months }),
    txFooterTip: fill(t.footerTip, { months })
  }
}

Page({
  data: {
    t: {},
    c: {},
    txIntroTitle: '',
    txEmptyText: '',
    txFooterTip: '',
    balance: 0,
    checkinAmount: COIN_CONFIG.CHECKIN_DAILY_AMOUNT,
    adRewardAmount: COIN_CONFIG.AD_REWARD_PER_VIDEO_AMOUNT,
    welcomeBonus: COIN_CONFIG.WELCOME_BONUS_AMOUNT,
    transactionHistoryMonths: COIN_CONFIG.TRANSACTION_HISTORY_MONTHS,
    transactionPageSize: COIN_CONFIG.TRANSACTION_PAGE_SIZE,
    sinceAt: '',
    adDisabledHint: '',
    transactions: [],
    hasMore: true,
    loadingMore: false,
    loading: true,
    showEarnModal: false
  },

  onLoad() {},

  buildSinceAt(months) {
    const now = new Date()
    const d = new Date(now.getTime())
    d.setMonth(d.getMonth() - Math.max(1, Number(months) || 1))
    return d.toISOString()
  },

  async onShow() {
    await ensureSentenceLoaded()
    const S = getSentence()
    const mem = getMembershipUi()
    if (Object.keys(this.data.t || {}).length === 0) {
      this.setData({
        t: S.coinPage || {},
        c: S.common || {},
        adDisabledHint: mem.AD_DISABLED_HINT || ''
      })
      wx.setNavigationBarTitle({ title: (S.app && S.app.nav && S.app.nav.coin) || '积分' })
    }
    const months = COIN_CONFIG.TRANSACTION_HISTORY_MONTHS
    const sinceAt = this.buildSinceAt(months)
    const t = this.data.t || {}
    this.setData({
      transactionHistoryMonths: months,
      sinceAt,
      adDisabledHint: mem.AD_DISABLED_HINT || '',
      ...monthCopy(months, t)
    })
    this.refresh()
  },

  onPullDownRefresh() {
    this.refresh().finally(() => wx.stopPullDownRefresh())
  },

  onReachBottom() {
    this.loadMore()
  },

  async fetchTransactionPage(offset) {
    const c = this.data.c || {}
    const lim = Math.max(
      1,
      Number(this.data.transactionPageSize) || Number(COIN_CONFIG.TRANSACTION_PAGE_SIZE) || 10
    )
    const tx = await callCloud('anxin_coin', {
      action: 'transactions',
      limit: lim,
      offset,
      sinceAt: this.data.sinceAt
    })
    const list = (tx.list || []).map((row) => {
      const amt = Number(row.amount) || 0
      return {
        id: row._id,
        timeText: formatTime(row.created_at),
        amountText: amt > 0 ? `+${amt}` : `${amt}`,
        isPlus: amt > 0,
        desc: row.description || txTypeLabel(row.type),
        typeLabel: txTypeLabel(row.type)
      }
    })
    return { list, hasMore: Boolean(tx.hasMore) }
  },

  async refresh() {
    const c = this.data.c || {}
    const t = this.data.t || {}
    this.setData({ loading: true, hasMore: true })
    try {
      await getApp().ensureAuthed()
      const sum = await callCloud('anxin_coin', { action: 'summary' })
      const months = sum.transactionHistoryMonths || COIN_CONFIG.TRANSACTION_HISTORY_MONTHS
      const pageSize = sum.transactionPageSize || COIN_CONFIG.TRANSACTION_PAGE_SIZE
      const sinceAt = this.buildSinceAt(months)
      this.setData({
        transactionHistoryMonths: months,
        transactionPageSize: pageSize,
        sinceAt,
        ...monthCopy(months, t)
      })
      const page = await this.fetchTransactionPage(0)
      this.setData({
        balance: Number(sum.balance) || 0,
        checkinAmount: (sum.rules && sum.rules.checkinDaily) || COIN_CONFIG.CHECKIN_DAILY_AMOUNT,
        adRewardAmount:
          (sum.rules && sum.rules.adRewardPerVideo) || COIN_CONFIG.AD_REWARD_PER_VIDEO_AMOUNT,
        welcomeBonus: (sum.rules && sum.rules.welcomeBonus) || COIN_CONFIG.WELCOME_BONUS_AMOUNT,
        transactions: page.list,
        hasMore: page.hasMore,
        loading: false
      })
    } catch (e) {
      wx.showToast({ title: (e && e.message) || c.loadFailed, icon: 'none' })
      this.setData({ loading: false, transactions: [], hasMore: false })
    }
  },

  onOpenEarnModal() {
    this.setData({ showEarnModal: true })
  },

  onCloseEarnModal() {
    this.setData({ showEarnModal: false })
  },

  onEarnModalPanelTap() {},

  async loadMore() {
    const c = this.data.c || {}
    if (this.data.loading || this.data.loadingMore || !this.data.hasMore) return
    this.setData({ loadingMore: true })
    try {
      const page = await this.fetchTransactionPage(this.data.transactions.length)
      this.setData({
        transactions: this.data.transactions.concat(page.list),
        hasMore: page.hasMore,
        loadingMore: false
      })
    } catch (e) {
      wx.showToast({ title: (e && e.message) || c.loadFailed, icon: 'none' })
      this.setData({ loadingMore: false })
    }
  }
})
