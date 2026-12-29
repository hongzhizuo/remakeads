/** V3's seven native aspect ratios. Shared by planning, polling and assembly. */
export const VIDEO_GEOMETRIES = Object.freeze({
  '9:16': Object.freeze({width: 720, height: 1280}),
  '16:9': Object.freeze({width: 1280, height: 720}),
  '1:1': Object.freeze({width: 720, height: 720}),
  '4:3': Object.freeze({width: 960, height: 720}),
  '3:4': Object.freeze({width: 720, height: 960}),
  '3:2': Object.freeze({width: 1080, height: 720}),
  '2:3': Object.freeze({width: 720, height: 1080}),
});

export function closestVideoAspectRatio(width, height) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) throw Error('VIDEO_DIMENSIONS_INVALID');
  const ratio = width / height;
  // Keep the source's full width and extend the canvas vertically. The nearest
  // fitting canvas is the widest supported ratio no wider than the source.
  // Sources narrower than 9:16 alone need side padding to retain every pixel.
  return Object.keys(VIDEO_GEOMETRIES).reduce((best, candidate) => {
    const candidateRatio = VIDEO_GEOMETRIES[candidate].width / VIDEO_GEOMETRIES[candidate].height;
    const bestRatio = VIDEO_GEOMETRIES[best].width / VIDEO_GEOMETRIES[best].height;
    return candidateRatio <= ratio && candidateRatio > bestRatio ? candidate : best;
  }, '9:16');
}

/** Older frozen plans have no explicit geometry and retain their portrait canvas. */
export function generationVideoGeometry(spec) {
  const ratios = (spec?.ai_segments ?? []).map(segment => segment.grok_v2?.aspect_ratio).filter(ratio => ratio !== undefined);
  const aspect_ratio = ratios[0] ?? '9:16';
  if (!Object.hasOwn(VIDEO_GEOMETRIES, aspect_ratio) || ratios.some(ratio => ratio !== aspect_ratio)) throw Error('VIDEO_ASPECT_RATIO_INVALID');
  return {aspect_ratio, ...VIDEO_GEOMETRIES[aspect_ratio]};
}

/** Providers may round native dimensions; bind their shape to the frozen request. */
export function providerVideoGeometryMatches(status, geometry) {
  return status.resolution === '720p' && [status.width, status.height].every(value => Number.isInteger(value) && value >= 16 && value <= 4096) &&
    Math.abs(Math.log((status.width / status.height) / (geometry.width / geometry.height))) <= 0.02;
}

export function receiptVideoGeometryMatches(receipt) {
  try {
    const expected = generationVideoGeometry(receipt.input_manifest?.spec);
    return receipt.width === expected.width && receipt.height === expected.height;
  } catch { return false; }
}
