const { callCloud } = require('./utils/api')
const { APP_CONFIG } = require('./config/index')
const { ensureSentenceLoaded, applyTabBarLabelsFromSentence } = require('./utils/sentence-runtime')
const ONBOARDING_SWITCHTAB_DEBOUNCE_MS = 800

function onboardingStorageKey(userId) {
  return `anxin_onboarding_done_${userId || ''}`
}

function normalizeOnboardingStep(step) {
  if (!step || typeof step !== 'object') return null
  const id = typeof step.id === 'string' ? step.id.trim() : ''
  const page = typeof step.page === 'string' ? step.page.trim() : ''
  const title = typeof step.title === 'string' ? step.title.trim() : ''
  const content = typeof step.content === 'string' ? step.content.trim() : ''
  if (!id || !page || !title || !content) return null
  return { id, page, title, content }
}

function normalizeOnboardingSteps(list) {
  if (!Array.isArray(list)) return []
  return list.map(normalizeOnboardingStep).filter(Boolean)
}

App({
  globalData: {
    user: null,
    lastReport: null,
    cloudReady: false,
    needAuth: false,
    sentence: null,
    sentenceFetchedAt: null,
    onboardingSteps: [],
    chargesGuideSteps: [],
    onboarding: {
      enabled: false,
      index: 0,
      total: 0,
      userId: '',
      switchTabLockedUntil: 0
    }
  },

  onLaunch() {
    if (!wx.cloud) {
      console.error('请使用支持云开发的基础库')
      return
    }
    wx.cloud.init({
      env: APP_CONFIG.CLOUD_ENV_ID,
      traceUser: true
    })
    this.globalData.cloudReady = true
    ensureSentenceLoaded()
      .then(() => {
        applyTabBarLabelsFromSentence()
        const userId = this.globalData.user && this.globalData.user._id
        if (userId) this.initOnboardingForUser(userId)
      })
      .catch((e) => {
        console.warn('ensureSentenceLoaded', e)
      })
    this.refreshUser()
  },

  onShow() {
    ensureSentenceLoaded()
      .then(() => {
        const userId = this.globalData.user && this.globalData.user._id
        if (userId) this.initOnboardingForUser(userId)
      })
      .catch((e) => {
        console.warn('ensureSentenceLoaded onShow', e)
      })
  },

  async refreshUser() {
    try {
      const res = await callCloud('anxin_user_login', { action: 'check' })
      if (res && res.registered && res.user) {
        this.globalData.user = res.user
        this.globalData.lastReport = res.lastReport || null
        this.globalData.needAuth = false
        this.initOnboardingForUser(res.user._id)
        return true
      }
      this.globalData.user = null
      this.globalData.lastReport = null
      this.globalData.needAuth = true
      this.globalData.onboarding = {
        enabled: false,
        index: 0,
        total: this.getOnboardingSteps().length,
        userId: '',
        switchTabLockedUntil: 0
      }
      return false
    } catch (e) {
      console.warn('anxin_user_login', e)
      this.globalData.user = null
      this.globalData.lastReport = null
      this.globalData.needAuth = true
      this.globalData.onboarding = {
        enabled: false,
        index: 0,
        total: this.getOnboardingSteps().length,
        userId: '',
        switchTabLockedUntil: 0
      }
      return false
    }
  },

  async ensureAuthed() {
    if (this.globalData.user && !this.globalData.needAuth) {
      return true
    }
    const ok = await this.refreshUser()
    if (ok) return true
    return false
  },

  initOnboardingForUser(userId) {
    const steps = this.getOnboardingSteps()
    const total = steps.length
    if (total <= 0) {
      this.globalData.onboarding = {
        enabled: false,
        index: 0,
        total: 0,
        userId: '',
        switchTabLockedUntil: 0
      }
      return
    }
    if (!userId) {
      this.globalData.onboarding = {
        enabled: false,
        index: 0,
        total,
        userId: '',
        switchTabLockedUntil: 0
      }
      return
    }
    const prev = this.globalData.onboarding || {}
    let done = false
    try {
      done = Boolean(wx.getStorageSync(onboardingStorageKey(userId)))
    } catch (e) {
      done = false
    }
    if (!done && prev.userId === userId && prev.enabled) {
      const safeIndex = Math.min(
        Math.max(Number(prev.index) || 0, 0),
        Math.max(total - 1, 0)
      )
      this.globalData.onboarding = {
        enabled: true,
        index: safeIndex,
        total,
        userId,
        switchTabLockedUntil: Number(prev.switchTabLockedUntil) || 0
      }
      return
    }
    this.globalData.onboarding = {
      enabled: !done,
      index: 0,
      total,
      userId,
      switchTabLockedUntil: 0
    }
  },

  getOnboardingSteps() {
    return normalizeOnboardingSteps(this.globalData.onboardingSteps)
  },

  getOnboardingStepForPage(page) {
    const steps = this.getOnboardingSteps()
    const state = this.globalData.onboarding || {}
    if (!state.enabled || steps.length <= 0) return null
    const idx = Number(state.index) || 0
    const step = steps[idx]
    if (!step || step.page !== page) return null
    return {
      id: step.id,
      index: idx,
      total: steps.length,
      title: step.title,
      content: step.content,
      nextText: idx === steps.length - 1 ? '完成' : '下一个'
    }
  },

  finishOnboarding() {
    const userId = this.globalData.user && this.globalData.user._id
    if (userId) {
      try {
        wx.setStorageSync(onboardingStorageKey(userId), 1)
      } catch (e) {}
    }
    this.globalData.onboarding = {
      enabled: false,
      index: 0,
      total: this.getOnboardingSteps().length,
      userId: '',
      switchTabLockedUntil: 0
    }
  },

  skipOnboarding() {
    this.finishOnboarding()
  },

  nextOnboarding(currentPage) {
    const steps = this.getOnboardingSteps()
    const state = this.globalData.onboarding || {}
    if (!state.enabled || steps.length <= 0) return
    const idx = Number(state.index) || 0
    const cur = steps[idx]
    if (!cur || cur.page !== currentPage) return
    const nextIdx = idx + 1
    if (nextIdx >= steps.length) {
      this.finishOnboarding()
      return
    }
    this.globalData.onboarding = {
      enabled: true,
      index: nextIdx,
      total: steps.length,
      userId: state.userId || '',
      switchTabLockedUntil: Number(state.switchTabLockedUntil) || 0
    }
    const next = steps[nextIdx]
    if (!next || next.page === currentPage) return
    if (next.page === 'report' || next.page === 'charges' || next.page === 'mine') {
      const now = Date.now()
      const lockUntil = Number(this.globalData.onboarding.switchTabLockedUntil) || 0
      if (lockUntil > now) return
      this.globalData.onboarding.switchTabLockedUntil = now + ONBOARDING_SWITCHTAB_DEBOUNCE_MS
      wx.switchTab({ url: `/pages/${next.page}/${next.page}` })
    }
  }
})
