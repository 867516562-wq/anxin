const cloud = require('wx-server-sdk')
const { init } = require('@cloudbase/wx-cloud-client-sdk')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
let userModel = null
let locationModel = null
let coinAccountModel = null
let coinTransactionModel = null
const CHECK_CACHE_MS = 60 * 1000
const checkCacheByOpenid = new Map()
const WELCOME_BONUS_TX_ID = 'welcome_bonus'
const WELCOME_BONUS_TX_TYPE = 'gift'
const WELCOME_BONUS_DESC = '新用户欢迎礼'

function ensureUserModel(envId) {
  if (userModel && locationModel && coinAccountModel && coinTransactionModel) return userModel
  const resolvedEnvId =
    envId || process.env.TCB_ENV || process.env.CLOUDBASE_ENV || process.env.CLOUD_ENV_ID || 'cloud1-0gkgc8ln48cc5f76'
  if (!resolvedEnvId) {
    throw new Error('anxin_user model init failed: missing envId')
  }
  const models = init(cloud, { envId: resolvedEnvId }).models
  userModel = models.anxin_user
  locationModel = models.anxin_location
  coinAccountModel = models.anxin_coin_account
  coinTransactionModel = models.anxin_coin_transaction
  if (!locationModel) {
    throw new Error('anxin_location model init failed: model not found')
  }
  if (!coinAccountModel) {
    throw new Error('anxin_coin_account model init failed: model not found')
  }
  if (!coinTransactionModel) {
    throw new Error('anxin_coin_transaction model init failed: model not found')
  }
  return userModel
}

function toMs(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (v instanceof Date) return v.getTime()
  if (v && typeof v === 'object' && typeof v._seconds === 'number') return v._seconds * 1000
  const t = new Date(v).getTime()
  return Number.isNaN(t) ? 0 : t
}

function getCachedCheck(openid) {
  const hit = checkCacheByOpenid.get(openid)
  if (!hit) return null
  if (Date.now() - hit.at > CHECK_CACHE_MS) {
    checkCacheByOpenid.delete(openid)
    return null
  }
  return hit.value
}

function setCachedCheck(openid, value) {
  checkCacheByOpenid.set(openid, { at: Date.now(), value })
}

function clearCachedCheck(openid) {
  if (!openid) return
  checkCacheByOpenid.delete(openid)
}

async function getWelcomeBonusAmount() {
  try {
    const r = await db.collection('anxin_config').where({ type: 'coin' }).limit(1).get()
    const row = r && r.data && r.data[0]
    const n = Number(row && row.WELCOME_BONUS_AMOUNT)
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
  } catch (e) {
    return 0
  }
}

async function getOrCreateCoinAccount(userId) {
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

async function hasGrantedWelcomeBonus(userId) {
  const r = await coinTransactionModel.list({
    filter: {
      where: {
        user_id: { $eq: userId },
        exchange_item_id: { $eq: WELCOME_BONUS_TX_ID }
      }
    },
    pageSize: 1
  })
  const rows = (r && r.data && r.data.records) || []
  return rows.length > 0
}

async function grantWelcomeBonusIfNeeded(userId) {
  const amount = await getWelcomeBonusAmount()
  if (!userId || amount <= 0) return
  if (await hasGrantedWelcomeBonus(userId)) return
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const acc = await getOrCreateCoinAccount(userId)
    if (!acc || !acc._id) return
    if (await hasGrantedWelcomeBonus(userId)) return
    const curBal = Number(acc.balance) || 0
    const ver = Number(acc.version) || 0
    const nextBal = curBal + amount
    const upd = await coinAccountModel.update({
      data: {
        balance: nextBal,
        version: ver + 1,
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
    if (updated !== 1) continue
    try {
      await coinTransactionModel.create({
        data: {
          user_id: userId,
          amount,
          balance_after: nextBal,
          type: WELCOME_BONUS_TX_TYPE,
          description: WELCOME_BONUS_DESC,
          exchange_item_id: WELCOME_BONUS_TX_ID,
          createdAt: Date.now(),
          updatedAt: Date.now()
        }
      })
      return
    } catch (e) {
      if (await hasGrantedWelcomeBonus(userId)) return
    }
  }
}

exports.main = async (event = {}) => {
  const { OPENID, ENV } = cloud.getWXContext()
  if (!OPENID) {
    return { ok: false, message: '未获取到登录态' }
  }

  const action = event.action || 'check'
  if (action === 'check') {
    const hit = getCachedCheck(OPENID)
    if (hit) return hit
  }

  const userModel = ensureUserModel(ENV)
  const foundRes = await userModel.list({
    filter: { where: { openid: { $eq: OPENID } } },
    pageSize: 1
  })
  const found = (foundRes && foundRes.data && foundRes.data.records) || []

  let user
  if (!found.length) {
    if (action !== 'register') {
      const payload = {
        ok: true,
        registered: false,
        needAuth: true
      }
      if (action === 'check') setCachedCheck(OPENID, payload)
      return payload
    }
    const profile = event.profile || {}
    const nickname =
      (typeof profile.nickName === 'string' && profile.nickName.trim()) || '云沐用户'
    const avatarUrl = (typeof profile.avatarUrl === 'string' && profile.avatarUrl) || ''
    const now = Date.now()
    const createRes = await userModel.create({
      data: {
        openid: OPENID,
        nickname,
        avatar_url: avatarUrl,
        createdAt: now,
        updatedAt: now
      }
    })
    const createdId = createRes && createRes.data && createRes.data.id
    const freshRes = await userModel.get({
      filter: { where: { _id: { $eq: createdId } } }
    })
    user = (freshRes && freshRes.data) || null
  } else {
    user = found[0]
    if (action === 'register' || action === 'update_profile') {
      const profile = event.profile || {}
      const data = { updatedAt: Date.now() }
      if (typeof profile.nickName === 'string' && profile.nickName.trim()) {
        data.nickname = profile.nickName.trim()
      }
      if (typeof profile.avatarUrl === 'string' && profile.avatarUrl) {
        data.avatar_url = profile.avatarUrl
      }
      await userModel.update({
        data,
        filter: { where: { _id: { $eq: user._id } } }
      })
      const freshRes = await userModel.get({
        filter: { where: { _id: { $eq: user._id } } }
      })
      user = (freshRes && freshRes.data) || user
    }
  }
  if (user) {
    user.createdAt = toMs(user.createdAt)
    user.updatedAt = toMs(user.updatedAt)
  }

  if (action === 'register' && user && user._id) {
    try {
      await grantWelcomeBonusIfNeeded(user._id)
    } catch (e) {
      console.warn('grantWelcomeBonusIfNeeded', e && e.message)
    }
  }

  let lastReport = null
  try {
    const loc = await locationModel.list({
      filter: { where: { user_id: { $eq: user._id } } },
      orderBy: [{ createdAt: 'desc' }],
      pageSize: 1
    })
    const rows = (loc && loc.data && loc.data.records) || []
    if (rows.length) {
      const row = rows[0]
      lastReport = {
        ...row,
        create_time: row.createdAt || row.create_time || row.created_at || 0
      }
    }
  } catch (e) {
    lastReport = null
  }

  const payload = {
    ok: true,
    registered: true,
    needAuth: false,
    user: {
      _id: user._id,
      openid: user.openid,
      nickname: user.nickname,
      avatar_url: user.avatar_url || ''
    },
    lastReport
  }
  if (action === 'check') setCachedCheck(OPENID, payload)
  else clearCachedCheck(OPENID)
  return payload
}
