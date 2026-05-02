const cloud = require('wx-server-sdk')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

const COL = 'anxin_require_log'
const DEFAULT_PAGE_SIZE = 100
const TIME_FIELDS = ['responded_at']

function toMs(v) {
  if (v == null || v === '') return null
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (v instanceof Date) return v.getTime()
  if (v && typeof v === 'object' && typeof v._seconds === 'number') return v._seconds * 1000
  const t = new Date(v).getTime()
  return Number.isNaN(t) ? null : t
}

exports.main = async (event = {}) => {
  const dryRun = event.dryRun !== false
  const pageSize = Math.max(1, Number(event.pageSize) || DEFAULT_PAGE_SIZE)
  const startSkip = Math.max(0, Number(event.startSkip) || 0)
  const maxPages = Math.max(0, Number(event.maxPages) || 0)

  let pageCount = 0
  let skip = startSkip
  let scanned = 0
  let migrated = 0

  while (true) {
    if (maxPages > 0 && pageCount >= maxPages) break
    const res = await db.collection(COL).skip(skip).limit(pageSize).get()
    const rows = res.data || []
    if (!rows.length) break

    for (const row of rows) {
      scanned += 1
      if (!row || !row._id) continue
      const data = {}
      let changed = false

      const createdAt = toMs(row.createdAt != null ? row.createdAt : row.created_at)
      const updatedAt = toMs(row.updatedAt != null ? row.updatedAt : row.updated_at)
      if (createdAt !== row.createdAt) {
        data.createdAt = createdAt || Date.now()
        changed = true
      }
      if (updatedAt !== row.updatedAt) {
        data.updatedAt = updatedAt || data.createdAt || createdAt || Date.now()
        changed = true
      }
      if (row.created_at !== undefined) {
        data.created_at = _.remove()
        changed = true
      }
      if (row.updated_at !== undefined) {
        data.updated_at = _.remove()
        changed = true
      }

      for (const key of TIME_FIELDS) {
        const next = toMs(row[key])
        if (next !== row[key]) {
          data[key] = next
          changed = true
        }
      }

      if (!changed) continue
      if (!dryRun) {
        await db.collection(COL).doc(row._id).update({ data })
      }
      migrated += 1
    }

    skip += rows.length
    pageCount += 1
  }

  return {
    ok: true,
    dryRun,
    pageSize,
    startSkip,
    maxPages,
    scanned,
    migrated
  }
}
