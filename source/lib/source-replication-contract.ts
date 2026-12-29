import {z} from 'zod';
import {automaticAudioReceiptSchema,bindAutomaticAudio} from './source-audio-analysis';
import {randomUUID} from 'node:crypto';
import {canonicalHash} from './canonical-json';

/**
 * Source-first replication is deliberately separate from customer product
 * inputs. A model request may still need images, but those images are derived
 * from the selected source and are bound below as source references.
 */
const ms=z.number().int().min(0).max(120_000);
const positiveMs=ms.positive();
const sha=z.string().regex(/^[a-f0-9]{64}$/);
const revision=z.number().int().positive();
const id=z.uuid();
const frameBytes=z.number().int().positive().max(8*1024*1024);

export const sourceSnapshotSchema=z.object({
  id,
  revision,
  asset_id:id,
  sha256:sha,
  duration_ms:positiveMs,
  width:z.number().int().positive(),
  height:z.number().int().positive(),
}).strict();
export type SourceSnapshot=z.infer<typeof sourceSnapshotSchema>;

/**
 * A worker declares the exact bounded frame set before it uploads bytes. The
 * UK side allocates the asset IDs; the worker cannot choose arbitrary asset
 * rows or storage keys. Keeping this contract small also makes retries
 * idempotent and keeps the JSON control plane below its body limit.
 */
export const sourceFrameDescriptorSchema=z.object({
  ordinal:z.number().int().min(0).max(89),
  source_time_ms:ms,
  bytes:frameBytes,
  sha256:sha,
}).strict();
export const sourceFrameBatchSchema=z.object({
  version:z.literal(1),
  frames:z.array(sourceFrameDescriptorSchema).min(1).max(90),
}).strict().superRefine((value,ctx)=>{
  const ordinals=new Set<number>();
  for(const [index,frame] of value.frames.entries()){
    if(ordinals.has(frame.ordinal))ctx.addIssue({code:'custom',path:['frames',index,'ordinal'],message:'Duplicate frame ordinal'});
    ordinals.add(frame.ordinal);
  }
});
export type SourceFrameDescriptor=z.infer<typeof sourceFrameDescriptorSchema>;
export type SourceFrameBatch=z.infer<typeof sourceFrameBatchSchema>;

export const sourceEvidenceSchema=z.object({
  start_ms:ms,
  end_ms:positiveMs,
  kind:z.enum(['frame','motion','speech','caption','audio','cut']),
  asset_id:id,
  note:z.string().trim().min(1).max(1200),
}).strict().superRefine((value,ctx)=>{
  if(value.end_ms<=value.start_ms)ctx.addIssue({code:'custom',path:['end_ms'],message:'Evidence end must be after start'});
});
export type SourceEvidence=z.infer<typeof sourceEvidenceSchema>;

export const sourceAnalysisSceneSchema=z.object({
  id:z.string().trim().min(1).max(80),
  start_ms:ms,
  duration_ms:positiveMs,
  subject:z.string().trim().min(1).max(300),
  visual:z.string().trim().min(1).max(1500),
  action:z.string().trim().min(1).max(1200),
  camera:z.string().trim().min(1).max(500),
  audio:z.string().trim().max(1000),
  caption:z.string().trim().max(600),
  initial_state:z.string().trim().min(1).max(800),
  final_state:z.string().trim().min(1).max(800),
  confidence:z.number().min(0).max(1).nullable().default(null),
  evidence:z.array(sourceEvidenceSchema).min(1).max(40),
}).strict();
export type SourceAnalysisScene=z.infer<typeof sourceAnalysisSceneSchema>;

export const sourceAnalysisSchema=z.object({
  version:z.literal(1),
  source_snapshot_id:id,
  source_sha256:sha,
  analyzer_version:z.string().trim().min(1).max(120),
  scenes:z.array(sourceAnalysisSceneSchema).min(1).max(30),
  transcript:z.string().max(20_000),
  audio_observation:automaticAudioReceiptSchema.optional(),
  analysis_questions:z.array(z.string().trim().min(1).max(500)).max(30),
}).strict().superRefine((analysis,ctx)=>{
  let end=0;const ids=new Set<string>();
  for(const [index,scene] of analysis.scenes.entries()){
    if(ids.has(scene.id))ctx.addIssue({code:'custom',path:['scenes',index,'id'],message:'Duplicate source scene id'});
    ids.add(scene.id);
    if(scene.start_ms!==end)ctx.addIssue({code:'custom',path:['scenes',index,'start_ms'],message:'Source scenes must cover the timeline continuously'});
    if(scene.evidence.some(item=>item.start_ms<scene.start_ms||item.end_ms>scene.start_ms+scene.duration_ms))
      ctx.addIssue({code:'custom',path:['scenes',index,'evidence'],message:'Evidence must stay inside its source scene'});
    end=scene.start_ms+scene.duration_ms;
  }
  if(analysis.audio_observation){try{const a=bindAutomaticAudio(analysis.audio_observation,{id:analysis.source_snapshot_id,sha256:analysis.source_sha256,duration_ms:end});if(a.transcript!==analysis.transcript)throw Error('source_audio_analysis_transcript_mismatch');}catch(error){ctx.addIssue({code:'custom',path:['audio_observation'],message:(error as Error).message});}}
  if(end===0)ctx.addIssue({code:'custom',path:['scenes'],message:'Source analysis must cover a non-empty timeline'});
});
export type SourceAnalysis=z.infer<typeof sourceAnalysisSchema>;

export const sourceReferenceBindingSchema=z.object({
  id,
  origin:z.enum(['source_frame','derived_state']),
  asset_id:id,
  asset_revision:revision,
  sha256:sha,
  source_snapshot_id:id,
  source_time_ms:ms,
  scene_id:z.string().trim().min(1).max(80),
  role:z.enum(['subject','scene','composition','action_start','action_end']),
  grant_id:id,
}).strict();
export type SourceReferenceBinding=z.infer<typeof sourceReferenceBindingSchema>;

export const sourceReplicationDraftSchema=z.object({
  intent:z.literal('source_replication'),
  source_snapshot_id:id,
  customer_image_ids:z.array(id).max(14),
  customization:z.discriminatedUnion('mode',[
    z.object({mode:z.literal('none')}).strict(),
    z.object({mode:z.literal('product_replace'),customer_image_ids:z.array(id).min(1).max(14)}).strict(),
  ]),
  render_mode:z.enum(['full_ai','mix']),
  input_mode:z.literal('no_video'),
  requested_real_ms:ms,
}).strict().superRefine((draft,ctx)=>{
  if(draft.customization.mode==='none'&&draft.customer_image_ids.length)
    ctx.addIssue({code:'custom',path:['customer_image_ids'],message:'Customer images require explicit product_replace customization'});
  if(draft.customization.mode==='product_replace'&&canonicalHash(draft.customer_image_ids)!==canonicalHash(draft.customization.customer_image_ids))
    ctx.addIssue({code:'custom',path:['customer_image_ids'],message:'Customer image order must match customization input'});
  if(draft.render_mode==='full_ai'&&draft.requested_real_ms!==0)
    ctx.addIssue({code:'custom',path:['requested_real_ms'],message:'Full AI cannot retain a real source segment'});
});
export type SourceReplicationDraft=z.infer<typeof sourceReplicationDraftSchema>;

export const sourceReplicationSegmentSchema=z.object({
  id,
  sequence:z.number().int().nonnegative(),
  scene_id:z.string().trim().min(1).max(80),
  source_start_ms:ms,
  source_end_ms:positiveMs,
  output_start_ms:ms,
  output_end_ms:positiveMs,
  provider_duration_seconds:z.number().int().min(1).max(10),
  crop_to_ms:positiveMs,
  reference_binding_ids:z.array(id).min(1).max(14),
  initial_state:z.string().trim().min(1).max(800),
  required_events:z.array(z.string().trim().min(1).max(800)).min(1).max(20),
  final_state:z.string().trim().min(1).max(800),
}).strict();
export type SourceReplicationSegment=z.infer<typeof sourceReplicationSegmentSchema>;

export const sourceReplicationPlanSchema=z.object({
  version:z.literal(1),
  intent:z.literal('source_replication'),
  source_snapshot:sourceSnapshotSchema,
  analysis_hash:sha,
  render_mode:z.enum(['full_ai','mix']),
  input_mode:z.literal('no_video'),
  timeline:z.object({total_ms:positiveMs,real_ms:ms,ai_ms:ms}).strict(),
  real_recipe_hash:sha.nullable(),
  references:z.array(sourceReferenceBindingSchema).min(1).max(300),
  segments:z.array(sourceReplicationSegmentSchema).min(1).max(60),
  customer_image_ids:z.array(id).max(14),
  customization:z.enum(['none','product_replace']),
}).strict().superRefine((plan,ctx)=>{
  if(plan.render_mode==='full_ai'&&plan.timeline.real_ms!==0)
    ctx.addIssue({code:'custom',path:['timeline','real_ms'],message:'Full AI real_ms must be zero'});
  if(plan.render_mode==='mix'&&(plan.timeline.real_ms<=0||plan.timeline.real_ms>=plan.timeline.total_ms||plan.timeline.real_ms%100!==0))
    ctx.addIssue({code:'custom',path:['timeline','real_ms'],message:'Mix real_ms must be an approved 0.1 second tick inside the source timeline'});
  if(plan.timeline.ai_ms!==plan.timeline.total_ms-plan.timeline.real_ms)
    ctx.addIssue({code:'custom',path:['timeline','ai_ms'],message:'AI duration must equal total minus real duration'});
  const refs=new Map(plan.references.map(ref=>[ref.id,ref]));
  let sequence=0,end=plan.timeline.real_ms;
  for(const [index,segment] of plan.segments.entries()){
    if(segment.sequence!==sequence++)ctx.addIssue({code:'custom',path:['segments',index,'sequence'],message:'Segments must be ordered'});
    if(segment.output_start_ms!==end||segment.output_end_ms<=segment.output_start_ms)
      ctx.addIssue({code:'custom',path:['segments',index,'output_start_ms'],message:'AI segments must cover the output continuously after R'});
    if(segment.source_end_ms<=segment.source_start_ms||segment.crop_to_ms!==segment.source_end_ms-segment.source_start_ms)
      ctx.addIssue({code:'custom',path:['segments',index,'source_end_ms'],message:'Source segment timing is inconsistent'});
    if(segment.crop_to_ms>segment.provider_duration_seconds*1000)
      ctx.addIssue({code:'custom',path:['segments',index,'crop_to_ms'],message:'Provider duration cannot be shorter than the target crop'});
    if(segment.reference_binding_ids.some(refId=>!refs.has(refId)))
      ctx.addIssue({code:'custom',path:['segments',index,'reference_binding_ids'],message:'Segment references must be present in the plan manifest'});
    end=segment.output_end_ms;
  }
  if(end!==plan.timeline.total_ms)ctx.addIssue({code:'custom',path:['segments'],message:'Segments must cover the complete AI output range'});
  if(plan.render_mode==='mix'&&!plan.real_recipe_hash)ctx.addIssue({code:'custom',path:['real_recipe_hash'],message:'Mix requires a frozen real processing recipe'});
});
export type SourceReplicationPlan=z.infer<typeof sourceReplicationPlanSchema>;

export function buildSourceReplicationPlan({source,analysis,references,draft,realRecipeHash=null}:{source:SourceSnapshot;analysis:SourceAnalysis;references:SourceReferenceBinding[];draft:SourceReplicationDraft;realRecipeHash?:string|null}):SourceReplicationPlan{
  sourceSnapshotSchema.parse(source);const parsedAnalysis=sourceAnalysisSchema.parse(analysis);const parsedDraft=sourceReplicationDraftSchema.parse(draft);
  if(parsedAnalysis.source_snapshot_id!==source.id||parsedAnalysis.source_sha256!==source.sha256)throw new Error('source_analysis_snapshot_mismatch');
  if(parsedDraft.source_snapshot_id!==source.id)throw new Error('source_draft_snapshot_mismatch');
  const parsedRefs=references.map(ref=>sourceReferenceBindingSchema.parse(ref));
  if(parsedRefs.some(ref=>ref.source_snapshot_id!==source.id))throw new Error('source_reference_snapshot_mismatch');
  if(parsedRefs.some(ref=>!parsedAnalysis.scenes.some(scene=>scene.id===ref.scene_id)))throw new Error('source_reference_scene_missing');
  const realMs=parsedDraft.render_mode==='full_ai'?0:parsedDraft.requested_real_ms;
  if(parsedDraft.render_mode==='mix'&&(realMs<=0||realMs>=source.duration_ms||realMs%100!==0))throw new Error('source_mix_boundary_invalid');
  const scenes=parsedAnalysis.scenes;
  const segments:SourceReplicationSegment[]=[];let outputStart=realMs,sequence=0;
  for(const scene of scenes){
    const sourceStart=Math.max(realMs,scene.start_ms),sourceEnd=scene.start_ms+scene.duration_ms;
    if(sourceStart>=sourceEnd)continue;
    const cursor=sourceStart;
    const crop=sourceEnd-cursor;
    const selected=parsedRefs.filter(ref=>ref.scene_id===scene.id).slice(0,14);
    if(!selected.length)throw new Error(`source_scene_reference_missing:${scene.id}`);
    segments.push({id:randomUUID(),sequence:sequence++,scene_id:scene.id,source_start_ms:cursor,source_end_ms:sourceEnd,output_start_ms:outputStart,output_end_ms:outputStart+crop,provider_duration_seconds:Math.min(10,Math.max(1,Math.ceil(crop/1000))),crop_to_ms:crop,reference_binding_ids:selected.map(ref=>ref.id),initial_state:scene.initial_state,required_events:[scene.action],final_state:scene.final_state});
    outputStart+=crop;
  }
  return sourceReplicationPlanSchema.parse({version:1,intent:'source_replication',source_snapshot:source,analysis_hash:canonicalHash(parsedAnalysis),render_mode:parsedDraft.render_mode,input_mode:'no_video',timeline:{total_ms:source.duration_ms,real_ms:realMs,ai_ms:source.duration_ms-realMs},real_recipe_hash:parsedDraft.render_mode==='mix'?realRecipeHash:null,references:parsedRefs,segments,customer_image_ids:parsedDraft.customer_image_ids,customization:parsedDraft.customization.mode});
}
