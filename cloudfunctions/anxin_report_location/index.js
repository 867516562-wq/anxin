const cloud = require('wx-server-sdk')
const { init } = require('@cloudbase/wx-cloud-client-sdk')
const https = require('https')
const crypto = require('crypto')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
let userModel = null
let locationModel = null
let requireLogModel = null

function ensureUserModel(envId) {
  if (userModel && locationModel && requireLogModel) return userModel
  const resolvedEnvId =
    envId || process.env.TCB_ENV || process.env.CLOUDBASE_ENV || process.env.CLOUD_ENV_ID || 'cloud1-0gkgc8ln48cc5f76'
  if (!resolvedEnvId) {
    throw new Error('anxin_user model init failed: missing envId')
  }
  const models = init(cloud, { envId: resolvedEnvId }).models
  userModel = models.anxin_user
  locationModel = models.anxin_location
  requireLogModel = models.anxin_require_log
  if (!locationModel) {
    throw new Error('anxin_location model init failed: model not found')
  }
  if (!requireLogModel) {
    throw new Error('anxin_require_log model init failed: model not found')
  }
  return userModel
}

async function getUserByOpenid(openid) {
  const res = await userModel.list({
    filter: { where: { openid: { $eq: openid } } },
    pageSize: 1
  })
  const rows = (res && res.data && res.data.records) || []
  return rows[0] || null
}

function httpGetJson(url) {
  return new Promise((resolve, reject) => {
    https
      .get(url, (res) => {
        let raw = ''
        res.on('data', (chunk) => {
          raw += chunk
        })
        res.on('end', () => {
          try {
            resolve(JSON.parse(raw || '{}'))
          } catch (e) {
            reject(e)
          }
        })
      })
      .on('error', reject)
  })
}

function buildSignedGeocoderUrl(lat, lng) {
  const key = process.env.QQ_MAP_KEY
  const sk = process.env.QQ_MAP_SK
  if (!key) {
    return { ok: false, reason: 'QQ_MAP_KEY_NOT_SET' }
  }
  if (!sk) {
    return { ok: false, reason: 'QQ_MAP_SK_NOT_SET' }
  }

  const path = '/ws/geocoder/v1'
  const queryObj = {
    get_poi: '0',
    key,
    location: `${lat},${lng}`
  }
  const sortedKeys = Object.keys(queryObj).sort()
  const rawQuery = sortedKeys
    .map((k) => `${k}=${queryObj[k]}`)
    .join('&')
  const encodedQuery = sortedKeys
    .map((k) => `${k}=${encodeURIComponent(queryObj[k])}`)
    .join('&')
  const raw = `${path}?${rawQuery}${sk}`
  const sig = crypto.createHash('md5').update(raw, 'utf8').digest('hex')
  return {
    ok: true,
    url: `https://apis.map.qq.com${path}?${encodedQuery}&sig=${sig}`
  }
}

async function reverseGeocode(lat, lng) {
  const signed = buildSignedGeocoderUrl(lat, lng)
  if (!signed.ok) {
    return { address: '', reason: signed.reason }
  }
  try {
    const data = await httpGetJson(signed.url)
    if (!data || data.status !== 0 || !data.result) {
      const msg = data && data.message ? data.message : 'unknown'
      return { address: '', reason: `GEOCODER_STATUS_${data && data.status}:${msg}` }
    }
    const comp = data.result.address_component || {}
    const parts = [comp.province, comp.city, comp.district, comp.street, comp.street_number]
      .filter(Boolean)
      .join('')
    if (parts) return { address: parts, reason: '' }
    const formatted = data.result.formatted_addresses || {}
    const fallback = formatted.recommend || data.result.address || ''
    return { address: fallback, reason: fallback ? '' : 'GEOCODER_EMPTY_RESULT' }
  } catch (e) {
    return { address: '', reason: `GEOCODER_ERROR:${e.message || 'unknown'}` }
  }
}

exports.main = async (event) => {
  const { OPENID, ENV } = cloud.getWXContext()
  ensureUserModel(ENV)
  const me = await getUserByOpenid(OPENID)
  if (!me) {
    return { ok: false, message: '请先登录' }
  }

  const lat = Number(event.lat)
  const lng = Number(event.lng)
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { ok: false, message: '位置无效' }
  }

  const accuracy = event.accuracy != null ? Number(event.accuracy) : null
  let address = typeof event.address === 'string' ? event.address : ''
  const report_type_id = event.report_type_id || 'active'
  let trigger_require_id = event.trigger_require_id || ''

  const nowMs = Date.now()
  const expireMs = nowMs + 30 * 24 * 60 * 60 * 1000

  if (!trigger_require_id) {
    const pendRes = await requireLogModel.list({
      filter: {
        where: {
          charge_id: { $eq: me._id },
          status: { $eq: 'pending' }
        }
      },
      pageSize: 200
    })
    const pendRows = (pendRes && pendRes.data && pendRes.data.records) || []
    if (pendRows.length) {
      pendRows.sort((a, b) => {
        const ta = Number(a.createdAt || a.created_at || 0)
        const tb = Number(b.createdAt || b.created_at || 0)
        return tb - ta
      })
      trigger_require_id = pendRows[0]._id
    }
  }

  let geoReason = ''
  if (!address) {
    const geo = await reverseGeocode(lat, lng)
    address = geo.address
    geoReason = geo.reason || ''
    if (geoReason) {
      console.warn('reverse geocode failed', {
        reason: geoReason,
        hasKey: Boolean(process.env.QQ_MAP_KEY),
        lat,
        lng
      })
    }
  }

  const addRes = await locationModel.create({
    data: {
      user_id: me._id,
      lat,
      lng,
      accuracy,
      address,
      report_type_id: trigger_require_id ? 'respond' : report_type_id,
      trigger_require_id: trigger_require_id || null,
      createdAt: nowMs,
      expire_time: expireMs
    }
  })
  const createdLocationId =
    (addRes && addRes.data && (addRes.data.id || addRes.data._id)) || (addRes && (addRes.id || addRes._id)) || ''

  if (trigger_require_id) {
    try {
      await requireLogModel.update({
        data: {
          status: 'responded',
          response_location_id: createdLocationId,
          responded_at: Date.now(),
          updatedAt: Date.now()
        },
        filter: { where: { _id: { $eq: trigger_require_id } } }
      })
    } catch (e) {
      // 忽略关联失败
    }
  }

  return {
    ok: true,
    locationId: createdLocationId,
    message: geoReason ? `上报成功（地址解析失败：${geoReason}）` : '上报成功'
  }
}
