const { callCloud } = require('../../utils/api')
const { formatTime } = require('../../utils/format')
const { COIN_CONFIG } = require('../../config/index')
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

function buildSinceAt(months) {
  const now = new Date()
  const d = new Date(now.getTime())
  d.setMonth(d.getMonth() - Math.max(1, Number(months) || 1))
  return d.toISOString()
}

Page({
  data: {
    t: {},
    c: {},
    months: COIN_CONFIG.TRANSACTION_HISTORY_MONTHS,
    pageSize: COIN_CONFIG.TRANSACTION_PAGE_SIZE,
    introTitle: '',
    emptyText: '',
    footerTip: '',
    sinceAt: '',
    list: [],
    loading: true,
    loadingMore: false,
    hasMore: true
  },

  onLoad() {},

  async onShow() {
    await ensureSentenceLoaded()
    const S = getSentence()
    const t = S.coinTransactionsPage || {}
    const c = S.common || {}
    if (Object.keys(this.data.t || {}).length === 0) {
      this.setData({ t, c })
      wx.setNavigationBarTitle({
        title: (S.app && S.app.nav && S.app.nav.coinTransactions) || '积分流水'
      })
    }
    const months = COIN_CONFIG.TRANSACTION_HISTORY_MONTHS
    const sinceAt = buildSinceAt(months)
    const tt = this.data.t || {}
    this.setData({
      months,
      sinceAt,
      introTitle: fill(tt.introTitle, { months }),
      emptyText: fill(tt.emptyTx, { months }),
      footerTip: fill(tt.footerTip, { months })
    })
    this.loadFirstPage()
  },

  onPullDownRefresh() {
    this.loadFirstPage().finally(() => wx.stopPullDownRefresh())
  },

  async loadFirstPage() {
    const t = this.data.t || {}
    const c = this.data.c || {}
    this.setData({ loading: true, hasMore: true })
    try {
      await getApp().ensureAuthed()
      const sum = await callCloud('anxin_coin', { action: 'summary' })
      const months = sum.transactionHistoryMonths || COIN_CONFIG.TRANSACTION_HISTORY_MONTHS
      const pageSize = sum.transactionPageSize || COIN_CONFIG.TRANSACTION_PAGE_SIZE
      const sinceAt = buildSinceAt(months)
      this.setData({
        months,
        pageSize,
        sinceAt,
        introTitle: fill(t.introTitle, { months }),
        emptyText: fill(t.emptyTx, { months }),
        footerTip: fill(t.footerTip, { months })
      })
      const page = await this.fetchPage(0)
      this.setData({
        list: page.list,
        hasMore: page.hasMore,
        loading: false
      })
    } catch (e) {
      wx.showToast({ title: (e && e.message) || c.loadFailed, icon: 'none' })
      this.setData({ list: [], hasMore: false, loading: false })
    }
  },

  async fetchPage(offset) {
    const lim = Math.max(
      1,
      Number(this.data.pageSize) || Number(COIN_CONFIG.TRANSACTION_PAGE_SIZE) || 10
    )
    const r = await callCloud('anxin_coin', {
      action: 'transactions',
      limit: lim,
      offset,
      sinceAt: this.data.sinceAt
    })
    const list = (r.list || []).map((row) => {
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
    return { list, hasMore: Boolean(r.hasMore) }
  },

  async onLoadMore() {
    const c = this.data.c || {}
    if (this.data.loadingMore || !this.data.hasMore) return
    this.setData({ loadingMore: true })
    try {
      const page = await this.fetchPage(this.data.list.length)
      this.setData({
        list: this.data.list.concat(page.list),
        hasMore: page.hasMore,
        loadingMore: false
      })
    } catch (e) {
      wx.showToast({ title: (e && e.message) || c.loadFailed, icon: 'none' })
      this.setData({ loadingMore: false })
    }
  }
})
