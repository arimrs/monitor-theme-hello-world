const types = new Set(['string', 'text', 'number', 'boolean', 'select'])
export function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

export function fits(field, value) {
  switch (field.type) {
    case 'boolean':
      return typeof value === 'boolean'
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) && value >= field.min && value <= field.max
    case 'select':
      return field.options?.some((option) => option.value === value) ?? false
    case 'string':
    case 'text':
      return typeof value === 'string'
    default:
      return false
  }
}

export function validateManifest(input) {
  const manifest = record(input)
  const errors = []
  for (const name of ['name', 'short', 'description', 'version', 'author', 'url']) {
    if (typeof manifest[name] !== 'string') errors.push(`${name} 必须为字符串`)
  }
  if (!manifest.name?.length || typeof manifest.short !== 'string' || !/^[\w-]+$/.test(manifest.short))
    errors.push('名称或短名无效')
  if (!Array.isArray(manifest.config)) return [...errors, 'config 必须为数组']
  const keys = new Set()
  for (const [index, raw] of manifest.config.entries()) {
    const field = record(raw)
    const path = `config[${index}]`
    if (typeof field.label !== 'string' || !field.label.trim()) errors.push(`${path} 缺少名称`)
    if (field.type === 'title') {
      if (Object.keys(field).some((key) => !['type', 'label'].includes(key))) errors.push(`${path} 标题不能存值`)
      continue
    }
    if (!types.has(field.type)) errors.push(`${path} 类型无效`)
    if (typeof field.key !== 'string' || !field.key.trim() || keys.has(field.key))
      errors.push(`${path} 键名为空或重复`)
    keys.add(field.key)
    if (typeof field.help !== 'string' || !field.help.trim()) errors.push(`${path} 缺少帮助说明`)
    if (
      field.type === 'number' &&
      (!Number.isFinite(field.min) || !Number.isFinite(field.max) || field.min > field.max)
    )
      errors.push(`${path} 范围无效`)
    if (field.type === 'select') {
      const values = new Set()
      if (
        !Array.isArray(field.options) ||
        field.options.length === 0 ||
        field.options.some((rawOption) => {
          const option = record(rawOption)
          const invalid =
            typeof option.value !== 'string' ||
            !option.value.trim() ||
            typeof option.label !== 'string' ||
            values.has(option.value)
          values.add(option.value)
          return invalid
        })
      ) {
        errors.push(`${path} 选项无效`)
        continue
      }
    }
    if (!fits(field, field.default)) errors.push(`${path} 默认值与声明不匹配`)
  }
  return errors
}
