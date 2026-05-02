# 全站文案云库配置（`anxin_config`）

**维护约定：** 后续凡涉及 `anxin_config` 集合的文案、新手指引、监护指引等配置变更，请**先在仓库根目录 [`anxin_config.sentence.docs.json`](./anxin_config.sentence.docs.json) 中更新**，再同步到云开发数据库（或与包内 `sentence-config.json` / `onboarding-config.json` / `charges-guide-config.json` 对齐后发布）。该 JSON 文件为配置清单与导入模板的单一事实来源。

小程序不再包含 `miniprogram/config/sentence.js`。文案由：

1. **云数据库** `anxin_config` 集合中多条文档：`type` 固定为 **`sentence`**，**`key`** 为模块名（如 `app`、`common`、`report`），**`content`** 为该模块下的对象（与历史 `sentence.js` 中同名键一致）。
2. 新手引导文案单独使用 `type: 'onboarding'`，`key: 'steps'`，`content` 为步骤数组（每项需包含 `id/page/title/content`）。
3. **监护列表「查看指引」**（七步气泡引导）使用 `type: 'charges_guide'`，`key: 'steps'`，`content` 可为 **`{ "steps": [ ... ] }`** 或与 onboarding 相同地直接为**步骤数组**（每项 `id/page/title/content` 必填）。轨迹详情第 6、7 步（`cg_map`、`cg_list_nav`）在列表无数据时用 **`content`**，有数据时若配置了 **`contentHasList`** 则改用该字段。云函数与包内 **`charges-guide-config.json`** 合并（**库优先**），`action: 'sentences'` 返回 **`chargesGuide`**：新云函数为 **`{ steps }`**，旧版仅返回步骤**数组**时小程序仍按数组解析（无 `contentHasList` 时始终用 `content`）。
4. **云函数** `anxin_config`：`action: 'sentences'` 读取上述文档并与包内 **`sentence-config.json`**、**`onboarding-config.json`**、**`charges-guide-config.json`** 合并（**库优先**），返回 `sentence`、`onboarding`、`chargesGuide` 给小程序。
5. 小程序在 **`app.js` onLaunch** 与各页 **`onLoad/onShow`** 中调用 **`utils/sentence-runtime.js`** 的 `ensureSentenceLoaded()`，结果缓存在 **`getApp().globalData.sentence`**、**`getApp().globalData.onboardingSteps`** 与 **`getApp().globalData.chargesGuideSteps`**。

## 清缓存立即生效

当你在控制台修改完 `anxin_config` 后，可调用云函数：

- `name`: `anxin_config`
- `data`: `{ "action": "refresh_cache" }`

该操作会清空云函数内存缓存并立即重载 `sentence`、`onboarding` 与 `charges_guide` 配置，返回最新结果。

## 初始化云库

将仓库根目录 **`anxin_config.sentence.docs.json`** 中的数组元素**逐条**导入为 `anxin_config` 集合文档（或在云开发控制台用 JSON 导入/脚本写入）。每条形状：

```json
{
  "type": "sentence",
  "key": "app",
  "content": { ... }
}
```

导入后上传并部署 **`anxin_config`** 云函数（需 `npm install` 安装依赖）。

## 与 `coin` 文档的关系

- `type: 'coin'` 文档仍负责积分数值与兑换项；与 `type: 'sentence'` 文档并存，互不影响。
