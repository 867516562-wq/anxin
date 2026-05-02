/**
 * 从集合 `anxin_config` 中 `type === 'coin'` 的文档读取积分/兑换动态配置（与 `coin-config.json` 合并，DB 优先）。
 * 与 `anxin_relation_bind/load-runtime-coin-config.js` 保持一致，修改时请同步两份。
 */
const fallback = require('./coin-config.json')

const COL = 'anxin_config'
const CONFIG_TYPE_COIN = 'coin'
const CACHE_MS = 5 * 60 * 1000

const DEFAULT_TRAJECTORY_EXCHANGE_RULES = {
  temp_trajectory_7d: { lookbackHours: 24 * 7, validHours: 1 },
  temp_trajectory_14d: { lookbackHours: 24 * 14, validHours: 1 },
  temp_trajectory_30d: { lookbackHours: 24 * 30, validHours: 1 }
}

const DEFAULT_MEMBER_EXCHANGE_RULES_MS = {
  member_short_1h: 60 * 60 * 1000,
  member_short_1d: 24 * 60 * 60 * 1000,
  member_short_7d: 7 * 24 * 60 * 60 * 1000,
  member_short_30d: 30 * 24 * 60 * 60 * 1000
}

let cache = { at: 0, value: null }

function num(v, d) {
  const n = Number(v)
  return Number.isFinite(n) ? n : d
}

function buildExchangeMap(items) {
  const o = {}
  for (const row of items || []) {
    if (row && row.id) {
      o[row.id] = {
        cost: num(row.cost, 0),
        enabled: row.enabled !== false,
        name: (typeof row.name === 'string' && row.name) || row.id
      }
    }
  }
  return o
}

function normalizeTrajectoryRules(raw) {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_TRAJECTORY_EXCHANGE_RULES }
  const out = { ...DEFAULT_TRAJECTORY_EXCHANGE_RULES }
  for (const k of Object.keys(DEFAULT_TRAJECTORY_EXCHANGE_RULES)) {
    if (!raw[k] || typeof raw[k] !== 'object') continue
    const lookbackHours = num(raw[k].lookbackHours, out[k].lookbackHours)
    const validHours = num(raw[k].validHours, out[k].validHours)
    out[k] = { lookbackHours, validHours }
  }
  return out
}

function normalizeMemberRulesMs(raw) {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_MEMBER_EXCHANGE_RULES_MS }
  const out = { ...DEFAULT_MEMBER_EXCHANGE_RULES_MS }
  for (const k of Object.keys(DEFAULT_MEMBER_EXCHANGE_RULES_MS)) {
    if (raw[k] == null) continue
    const ms = num(raw[k], out[k])
    if (ms > 0) out[k] = ms
  }
  return out
}

function mergeWithFallback(doc) {
  const fb = fallback
  const d = doc || {}
  const exchangeItems = Array.isArray(d.EXCHANGE_ITEMS)
    ? d.EXCHANGE_ITEMS
    : fb.EXCHANGE_ITEMS || []

  return {
    CHECKIN_DAILY_AMOUNT: num(d.CHECKIN_DAILY_AMOUNT, fb.CHECKIN_DAILY_AMOUNT),
    AD_REWARD_PER_VIDEO_AMOUNT: num(d.AD_REWARD_PER_VIDEO_AMOUNT, fb.AD_REWARD_PER_VIDEO_AMOUNT),
    WELCOME_BONUS_AMOUNT: num(d.WELCOME_BONUS_AMOUNT, fb.WELCOME_BONUS_AMOUNT),
    TRANSACTION_HISTORY_MONTHS: num(
      d.TRANSACTION_HISTORY_MONTHS,
      fb.TRANSACTION_HISTORY_MONTHS != null ? fb.TRANSACTION_HISTORY_MONTHS : 3
    ),
    TRANSACTION_PAGE_SIZE: num(
      d.TRANSACTION_PAGE_SIZE,
      fb.TRANSACTION_PAGE_SIZE != null ? fb.TRANSACTION_PAGE_SIZE : 10
    ),
    TRACK_EXCHANGE_VALID_HOURS: num(
      d.TRACK_EXCHANGE_VALID_HOURS,
      fb.TRACK_EXCHANGE_VALID_HOURS != null ? fb.TRACK_EXCHANGE_VALID_HOURS : 1
    ),
    EXCHANGE_ITEMS: exchangeItems,
    EXCHANGE_ITEMS_MAP: buildExchangeMap(exchangeItems),
    TRAJECTORY_EXCHANGE_RULES: normalizeTrajectoryRules(d.TRAJECTORY_EXCHANGE_RULES),
    MEMBER_EXCHANGE_RULES: normalizeMemberRulesMs(d.MEMBER_EXCHANGE_RULES_MS)
  }
}

/**
 * @param {import('wx-server-sdk').DB.Database} db
 */
async function loadRuntimeCoinConfig(db) {
  const now = Date.now()
  if (cache.value && now - cache.at < CACHE_MS) {
    return cache.value
  }
  let doc = null
  try {
    const r = await db.collection(COL).where({ type: CONFIG_TYPE_COIN }).limit(1).get()
    doc = r.data && r.data[0] ? r.data[0] : null
  } catch (e) {
    console.warn('anxin_config coin get', e && e.message)
  }
  const merged = mergeWithFallback(doc)
  const value = {
    ...merged,
    exchangeItemsList: (merged.EXCHANGE_ITEMS || []).map((row) => ({
      id: row.id,
      name: row.name || row.id,
      cost: num(row.cost, 0),
      enabled: row.enabled !== false
    }))
  }
  cache = { at: now, value }
  return value
}

function invalidateCoinConfigCache() {
  cache = { at: 0, value: null }
}

module.exports = { loadRuntimeCoinConfig, invalidateCoinConfigCache }
