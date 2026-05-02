/**
 * 用户反馈（用户端）。
 *
 * 云数据库集合：`anxin_feedback`（需在控制台创建）
 * 建议索引：`user_id` + `createdAt`（降序）
 *
 * 管理端回复时请更新同一条文档（本函数不负责回复）：
 * - `status`: `'replied'`
 * - `admin_reply`: 回复正文（字符串）
 * - `user_read_reply`: `false`（用户打开详情前展示小红点）
 * - `replied_at`: 服务器时间戳（毫秒 Number）
 * - `updatedAt`: 服务器时间戳（毫秒 Number）
 */
const cloud = require('wx-server-sdk')
const { init } = require('@cloudbase/wx-cloud-client-sdk')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
let userModel = null
let feedbackModel = null

function ensureUserModel(envId) {
  if (userModel && feedbackModel) return userModel
  const resolvedEnvId =
    envId || process.env.TCB_ENV || process.env.CLOUDBASE_ENV || process.env.CLOUD_ENV_ID || 'cloud1-0gkgc8ln48cc5f76'
  if (!resolvedEnvId) {
    throw new Error('anxin_user model init failed: missing envId')
  }
  const models = init(cloud, { envId: resolvedEnvId }).models
  userModel = models.anxin_user
  feedbackModel = models.anxin_feedback
  if (!feedbackModel) {
    throw new Error('anxin_feedback model init failed: model not found')
  }
  return userModel
}

const COL = 'anxin_feedback'
const CONTENT_MAX_LEN = 500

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

exports.main = async (event = {}) => {
  const { OPENID, ENV } = cloud.getWXContext()
  ensureUserModel(ENV)
  if (!OPENID) {
    return { ok: false, message: '未获取到登录态' }
  }
  const me = await getUserByOpenid(OPENID)
  if (!me || !me._id) {
    return { ok: false, message: '请先登录' }
  }
  const userId = me._id
  const action = event.action || ''

  if (action === 'submit') {
    const raw = event.content != null ? String(event.content) : ''
    const content = raw.trim()
    if (!content) {
      return { ok: false, message: '请输入反馈内容' }
    }
    if (content.length > CONTENT_MAX_LEN) {
      return { ok: false, message: `反馈内容过长，请控制在${CONTENT_MAX_LEN}字以内` }
    }
    const now = Date.now()
    const addRes = await feedbackModel.create({
      data: {
        user_id: userId,
        openid: OPENID,
        content,
        status: 'submitted',
        admin_reply: '',
        user_read_reply: true,
        createdAt: now,
        updatedAt: now,
        replied_at: null
      }
    })
    const feedbackId =
      (addRes && addRes.data && (addRes.data.id || addRes.data._id)) || (addRes && (addRes.id || addRes._id)) || ''
    return { ok: true, message: '已提交', feedbackId }
  }

  if (action === 'list') {
    const limit = Math.min(50, Math.max(1, Number(event.limit) || 30))
    let list = []
    try {
      const res = await feedbackModel.list({
        filter: { where: { user_id: { $eq: userId } } },
        orderBy: [{ createdAt: 'desc' }],
        pageSize: limit
      })
      const rows = (res && res.data && res.data.records) || []
      list = rows.map((row) => {
        const status = row.status === 'replied' ? 'replied' : 'submitted'
        const showUnreadDot = status === 'replied' && row.user_read_reply === false
        const createdAt = parseDate(row.createdAt != null ? row.createdAt : row.created_at)
        return {
          feedbackId: row._id,
          status,
          preview: (row.content || '').slice(0, 60),
          createdAt: createdAt ? createdAt.toISOString() : '',
          showUnreadDot
        }
      })
    } catch (e) {
      console.warn('anxin_feedback list', e)
      return { ok: false, message: '查询失败，请确认已创建集合与索引' }
    }
    return { ok: true, list }
  }

  if (action === 'detail') {
    const feedbackId = event.feedbackId || ''
    if (!feedbackId) {
      return { ok: false, message: '缺少 feedbackId' }
    }
    let row = null
    try {
      const doc = await feedbackModel.get({
        filter: { where: { _id: { $eq: feedbackId } } }
      })
      row = (doc && doc.data) || null
    } catch (e) {
      row = null
    }
    if (!row || row.user_id !== userId) {
      return { ok: false, message: '记录不存在' }
    }
    const needMarkRead = row.status === 'replied' && row.user_read_reply === false
    if (needMarkRead) {
      await feedbackModel.update({
        data: {
          user_read_reply: true,
          updatedAt: Date.now()
        },
        filter: { where: { _id: { $eq: feedbackId } } }
      })
    }
    const createdAt = parseDate(row.createdAt != null ? row.createdAt : row.created_at)
    const repliedAt = parseDate(row.replied_at)
    return {
      ok: true,
      feedbackId: row._id,
      content: row.content || '',
      status: row.status === 'replied' ? 'replied' : 'submitted',
      adminReply: row.admin_reply || '',
      createdAt: createdAt ? createdAt.toISOString() : '',
      repliedAt: repliedAt ? repliedAt.toISOString() : ''
    }
  }

  return { ok: false, message: '未知操作' }
}
