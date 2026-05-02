/**
 * 小程序全局动态配置入口（非文案、非积分数值）。
 *
 * - 用户可见中文文案：云库 `anxin_config`（`type: 'sentence'`）经云函数 `anxin_config` / `sentences` 合并后写入 `getApp().globalData.sentence`；见 `utils/sentence-runtime.js`
 * - 积分数量、兑换消耗占位：`./coin-defaults.js`，权威见云库 + `anxin_coin` summary
 * - 本文件：云环境、地图、会员引用占位、业务数值（轨迹窗口、被监护人上限、分享参数等）
 */

const coinDefaults = require('./coin-defaults')

/**
 * 云开发：环境与全局开关类
 */
const APP_CONFIG = {
  /**
   * 当前小程序绑定的云开发环境 ID（`wx.cloud.init` 的 env）。
   * 切换开发 / 测试 / 生产时通常只改此处。
   */
  CLOUD_ENV_ID: 'cloud1-0gkgc8ln48cc5f76',

  /**
   * `wx.cloud.callFunction` 客户端等待超时（毫秒，基础库 2.10.0+ 生效）。
   * 云函数冷启动或多次查库较慢时可适当加大，避免误报 `Error: timeout`。
   */
  CLOUD_CALL_TIMEOUT_MS: 60000
}

/**
 * 地图与轨迹展示相关参数（与地图组件 scale、markers 展示策略相关）
 */
const MAP_CONFIG = {
  /**
   * 轨迹地图默认缩放级别；数值越大视野越近，常用 10～16。
   * 与被监护人轨迹详情页 `map` 组件初始 scale 对应。
   */
  TRACK_MAP_DEFAULT_SCALE: 10,

  /**
   * 轨迹点上展示时间 callout 的最大数量；超过后仅对部分点标注，减轻地图文字密度。
   */
  TRACK_TIME_CALLOUT_LIMIT: 10
}

/**
 * 积分客户端占位：与 `coin-defaults.js` 一致；真实数值来自云函数 summary。
 */
const COIN_CONFIG = {
  ...coinDefaults
}

/**
 * 会员与广告说明（文案在云库 sentence.membership；此处为占位，请在 ensureSentenceLoaded 后用 getMembershipUi()）
 */
const MEMBERSHIP_CONFIG = {
  PLAN_LABELS: {},
  PAYMENT_DISABLED_HINT: '',
  AD_DISABLED_HINT: ''
}

function getMembershipUi() {
  try {
    const app = getApp()
    const s = app && app.globalData && app.globalData.sentence
    const m = s && s.membership
    if (!m || !m.planLabel) {
      return { ...MEMBERSHIP_CONFIG }
    }
    return {
      PLAN_LABELS: m.planLabel,
      PAYMENT_DISABLED_HINT: m.paymentDisabledHint || '',
      AD_DISABLED_HINT: m.adDisabledHint || ''
    }
  } catch (e) {
    return { ...MEMBERSHIP_CONFIG }
  }
}

function getRequireShareTitleTemplate() {
  try {
    const app = getApp()
    const s = app && app.globalData && app.globalData.sentence
    const t = s && s.biz && s.biz.requireShareTitleTemplate
    return t || '{guardianName}邀请你报平安啦~'
  } catch (e) {
    return '{guardianName}邀请你报平安啦~'
  }
}

/**
 * 业务规则：轨迹回看、被监护人数量上限、分享卡片落地参数等（与部分云函数常量应对齐）
 */
const BIZ_CONFIG = {
  /**
   * 免费轨迹默认可查看的小时数；用于详情页「近 X 小时」等提示，需与轨迹查询云函数窗口一致。
   */
  TRACK_LOOKBACK_HOURS: 24,

  /**
   * 使用积分兑换「扩展轨迹」后，权益在多长时间内有效（小时）。
   * 与兑换成功写入用户表的逻辑、详情页提示一致。
   */
  TRACK_EXCHANGE_VALID_HOURS: 1,

  /**
   * 每名监护人默认可绑定「被监护人」的人数上限（不含积分兑换的额外名额）。
   * 与 `anxin_relation_bind` 中 `CHARGE_LIMIT_BASE` 一致。
   */
  CHARGE_LIMIT_BASE: 3,

  /**
   * 分享卡片点击后打开的小程序路径（不含 query）。
   */
  REQUIRE_SHARE_PATH: '/pages/report/report',

  /**
   * 分享 query 中携带监护人用户 ID 的参数名（报平安页解析用）。
   */
  REQUIRE_SHARE_GUARDIAN_ID_PARAM: 'guardianId',

  /**
   * 分享 query 中携带监护人昵称的参数名（报平安页展示用）。
   */
  REQUIRE_SHARE_GUARDIAN_NAME_PARAM: 'guardianName',

  /**
   * 「要求上报」分享卡片图片（云存储 fileID，与素材路径 anxin_images/require_location_image.png 一致）。
   * 若不设置，微信会默认使用当前页面截图（这里会变成监护列表）。
   */
  REQUIRE_SHARE_IMAGE_URL:
    'cloud://cloud1-0gkgc8ln48cc5f76.636c-cloud1-0gkgc8ln48cc5f76-1411778525/anxin_images/require_location_image.png',

  /**
   * 「家人关系邀请」分享卡片图片（云存储 fileID，与素材路径 anxin_images/relation_apply_share_image.png 一致）。
   * 若不设置，微信会默认使用当前页面截图。
   */
  RELATION_SHARE_IMAGE_URL:
    'cloud://cloud1-0gkgc8ln48cc5f76.636c-cloud1-0gkgc8ln48cc5f76-1411778525/anxin_images/relation_apply_share_image.png'
}

module.exports = {
  APP_CONFIG,
  MAP_CONFIG,
  COIN_CONFIG,
  MEMBERSHIP_CONFIG,
  BIZ_CONFIG,
  getMembershipUi,
  getRequireShareTitleTemplate
}
