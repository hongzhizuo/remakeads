/** MadeInRed public /v1/videos contract 3. Source: the 2026-11-10 guide and
 * capabilities, captured in ops/grok-v3-20261111. No transport or retries. */
export const GROK_V3_CAPABILITY_VERSION = 'madeinred-grok-v3-2026-11-10.4';
export const GROK_V3_LIMITS = Object.freeze({
  maxReferenceImages: 14, maxKeyframes: 4, maxTotalImages: 20,
  maxImageBytes: 8 * 1024 * 1024, maxImagesBytes: 24 * 1024 * 1024,
  maxJsonBytes: 34 * 1024 * 1024, maxPromptCodePoints: 2000,
  maxMetadataKeys: 16, maxMetadataBytes: 4096,
});
export const GROK_V3_PRICING = Object.freeze({
  source: 'https://api.madeinred.com/assets/madeinred-video/grok-bot-video.md',
  checked_at: '2026-11-11', contract_version: '3',
  usd_per_second: Object.freeze({'480p': 0.08, '720p': 0.14, '1080p': 0.25}),
  usd_per_image: 0.01,
});
const roles = ['product', 'character', 'scene', 'style', 'general'];
const modes = ['text-to-video', 'image-to-video', 'first-last-frame', 'reference-to-video', 'keyframes-to-video', 'last-frame-to-video'];
const mimeTypes = ['image/jpeg', 'image/png', 'image/webp'];
const requestKeys = ['model', 'contract_version', 'mode', 'prompt', 'first_frame', 'last_frame',
  'reference_images', 'keyframes', 'duration_seconds', 'aspect_ratio', 'resolution', 'filename', 'metadata'];
function check(ok, code, field) {
  if (!ok) throw Object.assign(new Error(`grok_v3_${code}: ${field}`), {code: `grok_v3_${code}`, field});
}
/** Integer microdollars avoid floating-point ceil adding a spurious microdollar. */
export function grokV3Exposure(seconds, images, multiplier, resolution = '720p') {
  check(Number.isInteger(seconds) && seconds >= 1 && seconds <= 15, 'duration_invalid', 'duration_seconds');
  check(Number.isInteger(images) && images >= 0 && images <= 20, 'image_count_invalid', 'images');
  check(Number.isFinite(multiplier) && multiplier > 0 && Object.hasOwn(GROK_V3_PRICING.usd_per_second, resolution), 'pricing_invalid', 'pricing');
  const amount = Math.ceil((Math.round(GROK_V3_PRICING.usd_per_second[resolution] * 1e6) * seconds
    + Math.round(GROK_V3_PRICING.usd_per_image * 1e6) * images) * multiplier);
  check(Number.isSafeInteger(amount) && amount > 0, 'pricing_invalid', 'pricing');
  return amount;
}
function keys(value, allowed, field) {
  check(value !== null && typeof value === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value)), 'object_required', field);
  const result = Reflect.ownKeys(value);
  check(result.every(key => typeof key === 'string' && Object.prototype.propertyIsEnumerable.call(value, key)
    && (!allowed || allowed.includes(key))), 'unknown_field', field);
  return result;
}
function metadata(value) {
  check(keys(value, null, 'metadata').length <= GROK_V3_LIMITS.maxMetadataKeys, 'metadata_keys_limit', 'metadata');
  const ancestors = new Set();
  const visit = entry => {
    if (entry === null || ['string', 'boolean'].includes(typeof entry)) return;
    if (typeof entry === 'number') return check(Number.isFinite(entry), 'metadata_json_invalid', 'metadata');
    check(typeof entry === 'object' && !ancestors.has(entry), 'metadata_json_invalid', 'metadata');
    ancestors.add(entry);
    if (Array.isArray(entry)) {
      check(Object.keys(entry).length === entry.length && Reflect.ownKeys(entry).length === entry.length + 1, 'metadata_json_invalid', 'metadata');
      for (const item of entry) visit(item);
    } else for (const key of keys(entry, null, 'metadata')) visit(entry[key]);
    ancestors.delete(entry);
  };
  visit(value);
  check(Buffer.byteLength(JSON.stringify(value)) <= GROK_V3_LIMITS.maxMetadataBytes, 'metadata_bytes_limit', 'metadata');
}
function wireImage(image, reference, field) {
  keys(image, reference ? ['base64', 'mime_type', 'id', 'role'] : ['base64', 'mime_type'], field);
  check(mimeTypes.includes(image.mime_type), 'image_mime_invalid', field);
  if (reference && Object.hasOwn(image, 'id')) check(typeof image.id === 'string' && image.id.trim().length > 0, 'reference_id_invalid', field);
  if (reference && Object.hasOwn(image, 'role')) check(roles.includes(image.role), 'reference_role_invalid', field);
  const encoded = image.base64;
  check(typeof encoded === 'string' && encoded.length > 0, 'image_base64_invalid', field);
  check(encoded.length <= 4 * Math.ceil(GROK_V3_LIMITS.maxImageBytes / 3), 'image_bytes_limit', field);
  check(encoded.length % 4 === 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(encoded), 'image_base64_invalid', field);
  const bytes = Buffer.from(encoded, 'base64');
  check(bytes.length > 0 && bytes.length <= GROK_V3_LIMITS.maxImageBytes, 'image_bytes_limit', field);
  check(bytes.toString('base64') === encoded, 'image_base64_invalid', field);
  return bytes.length;
}
export function validateGrokV3Request(request) {
  keys(request, requestKeys, 'request');
  check(request.model === 'grok-bot-video', 'model_invalid', 'model');
  check(request.contract_version === '3', 'contract_version_invalid', 'contract_version');
  const seconds = Object.hasOwn(request, 'duration_seconds') ? request.duration_seconds : 6;
  const resolution = Object.hasOwn(request, 'resolution') ? request.resolution : '480p';
  check(Number.isInteger(seconds) && seconds >= 1 && seconds <= 15, 'duration_invalid', 'duration_seconds');
  check(['480p', '720p', '1080p'].includes(resolution), 'resolution_invalid', 'resolution');
  if (Object.hasOwn(request, 'aspect_ratio')) check(['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3'].includes(request.aspect_ratio), 'aspect_ratio_invalid', 'aspect_ratio');
  const first = Object.hasOwn(request, 'first_frame'), last = Object.hasOwn(request, 'last_frame');
  if (Object.hasOwn(request, 'prompt')) check(typeof request.prompt === 'string' && request.prompt.trim().length > 0
    && request.prompt.length <= 4000 && [...request.prompt].length <= 2000, 'prompt_invalid', 'prompt');
  else check(first, 'prompt_required', 'prompt');
  const refs = Object.hasOwn(request, 'reference_images') ? request.reference_images : [];
  const frames = Object.hasOwn(request, 'keyframes') ? request.keyframes : [];
  check(Array.isArray(refs) && refs.length <= 14, 'reference_images_invalid', 'reference_images');
  check(Array.isArray(frames) && frames.length <= 4, 'keyframes_invalid', 'keyframes');
  const count = Number(first) + Number(last) + refs.length + frames.length;
  check(count <= 20, 'image_count_invalid', 'request');
  if (Object.hasOwn(request, 'mode')) {
    const mode = request.mode;
    check(modes.includes(mode), 'mode_invalid', 'mode');
    const match = mode === 'text-to-video' ? count === 0
      : mode === 'image-to-video' ? first && !last
      : mode === 'first-last-frame' ? first && last
      : mode === 'last-frame-to-video' ? last && !first
      : mode === 'reference-to-video' ? !first && !last && refs.length > 0
      : !first && !last && frames.length > 0;
    check(match, 'frame_combination_invalid', 'mode');
  }
  check(resolution !== '1080p' || !last && refs.length === 0 && frames.length === 0, 'resolution_combination_invalid', 'resolution');
  let bytes = 0;
  if (first) bytes += wireImage(request.first_frame, false, 'first_frame');
  if (last) bytes += wireImage(request.last_frame, false, 'last_frame');
  const ids = new Set();
  for (const [index, image] of refs.entries()) {
    bytes += wireImage(image, true, `reference_images[${index}]`);
    if (Object.hasOwn(image, 'id')) {
      check(!ids.has(image.id), 'reference_id_duplicate', 'reference_images');
      ids.add(image.id);
    }
    check(bytes <= GROK_V3_LIMITS.maxImagesBytes, 'images_bytes_limit', 'request');
  }
  for (const [index, frame] of frames.entries()) {
    keys(frame, ['image', 'timestamp_s'], `keyframes[${index}]`);
    check(typeof frame.timestamp_s === 'number' && Number.isFinite(frame.timestamp_s)
      && frame.timestamp_s > 0 && frame.timestamp_s < seconds, 'keyframe_timestamp_invalid', 'keyframes');
    bytes += wireImage(frame.image, false, `keyframes[${index}].image`);
    check(bytes <= GROK_V3_LIMITS.maxImagesBytes, 'images_bytes_limit', 'request');
  }
  check(bytes <= GROK_V3_LIMITS.maxImagesBytes, 'images_bytes_limit', 'request');
  if (Object.hasOwn(request, 'filename')) check(typeof request.filename === 'string' && request.filename.trim().length > 0
    && !/[\\/\x00-\x1f\x7f]/.test(request.filename), 'filename_invalid', 'filename');
  if (Object.hasOwn(request, 'metadata')) metadata(request.metadata);
  check(Buffer.byteLength(JSON.stringify(request)) <= GROK_V3_LIMITS.maxJsonBytes, 'json_bytes_limit', 'request');
  return request;
}
function encode(image, reference, field) {
  keys(image, reference ? ['bytes', 'mime', 'id', 'role'] : ['bytes', 'mime'], field);
  check(Buffer.isBuffer(image.bytes) && image.bytes.length > 0 && image.bytes.length <= GROK_V3_LIMITS.maxImageBytes, 'image_bytes_limit', field);
  return {...(Object.hasOwn(image, 'id') ? {id: image.id} : {}), ...(Object.hasOwn(image, 'role') ? {role: image.role} : {}),
    mime_type: image.mime, base64: image.bytes.toString('base64')};
}
export function buildGrokV3Request(options) {
  keys(options, ['mode', 'prompt', 'firstFrame', 'lastFrame', 'referenceImages', 'keyframes',
    'durationSeconds', 'aspectRatio', 'resolution', 'filename', 'metadata'], 'options');
  const refs = Object.hasOwn(options, 'referenceImages') ? options.referenceImages : [];
  const frames = Object.hasOwn(options, 'keyframes') ? options.keyframes : [];
  check(Array.isArray(refs) && refs.length <= 14, 'reference_images_invalid', 'referenceImages');
  check(Array.isArray(frames) && frames.length <= 4, 'keyframes_invalid', 'keyframes');
  for (const frame of frames) keys(frame, ['image', 'timestamp_s'], 'keyframes');
  const images = [...(Object.hasOwn(options, 'firstFrame') ? [options.firstFrame] : []),
    ...(Object.hasOwn(options, 'lastFrame') ? [options.lastFrame] : []), ...refs, ...frames.map(frame => frame.image)];
  check(images.length <= 20, 'image_count_invalid', 'images');
  let bytes = 0;
  for (const image of images) {
    check(Buffer.isBuffer(image?.bytes) && image.bytes.length > 0 && image.bytes.length <= GROK_V3_LIMITS.maxImageBytes, 'image_bytes_limit', 'images');
    bytes += image.bytes.length;
  }
  check(bytes <= GROK_V3_LIMITS.maxImagesBytes, 'images_bytes_limit', 'images');
  const request = {model: 'grok-bot-video', contract_version: '3',
    duration_seconds: Object.hasOwn(options, 'durationSeconds') ? options.durationSeconds : 6,
    resolution: Object.hasOwn(options, 'resolution') ? options.resolution : '480p'};
  for (const [option, wire] of [['mode', 'mode'], ['prompt', 'prompt'], ['aspectRatio', 'aspect_ratio'], ['filename', 'filename'], ['metadata', 'metadata']]) {
    if (Object.hasOwn(options, option)) request[wire] = options[option];
  }
  if (Object.hasOwn(options, 'firstFrame')) request.first_frame = encode(options.firstFrame, false, 'firstFrame');
  if (Object.hasOwn(options, 'lastFrame')) request.last_frame = encode(options.lastFrame, false, 'lastFrame');
  request.reference_images = refs.map((image, index) => encode(image, true, `referenceImages[${index}]`));
  request.keyframes = frames.map((frame, index) => ({image: encode(frame.image, false, `keyframes[${index}].image`), timestamp_s: frame.timestamp_s}));
  return validateGrokV3Request(request);
}
