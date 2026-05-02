const { APP_CONFIG } = require('../config/index')

function networkPoorHintFromSentence() {
  try {
    const app = getApp()
    const c = (app && app.globalData && app.globalData.sentence && app.globalData.sentence.common) || {}
    if (c.networkPoorHint) return String(c.networkPoorHint)
  } catch (e) {}
  return '网络似乎不给力，请稍后重试'
}

function userFacingCallFailMessage(rawMsg, isTimeout) {
  const hint = networkPoorHintFromSentence()
  if (isTimeout) return hint
  if (!rawMsg) return hint
  const s = String(rawMsg)
  if (/timeout/i.test(s)) return hint
  if (/请求超时/.test(s)) return hint
  // 断网、网关错误等：避免出现 cgi fail(2,-1) 等英文技术串
  if (/callFunction:fail/i.test(s)) {
    if (/timeout/i.test(s)) return hint
    if (
      /cgi fail|网络|socket|ECONNRESET|ETIMEDOUT|502|503|504|10003|10004|fail\s+error/i.test(s)
    ) {
      return hint
    }
    if (/\(2,\s*-1\)/.test(s)) return hint
  }
  return s
}

/** 云函数返回 ok:false 时，避免把云函数名等技术串暴露给用户（与弱网超时话术一致） */
function userFacingCloudResultMessage(rawMsg) {
  const hint = networkPoorHintFromSentence()
  if (!rawMsg) return hint
  const s = String(rawMsg)
  if (/云函数|callFunction|wx\.cloud|anxin_[a-z0-9_]+/i.test(s)) return hint
  return s
}

/**
 * @param {string} name 云函数名
 * @param {object} [data] 入参
 * @param {{ timeout?: number }} [options] timeout 覆盖 APP_CONFIG.CLOUD_CALL_TIMEOUT_MS
 */
function callCloud(name, data = {}, options = {}) {
  const timeout =
    options.timeout != null ? options.timeout : APP_CONFIG.CLOUD_CALL_TIMEOUT_MS || 60000
  const retryOnTimeout = options.retryOnTimeout !== false
  return new Promise((resolve, reject) => {
    const run = (retried) => {
      wx.cloud.callFunction({
        name,
        data,
        timeout,
        success: (res) => {
          const r = res.result
          if (r && r.ok === false) {
            const err = new Error(userFacingCloudResultMessage(r.message || '请求失败'))
            if (r.code) err.code = r.code
            err.payload = r
            reject(err)
          } else {
            resolve(r)
          }
        },
        fail: (err) => {
          const msg = (err && err.errMsg) || (err && err.message) || ''
          const isTimeout = /timeout/i.test(msg)
          if (!retried && retryOnTimeout && isTimeout) {
            run(true)
            return
          }
          const wrapped = new Error(userFacingCallFailMessage(msg, isTimeout))
          wrapped.raw = err
          reject(wrapped)
        }
      })
    }
    run(false)
  })
}

module.exports = { callCloud }
