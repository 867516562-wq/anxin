const cloud = require('wx-server-sdk')
const { init } = require('@cloudbase/wx-cloud-client-sdk')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
let userModel = null
let membershipModel = null
let rightsModel = null

function ensureUserModel(envId) {
  if (userModel && membershipModel && rightsModel) return userModel
  const resolvedEnvId =
    envId || process.env.TCB_ENV || process.env.CLOUDBASE_ENV || process.env.CLOUD_ENV_ID || 'cloud1-0gkgc8ln48cc5f76'
  if (!resolvedEnvId) {
    throw new Error('anxin_user model init failed: missing envId')
  }
  const models = init(cloud, { envId: resolvedEnvId }).models
  userModel = models.anxin_user
  membershipModel = models.anxin_membership
  rightsModel = models.anxin_rights
  if (!membershipModel) {
    throw new Error('anxin_membership model init failed: model not found')
  }
  if (!rightsModel) {
    throw new Error('anxin_rights model init failed: model not found')
  }
  return userModel
}

/** 含地图单点导航等高级能力：云沐会员（月/年/短期）与家庭会员 */
const MAP_NAV_MEMBER_PLANS = ['month', 'year', 'family', 'short']
/** 含全部时效权益（7/14/30天轨迹 + 地图导航）的会员来源 */
const TIMED_RIGHTS_MEMBER_PLANS = ['month', 'year', 'family', 'short']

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
  if (typeof d === 'object' && d._seconds != null) {
    return new Date(d._seconds * 1000)
  }
  const t = new Date(d)
  return Number.isNaN(t.getTime()) ? null : t
}

function planLabel(planType) {
  if (planType === 'month') return '云沐会员（月付）'
  if (planType === 'year') return '云沐会员（年付）'
  if (planType === 'family') return '家庭会员'
  if (planType === 'short') return '短期会员体验'
  return '基础版（免费）'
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

exports.main = async (event = {}) => {
  const { OPENID, ENV } = cloud.getWXContext()
  ensureUserModel(ENV)
  const me = await getUserByOpenid(OPENID)
  if (!me) {
    return { ok: false, message: '请先登录' }
  }

  const action = event.action || 'current'
  if (action !== 'current') {
    return { ok: false, message: '未知操作' }
  }

  let rows = []
  try {
    const res = await membershipModel.list({
      filter: { where: { user_id: { $eq: me._id } } },
      pageSize: 200
    })
    rows = (res && res.data && res.data.records) || []
  } catch (e) {
    console.warn('anxin_membership query', e)
    rows = []
  }

  const now = Date.now()
  const active = rows.filter((m) => {
    if (!m || m.plan_type === 'none' || !m.plan_type) return false
    const end = parseDate(m.end_date)
    if (end == null) return true
    return end.getTime() >= now
  })

  let planType = 'none'
  let endDate = null
  let source = null

  if (active.length) {
    active.sort((a, b) => {
      const ea = parseDate(a.end_date)
      const eb = parseDate(b.end_date)
      const ta = ea ? ea.getTime() : Number.MAX_SAFE_INTEGER
      const tb = eb ? eb.getTime() : Number.MAX_SAFE_INTEGER
      return tb - ta
    })
    const best = active[0]
    planType = best.plan_type
    source = best.source || null
    const end = parseDate(best.end_date)
    endDate = end ? end.toISOString() : null
  }

  let pointNavAccessUntil = null
  try {
    const rights = await getOrCreateRightsByUserId(me._id)
    const until = parseDate(rights.point_nav_until)
    if (until && until.getTime() >= now) {
      pointNavAccessUntil = until.toISOString()
    }
  } catch (e) {
    console.warn('anxin_membership rights point_nav', e)
  }

  const memberNav = MAP_NAV_MEMBER_PLANS.indexOf(planType) >= 0
  const timedRightsUnlocked = TIMED_RIGHTS_MEMBER_PLANS.indexOf(planType) >= 0
  const mapNavUnlocked = memberNav || Boolean(pointNavAccessUntil)

  return {
    ok: true,
    planType,
    planLabel: planLabel(planType),
    endDate,
    source,
    timedRightsUnlocked,
    timedRightsUntil: timedRightsUnlocked ? endDate : null,
    mapNavUnlocked,
    pointNavAccessUntil
  }
}
