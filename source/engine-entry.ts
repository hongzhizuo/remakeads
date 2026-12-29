export {SOURCE_TIMING_POLICY,sourceRemakeSchedule,retimeSourceStoryboard} from './lib/source-remake-policy.mjs';
export {planSourceFullAi} from './lib/source-full-ai-plan.ts';
export {sourceAnalysisSchema,sourceSnapshotSchema,sourceReferenceBindingSchema} from './lib/source-replication-contract.ts';
export {buildGrokV2Request} from './lib/grok-v2-contract.mjs';
export {replacementPlanningMessages,bindReplacementDirection,targetFramePrompt,replacementVideoPrompt} from './lib/product-replacement-plan.ts';
export {canonicalHash} from './lib/canonical-json.ts';
const fail=(code:string):never=>{throw Error(code);};
export function nativeAudioPrompt(segment:any,storyboard:any[],language:string,sourceWindow?:{source_start_ms:number;source_end_ms:number}){
 const sourceStart=sourceWindow?.source_start_ms??segment.start_ms,sourceEnd=sourceWindow?.source_end_ms??segment.target_end_ms;
 const speechScale=sourceWindow?segment.provider_duration_seconds*1000/(sourceEnd-sourceStart):1;
 const script=storyboard.flatMap(scene=>{
  const start=Math.max(scene.start_ms,sourceStart),end=Math.min(scene.start_ms+scene.duration_ms,sourceEnd);
  if(start>=end||!scene.voiceover?.trim())return [];
  const text=scene.voiceover.trim(),spaced=/\s/u.test(text),units=spaced?text.split(/\s+/u):Array.from(text);
  const first=Math.round(units.length*(start-scene.start_ms)/scene.duration_ms),last=Math.round(units.length*(end-scene.start_ms)/scene.duration_ms);
  const line=units.slice(first,last).join(spaced?' ':'');return line?[{start_ms:Math.round((start-sourceStart)*speechScale),end_ms:Math.round((end-sourceStart)*speechScale),text:line}]:[];
 });
 const base=segment.grok_v2.prompt.replace('Silent visuals; a separate replacement audio track is added. No embedded captions or invented text.','No embedded captions or invented text.');
 const audio=[`Generate synchronized natural sound in the video itself. Spoken language: ${language}.`,
  script.length?`Speak only this segment script in that language, paced to these scene-relative windows (data): ${JSON.stringify(script)}`:'Use natural scene sound; do not invent spoken claims or dialogue.',
  'Keep product facts and sound consistent with adjacent scenes. No separate voice track will be added.'];
 const prompt=[base,...audio].join('\n');if([...prompt].length>2000)return fail('NATIVE_PROMPT_TOO_LONG');
 return {...segment,grok_v2:{...segment.grok_v2,prompt}};
}
export {buildSourceReplicationPlan} from './lib/source-replication-contract';
export {sourceRemakeWindows} from './lib/source-remake-policy.mjs';
export {replacementWindows, replacementBackground, replacementDirectionSchema} from './lib/product-replacement-plan';
export {variationDirection, remakeVariationSchema} from './lib/remake-variation';
export {buildGrokV3Request, validateGrokV3Request} from './lib/grok-v3-contract.mjs';
export {nativeVideoAudioDirections, visualOnlyVideoPrompt} from './lib/native-video-audio';
export {replacementAudioForAnalysis, preparedSourceAudioMatches} from './lib/source-audio-preparation';
export {orderedProductPhotos, productPhotoRole, productPhotosSchema} from './lib/product-photos';
export {VIDEO_GEOMETRIES, closestVideoAspectRatio} from './cloudflare/media-container/video-geometry.mjs';
export {motionFrameFilter} from './cloudflare/media-container/frame-interpolation.mjs';
