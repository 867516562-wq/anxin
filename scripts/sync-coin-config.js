#!/usr/bin/env node
/**
 * 根据仓库根目录 `anxin_config.coin.sample.json` 与 `miniprogram/config/index.js` 中的
 * `BIZ_CONFIG.TRACK_EXCHANGE_VALID_HOURS` 生成云函数内兜底的 `coin-config.json`（两份相同）。
 *
 * 线上权威配置为云库 `anxin_config`（`type: 'coin'`）；本 JSON 仅在库不可读或字段缺失时参与合并。
 * 更新云库文档后，可选执行 `npm run sync:coin` 保持兜底文件与示例一致，再上传云函数。
 */
const path = require('path')
const fs = require('fs')

const samplePath = path.join(__dirname, '..', 'anxin_config.coin.sample.json')
const indexPath = path.join(__dirname, '..', 'miniprogram', 'config', 'index.js')

const raw = JSON.parse(fs.readFileSync(samplePath, 'utf8'))
const { BIZ_CONFIG } = require(indexPath)

const out = {
  CHECKIN_DAILY_AMOUNT: raw.CHECKIN_DAILY_AMOUNT,
  AD_REWARD_PER_VIDEO_AMOUNT: raw.AD_REWARD_PER_VIDEO_AMOUNT,
  WELCOME_BONUS_AMOUNT: raw.WELCOME_BONUS_AMOUNT,
  TRANSACTION_HISTORY_MONTHS: raw.TRANSACTION_HISTORY_MONTHS,
  TRANSACTION_PAGE_SIZE: raw.TRANSACTION_PAGE_SIZE,
  TRACK_EXCHANGE_VALID_HOURS: Number(BIZ_CONFIG.TRACK_EXCHANGE_VALID_HOURS) || 1,
  EXCHANGE_ITEMS: Array.isArray(raw.EXCHANGE_ITEMS)
    ? raw.EXCHANGE_ITEMS.map((x) => ({
        id: x.id,
        name: x.name,
        cost: x.cost,
        enabled: x.enabled !== false
      }))
    : []
}

const json = `${JSON.stringify(out, null, 2)}\n`
const targets = [
  path.join(__dirname, '..', 'cloudfunctions', 'anxin_coin', 'coin-config.json'),
  path.join(__dirname, '..', 'cloudfunctions', 'anxin_relation_bind', 'coin-config.json')
]

for (const t of targets) {
  fs.writeFileSync(t, json, 'utf8')
  process.stdout.write(`OK ${path.relative(process.cwd(), t)}\n`)
}
