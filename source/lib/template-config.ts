// The portable planner consumes only the storyboard fields.
export type StoryboardScene = {
  id: string;
  start_ms: number;
  duration_ms: number;
  purpose: string;
  visual: string;
  action: string;
  camera: string;
  product_presentation: string;
  voiceover: string;
  caption: string;
  replication?: Record<string, unknown>;
};
