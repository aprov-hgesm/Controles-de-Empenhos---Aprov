// Shared, deterministic fiscal arithmetic. No I/O or client/server dependencies.
export const FISCAL_SCALE = 10n ** 10n;
const CENT_PRODUCT_SCALE = FISCAL_SCALE ** 2n / 100n;
export function parseFiscalDecimal(value) {
 if ((typeof value !== 'string' && typeof value !== 'number') || !/^\d{1,15}(?:\.\d{1,10})?$/.test(String(value))) return null;
 const [left,right=''] = String(value).split('.');
 return BigInt(left + right.padEnd(10,'0'));
}
// Round once at the original line boundary, not at the unit price.
export function roundFiscalLineCents(quantity, price) {
 return (quantity * price + CENT_PRODUCT_SCALE / 2n) / CENT_PRODUCT_SCALE;
}
export function fiscalLineTotalCents(lines) {
 let total=0n;
 for(const {quantity,price} of lines){
  const q=parseFiscalDecimal(quantity), p=parseFiscalDecimal(price);
  if(q===null||p===null)return null;
  total+=roundFiscalLineCents(q,p);
 }
 return total;
}
export function fiscalTotalMatches(cents,declared) {
 const total=parseFiscalDecimal(declared);
 return cents!==null&&total!==null&&cents*FISCAL_SCALE/100n===total;
}
export function fiscalCentsString(cents) {
 const v=cents.toString().padStart(3,'0');
 return v.slice(0,-2)+'.'+v.slice(-2);
}
// Render nonnegative fixed-point quantities without binary floating point.
export function fiscalDecimalString(value) {
 const v=value.toString().padStart(11,'0');
 const tail=v.slice(-10).replace(/0+$/,'');
 return v.slice(0,-10)+(tail?'.'+tail:'');
}
export function fiscalBalanceString(quantity,received) {
 const q=parseFiscalDecimal(quantity), r=parseFiscalDecimal(received);
 return q===null||r===null||r>q?'':fiscalDecimalString(q-r);
}
