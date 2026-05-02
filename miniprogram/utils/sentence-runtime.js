const { callCloud } = require('./api')

/** 与云函数侧 `anxin_config` / `load-runtime-coin-config` 的内存缓存粒度对齐 */
const CACHE_MS = 5 * 60 * 1000
let inflight = null
const APP_READY_RETRY_MS = 50
const APP_READY_MAX_RETRY = 20

/** 与 `charges-guide-config.json` 中 cg_map / cg_list_nav 的 contentHasList 一致；兜底云/缓存链路丢字段或未拉取新版本 */
const CHARGES_GUIDE_DETAIL_CONTENT_HAS_LIST = {
  cg_map:
    '此处展示该被监护人在当前查看范围内的移动轨迹；地图展开后，可点击右下角全屏按钮全屏查看。',
  cg_list_nav: '此处为该被监护人的历史上报记录，点击记录即可跳转地图导航。'
}

function resolveChargesGuideStepContentHasList(step) {
  if (!step || typeof step !== 'object') return ''
  const camel = typeof step.contentHasList === 'string' ? step.contentHasList.trim() : ''
  if (camel) return camel
  const snake = typeof step.content_has_list === 'string' ? step.content_has_list.trim() : ''
  if (snake) return snake
  const id = typeof step.id === 'string' ? step.id.trim() : ''
  const fb = id ? CHARGES_GUIDE_DETAIL_CONTENT_HAS_LIST[id] : ''
  return typeof fb === 'string' ? fb : ''
}

function enrichChargesGuideSteps(steps) {
  if (!Array.isArray(steps)) return []
  return steps.map((st) => {
    if (!st || typeof st !== 'object') return st
    const idNorm = typeof st.id === 'string' ? st.id.trim() : ''
    if (idNorm !== 'cg_map' && idNorm !== 'cg_list_nav') return st
    const alt = resolveChargesGuideStepContentHasList(st)
    if (!alt) return st
    if (typeof st.contentHasList === 'string' && st.contentHasList.trim() === alt) return st
    return { ...st, contentHasList: alt }
  })
}

function getAppSafe() {
  try {
    return getApp()
  } catch (e) {
    return null
  }
}

function isSentenceCacheFresh(gd) {
  if (!gd || !gd.sentence) return false
  const at = gd.sentenceFetchedAt
  return typeof at === 'number' && Date.now() - at < CACHE_MS
}

/** 与云库 `sentence` 中 `key: app` 的 `content` 对齐；勿把 tab 文案写在其它 key 的文档里 */
function applyTabBarLabelsFromSentence() {
  const app = getAppSafe()
  const tab = app && app.globalData && app.globalData.sentence && app.globalData.sentence.app
  if (!tab) return
  try {
    if (tab.tabReport) wx.setTabBarItem({ index: 0, text: String(tab.tabReport) })
    if (tab.tabCharges) wx.setTabBarItem({ index: 1, text: String(tab.tabCharges) })
    if (tab.tabMine) wx.setTabBarItem({ index: 2, text: String(tab.tabMine) })
  } catch (e) {
    console.warn('applyTabBarLabelsFromSentence', e)
  }
}

/**
 * 拉取并缓存全站文案（与云库 anxin_config 中 type=sentence 多条记录合并结果一致）。
 * 需在 wx.cloud.init 之后调用。
 * 缓存在 `globalData.sentence`，约 5 分钟过期后会再次请求云函数（过期期间仍返回上一份文案直至刷新完成）。
 */
function ensureSentenceLoaded() {
  const app = getAppSafe()
  if (!app || !app.globalData) return waitAppReadyThenLoad(0)
  const gd = app.globalData
  if (isSentenceCacheFresh(gd)) {
    applyTabBarLabelsFromSentence()
    gd.chargesGuideSteps = enrichChargesGuideSteps(gd.chargesGuideSteps || [])
    return Promise.resolve(gd.sentence)
  }
  if (inflight) return inflight
  inflight = callCloud('anxin_config', { action: 'sentences' })
    .then((r) => {
      const sentence = (r && r.sentence) || {}
      const onboarding = (r && r.onboarding) || []
      const chargesGuideRaw = (r && r.chargesGuide) || []
      let chargesGuideSteps = []
      if (Array.isArray(chargesGuideRaw)) {
        chargesGuideSteps = chargesGuideRaw
      } else if (chargesGuideRaw && typeof chargesGuideRaw === 'object') {
        chargesGuideSteps = Array.isArray(chargesGuideRaw.steps) ? chargesGuideRaw.steps : []
      }
      gd.sentence = sentence
      gd.onboardingSteps = Array.isArray(onboarding) ? onboarding : []
      gd.chargesGuideSteps = enrichChargesGuideSteps(chargesGuideSteps)
      gd.sentenceFetchedAt = Date.now()
      applyTabBarLabelsFromSentence()
      return sentence
    })
    .finally(() => {
      inflight = null
    })
  return inflight
}

function waitAppReadyThenLoad(retryCount) {
  if (retryCount >= APP_READY_MAX_RETRY) {
    return Promise.reject(new Error('App 未就绪'))
  }
  return new Promise((resolve) => {
    setTimeout(resolve, APP_READY_RETRY_MS)
  }).then(() => ensureSentenceLoaded())
}

function getSentence() {
  const app = getAppSafe()
  return (app && app.globalData && app.globalData.sentence) || {}
}

function getChargesGuideSteps() {
  const app = getAppSafe()
  const list = app && app.globalData && app.globalData.chargesGuideSteps
  return Array.isArray(list) ? list : []
}

module.exports = {
  ensureSentenceLoaded,
  getSentence,
  getChargesGuideSteps,
  applyTabBarLabelsFromSentence
}
