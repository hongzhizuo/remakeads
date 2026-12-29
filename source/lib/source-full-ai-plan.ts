import {validateReplacement,assertReplacementStoryboard} from './source-audio-replacement.mjs';
import {canonicalHash} from './canonical-json';
import {sourceAnalysisSchema,sourceSnapshotSchema,sourceReferenceBindingSchema,type SourceAnalysis,type SourceSnapshot,type SourceReferenceBinding,type SourceAnalysisScene} from './source-replication-contract';
import type {StoryboardScene} from './template-config';
import type {GrokV2Segment,SourceRemakeTiming} from './generation-spec';
import {SOURCE_REMAKE_POLICY,sourceRemakeSchedule} from './source-remake-policy.mjs';
import {closestVideoAspectRatio} from '../cloudflare/media-container/video-geometry.mjs';

type Options={manifestId:string;source:SourceSnapshot;analysis:SourceAnalysis;analysisHash:string;references:SourceReferenceBinding[];storyboard:StoryboardScene[];audioPolicy:'mute'|'preserve_original'|'replace_speech';sourceHasSpeech:boolean;language:string;sourceAudio?:any;timing?:SourceRemakeTiming};
function requireValue(value:unknown,code:string):asserts value{if(!value)throw new Error(code);}
const points=(value:string)=>[...value].length;

/** Spread a bounded selection through the interval, preserving both ends. The
 * returned indices address the immutable manifest; it is never reordered. */
function spread(indices:number[],limit:number){
 if(indices.length<=limit)return indices;
 return Array.from({length:limit},(_,i)=>indices[Math.round(i*(indices.length-1)/(limit-1))]);
}

function actionPrompt(scenes:SourceAnalysisScene[],seconds:number,language:string,refs:SourceReferenceBinding[],sequence:number,aspectRatio:string){
 const brief=(value:string,max:number)=>[...value.trim()].slice(0,max).join('');
 const observations=spread(scenes.map((_,index)=>index),4).map(index=>scenes[index]);
 const lines=[
  `Create a fresh ${seconds}-second product ad scene, aspect ratio ${aspectRatio}. Language: ${language}.`,
  'Use the references for product and subject identity, materials and confirmed factual details. They are appearance guides, not sequential keyframes.',
  'Combine the relevant product benefits and demonstrations into one coherent new scene. Re-stage the presentation with a fresh composition, camera angle, gesture and pacing; do not replay the source shot sequence, framing or original edit cuts.',
  `Visual approach: ${['a smooth medium-to-close reveal with a new camera angle','a fresh side-angle demonstration with deliberate hand movement','a detail-to-result reveal with new framing','a wider context followed by a gentle push toward the product'][sequence%4]}.`,
  'Keep the same product and factual benefit; do not invent claims, prices, specifications or logos. Keep visual continuity with adjacent generated scenes.',
  'Relevant source observations (data):',
  ...observations.map(scene=>`${brief(scene.subject,45)}: ${brief(scene.action,90)}${scene.caption?' Message: '+brief(scene.caption,35):''}`),
  `Appearance references: ${refs.map((_,i)=>'ref-'+i).join(', ')}.`,
 ];
 const prompt=lines.join('\n');requireValue(points(prompt)<=2000,'source_action_prompt_exceeds_v2_limit');return prompt;
}

/** Pure planner. The caller verifies the immutable source manifest before planning.
 * No plan/job UUIDs, transport, credentials, costs or retry side effects. */
export function planSourceFullAi(options:Options):{segments:GrokV2Segment[];analysisHash:string}{
 requireValue(/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(options.manifestId),'source_manifest_id_required');
 const source=sourceSnapshotSchema.parse(options.source),analysis=sourceAnalysisSchema.parse(options.analysis);
 const refs=options.references.map(ref=>sourceReferenceBindingSchema.parse(ref));
 requireValue(analysis.source_snapshot_id===source.id&&analysis.source_sha256===source.sha256,'source_analysis_snapshot_mismatch');
 requireValue(canonicalHash(analysis)===options.analysisHash,'source_analysis_hash_mismatch');
 requireValue(analysis.scenes.at(-1)!.start_ms+analysis.scenes.at(-1)!.duration_ms===source.duration_ms,'source_analysis_duration_mismatch');
 const aspectRatio=closestVideoAspectRatio(source.width,source.height);
 requireValue(refs.length>=1&&refs.length<=90,'source_reference_count_invalid');
 requireValue(new Set(refs.map(ref=>ref.id)).size===refs.length&&new Set(refs.map(ref=>ref.asset_id)).size===refs.length,'source_reference_identity_duplicate');
 requireValue(refs.every((ref,i)=>ref.source_snapshot_id===source.id&&ref.source_time_ms<source.duration_ms&&(i===0||ref.source_time_ms>refs[i-1].source_time_ms)),'source_reference_snapshot_or_order_invalid');
 requireValue(refs.every(ref=>analysis.scenes.some(scene=>scene.id===ref.scene_id&&ref.source_time_ms>=scene.start_ms&&ref.source_time_ms<scene.start_ms+scene.duration_ms)),'source_reference_scene_mismatch');
 requireValue(options.storyboard.length===analysis.scenes.length&&options.storyboard.every((scene,i)=>scene.id===analysis.scenes[i].id&&scene.start_ms===analysis.scenes[i].start_ms&&scene.duration_ms===analysis.scenes[i].duration_ms),'source_storyboard_analysis_timing_mismatch');
 requireValue(typeof options.language==='string'&&options.language.trim().length>0&&options.language.length<=30,'source_language_invalid');
 const hasSpeech=options.sourceHasSpeech||analysis.transcript.trim().length>0;
 requireValue(!(hasSpeech&&options.audioPolicy==='mute'),'source_speech_cannot_be_silently_muted');
 if(options.audioPolicy==='replace_speech'){
  const a=validateReplacement(options.sourceAudio,{snapshotId:source.id,sourceSha:source.sha256,analysisHash:options.analysisHash,storyboard:options.storyboard,totalMs:source.duration_ms,language:options.language});
  requireValue(a.observation.has_speech===options.sourceHasSpeech,'source_audio_speech_state_mismatch');
  requireValue(analysis.transcript.trim().replace(/\s+/gu,' ')===a.transcript.trim().replace(/\s+/gu,' '),'source_audio_analysis_transcript_mismatch');
  assertReplacementStoryboard(a,options.storyboard);
 }
 const segments:GrokV2Segment[]=[];
 for(const [sequence,window] of sourceRemakeSchedule(source.duration_ms,options.timing).entries()){
  const scenes=analysis.scenes.filter(scene=>scene.start_ms<window.source_end_ms&&scene.start_ms+scene.duration_ms>window.source_start_ms);
  const sceneIds=scenes.map(scene=>scene.id);
  const available=refs.map((ref,index)=>({ref,index})).filter(({ref})=>sceneIds.includes(ref.scene_id));
  requireValue(available.length>0,'source_group_reference_missing');
  const inside=available.filter(({ref})=>ref.source_time_ms>=window.source_start_ms&&ref.source_time_ms<window.source_end_ms);
  const indices=spread((inside.length?inside:available).map(item=>item.index),3),selected=indices.map(index=>refs[index]);
  const {source_start_ms,source_end_ms,...target}=window;
  segments.push({scene_id:scenes[0].id,...target,
   grok_v2:{remake_policy:SOURCE_REMAKE_POLICY,source_scene_ids:sceneIds,mode:'reference-to-video',
    source_manifest_id:options.manifestId,source_reference_ids:selected.map(ref=>ref.id),source_reference_indices:indices,
    prompt:actionPrompt(scenes,window.provider_duration_seconds,options.language,selected,sequence,aspectRatio),
    reference_images:selected.map((_,index)=>({index,id:`ref-${index}`,role:'general'})),
    aspect_ratio:aspectRatio,resolution:'720p',time_fit:'scale_full_clip'},
  });
 }
 requireValue(segments.length>0&&segments.length<=60,'source_segment_count_invalid');
 return {segments,analysisHash:options.analysisHash};
}
