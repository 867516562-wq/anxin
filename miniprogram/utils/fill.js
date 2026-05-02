/**
 * 将字符串中的 `{key}` 占位符替换为 vars[key]（用于 sentence 模板）。
 * @param {string} template
 * @param {Record<string, string|number>} vars
 */
function fill(template, vars) {
  if (template == null || typeof template !== 'string') return ''
  const v = vars && typeof vars === 'object' ? vars : {}
  return template.replace(/\{(\w+)\}/g, (_, k) => {
    const x = v[k]
    return x == null ? '' : String(x)
  })
}

module.exports = { fill }
