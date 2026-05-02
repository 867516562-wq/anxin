const cloud = require('wx-server-sdk')
const { init } = require('@cloudbase/wx-cloud-client-sdk')
const { loadRuntimeCoinConfig } = require('./load-runtime-coin-config.js')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command
let userModel = null
let rightsModel = null
let locationModel = null
let relationModel = null
const LIST_MINE_CACHE_MS = 30 * 1000
const mineListCacheByUserId = new Map()

function ensureUserModel(envId) {
  if (userModel && rightsModel && locationModel && relationModel) return userModel
  const resolvedEnvId =
    envId || process.env.TCB_ENV || process.env.CLOUDBASE_ENV || process.env.CLOUD_ENV_ID || 'cloud1-0gkgc8ln48cc5f76'
  if (!resolvedEnvId) {
    throw new Error('anxin_user model init failed: missing envId')
  }
  const models = init(cloud, { envId: resolvedEnvId }).models
  userModel = models.anxin_user
  rightsModel = models.anxin_rights
  locationModel = models.anxin_location
  relationModel = models.anxin_relation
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

function getCachedMineList(userId) {
  const hit = mineListCacheByUserId.get(userId)
  if (!hit) return null
  if (Date.now() - hit.at > LIST_MINE_CACHE_MS) {
    mineListCacheByUserId.delete(userId)
    return null
  }
  return hit.value
}

function setCachedMineList(userId, value) {
  mineListCacheByUserId.set(userId, { at: Date.now(), value })
}

function clearMineListCache() {
  mineListCacheByUserId.clear()
}
const CHARGE_LIMIT_BASE = 3
const CHARGE_LIMIT_EXCHANGE_ITEM_ID = 'add_charge_slot_once'
const RIGHTS_COL = 'anxin_rights'

async function getAddChargeSlotExchangeMeta() {
  const rt = await loadRuntimeCoinConfig(db)
  const row = (rt.EXCHANGE_ITEMS || []).find((x) => x && x.id === CHARGE_LIMIT_EXCHANGE_ITEM_ID)
  const c = row && Number(row.cost)
  return {
    id: CHARGE_LIMIT_EXCHANGE_ITEM_ID,
    cost: Number.isFinite(c) && c > 0 ? c : 20
  }
}

async function getUserByOpenid(openid) {
  const res = await userModel.list({
    filter: { where: { openid: { $eq: openid } } },
    pageSize: 1
  })
  const rows = (res && res.data && res.data.records) || []
  return rows[0] || null
}

async function getUserById(id) {
  try {
    const res = await userModel.get({
      filter: { where: { _id: { $eq: id } } }
    })
    return (res && res.data) || null
  } catch (e) {
    return null
  }
}

async function getUsersByIds(ids) {
  const idList = [...new Set((ids || []).filter(Boolean))]
  if (!idList.length) return {}
  const out = {}
  const chunkSize = 100
  for (let i = 0; i < idList.length; i += chunkSize) {
    const chunk = idList.slice(i, i + chunkSize)
    const res = await userModel.list({
      filter: { where: { _id: { $in: chunk } } },
      pageSize: chunk.length
    })
    const rows = (res && res.data && res.data.records) || []
    for (let j = 0; j < rows.length; j += 1) {
      const row = rows[j]
      if (row && row._id) out[row._id] = row
    }
  }
  return out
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

async function getChargeSlotExtraByUserId(userId) {
  const rights = await getOrCreateRightsByUserId(userId)
  return Number((rights && rights.charge_slot_extra) || 0)
}

function pickPublic(u) {
  if (!u) return null
  return {
    _id: u._id,
    nickname: u.nickname || '用户',
    avatar_url: u.avatar_url || ''
  }
}

/** 拒绝后再次打开：仅当 inviteNonce 与拒绝时所记一致时视为「同一张分享卡」 */
function sameRejectedShareReplay(row, inviteNonce) {
  const incoming = inviteNonce != null ? String(inviteNonce).trim() : ''
  const rawSeen = row.reject_seen_nonce
  const seen =
    rawSeen != null && String(rawSeen).trim() !== '' ? String(rawSeen).trim() : null
  if (!incoming) return true
  if (seen == null) return false
  return incoming === seen
}

async function getGuardianCapacity(guardianId) {
  const extra = await getChargeSlotExtraByUserId(guardianId)
  const totalLimit = CHARGE_LIMIT_BASE + Math.max(0, extra)
  const activeRes = await relationModel.list({
    filter: {
      where: {
        guardian_id: { $eq: guardianId },
        status: { $eq: 'active' }
      }
    },
    pageSize: 500
  })
  const activeRows = (activeRes && activeRes.data && activeRes.data.records) || []
  return {
    activeCount: activeRows.length,
    totalLimit
  }
}

async function ensureGuardianCanAddCharge(guardianId, meId) {
  const cap = await getGuardianCapacity(guardianId)
  if (cap.activeCount < cap.totalLimit) return { ok: true }
  const meta = await getAddChargeSlotExchangeMeta()
  return {
    ok: false,
    code: 'CHARGE_LIMIT_EXCEEDED',
    message: `当前最多可添加${cap.totalLimit}个被监护人。可使用积分兑换新增名额后再试。`,
    payload: {
      guardian_id: guardianId,
      active_count: cap.activeCount,
      total_limit: cap.totalLimit,
      can_exchange_by_me: guardianId === meId,
      exchange_item_id: meta.id,
      exchange_cost: meta.cost
    }
  }
}

async function getMineLists(me) {
  const activeRes = await relationModel.list({
    filter: {
      where: {
        status: { $eq: 'active' },
        $or: [{ guardian_id: { $eq: me._id } }, { charge_id: { $eq: me._id } }]
      }
    },
    pageSize: 500
  })
  const activeRows = (activeRes && activeRes.data && activeRes.data.records) || []

  const userIds = new Set()
  for (const r of activeRows) {
    if (r.charge_id === me._id && r.guardian_id) userIds.add(r.guardian_id)
    if (r.guardian_id === me._id && r.charge_id) userIds.add(r.charge_id)
  }
  const idList = [...userIds]
  const userMap = await getUsersByIds(idList)

  const guardians = []
  const charges = []
  const seenG = new Set()
  const seenC = new Set()

  for (const r of activeRows) {
    if (r.charge_id === me._id && r.guardian_id) {
      if (!seenG.has(r.guardian_id)) {
        seenG.add(r.guardian_id)
        const u = userMap[r.guardian_id]
        guardians.push({
          relationId: r._id,
          user: pickPublic(u),
          remark: (r.charge_remark || '').trim()
        })
      }
    }
    if (r.guardian_id === me._id && r.charge_id) {
      if (!seenC.has(r.charge_id)) {
        seenC.add(r.charge_id)
        const u = userMap[r.charge_id]
        charges.push({
          relationId: r._id,
          user: pickPublic(u),
          remark: (r.guardian_remark || '').trim()
        })
      }
    }
  }

  return { guardians, charges }
}

async function normalizeLegacyRelationPairFields() {
  let totalScanned = 0
  let totalUpdated = 0
  let filledSnakeCount = 0
  let removedCamelCount = 0
  const page = await relationModel.list({ pageSize: 500 })
  const rows = (page && page.data && page.data.records) || []
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i] || {}
    const gid = row.guardian_id || row.guardianId || ''
    const cid = row.charge_id || row.chargeId || ''
    const hasSnake = Boolean(row.guardian_id && row.charge_id)
    const hasCamel = row.guardianId != null || row.chargeId != null
    totalScanned += 1
    if (!gid || !cid) continue
    if (hasSnake && !hasCamel) continue
    const data = {
      guardian_id: gid,
      charge_id: cid,
      updatedAt: Date.now()
    }
    if (row.guardianId != null) data.guardianId = null
    if (row.chargeId != null) data.chargeId = null
    await relationModel.update({
      data,
      filter: { where: { _id: { $eq: row._id } } }
    })
    totalUpdated += 1
    if (!hasSnake) filledSnakeCount += 1
    if (hasCamel) removedCamelCount += 1
  }
  return { totalScanned, totalUpdated, filledSnakeCount, removedCamelCount }
}

exports.main = async (event) => {
  const { OPENID, ENV } = cloud.getWXContext()
  ensureUserModel(ENV)
  const me = await getUserByOpenid(OPENID)
  if (!me) {
    return { ok: false, message: '请先登录' }
  }

  const action = event.action || 'list_mine'

  if (action === 'normalize_relation_pair_fields') {
    const r = await normalizeLegacyRelationPairFields()
    return {
      ok: true,
      message: '关系字段已统一为 guardian_id/charge_id',
      ...r
    }
  }

  if (action === 'apply') {
    const { targetUserId, direction } = event
    if (!targetUserId || !direction) {
      return { ok: false, message: '参数不完整' }
    }
    if (targetUserId === me._id) {
      return { ok: false, message: '不能绑定自己' }
    }
    const target = await getUserById(targetUserId)
    if (!target) {
      return { ok: false, message: '对方用户不存在' }
    }

    let guardian_id
    let charge_id
    if (direction === 'i_am_guardian') {
      guardian_id = me._id
      charge_id = targetUserId
    } else if (direction === 'they_guard_me') {
      guardian_id = targetUserId
      charge_id = me._id
    } else {
      return { ok: false, message: '无效的绑定方向' }
    }

    const existingRes = await relationModel.list({
      filter: { where: { guardian_id: { $eq: guardian_id }, charge_id: { $eq: charge_id } } },
      pageSize: 1
    })
    const existingRows = (existingRes && existingRes.data && existingRes.data.records) || []
    if (existingRows.length) {
      const row = existingRows[0]
      if (row.status === 'pending' || row.status === 'active') {
        return { ok: false, message: '已有待确认或已生效的相同关系' }
      }
      // 解绑后为 deleted、或曾拒绝为 rejected：库内若对 (guardian_id, charge_id) 建了唯一索引，
      // 不能再次 add，需复用该条记录改为重新申请。
      const now = Date.now()
      await relationModel.update({
        data: {
          status: 'pending',
          initiator_id: me._id,
          comment: '',
          confirmed_at: null,
          createdAt: now,
          updatedAt: now
        },
        filter: { where: { _id: { $eq: row._id } } }
      })
      clearMineListCache()
      return { ok: true, message: '已发送绑定申请，请对方在「关系确认」中同意' }
    }

    const cap = await ensureGuardianCanAddCharge(guardian_id, me._id)
    if (!cap.ok) {
      return {
        ok: false,
        code: cap.code,
        message: cap.message,
        ...cap.payload
      }
    }

    const now = Date.now()
    try {
      await relationModel.create({
        data: {
          guardian_id,
          charge_id,
          initiator_id: me._id,
          comment: '',
          status: 'pending',
          createdAt: now,
          confirmed_at: null,
          updatedAt: now
        }
      })
    } catch (e) {
      const msg = (e && e.message) || ''
      const dup =
        (e && e.errCode === -502005) ||
        /duplicate|E11000|unique/i.test(msg)
      if (!dup) throw e
      const retryRes = await relationModel.list({
        filter: { where: { guardian_id: { $eq: guardian_id }, charge_id: { $eq: charge_id } } },
        pageSize: 1
      })
      const retryRows = (retryRes && retryRes.data && retryRes.data.records) || []
      if (!retryRows.length) throw e
      const row = retryRows[0]
      if (row.status === 'pending' || row.status === 'active') {
        return { ok: false, message: '已有待确认或已生效的相同关系' }
      }
      const now2 = Date.now()
      await relationModel.update({
        data: {
          status: 'pending',
          initiator_id: me._id,
          comment: '',
          confirmed_at: null,
          createdAt: now2,
          updatedAt: now2
        },
        filter: { where: { _id: { $eq: row._id } } }
      })
    }
    clearMineListCache()
    return { ok: true, message: '已发送绑定申请，请对方在「关系确认」中同意' }
  }

  if (action === 'apply_by_share') {
    const inviterId = event.inviterId || ''
    const inviteType = event.inviteType || ''
    const inviteNonce = event.inviteNonce != null ? String(event.inviteNonce).trim() : ''
    if (!inviterId || !inviteType) {
      return { ok: false, message: '参数不完整' }
    }
    if (inviterId === me._id) {
      return { ok: false, message: '不能邀请自己' }
    }
    const inviter = await getUserById(inviterId)
    if (!inviter) {
      return { ok: false, message: '邀请人不存在' }
    }

    let guardian_id = ''
    let charge_id = ''
    if (inviteType === 'be_my_guardian') {
      // 分享者希望“我”成为其监护人
      guardian_id = me._id
      charge_id = inviterId
    } else if (inviteType === 'be_my_charge') {
      // 分享者希望“我”成为其被监护人
      guardian_id = inviterId
      charge_id = me._id
    } else {
      return { ok: false, message: '无效的邀请类型' }
    }

    const existingRes = await relationModel.list({
      filter: { where: { guardian_id: { $eq: guardian_id }, charge_id: { $eq: charge_id } } },
      pageSize: 1
    })
    const existingRows = (existingRes && existingRes.data && existingRes.data.records) || []
    if (existingRows.length) {
      const row = existingRows[0]
      if (row.status === 'rejected') {
        if (sameRejectedShareReplay(row, inviteNonce)) {
          return { ok: true, message: '该邀请已拒绝', code: 'INVITE_REJECTED' }
        }
        const nowRe = Date.now()
        await relationModel.update({
          data: {
            status: 'pending',
            initiator_id: inviterId,
            comment: '',
            confirmed_at: null,
            createdAt: nowRe,
            updatedAt: nowRe,
            last_share_nonce: inviteNonce || '',
            reject_seen_nonce: null
          },
          filter: { where: { _id: { $eq: row._id } } }
        })
        clearMineListCache()
        return { ok: true, message: '已创建待确认申请' }
      }
      if (row.status === 'pending' || row.status === 'active') {
        return { ok: true, message: '已有待确认或已生效的相同关系' }
      }
      const now = Date.now()
      await relationModel.update({
        data: {
          status: 'pending',
          initiator_id: inviterId,
          comment: '',
          confirmed_at: null,
          createdAt: now,
          updatedAt: now,
          last_share_nonce: inviteNonce || ''
        },
        filter: { where: { _id: { $eq: row._id } } }
      })
      clearMineListCache()
      return { ok: true, message: '已创建待确认申请' }
    }

    const cap = await ensureGuardianCanAddCharge(guardian_id, me._id)
    if (!cap.ok) {
      return {
        ok: false,
        code: cap.code,
        message: cap.message,
        ...cap.payload
      }
    }

    const now = Date.now()
    try {
      await relationModel.create({
        data: {
          guardian_id,
          charge_id,
          initiator_id: inviterId,
          comment: '',
          status: 'pending',
          createdAt: now,
          confirmed_at: null,
          updatedAt: now,
          last_share_nonce: inviteNonce || ''
        }
      })
    } catch (e) {
      const msg = (e && e.message) || ''
      const dup =
        (e && e.errCode === -502005) ||
        /duplicate|E11000|unique/i.test(msg)
      if (!dup) throw e
      const retryRes = await relationModel.list({
        filter: { where: { guardian_id: { $eq: guardian_id }, charge_id: { $eq: charge_id } } },
        pageSize: 1
      })
      const retryRows = (retryRes && retryRes.data && retryRes.data.records) || []
      if (!retryRows.length) throw e
      const row = retryRows[0]
      if (row.status === 'rejected') {
        if (sameRejectedShareReplay(row, inviteNonce)) {
          return { ok: true, message: '该邀请已拒绝', code: 'INVITE_REJECTED' }
        }
        const nowRe2 = Date.now()
        await relationModel.update({
          data: {
            status: 'pending',
            initiator_id: inviterId,
            comment: '',
            confirmed_at: null,
            createdAt: nowRe2,
            updatedAt: nowRe2,
            last_share_nonce: inviteNonce || '',
            reject_seen_nonce: null
          },
          filter: { where: { _id: { $eq: row._id } } }
        })
        clearMineListCache()
        return { ok: true, message: '已创建待确认申请' }
      }
      if (row.status === 'pending' || row.status === 'active') {
        return { ok: true, message: '已有待确认或已生效的相同关系' }
      }
      const now2 = Date.now()
      await relationModel.update({
        data: {
          status: 'pending',
          initiator_id: inviterId,
          comment: '',
          confirmed_at: null,
          createdAt: now2,
          updatedAt: now2,
          last_share_nonce: inviteNonce || ''
        },
        filter: { where: { _id: { $eq: row._id } } }
      })
    }
    clearMineListCache()
    return { ok: true, message: '已创建待确认申请' }
  }

  if (action === 'respond') {
    const { relationId, accept } = event
    if (!relationId) {
      return { ok: false, message: '缺少 relationId' }
    }
    const doc = await relationModel.get({
      filter: { where: { _id: { $eq: relationId } } }
    })
    const row = (doc && doc.data) || null
    if (!row) {
      return { ok: false, message: '记录不存在' }
    }
    if (row.status !== 'pending') {
      return { ok: false, message: '该申请已处理' }
    }
    if (row.guardian_id !== me._id && row.charge_id !== me._id) {
      return { ok: false, message: '无权处理' }
    }
    if (row.initiator_id && row.initiator_id === me._id) {
      return { ok: false, message: '请等待对方确认，或撤销申请' }
    }

    const now = Date.now()
    if (accept) {
      const cap = await ensureGuardianCanAddCharge(row.guardian_id, me._id)
      if (!cap.ok) {
        return {
          ok: false,
          code: cap.code,
          message: cap.message,
          ...(cap.payload || {})
        }
      }
      await relationModel.update({
        data: {
          status: 'active',
          confirmed_at: now,
          updatedAt: now
        },
        filter: { where: { _id: { $eq: relationId } } }
      })
      clearMineListCache()
      return { ok: true, message: '已同意绑定' }
    }
    const rejectUpd = {
      status: 'rejected',
      updatedAt: now
    }
    const lastNonce = row.last_share_nonce
    if (lastNonce != null && String(lastNonce).trim() !== '') {
      rejectUpd.reject_seen_nonce = String(lastNonce).trim()
    }
    await relationModel.update({
      data: rejectUpd,
      filter: { where: { _id: { $eq: relationId } } }
    })
    clearMineListCache()
    return { ok: true, message: '已拒绝' }
  }

  if (action === 'cancel_apply') {
    const { relationId } = event
    if (!relationId) {
      return { ok: false, message: '缺少 relationId' }
    }
    const doc = await relationModel.get({
      filter: { where: { _id: { $eq: relationId } } }
    })
    const row = (doc && doc.data) || null
    if (!row || row.status !== 'pending') {
      return { ok: false, message: '无效的申请' }
    }
    if (!row.initiator_id || row.initiator_id !== me._id) {
      return { ok: false, message: '仅发起方可取消' }
    }
    await relationModel.update({
      data: {
        status: 'deleted',
        updatedAt: Date.now()
      },
      filter: { where: { _id: { $eq: relationId } } }
    })
    clearMineListCache()
    return { ok: true, message: '已取消申请' }
  }

  if (action === 'unbind') {
    const { relationId } = event
    if (!relationId) {
      return { ok: false, message: '缺少 relationId' }
    }
    const doc = await relationModel.get({
      filter: { where: { _id: { $eq: relationId } } }
    })
    const row = (doc && doc.data) || null
    if (!row || row.status !== 'active') {
      return { ok: false, message: '无效的关系' }
    }
    if (row.guardian_id !== me._id && row.charge_id !== me._id) {
      return { ok: false, message: '无权解绑' }
    }
    await relationModel.update({
      data: {
        status: 'deleted',
        updatedAt: Date.now()
      },
      filter: { where: { _id: { $eq: relationId } } }
    })
    clearMineListCache()
    return { ok: true, message: '已解除绑定' }
  }

  if (action === 'update_remark') {
    const relationId = event.relationId || ''
    const remarkRaw = event.remark == null ? '' : String(event.remark)
    const remark = remarkRaw.trim().slice(0, 30)
    if (!relationId) return { ok: false, message: '缺少 relationId' }
    const doc = await relationModel.get({
      filter: { where: { _id: { $eq: relationId } } }
    })
    const row = (doc && doc.data) || null
    if (!row || row.status !== 'active') {
      return { ok: false, message: '无效的关系' }
    }
    let field = ''
    if (row.guardian_id === me._id) field = 'guardian_remark'
    if (row.charge_id === me._id) field = 'charge_remark'
    if (!field) return { ok: false, message: '无权修改备注' }
    await relationModel.update({
      data: {
        [field]: remark,
        updatedAt: Date.now()
      },
      filter: { where: { _id: { $eq: relationId } } }
    })
    clearMineListCache()
    return { ok: true, message: '备注已更新', remark }
  }

  if (action === 'list_pending') {
    const incomingRes = await relationModel.list({
      filter: {
        where: {
          status: { $eq: 'pending' },
          $or: [{ guardian_id: { $eq: me._id } }, { charge_id: { $eq: me._id } }]
        }
      },
      pageSize: 500
    })
    const incomingRows = (incomingRes && incomingRes.data && incomingRes.data.records) || []

    const otherIds = []
    for (const r of incomingRows) {
      const isGuardianSide = r.guardian_id === me._id
      otherIds.push(isGuardianSide ? r.charge_id : r.guardian_id)
    }
    const uniqueOtherIds = [...new Set(otherIds.filter(Boolean))]
    const otherUsers = await Promise.all(uniqueOtherIds.map((id) => getUserById(id)))
    const otherMap = {}
    uniqueOtherIds.forEach((id, i) => {
      if (otherUsers[i]) otherMap[id] = otherUsers[i]
    })

    const out = []
    for (let idx = 0; idx < incomingRows.length; idx += 1) {
      const r = incomingRows[idx]
      const isGuardianSide = r.guardian_id === me._id
      const otherId = isGuardianSide ? r.charge_id : r.guardian_id
      const other = otherMap[otherId] || null
      const iStarted = r.initiator_id && r.initiator_id === me._id
      let directionLabel = '待确认的绑定申请'
      if (iStarted) {
        directionLabel = isGuardianSide
          ? '您已申请监护对方，等待对方确认'
          : '您已申请让对方成为监护人，等待对方确认'
      } else {
        directionLabel = isGuardianSide
          ? '对方希望您作为其监护人，待您确认'
          : '对方申请监护您，待您确认'
      }
      out.push({
        relationId: r._id,
        directionLabel,
        canRespond: !iStarted,
        other: pickPublic(other),
        raw: r
      })
    }
    return { ok: true, pending: out }
  }

  if (action === 'list_mine' || action === 'list_mine_rich') {
    if (action === 'list_mine') {
      const hit = getCachedMineList(me._id)
      if (hit) return hit
    }
    const { guardians, charges } = await getMineLists(me)
    let hasPendingConfirm = false
    try {
      const pendingRes = await relationModel.list({
        filter: {
          where: {
            status: { $eq: 'pending' },
            initiator_id: { $ne: me._id },
            $or: [{ guardian_id: { $eq: me._id } }, { charge_id: { $eq: me._id } }]
          }
        },
        pageSize: 1
      })
      const pendingRows = (pendingRes && pendingRes.data && pendingRes.data.records) || []
      hasPendingConfirm = pendingRows.length > 0
    } catch (e) {
      hasPendingConfirm = false
    }
    const chargeSlotExtra = await getChargeSlotExtraByUserId(me._id)
    const charge_capacity = {
      active_count: charges.length,
      total_limit: CHARGE_LIMIT_BASE + Math.max(0, Number(chargeSlotExtra) || 0)
    }
    if (action === 'list_mine_rich') {
      const withUid = charges.filter((item) => item.user && item.user._id)
      const uidList = [...new Set(withUid.map((item) => item.user._id).filter(Boolean))]
      const uidLastMap = {}
      const uidChunkSize = 20
      for (let i = 0; i < uidList.length; i += uidChunkSize) {
        const chunk = uidList.slice(i, i + uidChunkSize)
        if (!chunk.length) continue
        // 先按 user_id 批量拉取最近位置，通常一次就可覆盖到每个 uid 的最近一条
        const bulk = await locationModel.list({
          filter: { where: { user_id: { $in: chunk } } },
          orderBy: [{ createdAt: 'desc' }],
          pageSize: Math.min(200, chunk.length * 8)
        })
        const rows = (bulk && bulk.data && bulk.data.records) || []
        for (let j = 0; j < rows.length; j += 1) {
          const row = rows[j]
          const uid = row && row.user_id
          if (uid && uidLastMap[uid] == null) {
            uidLastMap[uid] = {
              ...row,
              create_time: row.createdAt || row.create_time || row.created_at || 0
            }
          }
        }
        // 若批量结果未覆盖到某些 uid（长尾数据），再回退到单 uid 查询兜底
        const missing = chunk.filter((uid) => uidLastMap[uid] == null)
        if (missing.length) {
          await Promise.all(
            missing.map(async (uid) => {
              const one = await locationModel.list({
                filter: { where: { user_id: { $eq: uid } } },
                orderBy: [{ createdAt: 'desc' }],
                pageSize: 1
              })
              const list = (one && one.data && one.data.records) || []
              const row = list[0] || null
              uidLastMap[uid] = row
                ? {
                    ...row,
                    create_time: row.createdAt || row.create_time || row.created_at || 0
                  }
                : null
            })
          )
        }
      }
      for (let i = 0; i < withUid.length; i += 1) {
        const uid = withUid[i].user._id
        withUid[i].lastReport = uidLastMap[uid] || null
      }
    }
    const payload = { ok: true, guardians, charges, charge_capacity, hasPendingConfirm }
    if (action === 'list_mine') setCachedMineList(me._id, payload)
    return payload
  }

  return { ok: false, message: '未知操作' }
}
