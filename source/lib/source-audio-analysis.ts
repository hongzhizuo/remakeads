import {z} from 'zod';
import {canonicalHash} from './canonical-json';

const sha=z.string().regex(/^[a-f0-9]{64}$/),ms=z.number().int().nonnegative().max(120000);
export const localAudioConfigSchema=z.object({model_directory:z.string().min(1).refine(p=>p.startsWith('/'),'absolute model directory required'),model_version:z.string().trim().min(1).max(100),cpu_threads:z.number().int().min(1).max(2).default(2),timeout_seconds:z.number().int().min(1).max(300).default(240)}).strict();
export type LocalAudioConfig=z.infer<typeof localAudioConfigSchema>;
export const sourceInputSchema=z.object({task_id:z.uuid(),source_path:z.string().min(1),source_bytes:z.number().int().positive().max(128*1024*1024)}).strict();
export const automaticAudioReceiptSchema=z.object({version:z.literal(1),source_snapshot_id:z.uuid(),source_sha256:sha,source_bytes:z.number().int().positive().max(128*1024*1024),duration_ms:ms.positive(),
 observed_at:z.iso.datetime(),state:z.enum(['speech','no_audio','unknown']),has_audio:z.boolean(),has_speech:z.boolean().nullable(),language:z.string().min(1).max(30).nullable(),transcript:z.string().max(12000),
 segments:z.array(z.object({start_ms:ms,end_ms:ms.positive(),text:z.string().min(1).max(1500)}).strict()).max(200),
 uncertain_segments:z.array(z.object({start_ms:z.number().int().min(-120000).max(240000),end_ms:z.number().int().min(-120000).max(240000),text:z.string().max(1500)}).strict()).max(200).optional(),
 audio_sha256:sha.nullable(),audio_bytes:z.number().int().nonnegative().max(4*1024*1024),
 model:z.object({engine:z.literal('faster-whisper'),version:z.string().min(1).max(100),config_sha256:sha.nullable(),device:z.literal('cpu'),compute_type:z.literal('int8'),cpu_threads:z.number().int().min(1).max(2),num_workers:z.literal(1),local_files_only:z.literal(true)}).strict(),
 receipt_sha256:sha,
}).strict().superRefine((r,ctx)=>{
 const issue=(message:string)=>ctx.addIssue({code:'custom',message});
 if(r.state!=='unknown'&&r.uncertain_segments)issue('source_audio_uncertain_segments_state');
 const {receipt_sha256,...body}=r;if(canonicalHash(body)!==receipt_sha256)issue('source_audio_receipt_checksum');
 if(Date.parse(r.observed_at)>Date.now())issue('source_audio_observation_future');
 let cursor=0;for(const s of r.segments){if(s.start_ms<cursor||s.end_ms<=s.start_ms||s.end_ms>r.duration_ms)issue('source_audio_segment_timing');cursor=s.end_ms;}
 if(r.state==='speech'){
  if(!r.has_audio||r.has_speech!==true||!r.language||!r.audio_sha256||!r.model.config_sha256||!r.segments.length||!r.transcript||r.transcript!==r.segments.map(s=>s.text).join('\n'))issue('source_audio_automatic_transcript_required');
 }else if(r.transcript!==''||r.segments.length||r.language!==null||r.has_speech!==(r.state==='no_audio'?false:null)||r.has_audio!==(r.state!=='no_audio'))issue('source_audio_state_invalid');
 if(r.has_audio?(!r.audio_sha256||!r.audio_bytes):!!r.audio_sha256||r.audio_bytes!==0)issue('source_audio_hash_required');
});
export type AutomaticAudioReceipt=z.infer<typeof automaticAudioReceiptSchema>;
export function bindAutomaticAudio(value:unknown,source:{id:string;sha256:string;duration_ms:number}){
 const r=automaticAudioReceiptSchema.parse(value);
 if(r.source_snapshot_id!==source.id||r.source_sha256!==source.sha256||r.duration_ms!==source.duration_ms)throw Error('source_audio_analysis_binding');
 return r;
}
/** Assign each complete ASR segment once by its temporal midpoint. Never split,
 * trim or rewrite a sentence; crossing a scene boundary is recorded in receipt. */
export function mapAutomaticSpeech(receipt:AutomaticAudioReceipt,scenes:Array<{id:string;start_ms:number;duration_ms:number}>){
 if(receipt.state!=='speech')throw Error(receipt.state==='no_audio'?'source_audio_replacement_track_required':'source_audio_recognition_unknown');
 const mapped:Array<{scene_id:string;text:string}>=[];
 for(const s of receipt.segments){
  const midpoint=Math.floor((s.start_ms+s.end_ms-1)/2),scene=scenes.find(x=>midpoint>=x.start_ms&&midpoint<x.start_ms+x.duration_ms);
  if(!scene)throw Error('source_audio_segment_scene_missing');
  const last=mapped.at(-1);if(last?.scene_id===scene.id)last.text+='\n'+s.text;else mapped.push({scene_id:scene.id,text:s.text});
 }
 if(mapped.some(s=>s.text.length>1500)||mapped.map(s=>s.text).join('\n')!==receipt.transcript)throw Error('source_audio_transcript_cannot_fit_scenes');
 return mapped;
}
