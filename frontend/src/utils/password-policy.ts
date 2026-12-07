export const PASSWORD_HINT='8～128 位，包含大写字母、小写字母和特殊字符';
export function passwordError(value:string){
 if([...value].length<8||[...value].length>128)return '密码长度需为 8～128 位';
 if(/[\p{C}\p{Z}]/u.test(value))return '密码不能包含空白或不可见控制字符';
 if(!/[A-Z]/.test(value)||!/[a-z]/.test(value)||!/[\p{P}\p{S}]/u.test(value))return '密码需包含大写字母、小写字母和特殊字符';
 return '';
}
