import { today, type RecordItem, type Store } from './model'
import { generatePassword, passwordGroups } from '../src/utils/credentials'

export const fields = ['username', 'password'] as const
export type LoginField = (typeof fields)[number]
export const names = { username: '账号', password: '密码' }
export const activeLogin = (r: RecordItem) =>
  !r.deleted_at && !r.archived_at && !['设备 / 门锁', '银行支付密码'].includes(r.data.usage)
export const loginType = (r: RecordItem) => ['account', 'exchange', 'vps'].includes(r.category)
export const fillAccount = (r: RecordItem) => activeLogin(r) && r.category === 'account'
export function fillLabel(r: RecordItem) {
  const group = r.group?.trim()
  return group && group.toLowerCase() !== r.title.trim().toLowerCase() ? r.title + ' · ' + group : r.title
}
export function availableFields(source: RecordItem) {
  if (!fillAccount(source)) return []
  return fields.filter((k) => source.quickFill?.includes(k) && !!String(source.data[k] ?? '').trim())
}
export function setPermission(row: RecordItem, key: LoginField, allowed: boolean) {
  const selected = new Set(row.quickFill)
  if (allowed && fillAccount(row) && String(row.data[key] ?? '').trim()) selected.add(key)
  else selected.delete(key)
  if (selected.size) row.quickFill = [...selected]
  else delete row.quickFill
}
// 在实际填入时重新检查允许范围。目标只得到这次选中的值。
export function copyLogin(target: RecordItem, source: RecordItem, keys: LoginField[]) {
  const allowed = availableFields(source)
  if (
    !fillAccount(target) ||
    target.key === source.key ||
    !keys.length ||
    keys.some((k) => !allowed.includes(k))
  )
    throw Error('请选择已允许填入的其他账号和字段')
  if (keys.includes('password') && target.pendingPassword) throw Error('请先确认或放弃待改密码')
  for (const key of keys) target.data[key] = String(source.data[key])
}
export function validateCredentials(db: Store) {
  for (const r of db.items) {
    if (
      r.pendingPassword !== undefined &&
      (!loginType(r) ||
        typeof r.pendingPassword !== 'string' ||
        !r.pendingPassword ||
        r.pendingPassword.length > 128)
    )
      throw Error('待确认密码格式不正确')
    if (
      r.quickFill !== undefined &&
      (!Array.isArray(r.quickFill) ||
        r.quickFill.length > 2 ||
        r.quickFill.some((k) => !fields.includes(k)) ||
        new Set(r.quickFill).size !== r.quickFill.length ||
        r.quickFill.length !== availableFields(r).length)
    )
      throw Error('快捷填入范围无效')
  }
}
export function commitLogin(old: RecordItem | undefined, next: RecordItem) {
  if (!loginType(next)) return
  const permissions = availableFields(next)
  if (permissions.length) next.quickFill = permissions
  else delete next.quickFill
  if (!old) return
  if (
    next.pendingPassword &&
    !next.deleted_at &&
    !next.archived_at &&
    (!activeLogin(next) || old.data.password !== next.data.password)
  )
    throw Error('请先保留当前密码，确认改密后再修改')
  if (old.data.password !== next.data.password) {
    if (!next.data.password) delete next.data.changed_at
    else if (old.pendingPassword || old.data.changed_at === next.data.changed_at)
      next.data.changed_at = today()
  }
}
export function finishPassword(row: RecordItem, accept: boolean) {
  if (!row.pendingPassword) throw Error('没有待确认的密码')
  if (accept) {
    row.data.password = row.pendingPassword
  }
  delete row.pendingPassword
}

export type Pool = keyof typeof passwordGroups
export function randomPassword(size: number, selected: Pool[], exclude: boolean) {
  return generatePassword(
    size,
    selected.map((k) => (exclude ? passwordGroups[k].replace(/[0OoIl1|]/g, '') : passwordGroups[k])),
  )
}
export function strength(p: string) {
  const count = [/[a-z]/, /[A-Z]/, /\d/, /[^a-zA-Z0-9]/].filter((re) => re.test(p)).length
  if (
    p.length < 12 ||
    new Set(p).size < 6 ||
    /(password|qwerty|123456|abcdef|admin|letmein)/i.test(p) ||
    /^(.{1,8})\1+$/.test(p)
  )
    return '弱'
  return p.length >= 16 && count >= 3 ? '强' : '一般'
}
type Entry = { key: string; title: string }
export function securityReport(db: Store, now = Date.now()) {
  const thisDay = Date.parse(today(new Date(now)))
  const counts = new Map<string, number>()
  const report = {
    pending: [] as Entry[],
    duplicate: [] as Entry[],
    weak: [] as Entry[],
    old: [] as Entry[],
    unknown: [] as Entry[],
    independent: 0,
    total: 0,
  }
  const logins = db.items.filter((r) => loginType(r) && activeLogin(r))
  for (const r of logins) {
    const p = String(r.data.password || '')
    if (p) counts.set(p, (counts.get(p) || 0) + 1)
  }
  for (const r of logins) {
    const label = { key: r.key, title: r.title }
    if (r.pendingPassword) report.pending.push(label)
    const p = String(r.data.password || '')
    if (!p) continue
    report.total++
    if (counts.get(p)! > 1) report.duplicate.push(label)
    else report.independent++
    if (strength(p) === '弱') report.weak.push(label)
    const changed = Date.parse(String(r.data.changed_at || ''))
    if (!Number.isFinite(changed)) report.unknown.push(label)
    else if (thisDay - changed >= 365 * 86400000) report.old.push(label)
  }
  return report
}
