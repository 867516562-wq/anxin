/**
 * 小程序端积分数值占位（非权威）。
 *
 * 兑换项、签到/奖励数量、流水分页等**以云端为准**：`anxin_coin` 的 `action: 'summary'` 返回
 * `rules`、`exchangeItemsList`、`transactionHistoryMonths` 等；云库集合 `anxin_config`（`type: 'coin'`）
 * 为云函数侧权威来源。
 *
 * 此处仅在首帧或 summary 失败时兜底，避免 require 本地「业务 coin 表」导致改库不生效。
 */

module.exports = {
  CHECKIN_DAILY_AMOUNT: 0,
  AD_REWARD_PER_VIDEO_AMOUNT: 0,
  WELCOME_BONUS_AMOUNT: 0,
  TRANSACTION_HISTORY_MONTHS: 3,
  TRANSACTION_PAGE_SIZE: 10,
  EXCHANGE_ITEMS: []
}
