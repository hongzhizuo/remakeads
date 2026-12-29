import {createHash} from 'node:crypto';
import {z} from 'zod';

export const remakeVariationSchema = z.object({
  group_id: z.uuid(),
  index: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
}).strict();
export type RemakeVariation = z.infer<typeof remakeVariationSchema>;

// Public implementation. Domain-separated draws keep the direction stable
// across retries, even when a different attribute is added to this list.
export function variationDirection(input: RemakeVariation) {
  const {group_id, index} = remakeVariationSchema.parse(input);
  function pick(field: string, options: string[]) {
    const key = JSON.stringify([group_id, index, field]);
    const value = createHash('sha256').update(key).digest().readUInt32BE();
    return options[value % options.length];
  }

  const hair = pick('hair', ['a cropped cut', 'flowing black curls', 'tied-back red hair', 'a wavy silver bob', 'chestnut braids']);
  const look = pick('wardrobe', ['soft neutral layers', 'a sage linen shirt', 'an indigo overshirt', 'a cream knit', 'a charcoal tee']);
  const light = pick('light', ['early morning light', 'soft side lighting', 'warm reflected light', 'diffused daylight']);
  const texture = pick('texture', ['muted clay accents', 'pale natural wood', 'a matte slate backdrop', 'subtle linen textures']);
  return {
    cast: `Use an original adult presenter with ${hair} and ${look}. Maintain the same person and hands throughout. Keep the advertised product intact.`,
    setting: `Restage the demonstration using ${light} and ${texture}. Preserve the surfaces and working space needed for each action.`,
  };
}
