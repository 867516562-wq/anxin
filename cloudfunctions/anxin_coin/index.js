const cloud = require('wx-server-sdk')
const { init } = require('@cloudbase/wx-cloud-client-sdk')
const { loadRuntimeCoinConfig } = require('./load-runtime-coin-config.js')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command
let userModel = null
let coinAccountModel = null
let coinTransactionModel = null
let membershipModel = null
let rightsModel = null

function ensureUserModel(envId) {
  if (userModel && coinAccountModel && coinTransactionModel && membershipModel && rightsModel) return userModel
  const resolvedEnvId =
    envId || process.env.TCB_ENV || process.env.CLOUDBASE_ENV || process.env.CLOUD_ENV_ID || 'cloud1-0gkgc8ln48cc5f76'
  if (!resolvedEnvId) {
    throw new Error('anxin_user model init failed: missing envId')
  }
  const models = init(cloud, { envId: resolvedEnvId }).models
  userModel = models.anxin_user
  coinAccountModel = models.anxin_coin_account
  coinTransactionModel = models.anxin_coin_transaction
  membershipModel = models.anxin_membership
  rightsModel = models.anxin_rights
  if (!coinAccountModel) {
    throw new Error('anxin_coin_account model init failed: model not found')
  }
  if (!coinTransactionModel) {
    throw new Error('anxin_coin_transaction model init failed: model not found')
  }
  if (!membershipModel) {
    throw new Error('anxin_membership model init failed: model not found')
  }
  if (!rightsModel) {
    throw new Error('anxin_rights model init failed: model not found')
  }
  return userModel
}

function beijingYmd() {
  const s = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date())
  return s
}

function toDayKeyFromYmd(ymd) {
  const s = String(ymd || '').trim()
  if (!s) return 0
  return Number(s.replace(/-/g, '')) || 0
}

function ymdToBeijingStartMs(ymd) {
  const s = String(ymd || '').trim()
  const m = s.match(/^(\d{4})(?:-?)(\d{2})(?:-?)(\d{2})$/)
  if (!m) return 0
  const iso = `${m[1]}-${m[2]}-${m[3]}T00:00:00+08:00`
  const ms = new Date(iso).getTime()
  return Number.isNaN(ms) ? 0 : ms
}

function toDayKeyFromMs(ms) {
  if (!(typeof ms === 'number' && Number.isFinite(ms) && ms > 0)) return 0
  const s = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date(ms))
  return toDayKeyFromYmd(s)
}

function normalizeLastCheckinMs(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  const s = String(v || '').trim()
  if (!s) return 0
  if (/^\d{8}$/.test(s) || /^\d{4}-\d{2}-\d{2}$/.test(s)) return ymdToBeijingStartMs(s)
  const t = new Date(s).getTime()
  if (!Number.isNaN(t)) return t
  return 0
}

async function getUserByOpenid(openid) {
  const res = await userModel.list({
    filter: { where: { openid: { $eq: openid } } },
    pageSize: 1
  })
  const rows = (res && res.data && res.data.records) || []
  return rows[0] || null
}

function parseTimeMs(v) {
  if (v == null || v === '') return 0
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (v instanceof Date) return v.getTime()
  if (typeof v === 'object') {
    if (typeof v._seconds === 'number') return v._seconds * 1000
    if (typeof v.seconds === 'number') return v.seconds * 1000
  }
  const t = new Date(v).getTime()
  return Number.isNaN(t) ? 0 : t
}

const RIGHTS_COL = 'anxin_rights'
const TRACK_RIGHTS = {
  temp_trajectory_7d: 'track_7d_until',
  temp_trajectory_14d: 'track_14d_until',
  temp_trajectory_30d: 'track_30d_until'
}
const TRAJECTORY_TIER_ORDER = [
  'temp_trajectory_7d',
  'temp_trajectory_14d',
  'temp_trajectory_30d'
]
const TIMED_RIGHTS_MEMBER_PLANS = ['month', 'year', 'family', 'short']

async function getOrCreateRightsByUserId(userId) {
  const r = await rightsModel.list({
    filter: { where: { user_id: { $eq: userId } } },
    pageSize: 1
  })
  const rows = (r && r.data && r.data.records) || []
  if (rows.length) return rows[0]
  const now = Date.now()
  await rightsModel.create({
    data: {
      user_id: userId,
      track_7d_until: null,
      track_14d_until: null,
      track_30d_until: null,
      point_nav_until: null,
      charge_slot_extra: 0,
      createdAt: now,
      updatedAt: now
    }
  })
  const again = await rightsModel.list({
    filter: { where: { user_id: { $eq: userId } } },
    pageSize: 1
  })
  const list = (again && again.data && again.data.records) || []
  return list[0] || null
}

function parseDate(d) {
  if (!d) return null
  if (d instanceof Date) return d
  if (typeof d === 'object' && d._seconds != null) return new Date(d._seconds * 1000)
  const t = new Date(d)
  return Number.isNaN(t.getTime()) ? null : t
}

async function getActiveTimedRightsMembershipByUserId(userId) {
  const res = await membershipModel.list({
    filter: { where: { user_id: { $eq: userId } } },
    pageSize: 200
  })
  const rows = (res && res.data && res.data.records) || []
  const now = Date.now()
  const active = rows.filter((m) => {
    if (!m || TIMED_RIGHTS_MEMBER_PLANS.indexOf(m.plan_type) < 0) return false
    const end = parseDate(m.end_date)
    if (end == null) return true
    return end.getTime() >= now
  })
  if (!active.length) return null
  active.sort((a, b) => {
    const ea = parseDate(a.end_date)
    const eb = parseDate(b.end_date)
    const ta = ea ? ea.getTime() : Number.MAX_SAFE_INTEGER
    const tb = eb ? eb.getTime() : Number.MAX_SAFE_INTEGER
    return tb - ta
  })
  return active[0]
}

async function getOrCreateAccount(userId) {
  const r = await coinAccountModel.list({
    filter: { where: { user_id: { $eq: userId } } },
    pageSize: 1
  })
  const rows = (r && r.data && r.data.records) || []
  if (rows.length) return rows[0]
  const now = Date.now()
  await coinAccountModel.create({
    data: {
      user_id: userId,
      balance: 0,
      version: 0,
      last_checkin_date: null,
      createdAt: now,
      updatedAt: now
    }
  })
  const again = await coinAccountModel.list({
    filter: { where: { user_id: { $eq: userId } } },
    pageSize: 1
  })
  const list = (again && again.data && again.data.records) || []
  return list[0] || null
}

async function applyShortMembershipByCoin(userId, durationMs) {
  const rows = await membershipModel.list({
    filter: { where: { user_id: { $eq: userId }, plan_type: { $eq: 'short' } } },
    pageSize: 200
  })
  const list = (rows && rows.data && rows.data.records) || []
  const nowMs = Date.now()
  let latest = null
  let latestMs = 0
  for (const row of list) {
    const end = parseDate(row.end_date)
    const endMs = end ? end.getTime() : 0
    if (endMs >= latestMs) {
      latestMs = endMs
      latest = row
    }
  }
  const baseMs = Math.max(nowMs, latestMs)
  const nextEndMs = baseMs + durationMs
  const now = Date.now()
  if (latest && latest._id) {
    const isActiveMember = latestMs >= nowMs
    const data = {
      source: 'coin_exchange',
      end_date: nextEndMs,
      updatedAt: now
    }
    if (!isActiveMember) {
      data.start_date = nowMs
    }
    await membershipModel.update({
      data,
      filter: { where: { _id: { $eq: latest._id } } }
    })
    return
  }
  await membershipModel.create({
    data: {
      user_id: userId,
      plan_type: 'short',
      source: 'coin_exchange',
      start_date: nowMs,
      end_date: nextEndMs,
      createdAt: now,
      updatedAt: now
    }
  })
}

async function applyBalanceChange(userId, delta, type, description, extra = {}) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const row = await getOrCreateAccount(userId)
    const cur = Number(row.balance) || 0
    const ver = Number(row.version) || 0
    const next = cur + delta
    if (next < 0) {
      return { ok: false, message: '积分不足' }
    }
    const upd = await coinAccountModel.update({
      data: {
        balance: next,
        version: ver + 1,
        updatedAt: Date.now()
      },
      filter: {
        where: {
          _id: { $eq: row._id },
          version: { $eq: ver }
        }
      }
    })
    const updated =
      (upd &&
        upd.data &&
        (Number(upd.data.count) || Number(upd.data.updated) || Number(upd.data.modifiedCount))) ||
      Number(upd && upd.count) ||
      0
    if (updated === 1) {
      await coinTransactionModel.create({
        data: {
          user_id: userId,
          amount: delta,
          balance_after: next,
          type,
          description,
          exchange_item_id: extra.exchange_item_id || '',
          createdAt: Date.now(),
          updatedAt: Date.now()
        }
      })
      return { ok: true, balance: next }
    }
  }
  return { ok: false, message: '操作繁忙，请稍后重试' }
}

exports.main = async (event = {}) => {
  const { OPENID, ENV } = cloud.getWXContext()
  ensureUserModel(ENV)
  const me = await getUserByOpenid(OPENID)
  if (!me) {
    return { ok: false, message: '请先登录' }
  }

  const action = event.action || 'summary'
  const rt = await loadRuntimeCoinConfig(db)
  const COIN_AMOUNTS = {
    CHECKIN_DAILY: rt.CHECKIN_DAILY_AMOUNT,
    AD_REWARD_PER_VIDEO: rt.AD_REWARD_PER_VIDEO_AMOUNT,
    WELCOME_BONUS: rt.WELCOME_BONUS_AMOUNT
  }
  const EXCHANGE_ITEMS = rt.EXCHANGE_ITEMS_MAP
  const TRAJECTORY_EXCHANGE_RULES = rt.TRAJECTORY_EXCHANGE_RULES
  const MEMBER_EXCHANGE_RULES = rt.MEMBER_EXCHANGE_RULES

  if (action === 'summary') {
    const acc = await getOrCreateAccount(me._id)
    const today = toDayKeyFromYmd(beijingYmd())
    const lastMs = normalizeLastCheckinMs(acc.last_checkin_date)
    const last = toDayKeyFromMs(lastMs)
    const lastCheckinDate = last ? String(last) : ''
    let trackAccessUntil = null
    let trackAccessMaxHours = 24
    let pointNavAccessUntil = null
    let track7Until = null
    let track14Until = null
    let track30Until = null
    let chargeSlotExtra = 0
    let memberTimedRightsUnlocked = false
    let memberTimedRightsUntil = null
    try {
      const nowMs = Date.now()
      const activeMem = await getActiveTimedRightsMembershipByUserId(me._id)
      if (activeMem) {
        memberTimedRightsUnlocked = true
        const memEnd = parseDate(activeMem.end_date)
        memberTimedRightsUntil = memEnd ? memEnd.toISOString() : null
      }
      const rights = await getOrCreateRightsByUserId(me._id)
      const track7 = parseTimeMs(rights.track_7d_until)
      const track14 = parseTimeMs(rights.track_14d_until)
      const track30 = parseTimeMs(rights.track_30d_until)
      if (track7 > nowMs) track7Until = new Date(track7).toISOString()
      if (track14 > nowMs) track14Until = new Date(track14).toISOString()
      if (track30 > nowMs) track30Until = new Date(track30).toISOString()
      if (memberTimedRightsUnlocked) {
        track7Until = memberTimedRightsUntil
        track14Until = memberTimedRightsUntil
        track30Until = memberTimedRightsUntil
        pointNavAccessUntil = memberTimedRightsUntil
        trackAccessUntil = memberTimedRightsUntil
        trackAccessMaxHours = 24 * 30
      } else if (track30 > nowMs) {
        trackAccessUntil = new Date(track30).toISOString()
        trackAccessMaxHours = 24 * 30
      } else if (track14 > nowMs) {
        trackAccessUntil = new Date(track14).toISOString()
        trackAccessMaxHours = 24 * 14
      } else if (track7 > nowMs) {
        trackAccessUntil = new Date(track7).toISOString()
        trackAccessMaxHours = 24 * 7
      } else {
        trackAccessUntil = null
        trackAccessMaxHours = 24
      }
      const pnMs = parseTimeMs(rights.point_nav_until)
      if (pnMs > nowMs) {
        pointNavAccessUntil = new Date(pnMs).toISOString()
      }
      chargeSlotExtra = Number(rights.charge_slot_extra) || 0
    } catch (e) {
      console.warn('anxin_coin summary user/rights fields', e)
    }
    return {
      ok: true,
      balance: Number(acc.balance) || 0,
      lastCheckinDate,
      canCheckinToday: last !== today,
      rules: {
        checkinDaily: COIN_AMOUNTS.CHECKIN_DAILY,
        adRewardPerVideo: COIN_AMOUNTS.AD_REWARD_PER_VIDEO,
        welcomeBonus: COIN_AMOUNTS.WELCOME_BONUS
      },
      exchangeItems: EXCHANGE_ITEMS,
      exchangeItemsList: rt.exchangeItemsList,
      transactionHistoryMonths: rt.TRANSACTION_HISTORY_MONTHS,
      transactionPageSize: rt.TRANSACTION_PAGE_SIZE,
      trackExchangeValidHours: rt.TRACK_EXCHANGE_VALID_HOURS,
      memberTimedRightsUnlocked,
      memberTimedRightsUntil,
      track7Until,
      track14Until,
      track30Until,
      trackAccessUntil,
      trackAccessMaxHours,
      pointNavAccessUntil,
      chargeSlotExtra
    }
  }

  if (action === 'checkin') {
    const nowMs = Date.now()
    const today = toDayKeyFromYmd(beijingYmd())
    let amount = COIN_AMOUNTS.CHECKIN_DAILY
    try {
      const activeMem = await getActiveTimedRightsMembershipByUserId(me._id)
      if (activeMem) amount = amount * 2
    } catch (e) {}
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const acc = await getOrCreateAccount(me._id)
      if (toDayKeyFromMs(normalizeLastCheckinMs(acc.last_checkin_date)) === today) {
        return { ok: false, message: '今日已签到' }
      }
      const ver = Number(acc.version) || 0
      const curBal = Number(acc.balance) || 0
      const upd = await coinAccountModel.update({
        data: {
          balance: curBal + amount,
          version: ver + 1,
          last_checkin_date: nowMs,
          updatedAt: Date.now()
        },
        filter: {
          where: {
            _id: { $eq: acc._id },
            version: { $eq: ver }
          }
        }
      })
      const updated =
        (upd &&
          upd.data &&
          (Number(upd.data.count) || Number(upd.data.updated) || Number(upd.data.modifiedCount))) ||
        Number(upd && upd.count) ||
        0
      if (updated === 1) {
        const nextBal = curBal + amount
        await coinTransactionModel.create({
          data: {
            user_id: me._id,
            amount,
            balance_after: nextBal,
            type: 'checkin',
            description: '每日签到奖励',
            exchange_item_id: '',
            createdAt: Date.now(),
            updatedAt: Date.now()
          }
        })
        return {
          ok: true,
          message: `签到成功，获得${amount}积分`,
          balance: nextBal,
          lastCheckinDate: String(today)
        }
      }
    }
    return { ok: false, message: '今日已签到或操作繁忙，请稍后重试' }
  }

  if (action === 'transactions') {
    const defaultPage = Math.max(1, Number(rt.TRANSACTION_PAGE_SIZE) || 10)
    const limit = Math.min(50, Math.max(1, Number(event.limit) || defaultPage))
    const offset = Math.max(0, Number(event.offset) || 0)
    const sinceAt = event.sinceAt ? new Date(event.sinceAt) : null
    const hasSinceAt = sinceAt && !Number.isNaN(sinceAt.getTime())
    let list = []
    try {
      const pageSize = Math.min(200, offset + limit)
      const where = hasSinceAt
        ? { user_id: { $eq: me._id }, createdAt: { $gte: sinceAt.getTime() } }
        : { user_id: { $eq: me._id } }
      const res = await coinTransactionModel.list({
        filter: { where },
        orderBy: [{ createdAt: 'desc' }],
        pageSize
      })
      const rows = (res && res.data && res.data.records) || []
      list = rows.slice(offset, offset + limit).map((row) => ({
        _id: row._id,
        amount: row.amount,
        balance_after: row.balance_after,
        type: row.type,
        description: row.description || '',
        exchange_item_id: row.exchange_item_id || '',
        created_at: row.createdAt || 0
      }))
    } catch (e) {
      console.warn('anxin_coin transactions', e)
      return { ok: false, message: '查询流水失败，请确认已创建索引 (user_id + createdAt)' }
    }
    return { ok: true, list, hasMore: list.length === limit }
  }

  if (action === 'exchange') {
    const itemId = event.itemId
    if (!itemId || !EXCHANGE_ITEMS[itemId]) {
      return { ok: false, message: '无效的兑换项' }
    }
    const item = EXCHANGE_ITEMS[itemId]
    if (!item.enabled) {
      return { ok: false, message: '该兑换暂未开放（待支付与权益系统联调）' }
    }
    const activeMem = await getActiveTimedRightsMembershipByUserId(me._id)
    const timedRightsItem =
      Boolean(TRAJECTORY_EXCHANGE_RULES[itemId]) || itemId === 'point_nav_1h'
    if (activeMem && timedRightsItem) {
      return { ok: false, message: '会员有效期内已包含该权益，无需重复兑换' }
    }
    const cost = -Math.abs(item.cost)
    const r = await applyBalanceChange(me._id, cost, 'exchange', `兑换：${item.name}`, {
      exchange_item_id: itemId
    })
    if (!r.ok) return r
    const trackRule = TRAJECTORY_EXCHANGE_RULES[itemId]
    if (trackRule) {
      const nowMs = Date.now()
      const rights = await getOrCreateRightsByUserId(me._id)
      const rightsKey = TRACK_RIGHTS[itemId]
      const prevUntilMs = parseTimeMs(rights[rightsKey])
      const baseMs = Math.max(nowMs, prevUntilMs)
      const nextUntilMs = baseMs + trackRule.validHours * 60 * 60 * 1000
      const updates = {
        [rightsKey]: nextUntilMs,
        updatedAt: Date.now()
      }
      /**
       * 轨迹档位续期规则：
       * - 当前兑换档位始终按「max(now, 该档到期) + 1h」续期；
       * - 再从紧邻低档往下检查，只有“连续未过期”的低档才各自 +1h；
       * - 一旦中间某低档已过期，则停止继续向下联动。
       */
      const curTierIdx = TRAJECTORY_TIER_ORDER.indexOf(itemId)
      for (let i = curTierIdx - 1; i >= 0; i -= 1) {
        const lowerItemId = TRAJECTORY_TIER_ORDER[i]
        const lowerKey = TRACK_RIGHTS[lowerItemId]
        const lowerUntilMs = parseTimeMs(rights[lowerKey])
        if (lowerUntilMs <= nowMs) break
        updates[lowerKey] = lowerUntilMs + trackRule.validHours * 60 * 60 * 1000
      }
      await rightsModel.update({
        data: updates,
        filter: { where: { _id: { $eq: rights._id } } }
      })
    }
    if (itemId === 'add_charge_slot_once') {
      const rights = await getOrCreateRightsByUserId(me._id)
      await rightsModel.update({
        data: {
          charge_slot_extra: (Number(rights.charge_slot_extra) || 0) + 1,
          updatedAt: Date.now()
        },
        filter: { where: { _id: { $eq: rights._id } } }
      })
    }
    if (itemId === 'point_nav_1h') {
      const rights = await getOrCreateRightsByUserId(me._id)
      const nowMs = Date.now()
      const prevUntilMs = parseTimeMs(rights.point_nav_until)
      const baseMs = Math.max(nowMs, prevUntilMs)
      const nextUntilMs = baseMs + 60 * 60 * 1000
      await rightsModel.update({
        data: {
          point_nav_until: nextUntilMs,
          updatedAt: Date.now()
        },
        filter: { where: { _id: { $eq: rights._id } } }
      })
    }
    const memberDurationMs = MEMBER_EXCHANGE_RULES[itemId]
    if (memberDurationMs) {
      await applyShortMembershipByCoin(me._id, memberDurationMs)
    }
    return { ok: true, message: '兑换成功', balance: r.balance }
  }

  return { ok: false, message: '未知操作' }
}
