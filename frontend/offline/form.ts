import type { RecordItem } from './model'
const essential = {
  account: 'usage platform username password channel website bound_contact',
  card: 'product bank holder_name number',
  phone: 'phone carrier sim activated due',
  document: 'document_type holder_name document_number valid_from expiry_date',
  address: 'holder region state city district street zip',
  insurance: 'company productName insurance_type policy_number insured_person renewal_date',
  anniversary: 'person date calendar',
  contract: 'subject party_a party_b end_date',
  exchange: 'platform username password uid',
  vps: 'provider publicIP user port password renew',
  wallet: 'walletApp network seed',
  note: 'content',
  matter: 'matter_type owner deadline steps',
}
export function hasDeadline(r: RecordItem) {
  const d = r.data
  return (
    (r.category === 'document' && d.expiry_date) ||
    (r.category === 'phone' && (d.days || d.due)) ||
    (r.category === 'vps' && d.renew)
  )
}
export function primaryFields(r: RecordItem) {
  const d = r.data
  let keys = essential[r.category]
  if (r.category === 'account') {
    if (d.usage === '银行支付密码') keys = 'usage platform password'
    if (d.usage === '证券') keys += ' securityId fundId marketId'
    if (d.usage === '设备 / 门锁') keys = 'usage device password adminCode'
  }
  if (r.category === 'document' && /驾驶|行驶/.test(d.document_type || ''))
    keys += ' vehicle_plate vehicle_type vin'
  if (r.category === 'phone') {
    if (d.sim === 'eSIM') keys += ' iccid activationCode'
    if (d.due) keys += ' renewal'
  }
  if (r.category === 'card') {
    if (d.product === 'U卡') keys += ' form network currency expiry cvv billing funding asset'
    if (d.product === '信用卡' || d.product === '预付卡' || d.form === '虚拟卡') keys += ' expiry cvv billing'
    if (d.product === '借记卡') keys += ' region'
    if (['综合账户', '多币种账户'].includes(d.product)) keys = 'product bank holder_name region accountNo'
  }
  if (r.category === 'address' && d.region && !/中国大陆|^中国$/.test(d.region)) keys += ' line2'
  if (hasDeadline(r)) keys += ' advance time'
  return new Set(keys.split(' '))
}
export const reminderDetail = (key: string) => key === 'advance' || key === 'time'
