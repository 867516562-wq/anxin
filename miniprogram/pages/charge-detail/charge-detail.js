const { callCloud } = require('../../utils/api')
const { formatTime } = require('../../utils/format')
const { MAP_CONFIG, BIZ_CONFIG, COIN_CONFIG } = require('../../config/index')
const { fill } = require('../../utils/fill')
const { ensureSentenceLoaded, getSentence, getChargesGuideSteps } = require('../../utils/sentence-runtime')
const chargesGuideSession = require('../../utils/charges-guide-session')
const { setPageScrollLocked } = require('../../utils/page-scroll-lock')
const ONBOARDING_GAP_RPX = 20
const COACH_ARROW_HEIGHT_RPX = 20

const CHARGE_DETAIL_GUIDE_SELECTORS = {
  cg_exchange: '.charges-guide-exchange',
  cg_map: '.charges-guide-map-card',
  cg_list_nav_list: '.charges-guide-loc-first',
  cg_list_nav_empty: '.charges-guide-empty'
}

function pickChargesGuideAlt(step) {
  if (!step || typeof step !== 'object') return ''
  const raw = step.contentHasList != null ? step.contentHasList : step.content_has_list
  return typeof raw === 'string' ? raw.trim() : ''
}

function pickChargesGuideDetailContent(stepId, hasReports, step) {
  if ((stepId === 'cg_map' || stepId === 'cg_list_nav') && hasReports) {
    const t = pickChargesGuideAlt(step)
    if (t) return t
  }
  return step.content
}

function reportTypeLabel(id, d) {
  if (id === 'respond') return d.triggerRespond
  if (id === 'active') return d.triggerActive
  return id || d.triggerFallback
}

function toNum(n) {
  return Number.isFinite(n) ? n : Number(n)
}

function mapFromExchangeList(items) {
  const o = {}
  for (const row of items || []) {
    if (row && row.id) {
      o[row.id] = {
        name: row.name,
        cost: row.cost,
        enabled: row.enabled !== false
      }
    }
  }
  return o
}

function pickExchangeRow(map, id) {
  const r = map && map[id]
  if (!r) return null
  return { id, name: r.name, cost: r.cost, enabled: r.enabled !== false }
}

const TRACK_EXCHANGE_IDS = ['temp_trajectory_7d', 'temp_trajectory_14d', 'temp_trajectory_30d']
const TAP_MOVE_THRESHOLD_PX = 12
const INITIAL_POINT_LIMIT = 60
const MAP_RENDER_DELAY_MS = 260
const MEMBER_EXCHANGE_ITEM_IDS = ['member_short_1h', 'member_short_1d', 'member_short_7d', 'member_short_30d']
const TRACK_EXCHANGE_LOOKBACK = {
  temp_trajectory_7d: 24 * 7,
  temp_trajectory_14d: 24 * 14,
  temp_trajectory_30d: 24 * 30
}

/** 基础窗口之上仍可兑换更长轨迹档位时，继续展示「去兑换」入口 */
function computeCanExchangeTrack(allowedLookbackHours, exchangeItemMap, baseHours) {
  const base = Number(baseHours) || BIZ_CONFIG.TRACK_LOOKBACK_HOURS
  const allowed = Number(allowedLookbackHours) || base
  if (allowed <= base) return true
  for (const id of TRACK_EXCHANGE_IDS) {
    const item = pickExchangeRow(exchangeItemMap, id)
    const h = TRACK_EXCHANGE_LOOKBACK[id]
    if (item && item.enabled && h > allowed) return true
  }
  return false
}

function lookbackLabel(hours, d) {
  const h = Number(hours) || BIZ_CONFIG.TRACK_LOOKBACK_HOURS
  if (h >= 24 * 30) return d.windowApproxMonth
  if (h >= 24 * 14) return d.windowApprox14d
  if (h >= 24 * 7) return d.windowApprox7d
  return fill(d.windowApproxHours, { h })
}

function buildMapData(raw, d, c) {
  const valid = (raw || []).filter(
    (row) => Number.isFinite(toNum(row.lat)) && Number.isFinite(toNum(row.lng))
  )
  if (!valid.length) {
    return {
      mapReady: false,
      mapLatitude: 0,
      mapLongitude: 0,
      polyline: [],
      markers: [],
      mapIncludePoints: [],
      mapIncludePadding: [40, 40, 40, 40],
      pointCount: 0,
      latestReportTime: ''
    }
  }
  const points = valid
    .slice()
    .reverse()
    .map((row) => ({
      latitude: Number(toNum(row.lat).toFixed(6)),
      longitude: Number(toNum(row.lng).toFixed(6))
    }))
  const end = points[points.length - 1]
  const calloutLimit = Math.max(0, Number(MAP_CONFIG.TRACK_TIME_CALLOUT_LIMIT) || 0)
  const markers = valid.map((row, idx) => {
    const lat = Number(toNum(row.lat).toFixed(6))
    const lng = Number(toNum(row.lng).toFixed(6))
    const timeText = formatTime(row.create_time) || c.unknownTime
    const marker = {
      id: idx + 1,
      latitude: lat,
      longitude: lng,
      width: idx === 0 ? 18 : 14,
      height: idx === 0 ? 18 : 14
    }
    if (idx < calloutLimit) {
      marker.callout = {
        content: idx === 0 ? `${d.calloutRecentPrefix}${timeText}` : timeText,
        fontSize: 10,
        borderRadius: 6,
        padding: 4,
        display: 'ALWAYS'
      }
    }
    return marker
  })
  const latest = valid[0]
  return {
    mapReady: true,
    mapLatitude: end.latitude,
    mapLongitude: end.longitude,
    polyline: [{ points, color: '#C62828', width: 4, dottedLine: false }],
    markers,
    mapIncludePoints: points,
    mapIncludePadding: [50, 50, 50, 50],
    pointCount: valid.length,
    latestReportTime: formatTime(latest.create_time) || ''
  }
}

Page({
  data: {
    d: {},
    c: {},
    exchangeItemMap: mapFromExchangeList(COIN_CONFIG.EXCHANGE_ITEMS),
    chargeId: '',
    nickname: '',
    list: [],
    loading: true,
    emptyText: '',
    guideDefaultLine: '',
    mapCollapsed: false,
    mapFullscreen: false,
    mapRenderReady: false,
    mapReady: false,
    mapLatitude: 0,
    mapLongitude: 0,
    mapScale: MAP_CONFIG.TRACK_MAP_DEFAULT_SCALE,
    mapIncludePoints: [],
    mapIncludePadding: [50, 50, 50, 50],
    polyline: [],
    markers: [],
    pointCount: 0,
    latestReportTime: '',
    lookbackHours: BIZ_CONFIG.TRACK_LOOKBACK_HOURS,
    trackExchangeValidHours: BIZ_CONFIG.TRACK_EXCHANGE_VALID_HOURS || 1,
    allowedLookbackHours: BIZ_CONFIG.TRACK_LOOKBACK_HOURS,
    canExchangeTrack: true,
    trackAccessUntilText: '',
    guideActiveLine: '',
    trackGuideTitle: '',
    showExchangeModal: false,
    exchangeOptions: [],
    navTitle: '',
    mapTitleText: '',
    listTipText: '',
    emptyTrackText: '',
    mapNavUnlocked: false,
    mapNavAccessReady: false,
    memberTimedRightsUnlocked: false,
    pointNavCost: 10,
    upsellCoinBtnText: '',
    upsellBodyText: '',
    upsellMemberBtnText: '',
    showUpsellModal: false,
    pendingPoint: null,
    showMemberExchangeModal: false,
    memberExchangeOptions: [],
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

  buildMemberExchangeOptions() {
    const opts = []
    for (let i = 0; i < MEMBER_EXCHANGE_ITEM_IDS.length; i += 1) {
      const id = MEMBER_EXCHANGE_ITEM_IDS[i]
      const item = pickExchangeRow(this.data.exchangeItemMap, id)
      if (!item || !item.enabled) continue
      opts.push({
        id,
        name: item.name,
        cost: Number(item.cost) || 0
      })
    }
    return opts
  },

  bumpUpsellCoinBtnText() {
    const d = this.data.d || {}
    const item = pickExchangeRow(this.data.exchangeItemMap, 'point_nav_1h')
    const cost = item && item.cost != null ? Number(item.cost) : 10
    this.setData({
      pointNavCost: cost,
      upsellCoinBtnText: fill(d.upsellCoinBtn || '', { cost })
    })
  },

  _applyChargesGuidePageScrollLock() {
    wx.nextTick(() => {
      setPageScrollLocked(Boolean(this.data.chargesGuideVisible))
    })
  },

  onLoad(query) {
    const chargeId = (query && query.chargeId) || ''
    const nickname = query.nickname ? decodeURIComponent(query.nickname) : ''
    this.setData({ chargeId, nickname })
    const sess = chargesGuideSession.getSession()
    if (sess.active && sess.chargeUserId && chargeId && sess.chargeUserId !== chargeId) {
      chargesGuideSession.clear()
    }
  },

  async onShow() {
    await ensureSentenceLoaded()
    const S = getSentence()
    if (Object.keys(this.data.d || {}).length === 0) {
      const d = S.chargeDetail || {}
      const c = S.common || {}
      const { chargeId, nickname } = this.data
      const lookbackHours = BIZ_CONFIG.TRACK_LOOKBACK_HOURS
      const label = lookbackLabel(lookbackHours, d)
      const title = nickname
        ? fill(d.mapTitleWithNickname, { nickname, label })
        : fill(d.mapTitleNoNickname, { label })
      const hours = BIZ_CONFIG.TRACK_EXCHANGE_VALID_HOURS || 1
      this.setData({
        d,
        c,
        lookbackHours,
        navTitle: title,
        mapTitleText: fill(d.mapCanvasTitlePattern, { label }),
        listTipText: fill(d.listTipPattern, { label }),
        emptyTrackText: fill(d.emptyTrackPattern, { label }),
        guideDefaultLine: fill(d.guideDefault, { hours }),
        guideActiveLine: '',
        trackGuideTitle: d.trackGuideTitle,
        upsellBodyText: d.upsellMapBody,
        upsellMemberBtnText: d.upsellMemberBtn
      })
      this.bumpUpsellCoinBtnText()
      wx.setNavigationBarTitle({ title })
    }
    this.load()
  },

  onHide() {
    setPageScrollLocked(false)
    this.clearMapRenderTimer()
    if (this.data.mapFullscreen) this.restoreNavTitle()
  },

  onUnload() {
    setPageScrollLocked(false)
    this.clearMapRenderTimer()
    if (this.data.mapFullscreen) this.restoreNavTitle()
  },

  onPullDownRefresh() {
    if (chargesGuideSession.isActive()) {
      wx.stopPullDownRefresh()
      return
    }
    this.load().finally(() => wx.stopPullDownRefresh())
  },

  onToggleMap() {
    this.setData({ mapCollapsed: !this.data.mapCollapsed })
  },

  clearMapRenderTimer() {
    if (this._mapRenderTimer) {
      clearTimeout(this._mapRenderTimer)
      this._mapRenderTimer = null
    }
  },

  scheduleMapRender(raw, d, c) {
    this.clearMapRenderTimer()
    this.setData({ mapRenderReady: false, mapReady: false })
    this._mapRenderTimer = setTimeout(() => {
      this.setData(
        {
          ...buildMapData(raw, d, c),
          mapRenderReady: true
        },
        () => {
          wx.nextTick(() => this.syncChargesGuide())
        }
      )
    }, MAP_RENDER_DELAY_MS)
  },

  onEnterMapFullscreen() {
    this.setData({
      mapFullscreen: true,
      mapCollapsed: false
    })
    wx.setNavigationBarTitle({ title: '' })
  },

  onExitMapFullscreen() {
    this.setData({ mapFullscreen: false })
    this.restoreNavTitle()
  },

  restoreNavTitle() {
    const d = this.data.d || {}
    wx.setNavigationBarTitle({ title: this.data.navTitle || d.navFallback })
  },

  openTencentMapForPoint(point) {
    const d = this.data.d || {}
    const lat = Number(toNum(point.lat))
    const lng = Number(toNum(point.lng))
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return
    const timeText = point.timeText || ''
    const addressText = point.addressText || ''
    const name = timeText ? `${timeText} · ${d.pointMapTitle}` : d.pointMapTitle
    wx.openLocation({
      latitude: lat,
      longitude: lng,
      scale: 16,
      name,
      address: addressText
    })
  },

  onReportItemTap(e) {
    if (chargesGuideSession.isActive()) {
      wx.showToast({ title: '请先完成或跳过当前指引', icon: 'none' })
      return
    }
    const state = this._cardTouchState || {}
    if (state.moved) {
      this._cardTouchState = null
      return
    }
    if (Date.now() - (this._lastTouchMoveAt || 0) < 120) {
      this._cardTouchState = null
      return
    }
    this._cardTouchState = null
    const d = this.data.d || {}
    const id = e.currentTarget.dataset.id
    const item = (this.data.list || []).find((x) => x.id === id)
    if (!item) return
    if (!item.hasCoords) {
      wx.showToast({ title: d.noLocationToast, icon: 'none' })
      return
    }
    const point = {
      lat: item.lat,
      lng: item.lng,
      addressText: item.addressText,
      timeText: item.timeText
    }
    if (!this.data.mapNavAccessReady) {
      wx.showToast({ title: '权益信息加载中，请稍候', icon: 'none' })
      return
    }
    const navUnlocked = this.data.mapNavUnlocked || this.data.memberTimedRightsUnlocked
    if (!navUnlocked) {
      this.setData({ showUpsellModal: true, pendingPoint: point })
      return
    }
    this.openTencentMapForPoint(point)
  },

  onCardTouchStart(e) {
    const t = e && e.touches && e.touches[0]
    if (!t) return
    this._cardTouchState = {
      x: Number(t.pageX) || 0,
      y: Number(t.pageY) || 0,
      moved: false
    }
  },

  onCardTouchMove(e) {
    const t = e && e.touches && e.touches[0]
    const state = this._cardTouchState
    if (!t || !state) return
    const dx = Math.abs((Number(t.pageX) || 0) - state.x)
    const dy = Math.abs((Number(t.pageY) || 0) - state.y)
    if (dx > TAP_MOVE_THRESHOLD_PX || dy > TAP_MOVE_THRESHOLD_PX) {
      state.moved = true
      this._lastTouchMoveAt = Date.now()
    }
  },

  onCardTouchEnd() {},

  onCloseUpsellModal() {
    this.setData({ showUpsellModal: false, pendingPoint: null })
  },

  onUpsellGoMember() {
    const options = this.buildMemberExchangeOptions()
    if (!options.length) {
      wx.showToast({ title: '当前暂无可兑换会员', icon: 'none' })
      return
    }
    this.setData({
      showUpsellModal: false,
      showMemberExchangeModal: true,
      memberExchangeOptions: options
    })
  },

  onCloseMemberExchangeModal() {
    this.setData({ showMemberExchangeModal: false })
  },

  async onPickMemberExchange(e) {
    const id = e.currentTarget.dataset.id
    const picked = (this.data.memberExchangeOptions || []).find((x) => x.id === id)
    if (!picked) return
    const memberS = getSentence().member || {}
    const x = getSentence().coinExchange || {}
    const confirm = await new Promise((resolve) => {
      wx.showModal({
        title: memberS.memberExchangeConfirmTitle || x.confirmTitle || '确认兑换',
        content: `确定使用${picked.cost}积分兑换「${picked.name}」吗？`,
        confirmText: memberS.memberExchangeConfirmOk || x.confirmOk || '确认',
        cancelText: memberS.memberExchangeConfirmCancel || x.confirmCancel || '取消',
        success: (res) => resolve(Boolean(res && res.confirm)),
        fail: () => resolve(false)
      })
    })
    if (!confirm) return
    try {
      const r = await callCloud('anxin_coin', { action: 'exchange', itemId: picked.id })
      wx.showToast({
        title: r.message || memberS.memberExchangeSuccess || x.exchangeSuccess || '兑换成功',
        icon: 'none'
      })
      const pending = this.data.pendingPoint
      this.setData({ showMemberExchangeModal: false })
      await this.load()
      if (pending && this.data.mapNavUnlocked) this.openTencentMapForPoint(pending)
    } catch (err) {
      wx.showModal({
        title: memberS.memberExchangeFailTitle || x.failTitle || '兑换失败',
        content: (err && err.message) || memberS.memberExchangeFailContent || x.failContent || '请稍后重试',
        showCancel: false
      })
    }
  },

  async onUpsellCoinUnlock() {
    const d = this.data.d || {}
    const x = getSentence().coinExchange || {}
    const item = pickExchangeRow(this.data.exchangeItemMap, 'point_nav_1h')
    if (!item || !item.enabled) {
      wx.showToast({ title: d.noExchangeTrack, icon: 'none' })
      return
    }
    const ok = await new Promise((resolve) => {
      wx.showModal({
        title: d.coinUnlockPointNavTitle,
        content: fill(d.coinUnlockPointNavContent, { cost: item.cost, name: item.name }),
        confirmText: x.confirmOk,
        cancelText: x.confirmCancel,
        success: (res) => resolve(Boolean(res && res.confirm)),
        fail: () => resolve(false)
      })
    })
    if (!ok) return
    try {
      const r = await callCloud('anxin_coin', { action: 'exchange', itemId: 'point_nav_1h' })
      wx.showToast({ title: r.message || x.exchangeSuccess, icon: 'none' })
      const pending = this.data.pendingPoint
      this.setData({ showUpsellModal: false, pendingPoint: null })
      await this.load()
      if (pending && this.data.mapNavUnlocked) this.openTencentMapForPoint(pending)
    } catch (err) {
      wx.showModal({
        title: x.failTitle,
        content: (err && err.message) || x.failContent,
        showCancel: false
      })
    }
  },

  async load() {
    const d = this.data.d || {}
    const c = this.data.c || {}
    const { chargeId, lookbackHours } = this.data
    this.setData({ loading: true })
    try {
      if (!chargeId) {
        this.setData({ loading: false, emptyText: c.paramError, list: [] })
        return
      }
      const authed = await getApp().ensureAuthed()
      if (!authed) {
        this.setData({ loading: false, list: [], emptyText: '' })
        return
      }
      const r = await callCloud('anxin_get_charge_locations', {
        chargeId,
        lookbackHours,
        compact: true,
        limit: INITIAL_POINT_LIMIT
      })
      const raw = r.list || []
      const realLookbackHours = Number(r.lookbackHours) || BIZ_CONFIG.TRACK_LOOKBACK_HOURS
      const allowedLookbackHours =
        Number(r.allowedLookbackHours) || BIZ_CONFIG.TRACK_LOOKBACK_HOURS
      const exList = COIN_CONFIG.EXCHANGE_ITEMS
      const exchangeItemMap = mapFromExchangeList(exList)
      const trackExchangeValidHours = BIZ_CONFIG.TRACK_EXCHANGE_VALID_HOURS || 1
      const canExchangeTrack = computeCanExchangeTrack(
        allowedLookbackHours,
        exchangeItemMap,
        BIZ_CONFIG.TRACK_LOOKBACK_HOURS
      )
      const label = lookbackLabel(realLookbackHours, d)
      const title = this.data.nickname
        ? fill(d.mapTitleWithNickname, { nickname: this.data.nickname, label })
        : fill(d.mapTitleNoNickname, { label })
      const trackAccessUntilText = r.trackAccessUntil ? formatTime(r.trackAccessUntil) : ''
      const allowedLabel = lookbackLabel(allowedLookbackHours, d)
      const memberTimedRightsUnlocked = false
      const memberTimedRightsUntilText = ''
      let trackGuideTitle = d.accessDeniedShort
      let guideDefaultLine = fill(d.guideDefault, {
        hours: trackExchangeValidHours
      })
      let guideActiveLine = ''
      let upsellBodyText = d.upsellMapBody
      let upsellMemberBtnText = d.upsellMemberBtn
      if (memberTimedRightsUnlocked && allowedLookbackHours > BIZ_CONFIG.TRACK_LOOKBACK_HOURS) {
        trackGuideTitle = `${d.memberGuideActivePrefix}${allowedLabel}${d.memberGuideActiveMid}${memberTimedRightsUntilText}${d.memberGuideActiveSuffix}`
        guideDefaultLine = d.memberGuideDesc
        guideActiveLine = d.memberGuideDesc
        upsellBodyText = d.upsellMapBodyMember
        upsellMemberBtnText = d.upsellMemberIncludedBtn
      } else if (allowedLookbackHours > BIZ_CONFIG.TRACK_LOOKBACK_HOURS) {
        trackGuideTitle = fill(d.accessGrantedPattern, { label: allowedLabel })
        guideActiveLine = `${d.guideActivePrefix}${trackAccessUntilText}${d.guideActiveSuffix}`
        guideDefaultLine = d.exchangeGuideDesc
      }
      const list = raw.map((row) => {
        const timeStr = formatTime(row.create_time)
        const addr =
          row.address ||
          (Number.isFinite(row.lat) && Number.isFinite(row.lng)
            ? `${Number(row.lat).toFixed(5)}, ${Number(row.lng).toFixed(5)}`
            : '')
        const hasCoords = Number.isFinite(toNum(row.lat)) && Number.isFinite(toNum(row.lng))
        return {
          id: row._id,
          lat: row.lat,
          lng: row.lng,
          hasCoords,
          timeText: timeStr,
          addressText: addr || d.noAddress,
          typeLabel: reportTypeLabel(row.report_type_id, d)
        }
      })
      const emptyTrackText = fill(d.emptyTrackPattern, { label })
      this.setData(
        {
          list,
          lookbackHours: realLookbackHours,
          allowedLookbackHours,
          canExchangeTrack,
          trackAccessUntilText,
          guideDefaultLine,
          guideActiveLine,
          trackGuideTitle,
          memberTimedRightsUnlocked,
          navTitle: title,
          mapTitleText: fill(d.mapCanvasTitlePattern, { label }),
          listTipText: fill(d.listTipPattern, { label }),
          emptyTrackText,
          emptyText: list.length ? '' : emptyTrackText,
          mapNavUnlocked: false,
          mapNavAccessReady: false,
          upsellBodyText,
          upsellMemberBtnText,
          exchangeItemMap,
          trackExchangeValidHours,
          loading: false
        },
        () => {
          wx.nextTick(() => this.syncChargesGuide())
        }
      )
      this.scheduleMapRender(raw, d, c)
      wx.setNavigationBarTitle({ title })

      Promise.all([
        callCloud('anxin_membership', { action: 'current' }).catch(() => ({ mapNavUnlocked: false })),
        callCloud('anxin_coin', { action: 'summary' }).catch(() => ({}))
      ])
        .then(([mem, sum]) => {
          const mapNavUnlocked = Boolean(mem && mem.mapNavUnlocked)
          const memberUnlocked = Boolean(mem && mem.timedRightsUnlocked)
          const memberUntilText = mem && mem.timedRightsUntil ? formatTime(mem.timedRightsUntil) : ''
          const exList2 =
            Array.isArray(sum.exchangeItemsList) && sum.exchangeItemsList.length
              ? sum.exchangeItemsList
              : COIN_CONFIG.EXCHANGE_ITEMS
          const exchangeItemMap2 = mapFromExchangeList(exList2)
          const trackExchangeValidHours2 =
            sum.trackExchangeValidHours != null
              ? Number(sum.trackExchangeValidHours)
              : BIZ_CONFIG.TRACK_EXCHANGE_VALID_HOURS || 1
          const canExchangeTrack2 = computeCanExchangeTrack(
            allowedLookbackHours,
            exchangeItemMap2,
            BIZ_CONFIG.TRACK_LOOKBACK_HOURS
          )
          let trackGuideTitle2 = trackGuideTitle
          let guideDefaultLine2 = guideDefaultLine
          let guideActiveLine2 = guideActiveLine
          let upsellBodyText2 = d.upsellMapBody
          let upsellMemberBtnText2 = d.upsellMemberBtn
          if (memberUnlocked && allowedLookbackHours > BIZ_CONFIG.TRACK_LOOKBACK_HOURS) {
            trackGuideTitle2 = `${d.memberGuideActivePrefix}${allowedLabel}${d.memberGuideActiveMid}${memberUntilText}${d.memberGuideActiveSuffix}`
            guideDefaultLine2 = d.memberGuideDesc
            guideActiveLine2 = d.memberGuideDesc
            upsellBodyText2 = d.upsellMapBodyMember
            upsellMemberBtnText2 = d.upsellMemberIncludedBtn
          } else if (allowedLookbackHours > BIZ_CONFIG.TRACK_LOOKBACK_HOURS) {
            const untilText = r.trackAccessUntil ? formatTime(r.trackAccessUntil) : ''
            trackGuideTitle2 = fill(d.accessGrantedPattern, { label: allowedLabel })
            guideActiveLine2 = `${d.guideActivePrefix}${untilText}${d.guideActiveSuffix}`
            guideDefaultLine2 = d.exchangeGuideDesc
          }
          this.setData({
            mapNavUnlocked,
            mapNavAccessReady: true,
            memberTimedRightsUnlocked: memberUnlocked,
            exchangeItemMap: exchangeItemMap2,
            trackExchangeValidHours: trackExchangeValidHours2,
            canExchangeTrack: canExchangeTrack2,
            trackGuideTitle: trackGuideTitle2,
            guideDefaultLine: guideDefaultLine2,
            guideActiveLine: guideActiveLine2,
            upsellBodyText: upsellBodyText2,
            upsellMemberBtnText: upsellMemberBtnText2
          })
          this.bumpUpsellCoinBtnText()
        })
        .catch(() => {
          this.setData({ mapNavAccessReady: true })
        })
        .finally(() => {
          setTimeout(() => this.syncChargesGuide(), 120)
        })
    } catch (e) {
      wx.showToast({ title: (e && e.message) || c.loadFailed, icon: 'none' })
      this.clearMapRenderTimer()
      this.setData({
        list: [],
        emptyText: '',
        mapRenderReady: false,
        mapNavUnlocked: false,
        mapNavAccessReady: true,
        memberTimedRightsUnlocked: false,
        upsellBodyText: d.upsellMapBody,
        upsellMemberBtnText: d.upsellMemberBtn,
        ...buildMapData([], d, c),
        loading: false
      })
    } finally {
      wx.nextTick(() => {
        setTimeout(() => this.syncChargesGuide(), 160)
      })
    }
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
    if (!chargesGuideSession.isActive() || !steps.length) {
      this.setData(hideGuide, afterLock)
      return
    }
    const sess = chargesGuideSession.getSession()
    if (sess.chargeUserId && this.data.chargeId && sess.chargeUserId !== this.data.chargeId) {
      chargesGuideSession.clear()
      this.setData(hideGuide, afterLock)
      return
    }
    const idx = sess.index
    const step = steps[idx]
    if (!step || step.page !== 'charge-detail') {
      this.setData(hideGuide, afterLock)
      return
    }
    let targetSelector = ''
    if (step.id === 'cg_list_nav') {
      targetSelector =
        this.data.list && this.data.list.length > 0
          ? CHARGE_DETAIL_GUIDE_SELECTORS.cg_list_nav_list
          : CHARGE_DETAIL_GUIDE_SELECTORS.cg_list_nav_empty
    } else {
      targetSelector = CHARGE_DETAIL_GUIDE_SELECTORS[step.id] || ''
    }
    const patch = {}
    if (step.id === 'cg_map' && this.data.mapCollapsed) {
      patch.mapCollapsed = false
    }
    const nextText = idx >= steps.length - 1 ? '完成' : '下一个'
    const listLen = (this.data.list || []).length
    const pointCount = Number(this.data.pointCount) || 0
    const hasTrajectoryData = listLen > 0 || pointCount > 0
    const guideContent = pickChargesGuideDetailContent(step.id, hasTrajectoryData, step)
    this.setData(
      {
        ...patch,
        chargesGuideVisible: true,
        chargesGuideStepId: step.id,
        chargesGuideTitle: step.title,
        chargesGuideContent: guideContent,
        chargesGuideNextText: nextText,
        chargesGuideTargetSelector: targetSelector
      },
      () => {
        this._applyChargesGuidePageScrollLock()
        this.updateChargesGuideBubblePosition()
      }
    )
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
      q.select('.coach-bubble-charge-detail-guide').boundingClientRect()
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
      }, 120)
    }
  },

  onChargesGuideNext() {
    const steps = getChargesGuideSteps()
    if (!chargesGuideSession.isActive() || !steps.length) {
      this.setData({ chargesGuideVisible: false }, () => this._applyChargesGuidePageScrollLock())
      return
    }
    const idx = chargesGuideSession.getSession().index
    const step = steps[idx]
    if (!step || step.page !== 'charge-detail') return
    if (idx >= steps.length - 1) {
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
  },

  onResize() {
    if (this.data.chargesGuideVisible) this.updateChargesGuideBubblePosition(false)
  },

  async onExchangeTrackTap() {
    if (chargesGuideSession.isActive()) {
      wx.showToast({ title: '请先完成或跳过当前指引', icon: 'none' })
      return
    }
    const d = this.data.d || {}
    const options = [
      { id: 'temp_trajectory_7d', lookbackHours: 24 * 7 },
      { id: 'temp_trajectory_14d', lookbackHours: 24 * 14 },
      { id: 'temp_trajectory_30d', lookbackHours: 24 * 30 }
    ]
    const enabled = options
      .map((x) => {
        const item = pickExchangeRow(this.data.exchangeItemMap, x.id)
        return item && item.enabled ? { ...x, item } : null
      })
      .filter(Boolean)
    if (!enabled.length) {
      wx.showToast({ title: d.noExchangeTrack, icon: 'none' })
      return
    }
    const exchangeOptions = enabled.map((x) => ({
      id: x.id,
      lookbackHours: x.lookbackHours,
      name: x.item.name,
      cost: x.item.cost,
      coinIcon: '/image/coin.png'
    }))
    this.setData({ showExchangeModal: true, exchangeOptions })
  },

  onCloseExchangeModal() {
    this.setData({ showExchangeModal: false })
  },

  noop() {},

  async onPickExchangeOption(e) {
    const pickedId = e.currentTarget.dataset.id
    const picked = (this.data.exchangeOptions || []).find((x) => x.id === pickedId)
    if (!picked) return
    this.setData({ showExchangeModal: false })
    const x = getSentence().coinExchange || {}
    const confirm = await new Promise((resolve) => {
      wx.showModal({
        title: x.confirmTitle,
        content: fill(x.confirmContent, { cost: picked.cost, name: picked.name }),
        confirmText: x.confirmOk,
        cancelText: x.confirmCancel,
        success: (res) => resolve(Boolean(res && res.confirm)),
        fail: () => resolve(false)
      })
    })
    if (!confirm) return
    try {
      const res = await callCloud('anxin_coin', { action: 'exchange', itemId: picked.id })
      wx.showToast({ title: res.message || x.exchangeSuccess, icon: 'none' })
      this.setData({ lookbackHours: picked.lookbackHours })
      await this.load()
    } catch (err) {
      wx.showModal({
        title: x.failTitle,
        content: (err && err.message) || x.failContent,
        showCancel: false
      })
    }
  }
})
