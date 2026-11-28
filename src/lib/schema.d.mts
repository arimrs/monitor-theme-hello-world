export type Field = {
  key: string
  type: 'string' | 'text' | 'number' | 'boolean' | 'select'
  default: string | number | boolean
  label: string
  help: string
  min?: number
  max?: number
  options?: { value: string; label: string }[]
}
export function record(value: unknown): Record<string, unknown>
export function fits(field: Field, value: unknown): boolean
export function validateManifest(input: unknown): string[]
