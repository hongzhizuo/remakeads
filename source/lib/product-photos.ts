import {z} from 'zod';

export const productPhotoRoles = ['main', 'angle', 'detail', 'in_use', 'other'] as const;
export type ProductPhotoRole = typeof productPhotoRoles[number];
export const productPhotosSchema = z.array(z.object({
  asset_id: z.uuid(),
  role: z.enum(productPhotoRoles),
}).strict()).max(14).superRefine((photos, ctx) => {
  if (new Set(photos.map(photo => photo.asset_id)).size !== photos.length)
    ctx.addIssue({code: 'custom', message: 'Each product photo can only be added once.'});
  if (photos.filter(photo => photo.role === 'main').length > 1)
    ctx.addIssue({code: 'custom', message: 'Choose one main product photo.'});
});
export type ProductPhoto = z.infer<typeof productPhotosSchema>[number];
// Keep the legacy schema for immutable snapshots; current customer inputs
// have one photo per product/person, with the same rule on the API and UI.
export const singleReferencePhotosSchema = productPhotosSchema.max(1, 'Use one photo per reference.');
type PhotoProduct = {photos?: ProductPhoto[]};

/** Missing preferences are legacy products. An explicit empty list removes
 * references from new remakes without deleting media used by saved videos. */
export function orderedProductPhotos<T extends {id: string}>(data: PhotoProduct, assets: T[]): T[] {
  if (!Array.isArray(data.photos)) return assets;
  const available = new Map(assets.map(asset => [asset.id, asset]));
  const photos = [...data.photos.filter(photo => photo.role === 'main'), ...data.photos.filter(photo => photo.role !== 'main')];
  return photos.flatMap(photo => {const asset = available.get(photo.asset_id); return asset ? [asset] : [];});
}

/** Reuse a saved main photo without deleting older media or changing frozen
 * jobs. Select before checking readiness so a pending main never falls back
 * to a different identity reference. */
export function singleReferencePhotos<T extends {id: string}>(data: PhotoProduct, assets: T[]): T[] {
  return orderedProductPhotos(data, assets).slice(0, 1);
}

export function productPhotoRole(data: PhotoProduct, assetId: string, index: number): ProductPhotoRole {
  return data.photos?.find(photo => photo.asset_id === assetId)?.role ?? (index === 0 ? 'main' : 'angle');
}

/** A filename hint saves clicks; it never claims to visually recognise a photo. */
export function suggestedPhotoRole(filename: string): ProductPhotoRole {
  if (/(?:detail|close.?up|label|port|button|接口|细节|标签|按钮)/iu.test(filename)) return 'detail';
  if (/(?:in.?use|lifestyle|holding|wearing|使用|手持|穿着)/iu.test(filename)) return 'in_use';
  return 'angle';
}

const roleInstructions: Record<ProductPhotoRole, string> = {
  main: 'main product appearance: preserve the complete shape, colour, materials and branding',
  angle: 'another view of the SAME product: use it to understand its shape from other angles',
  detail: 'product detail: use the visible controls, connections, label or material when that detail appears',
  in_use: 'usage and scale reference: preserve the product; the pictured person and background are not required',
  other: 'additional reference for the same product',
};
export function productPhotoPrompt(roles: ProductPhotoRole[]): string {
  return productPhotoRoles.flatMap(role => {
    const images = roles.flatMap((value, index) => value === role ? [`<IMAGE_${index}>`] : []);
    return images.length ? [`${images.join(', ')} = ${roleInstructions[role]}.`] : [];
  }).join('\n');
}
