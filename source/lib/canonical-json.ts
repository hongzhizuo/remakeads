import {createHash} from 'node:crypto';
// JSONB normalizes object key order. Array order remains meaningful.
export function canonicalJson(value:unknown):string{
 if(Array.isArray(value))return '['+value.map(canonicalJson).join(',')+']';
 if(value!==null&&typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonicalJson((value as Record<string,unknown>)[k])).join(',')+'}';
 return JSON.stringify(value);
}
export const canonicalHash=(value:unknown)=>createHash('sha256').update(canonicalJson(value)).digest('hex');
