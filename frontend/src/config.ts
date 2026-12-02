export const API_BASE = import.meta.env.VITE_API_BASE || "http://127.0.0.1:8000";

export const categories = {
  insurance: { name: "保险信息", icon: "保", description: "保单、保费和保障期限", color: "#2563eb" },
  account: { name: "账号密码", icon: "密", description: "软件账号、密码和恢复信息", color: "#7c3aed" },
  document: { name: "个人证件", icon: "证", description: "身份证、护照等证件", color: "#059669" },
  anniversary: { name: "纪念日", icon: "念", description: "生日、周年与重要日期", color: "#db2777" },
  matter: { name: "关键事项", icon: "事", description: "待办、合同与重要安排", color: "#ea580c" },
  note: { name: "私密笔记", icon: "记", description: "其他需要妥善保存的信息", color: "#475569" },
  card: { name: "银行卡", icon: "卡", description: "银行卡、持卡人和银行信息", color: "#0e7490" },
} as const;
export type Category = keyof typeof categories;
export interface FieldDefinition { key: string; label: string; placeholder: string; type?: "text" | "password" | "date" | "number" | "textarea" }
export const fields: Record<Category, FieldDefinition[]> = {
  card: [{key:"bank",label:"开户银行",placeholder:"请输入银行名称"},{key:"holder_name",label:"持卡人",placeholder:"请输入持卡人姓名"},{key:"number",label:"卡号",placeholder:"请输入银行卡号",type:"password"},{key:"expiry",label:"有效期",placeholder:"例如：12/30"},{key:"cvv",label:"安全码",placeholder:"选填",type:"password"},{key:"pin",label:"取款密码",placeholder:"选填",type:"password"},{key:"notes",label:"备注",placeholder:"其他信息",type:"textarea"}],
  insurance: [
    {key:"company",label:"保险公司",placeholder:"例如：中国平安"},{key:"policy_number",label:"保单号",placeholder:"请输入保单号"},{key:"policy_holder",label:"投保人",placeholder:"请输入姓名"},{key:"insured_person",label:"被保险人",placeholder:"请输入姓名"},{key:"beneficiary",label:"受益人",placeholder:"请输入姓名"},{key:"insurance_type",label:"保险类型",placeholder:"例如：医疗险"},{key:"coverage",label:"保额（元）",placeholder:"请输入保额",type:"number"},{key:"premium",label:"保费（元）",placeholder:"请输入保费",type:"number"},{key:"start_date",label:"生效日期",placeholder:"YYYY-MM-DD",type:"date"},{key:"end_date",label:"到期日期",placeholder:"YYYY-MM-DD",type:"date"},{key:"renewal_date",label:"下次续费日",placeholder:"YYYY-MM-DD",type:"date"},{key:"contact",label:"联系人/电话",placeholder:"代理人或客服电话"},{key:"notes",label:"理赔说明/备注",placeholder:"其他重要信息",type:"textarea"}],
  account: [{key:"platform",label:"软件/网站",placeholder:"例如：邮箱"},{key:"username",label:"账号",placeholder:"请输入账号"},{key:"password",label:"密码",placeholder:"请输入密码",type:"password"},{key:"website",label:"网址",placeholder:"https://example.com"},{key:"bound_contact",label:"绑定手机/邮箱",placeholder:"请输入绑定信息"},{key:"two_factor",label:"二次验证/恢复码",placeholder:"请输入恢复说明"},{key:"changed_at",label:"密码修改日期",placeholder:"YYYY-MM-DD",type:"date"},{key:"notes",label:"备注",placeholder:"其他信息",type:"textarea"}],
  document: [{key:"document_type",label:"证件类型",placeholder:"例如：身份证"},{key:"document_number",label:"证件号码",placeholder:"请输入号码"},{key:"holder_name",label:"持有人",placeholder:"请输入姓名"},{key:"issue_authority",label:"签发机关",placeholder:"请输入签发机关"},{key:"issue_date",label:"签发日期",placeholder:"YYYY-MM-DD",type:"date"},{key:"expiry_date",label:"有效期至",placeholder:"YYYY-MM-DD",type:"date"},{key:"notes",label:"备注",placeholder:"其他信息",type:"textarea"}],
  anniversary: [{key:"person",label:"关联人物",placeholder:"请输入姓名"},{key:"date",label:"日期",placeholder:"YYYY-MM-DD",type:"date"},{key:"calendar",label:"历法",placeholder:"阳历（当前版本）"},{key:"gift_ideas",label:"礼物想法",placeholder:"可选",type:"textarea"},{key:"notes",label:"备注",placeholder:"记录值得纪念的内容",type:"textarea"}],
  matter: [{key:"matter_type",label:"事项类型",placeholder:"证件到期、合同续签等"},{key:"owner",label:"负责人",placeholder:"请输入负责人"},{key:"status",label:"状态",placeholder:"待处理/进行中/已完成"},{key:"deadline",label:"截止日期",placeholder:"YYYY-MM-DD",type:"date"},{key:"contact",label:"联系人",placeholder:"联系人和电话"},{key:"steps",label:"办理步骤",placeholder:"请输入办理说明",type:"textarea"},{key:"notes",label:"备注",placeholder:"其他信息",type:"textarea"}],
  note: [{key:"content",label:"正文",placeholder:"请输入私密内容",type:"textarea"},{key:"tags",label:"标签",placeholder:"多个标签用逗号分隔"},{key:"notes",label:"补充说明",placeholder:"可选",type:"textarea"}],
};
