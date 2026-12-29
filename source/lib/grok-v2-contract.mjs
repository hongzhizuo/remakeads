/** Pure wire contract for the public /v1/videos v2 endpoint.
 * Source: live capabilities and quickstart, adapter revision 2026-10-23.1.
 * This module performs no network calls, retries, image editing or prompt rewriting.
 * A supported input combination is not evidence of a successful generated video.
 */
export const GROK_V2_LIMITS = Object.freeze({
  maxTotalImages: 14,
  maxImageBytes: 8 * 1024 * 1024,
  maxImagesBytes: 24 * 1024 * 1024,
  maxJsonBytes: 34 * 1024 * 1024,
  maxPromptCodePoints: 2000,
  maxMetadataKeys: 16,
  maxMetadataBytes: 4096,
});

export const GROK_V2_REFERENCE_ROLES = Object.freeze(['product', 'character', 'scene', 'style', 'general']);
const MODES = ['image-to-video', 'first-last-frame', 'reference-to-video'];
const MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const REQUEST_KEYS = [
  'model', 'contract_version', 'mode', 'prompt', 'first_frame', 'last_frame',
  'reference_images', 'duration_seconds', 'aspect_ratio', 'resolution', 'metadata',
];

function requireValue(condition, code, field) {
  if (!condition) {
    const error = new Error(`grok_v2_${code}: ${field}`);
    error.code = `grok_v2_${code}`;
    error.field = field;
    throw error;
  }
}

function objectKeys(value, allowed, field) {
  requireValue(value !== null && typeof value === 'object'
    && [Object.prototype, null].includes(Object.getPrototypeOf(value)), 'object_required', field);
  const keys = Reflect.ownKeys(value);
  requireValue(keys.every(key => typeof key === 'string'
    && Object.prototype.propertyIsEnumerable.call(value, key)
    && (!allowed || allowed.includes(key))), 'unknown_field', field);
  return keys;
}

function validateMetadata(metadata) {
  const keys = objectKeys(metadata, null, 'metadata');
  requireValue(keys.length <= GROK_V2_LIMITS.maxMetadataKeys, 'metadata_keys_limit', 'metadata');
  const ancestors = new Set();
  const visit = value => {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
    if (typeof value === 'number') {
      requireValue(Number.isFinite(value), 'metadata_json_invalid', 'metadata');
      return;
    }
    requireValue(typeof value === 'object' && !ancestors.has(value), 'metadata_json_invalid', 'metadata');
    ancestors.add(value);
    if (Array.isArray(value)) {
      // Sparse arrays and extra array properties do not survive JSON faithfully.
      requireValue(Object.keys(value).length === value.length
        && Reflect.ownKeys(value).length === value.length + 1, 'metadata_json_invalid', 'metadata');
      for (let index = 0; index < value.length; index++) visit(value[index]);
    } else {
      for (const key of objectKeys(value, null, 'metadata')) visit(value[key]);
    }
    ancestors.delete(value);
  };
  let serialized;
  try {
    serialized = JSON.stringify(metadata);
    requireValue(Buffer.byteLength(serialized) <= GROK_V2_LIMITS.maxMetadataBytes, 'metadata_bytes_limit', 'metadata');
    visit(metadata);
  } catch (error) {
    if (error?.code?.startsWith('grok_v2_')) throw error;
    requireValue(false, 'metadata_json_invalid', 'metadata');
  }
}

function validateWireImage(image, reference, field) {
  objectKeys(image, reference ? ['base64', 'mime_type', 'id', 'role'] : ['base64', 'mime_type'], field);
  requireValue(MIME_TYPES.includes(image.mime_type), 'image_mime_invalid', `${field}.mime_type`);
  if (reference) {
    requireValue(typeof image.id === 'string' && image.id.trim().length > 0, 'reference_id_invalid', `${field}.id`);
    requireValue(GROK_V2_REFERENCE_ROLES.includes(image.role), 'reference_role_invalid', `${field}.role`);
  }
  const encoded = image.base64;
  requireValue(typeof encoded === 'string' && encoded.length > 0, 'image_base64_invalid', `${field}.base64`);
  requireValue(encoded.length <= 4 * Math.ceil(GROK_V2_LIMITS.maxImageBytes / 3), 'image_bytes_limit', field);
  // Buffer.from is deliberately permissive; explicitly reject whitespace, data URLs,
  // URL-safe encodings and malformed/noncanonical padding before accepting bytes.
  requireValue(encoded.length % 4 === 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(encoded), 'image_base64_invalid', `${field}.base64`);
  const bytes = Buffer.from(encoded, 'base64');
  requireValue(bytes.length > 0 && bytes.length <= GROK_V2_LIMITS.maxImageBytes, 'image_bytes_limit', field);
  requireValue(bytes.toString('base64') === encoded, 'image_base64_invalid', `${field}.base64`);
  return bytes.length;
}

/** Validate the actual public wire body without changing it or accepting legacy aliases.
 * Image MIME declaration and byte encoding are checked here; media decoding remains
 * the responsibility of the asset pipeline and upstream image validation.
 */
export function validateGrokV2Request(request) {
  objectKeys(request, REQUEST_KEYS, 'request');
  requireValue(request.model === 'grok-bot-video', 'model_invalid', 'model');
  requireValue(request.contract_version === '2', 'contract_version_invalid', 'contract_version');
  requireValue(MODES.includes(request.mode), 'mode_invalid', 'mode');
  requireValue(typeof request.prompt === 'string' && request.prompt.trim().length > 0
    && request.prompt.length <= GROK_V2_LIMITS.maxPromptCodePoints * 2
    && [...request.prompt].length <= GROK_V2_LIMITS.maxPromptCodePoints, 'prompt_invalid', 'prompt');
  requireValue(['9:16', '16:9'].includes(request.aspect_ratio), 'aspect_ratio_invalid', 'aspect_ratio');
  requireValue(['480p', '720p'].includes(request.resolution), 'resolution_invalid', 'resolution');
  const refs = Object.hasOwn(request, 'reference_images') ? request.reference_images : [];
  requireValue(Array.isArray(refs), 'reference_images_invalid', 'reference_images');
  const hasFirst = Object.hasOwn(request, 'first_frame');
  const hasLast = Object.hasOwn(request, 'last_frame');
  const endpointsMatch = request.mode === 'image-to-video' ? hasFirst && !hasLast
    : request.mode === 'first-last-frame' ? hasFirst && hasLast : !hasFirst && !hasLast;
  requireValue(endpointsMatch, 'frame_combination_invalid', 'mode');
  const totalImages = Number(hasFirst) + Number(hasLast) + refs.length;
  requireValue(totalImages >= 1 && totalImages <= GROK_V2_LIMITS.maxTotalImages, 'image_count_invalid', 'reference_images');
  const seconds = request.duration_seconds;
  requireValue(Number.isInteger(seconds) && (refs.length ? seconds >= 1 && seconds <= 10 : seconds === 6),
    'duration_invalid', 'duration_seconds');
  let bytes = 0;
  if (hasFirst) bytes += validateWireImage(request.first_frame, false, 'first_frame');
  if (hasLast) bytes += validateWireImage(request.last_frame, false, 'last_frame');
  const ids = new Set();
  for (let index = 0; index < refs.length; index++) {
    bytes += validateWireImage(refs[index], true, `reference_images[${index}]`);
    requireValue(!ids.has(refs[index].id), 'reference_id_duplicate', 'reference_images');
    ids.add(refs[index].id);
    requireValue(bytes <= GROK_V2_LIMITS.maxImagesBytes, 'images_bytes_limit', 'request');
  }
  requireValue(bytes <= GROK_V2_LIMITS.maxImagesBytes, 'images_bytes_limit', 'request');
  if (Object.hasOwn(request, 'metadata')) validateMetadata(request.metadata);
  requireValue(Buffer.byteLength(JSON.stringify(request)) <= GROK_V2_LIMITS.maxJsonBytes, 'json_bytes_limit', 'request');
  return request;
}

function encodeImage(image, reference, field) {
  objectKeys(image, reference ? ['bytes', 'mime', 'id', 'role'] : ['bytes', 'mime'], field);
  requireValue(Buffer.isBuffer(image.bytes) && image.bytes.length > 0
    && image.bytes.length <= GROK_V2_LIMITS.maxImageBytes, 'image_bytes_limit', field);
  requireValue(MIME_TYPES.includes(image.mime), 'image_mime_invalid', `${field}.mime`);
  return {
    ...(reference ? {id: image.id, role: image.role} : {}),
    mime_type: image.mime,
    base64: image.bytes.toString('base64'),
  };
}

/** Serialize private, already-authorized image buffers. Roles stay in receipt metadata;
 * callers must write any required visual instruction explicitly in the prompt.
 * Public POST idempotency is unsupported; this builder does not imply a retry policy.
 */
export function buildGrokV2Request(options) {
  objectKeys(options, ['mode', 'prompt', 'durationSeconds', 'aspectRatio', 'resolution',
    'firstFrame', 'lastFrame', 'referenceImages', 'metadata'], 'options');
  const {mode, prompt, durationSeconds, aspectRatio = '9:16', resolution = '720p', referenceImages = []} = options;
  requireValue(Array.isArray(referenceImages), 'reference_images_invalid', 'referenceImages');
  const inputs = [...(Object.hasOwn(options, 'firstFrame') ? [options.firstFrame] : []),
    ...(Object.hasOwn(options, 'lastFrame') ? [options.lastFrame] : []), ...referenceImages];
  requireValue(inputs.length >= 1 && inputs.length <= GROK_V2_LIMITS.maxTotalImages, 'image_count_invalid', 'referenceImages');
  // Reject oversized batches before allocating any base64 strings.
  let imageBytes = 0;
  for (const image of inputs) {
    requireValue(Buffer.isBuffer(image?.bytes) && image.bytes.length > 0
      && image.bytes.length <= GROK_V2_LIMITS.maxImageBytes, 'image_bytes_limit', 'images');
    imageBytes += image.bytes.length;
  }
  requireValue(imageBytes <= GROK_V2_LIMITS.maxImagesBytes, 'images_bytes_limit', 'images');
  const request = {
    model: 'grok-bot-video',
    contract_version: '2',
    mode,
    prompt,
    ...(Object.hasOwn(options, 'firstFrame') ? {first_frame: encodeImage(options.firstFrame, false, 'firstFrame')} : {}),
    ...(Object.hasOwn(options, 'lastFrame') ? {last_frame: encodeImage(options.lastFrame, false, 'lastFrame')} : {}),
    reference_images: referenceImages.map((image, index) => encodeImage(image, true, `referenceImages[${index}]`)),
    duration_seconds: durationSeconds,
    aspect_ratio: aspectRatio,
    resolution,
    ...(Object.hasOwn(options, 'metadata') ? {metadata: options.metadata} : {}),
  };
  return validateGrokV2Request(request);
}
