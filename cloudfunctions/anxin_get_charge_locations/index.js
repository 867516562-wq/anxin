const cloud = require('wx-server-sdk')
const { init } = require('@cloudbase/wx-cloud-client-sdk')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command
let userModel = null
let membershipModel = null
let rightsModel = null
let locationModel = null
let relationModel = null
const LIST_CACHE_MS = 30 * 1000
const listCache = new Map()

function ensureUserModel(envId) {
  if (userModel && membershipModel && rightsModel && locationModel && relationModel) return userModel
  const resolvedEnvId =
    envId || process.env.TCB_ENV || process.env.CLOUDBASE_ENV || process.env.CLOUD_ENV_ID || 'cloud1-0gkgc8ln48cc5f76'
  if (!resolvedEnvId) {
    throw new Error('anxin_user model init failed: missing envId')
  }
  const models = init(cloud, { envId: resolvedEnvId }).models
  userModel = models.anxin_user
  membershipModel = models.anxin_membership
  rightsModel = models.anxin_rights
  locationModel = models.anxin_location
  relationModel = models.anxin_relation
  if (!membershipModel) {
    throw new Error('anxin_membership model init failed: model not found')
  }
  if (!rightsModel) {
    throw new Error('anxin_rights model init failed: model not found')
  }
  if (!locationModel) {
    throw new Error('anxin_location model init failed: model not found')
  }
  if (!relationModel) {
    throw new Error('anxin_relation model init failed: model not found')
  }
  return userModel
}

const DEFAULT_LOOKBACK_HOURS = 24
const MIN_LOOKBACK_HOURS = 1
const MAX_LOOKBACK_HOURS = 24 * 30
const TIMED_RIGHTS_MEMBER_PLANS = ['month', 'year', 'family', 'short']

function normalizeLookbackHours(input) {
  const n = Number(input)
  if (!Number.isFinite(n)) return DEFAULT_LOOKBACK_HOURS
  const i = Math.floor(n)
  if (i < MIN_LOOKBACK_HOURS) return MIN_LOOKBACK_HOURS
  if (i > MAX_LOOKBACK_HOURS) return MAX_LOOKBACK_HOURS
  return i
}

function normalizeLimit(input, fallback = 200) {
  const n = Number(input)
  if (!Number.isFinite(n)) return fallback
  const i = Math.floor(n)
  if (i < 1) return 1
  if (i > 200) return 200
  return i
}

function getCacheKey(meId, chargeId, lookbackHours, compact, limit) {
  return [meId, chargeId, lookbackHours, compact ? 1 : 0, limit].join(':')
}

function getCachedList(key) {
  const hit = listCache.get(key)
  if (!hit) return null
  if (Date.now() - hit.at > LIST_CACHE_MS) {
    listCache.delete(key)
    return null
  }
  return hit.value
}

function setCachedList(key, value) {
  listCache.set(key, { at: Date.now(), value })
}

function parseTimeMs(v) {
  if (!v) return 0
  if (v instanceof Date) return v.getTime()
  if (typeof v === 'object' && v._seconds != null) return v._seconds * 1000
  const t = new Date(v).getTime()
  return Number.isNaN(t) ? 0 : t
}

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

async function getUserByOpenid(openid) {
  const res = await userModel.list({
    filter: { where: { openid: { $eq: openid } } },
    pageSize: 1
  })
  const rows = (res && res.data && res.data.records) || []
  return rows[0] || null
}

function parseDate(d) {
  if (!d) return null
  if (d instanceof Date) return d
  if (typeof d === 'object' && d._seconds != null) return new Date(d._seconds * 1000)
  const t = new Date(d)
  return Number.isNaN(t.getTime()) ? null : t
}

async function getActiveMembershipByUserId(userId) {
  const res = await membershipModel.list({
    filter: { where: { user_id: { $eq: userId } } },
    pageSize: 200
  })
  const rows = (res && res.data && res.data.records) || []
  const now = Date.now()
  const active = rows.filter((m) => {
    if (!m || !m.plan_type || m.plan_type === 'none') return false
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

exports.main = async (event) => {
  const { OPENID, ENV } = cloud.getWXContext()
  ensureUserModel(ENV)
  const me = await getUserByOpenid(OPENID)
  if (!me) {
    return { ok: false, message: '请先登录' }
  }

  const chargeId = event.chargeId
  if (!chargeId) {
    return { ok: false, message: '缺少被监护人' }
  }

  const relRes = await relationModel.list({
    filter: {
      where: {
        guardian_id: { $eq: me._id },
        charge_id: { $eq: chargeId },
        status: { $eq: 'active' }
      }
    },
    pageSize: 1
  })
  const relRows = (relRes && relRes.data && relRes.data.records) || []
  const isSelfView = chargeId === me._id
  if (!isSelfView && !relRows.length) {
    return { ok: false, message: '无权限查看或关系未生效' }
  }

  const nowMs = Date.now()
  let memberTimedRightsUntilMs = 0
  try {
    const activeMem = await getActiveMembershipByUserId(me._id)
    if (activeMem && TIMED_RIGHTS_MEMBER_PLANS.indexOf(activeMem.plan_type) >= 0) {
      const memEnd = parseDate(activeMem.end_date)
      memberTimedRightsUntilMs = memEnd ? memEnd.getTime() : Number.MAX_SAFE_INTEGER
    }
  } catch (e) {
    console.warn('anxin_get_charge_locations membership', e)
  }
  const rights = await getOrCreateRightsByUserId(me._id)
  const track7Ms = parseTimeMs(rights.track_7d_until)
  const track14Ms = parseTimeMs(rights.track_14d_until)
  const track30Ms = parseTimeMs(rights.track_30d_until)
  let trackAccessUntilMs = 0
  let extendedMaxHours = DEFAULT_LOOKBACK_HOURS
  if (memberTimedRightsUntilMs > nowMs) {
    trackAccessUntilMs = memberTimedRightsUntilMs
    extendedMaxHours = 24 * 30
  } else if (track30Ms > nowMs) {
    trackAccessUntilMs = track30Ms
    extendedMaxHours = 24 * 30
  } else if (track14Ms > nowMs) {
    trackAccessUntilMs = track14Ms
    extendedMaxHours = 24 * 14
  } else if (track7Ms > nowMs) {
    trackAccessUntilMs = track7Ms
    extendedMaxHours = 24 * 7
  }
  const hasExtendedTrackAccess = trackAccessUntilMs > nowMs
  const allowedLookbackHours = hasExtendedTrackAccess
    ? Math.max(DEFAULT_LOOKBACK_HOURS, Math.min(MAX_LOOKBACK_HOURS, extendedMaxHours))
    : DEFAULT_LOOKBACK_HOURS
  const requestedLookback = normalizeLookbackHours(event.lookbackHours)
  const preferExtendedWindow =
    hasExtendedTrackAccess && requestedLookback === DEFAULT_LOOKBACK_HOURS
  const lookbackHours = preferExtendedWindow
    ? allowedLookbackHours
    : Math.min(requestedLookback, allowedLookbackHours)
  const compact = Boolean(event && event.compact)
  const pageSize = normalizeLimit(event && event.limit, 200)
  const cacheKey = getCacheKey(me._id, chargeId, lookbackHours, compact, pageSize)
  const cacheHit = getCachedList(cacheKey)
  if (cacheHit) return cacheHit
  const since = new Date(Date.now() - lookbackHours * 60 * 60 * 1000)
  let list = []
  try {
    const res = await locationModel.list({
      filter: {
        where: {
          user_id: { $eq: chargeId },
          createdAt: { $gte: since.getTime() }
        }
      },
      orderBy: [{ createdAt: 'desc' }],
      pageSize
    })
    const rows = (res && res.data && res.data.records) || []
    list = rows.map((row) => {
      const base = {
        _id: row._id,
        lat: row.lat,
        lng: row.lng,
        address: row.address || '',
        report_type_id: row.report_type_id || '',
        create_time: row.createdAt || row.create_time || row.created_at || 0
      }
      if (!compact) {
        base.accuracy = row.accuracy
      }
      return base
    })
  } catch (e) {
    console.warn('anxin_get_charge_locations query', e)
    return { ok: false, message: '查询失败，请确认已创建数据库索引' }
  }

  const payload = {
    ok: true,
    list,
    since: since.toISOString(),
    lookbackHours,
    allowedLookbackHours,
    hasExtendedTrackAccess,
    trackAccessUntil: hasExtendedTrackAccess ? new Date(trackAccessUntilMs).toISOString() : ''
  }
  setCachedList(cacheKey, payload)
  return payload
}
