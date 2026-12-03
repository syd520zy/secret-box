import type { Item } from '../api';
const fields:Record<string,string[]>={insurance:['company','policy_holder','insured_person','policy_number'],account:['platform','username'],document:['document_type','holder_name'],anniversary:['person'],matter:['matter_type','owner'],note:[],card:['bank','holder_name'],contract:['contract_type','number','party_a','party_b','subject']};
export function matchesSearch(item:Pick<Item,'title'|'category'|'data'>,keyword:string):boolean{
  return [item.title,...(fields[item.category]||[]).map(key=>item.data[key]||'')].join(' ').toLocaleLowerCase().includes(keyword.trim().toLocaleLowerCase());
}
