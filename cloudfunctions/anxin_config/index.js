const cloud = require('wx-server-sdk')
const fallback = require('./sentence-config.json')
const fallbackOnboarding = require('./onboarding-config.json')
const fallbackChargesGuide = require('./charges-guide-config.json')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

const COL = 'anxin_config'
const TYPE_SENTENCE = 'sentence'
const TYPE_ONBOARDING = 'onboarding'
const TYPE_CHARGES_GUIDE = 'charges_guide'
const CACHE_MS = 5 * 60 * 1000

let sentenceCache = { at: 0, value: null }
let onboardingCache = { at: 0, value: null }
let chargesGuideCache = { at: 0, value: null }

function clearRuntimeCache() {
  sentenceCache = { at: 0, value: null }
  onboardingCache = { at: 0, value: null }
  chargesGuideCache = { at: 0, value: null }
}

async function loadMergedSentence() {
  const now = Date.now()
  if (sentenceCache.value && now - sentenceCache.at < CACHE_MS) {
    return sentenceCache.value
  }
  const merged = { ...fallback }
  try {
    const r = await db.collection(COL).where({ type: TYPE_SENTENCE }).get()
    for (const row of r.data || []) {
      if (row.key && row.content && typeof row.content === 'object') {
        merged[row.key] = row.content
      }
    }
  } catch (e) {
    console.warn('anxin_config sentence', e && e.message)
  }
  sentenceCache = { at: now, value: merged }
  return merged
}

function normalizeOnboardingStep(step) {
  if (!step || typeof step !== 'object') return null
  const id = typeof step.id === 'string' ? step.id.trim() : ''
  const page = typeof step.page === 'string' ? step.page.trim() : ''
  const title = typeof step.title === 'string' ? step.title.trim() : ''
  const content = typeof step.content === 'string' ? step.content.trim() : ''
  if (!id || !page || !title || !content) return null
  const out = { id, page, title, content }
  const altSrc = step.contentHasList != null ? step.contentHasList : step.content_has_list
  const alt = typeof altSrc === 'string' ? altSrc.trim() : ''
  if (alt) out.contentHasList = alt
  return out
}

function normalizeOnboardingSteps(list) {
  if (!Array.isArray(list)) return []
  return list.map(normalizeOnboardingStep).filter(Boolean)
}

/** 云库步骤若仅为旧格式（缺少 contentHasList），用包内兜底补全，避免详情页有误判 */
function overlayChargesGuideContentHasList(steps, fallbackNorm) {
  const fm = {}
  for (const st of fallbackNorm || []) {
    if (st && st.id) fm[st.id] = st
  }
  return (steps || []).map((st) => {
    if (!st || typeof st !== 'object' || !st.id) return st
    const fb = fm[st.id]
    const hasAlt = typeof st.contentHasList === 'string' && st.contentHasList.trim()
    const fbAlt = fb && typeof fb.contentHasList === 'string' && fb.contentHasList.trim()
    if (!fbAlt || hasAlt) return st
    return { ...st, contentHasList: fbAlt.trim() }
  })
}

async function loadOnboardingSteps() {
  const now = Date.now()
  if (onboardingCache.value && now - onboardingCache.at < CACHE_MS) {
    return onboardingCache.value
  }
  let steps = normalizeOnboardingSteps(fallbackOnboarding && fallbackOnboarding.steps)
  try {
    const r = await db.collection(COL).where({ type: TYPE_ONBOARDING }).get()
    for (const row of r.data || []) {
      const raw = row && row.key === 'steps' ? row.content : null
      const fromArray = Array.isArray(raw) ? raw : null
      const fromObject = raw && Array.isArray(raw.steps) ? raw.steps : null
      const candidate = normalizeOnboardingSteps(fromArray || fromObject)
      if (candidate.length > 0) {
        steps = candidate
      }
    }
  } catch (e) {
    console.warn('anxin_config onboarding', e && e.message)
  }
  onboardingCache = { at: now, value: steps }
  return steps
}

async function loadChargesGuide() {
  const now = Date.now()
  if (chargesGuideCache.value && now - chargesGuideCache.at < CACHE_MS) {
    return chargesGuideCache.value
  }
  const fbNorm = normalizeOnboardingSteps(fallbackChargesGuide && fallbackChargesGuide.steps)
  let steps = fbNorm
  try {
    const r = await db.collection(COL).where({ type: TYPE_CHARGES_GUIDE }).get()
    for (const row of r.data || []) {
      const raw = row && row.key === 'steps' ? row.content : null
      if (!raw) continue
      if (Array.isArray(raw)) {
        const candidate = normalizeOnboardingSteps(raw)
        if (candidate.length > 0) steps = candidate
        continue
      }
      if (typeof raw === 'object' && Array.isArray(raw.steps)) {
        const candidate = normalizeOnboardingSteps(raw.steps)
        if (candidate.length > 0) steps = candidate
      }
    }
  } catch (e) {
    console.warn('anxin_config charges_guide', e && e.message)
  }
  steps = overlayChargesGuideContentHasList(steps, fbNorm)
  const payload = { steps }
  chargesGuideCache = { at: now, value: payload }
  return payload
}

exports.main = async (event = {}) => {
  const action = event.action || 'sentences'
  if (action === 'sentences') {
    const sentence = await loadMergedSentence()
    const onboarding = await loadOnboardingSteps()
    const chargesGuide = await loadChargesGuide()
    return { ok: true, sentence, onboarding, chargesGuide }
  }
  if (action === 'refresh_cache') {
    clearRuntimeCache()
    const sentence = await loadMergedSentence()
    const onboarding = await loadOnboardingSteps()
    const chargesGuide = await loadChargesGuide()
    return { ok: true, refreshed: true, sentence, onboarding, chargesGuide }
  }
  return { ok: false, message: '未知操作' }
}
