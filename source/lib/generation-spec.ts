// The internal shot shape is shared by both wire adapters.
export type SourceRemakeTiming = {policy: 'nonuniform-v1'; seed: string};
export type GrokV2Segment = {
  scene_id: string;
  start_ms: number;
  target_end_ms: number;
  crop_to_ms: number;
  provider_duration_seconds: number;
  grok_v2: {
    remake_policy: string;
    source_scene_ids: string[];
    mode: 'reference-to-video';
    source_manifest_id: string;
    source_reference_ids: string[];
    source_reference_indices: number[];
    prompt: string;
    reference_images: {index: number; id: string; role: 'general'}[];
    aspect_ratio: string;
    resolution: '720p';
    time_fit: 'scale_full_clip';
  };
};
