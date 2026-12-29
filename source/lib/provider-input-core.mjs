import {createHash} from 'node:crypto';
export class ProviderInputError extends Error { constructor(code) { super(code); this.code = code; } }
export function ensure(ok, code) { if (!ok) throw new ProviderInputError(code); }
export function stable(value) {
  if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + stable(value[k])).join(',') + '}';
  ensure(value !== undefined && (typeof value !== 'number' || Number.isFinite(value)), 'invalid_input_json');
  return JSON.stringify(value);
}
export const hashBytes = value => createHash('sha256').update(value).digest('hex');
export const hashValue = value => hashBytes(stable(value));
export const isUuid = value => typeof value === 'string' && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(value);
