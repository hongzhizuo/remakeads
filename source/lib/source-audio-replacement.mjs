import {z} from 'zod';
import {createHash} from 'node:crypto';
const canonical=x=>Array.isArray(x)?'['+x.map(canonical).join(',')+']':x&&typeof x==='object'?'{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canonical(x[k])).join(',')+'}':JSON.stringify(x);
export const replacementHash=x=>createHash('sha256').update(canonical(x)).digest('hex');
export const requireReplacement=(v,code)=>{if(!v)throw Object.assign(new Error(code),{code,status:409});};
const sha=z.string().regex(/^[a-f0-9]{64}$/),id=z.uuid(),ms=z.number().int().positive().max(120000);
const key=z.string().min(1).max(500).refine(k=>/^[a-zA-Z0-9/_\-.]+$/.test(k)&&k.split('/').every(s=>s&&s!=='.'&&s!=='..'));
export const replacementTrackSchema=z.object({workspace_id:id,key,sha256:sha,duration_ms:ms,has_audio:z.literal(true),has_speech:z.literal(false),full_decode:z.literal(true),non_silent:z.literal(true),rights_basis:z.string().trim().min(1).max(2000),evidence_ref:z.string().trim().min(1).max(1000)}).strict();
/** Server prepared evidence only. Never infer speech state from frames, empty
 * transcript, captions, browser flags or a human-authored narration script. */
export const sourceReplacementSchema=z.object({version:z.literal(1),source_snapshot_id:id,source_sha256:sha,analysis_hash:sha,
 observation:z.object({kind:z.literal('automatic_audio_analysis'),evidence_ref:z.string().trim().min(1).max(1000),receipt_sha256:sha,
  observed_at:z.iso.datetime(),has_audio:z.boolean(),has_speech:z.boolean(),language:z.string().min(1).max(30).nullable()}).strict(),
 transcript:z.string().max(12000),segments:z.array(z.object({scene_id:z.string().min(1).max(80),text:z.string().trim().min(1).max(1500)}).strict()).max(30),
 replacement_track:replacementTrackSchema.optional(),
}).strict();
const words=s=>s.trim().replace(/\s+/gu,' ');
// Source ASR receipts use the observed base language (for example `en`),
// while customer drafts may carry a regional locale (for example `en-US`).
// They describe the same speech language for this contract; require the
// base language to match and preserve the more specific draft locale for the
// generated plan.
const sameLanguage=(observed,target)=>{
 if(!target)return true;
 const base=value=>String(value).trim().toLowerCase().split(/[-_]/u)[0];
 return base(observed)===base(target);
};
/**
 * @param {unknown} value
 * @param {{snapshotId?:string|null,sourceSha?:string,analysisHash?:string,storyboard?:Array<{id:string}>,totalMs?:number,language?:string,workspace?:string,now?:number}} [options]
 */
export function validateReplacement(value,{snapshotId,sourceSha,analysisHash,storyboard,totalMs,language,workspace,now=Date.now()}={}){
 requireReplacement(value,'source_audio_not_prepared');
 const a=sourceReplacementSchema.parse(value),o=a.observation;
 requireReplacement((!snapshotId||a.source_snapshot_id===snapshotId)&&(!sourceSha||a.source_sha256===sourceSha)&&(!analysisHash||a.analysis_hash===analysisHash),'source_audio_analysis_binding');
 requireReplacement(Date.parse(o.observed_at)<=now,'source_audio_observation_future');
 if(o.has_speech){
  requireReplacement(o.has_audio&&o.language&&sameLanguage(o.language,language)&&!a.replacement_track&&words(a.transcript).length>0&&a.segments.length>0,
   'source_audio_automatic_transcript_required');
  requireReplacement(words(a.segments.map(s=>s.text).join('\n'))===words(a.transcript)&&new Set(a.segments.map(s=>s.scene_id)).size===a.segments.length,
   'source_audio_transcript_incomplete');
  if(storyboard){
   requireReplacement(a.segments.every(s=>storyboard.some(scene=>scene.id===s.scene_id)),'source_audio_transcript_scene');
   const ordered=storyboard.filter(scene=>a.segments.some(s=>s.scene_id===scene.id)).map(scene=>scene.id);
   requireReplacement(JSON.stringify(ordered)===JSON.stringify(a.segments.map(s=>s.scene_id)),'source_audio_transcript_order');
  }
 }else{
  requireReplacement(o.language===null&&a.transcript===''&&a.segments.length===0&&a.replacement_track,'source_audio_replacement_track_required');
  const t=a.replacement_track;
  requireReplacement(t.key.startsWith(t.workspace_id+'/')&&(!workspace||t.workspace_id===workspace)&&t.sha256!==a.source_sha256&&
   (!totalMs||t.duration_ms+1000/24>=totalMs),'source_audio_replacement_track_binding');
 }
 return a;
}
/** A calls this AFTER automatic audio evidence exists and BEFORE persisting its
 * config/blueprint. No supplier call, manual script, mutation or audio guess. */
export function prepareSourceReplacementConfig({analysis,config,audio,workspace,language}){
 const a=validateReplacement(audio,{snapshotId:analysis.source_snapshot_id,sourceSha:analysis.source_sha256,analysisHash:replacementHash(analysis),storyboard:config.storyboard,totalMs:config.output_duration_ms,language,workspace});
 requireReplacement(words(analysis.transcript)===words(a.transcript),'source_audio_analysis_transcript_mismatch');
 return {...config,source_has_speech:a.observation.has_speech,audio_policy:'replace_speech',source_audio:a,
  storyboard:config.storyboard.map(scene=>({...scene,voiceover:a.segments.find(s=>s.scene_id===scene.id)?.text??''}))};
}
/** @param {any} a @param {any[]} storyboard @param {any} [productNarration] @param {any} [product] */
export function assertReplacementStoryboard(a,storyboard,productNarration=undefined,product=undefined){
 if(productNarration){
  requireReplacement(product?.id===productNarration.product_id&&product?.revision===productNarration.product_revision&&a.observation.has_speech&&!a.replacement_track,'product_narration_binding');
  requireReplacement(new Set(productNarration.segments.map(s=>s.scene_id)).size===productNarration.segments.length&&productNarration.segments.every(s=>storyboard.some(scene=>scene.id===s.scene_id)&&typeof s.text==='string'&&s.text.trim().length>0),'product_narration_scene_binding');
 }
 const script=productNarration?.segments??a.segments;
 requireReplacement(storyboard.every(scene=>scene.voiceover===(script.find(s=>s.scene_id===scene.id)?.text??'')),
  'source_audio_script_not_automatic_transcript');
}
export function replacementForPlan(plan){return plan?.spec?.generation?.audio?.source_replacement;}
export function assertPlanReplacement(plan){
 const g=plan?.spec?.generation,a=replacementForPlan(plan);requireReplacement(a,'source_audio_not_prepared');
 validateReplacement(a,{snapshotId:g.template.source_snapshot_id,storyboard:g.storyboard,totalMs:g.timeline.total_ms,language:g.language});
 requireReplacement(g.render_mode==='full_ai'&&g.audio.policy==='replace_speech','source_audio_replacement_policy');
 assertReplacementStoryboard(a,g.storyboard,g.audio.product_narration,g.product);
 if(a.observation.has_speech)requireReplacement(!!g.audio.voice_id&&plan.spec.voice_snapshot?.id===g.audio.voice_id,'source_audio_replacement_voice_required');
 else requireReplacement(g.audio.voice_id===null&&plan.spec.voice_snapshot===null,'source_audio_track_unexpected_voice');
 return a;
}
export function replacementArchiveKey(workspace,job,a){return `${workspace}/creations-v2/${job}/replacement-audio-${a.replacement_track.sha256}/audio`;}
export function assertReplacementReceipt(plan,receipt){
 const a=assertPlanReplacement(plan),m=receipt,track=a.replacement_track;
 requireReplacement(m?.has_audio===true&&m.audio_source===(track?'replacement':'tts'),'source_audio_replacement_missing');
 if(track)requireReplacement(m.input_manifest?.voice===null&&m.input_manifest?.replacement_audio?.sha256===track.sha256&&
  m.input_manifest.replacement_audio.key===replacementArchiveKey(m.input_manifest.workspace_id,m.input_manifest.job_id,a),'source_audio_replacement_receipt_binding');
 return a;
}
