#!/usr/bin/env node
import {readFile,mkdir,open,rename,unlink,stat} from 'node:fs/promises';
import {resolve,join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {SOURCE_TIMING_POLICY,sourceRemakeSchedule,planSourceFullAi,sourceAnalysisSchema,sourceSnapshotSchema,canonicalHash,buildGrokV2Request,nativeAudioPrompt,replacementPlanningMessages,bindReplacementDirection,targetFramePrompt,replacementVideoPrompt} from './engine.mjs';
import {check,run,probe,extract,render,copyMedia,proof,verifyProof,localPath,imageBytes,MAX_BYTES} from './media.mjs';

export const VERSION='1.1.0';
const json=async file=>JSON.parse(await readFile(file,'utf8'));
async function exists(file){try{await stat(file);return true;}catch(e){if(e.code==='ENOENT')return false;throw e;}}
export async function save(file,value){
 await mkdir(dirname(file),{recursive:true});const tmp=file+'.'+randomUUID()+'.tmp',f=await open(tmp,'wx',0o600);
 try{await f.writeFile(JSON.stringify(value,null,2)+'\n');await f.sync();}finally{await f.close();}
 await rename(tmp,file);
 if(process.platform!=='win32'){const dir=await open(dirname(file),'r');try{await dir.sync();}finally{await dir.close();}}
}
async function lock(root,fn){
 const path=join(root,'.operation-lock');let f;
 try{f=await open(path,'wx',0o600);}catch(e){if(e.code==='EEXIST')throw Error('project_busy_or_interrupted: inspect status; use recover-lock only after the recorded process has stopped');throw e;}
 await f.writeFile(JSON.stringify({pid:process.pid,created:new Date().toISOString()}));await f.close();
 try{return await fn();}finally{await unlink(path);}
}
const identity=p=>({id:p.id,source:p.source,snapshot:p.snapshot,frames:p.frames,source_grant_id:p.source_grant_id,source_has_audio:p.source_has_audio,language:p.language});
async function project(root){
 const p=await json(join(root,'project.json'));check(p.schema===1&&[VERSION,'1.0.0'].includes(p.algorithm_version),'project_version_mismatch');
 sourceSnapshotSchema.parse(p.snapshot);check(p.snapshot.sha256===p.source.sha256&&p.identity_hash===canonicalHash(identity(p)),'project_identity_changed');
 await verifyProof(root,p.source);return p;
}
async function context(root){
 const p=await project(root);check(p.active_plan,'plan_required');const plan=await json(await localPath(root,p.active_plan));const {hash,...body}=plan;
 check(canonicalHash(body)===hash&&plan.project_id===p.id&&plan.source_sha256===p.source.sha256&&plan.source_identity_hash===p.identity_hash,'plan_changed');
 const windows=sourceRemakeSchedule(p.snapshot.duration_ms,plan.timing);
 check(plan.duration_ms===p.snapshot.duration_ms&&windows.length===plan.segments.length&&windows.every((w,i)=>Object.entries(w).every(([k,v])=>plan.segments[i][k]===v)),'plan_timing_changed');return {p,plan};
}
const journalPath=(root,plan)=>join(root,'runs',plan.hash,'journal.json');
async function journal(root,plan){const path=journalPath(root,plan);return await exists(path)?json(path):{schema:1,plan_hash:plan.hash,segments:{}};}
async function assertJournal(root,plan,j){check(j.schema===1&&j.plan_hash===plan.hash,'journal_plan_mismatch');for(const s of plan.segments){const request=await json(await verifyProof(root,s.request));check(canonicalHash(request)===s.request_hash,'request_changed');const a=j.segments[s.id];if(a)check(a.request_hash===s.request_hash,'attempt_request_changed');for(const image of s.images)await verifyProof(root,image);}}
function bindings(p,analysis){return p.frames.map(frame=>{
 const scene=analysis.scenes.find(s=>frame.source_time_ms>=s.start_ms&&frame.source_time_ms<s.start_ms+s.duration_ms);check(scene,'frame_scene_missing');
 return {id:frame.reference_id,origin:'source_frame',asset_id:frame.asset_id,asset_revision:1,sha256:frame.sha256,source_snapshot_id:p.snapshot.id,source_time_ms:frame.source_time_ms,scene_id:scene.id,role:'subject',grant_id:p.source_grant_id};
});}
function storyboard(analysis){return analysis.scenes.map(s=>({id:s.id,start_ms:s.start_ms,duration_ms:s.duration_ms,purpose:s.action,visual:s.visual,action:s.action,camera:s.camera,product_presentation:s.subject,voiceover:'',caption:s.caption}));}
async function speechFor(root,p,analysis,speechFile){
 let segments=analysis.audio_observation?.segments;
 if(!segments&&analysis.transcript.trim()){
  const file=speechFile??join(root,'speech.json');check(await exists(file),'timestamped_speech_required: save speech.json with observed transcript windows');
  const speech=await json(file);check(speech.version===1&&speech.source_snapshot_id===p.snapshot.id&&speech.source_sha256===p.source.sha256,'speech_source_mismatch');segments=speech.segments;
 }
 segments??=[];check(Array.isArray(segments)&&segments.length<=200,'speech_segments_invalid');let end=0;
 for(const s of segments){check(Number.isInteger(s.start_ms)&&Number.isInteger(s.end_ms)&&s.start_ms>=end&&s.end_ms>s.start_ms&&s.end_ms<=p.snapshot.duration_ms&&typeof s.text==='string'&&s.text.trim()&&s.text.length<=1500,'speech_timing_invalid');end=s.end_ms;}
 const normalize=t=>t.trim().replace(/\s+/gu,' ');check(normalize(segments.map(s=>s.text).join('\n'))===normalize(analysis.transcript),'speech_transcript_mismatch');
 return segments.map(s=>({start_ms:s.start_ms,duration_ms:s.end_ms-s.start_ms,voiceover:s.text}));
}
async function analysisFor(root,p,path){
 const a=sourceAnalysisSchema.parse(await json(path));check(a.source_snapshot_id===p.snapshot.id&&a.source_sha256===p.source.sha256,'analysis_source_mismatch');
 check(a.scenes.at(-1).start_ms+a.scenes.at(-1).duration_ms===p.snapshot.duration_ms,'analysis_duration_mismatch');
 const assets=new Set([p.snapshot.asset_id,...p.frames.map(f=>f.asset_id)]);
 for(const s of a.scenes)check(s.evidence.every(e=>assets.has(e.asset_id)),'analysis_evidence_unknown');
 for(const f of p.frames)await verifyProof(root,f);return a;
}
export async function initProject(root,input,{language='English'}={}){
 check(typeof language==='string'&&language.trim()&&language.length<=30,'invalid_language');
 check(!await exists(join(root,'project.json')),'project_already_exists');await mkdir(root,{recursive:true});
 return lock(root,async()=>{
  const source=join(root,'source','original.media');check(!await exists(source),'existing_source_preserved');await copyMedia(input,source);
  const info=await probe(source);check(info.duration_ms>=1000&&info.duration_ms<=120000,'source_duration_1_to_120_seconds_required');check(info.width*16===info.height*9,'portrait_9_16_source_required');
  const sourceProof=await proof(root,source),frames=(await extract(root,source,info.duration_ms)).map(f=>({...f,asset_id:randomUUID(),reference_id:randomUUID()}));
  const p={schema:1,algorithm_version:VERSION,id:randomUUID(),language,source:sourceProof,source_has_audio:info.has_audio,source_grant_id:randomUUID(),
   snapshot:{id:randomUUID(),revision:1,asset_id:randomUUID(),sha256:sourceProof.sha256,duration_ms:info.duration_ms,width:info.width,height:info.height},frames,timing:{policy:SOURCE_TIMING_POLICY,seed:randomUUID()},active_plan:null};
  p.identity_hash=canonicalHash(identity(p));await save(join(root,'project.json'),p);
  const template={version:1,source_snapshot_id:p.snapshot.id,source_sha256:p.source.sha256,analyzer_version:'REPLACE_WITH_ACTUAL_AGENT_AND_MODEL',scenes:[],transcript:'',analysis_questions:[]};
  await save(join(root,'analysis-template.json'),template);
  await save(join(root,'analysis-input.json'),{snapshot:p.snapshot,source:p.source,frames:p.frames,required_duration_ms:info.duration_ms,instructions:'Inspect the entire source and frame sequence. Save actual observations in analysis.json following the packaged sourceAnalysisSchema. Do not invent observations to fill the template.'});
  return {project:root,version:VERSION,source_duration_ms:info.duration_ms,frames:frames.length,next:'Inspect analysis-input.json, source/original.media and all frames; save the completed analysis.json.'};
 });
}
export async function buildPlan(root,{analysisFile=join(root,'analysis.json'),newVariant=false,directionFile,keyframesDir,speechFile}={}){
 return lock(root,async()=>{
  const p=await project(root),analysis=await analysisFor(root,p,analysisFile),references=bindings(p,analysis),sourceStoryboard=storyboard(analysis);
  const timing=newVariant?{policy:SOURCE_TIMING_POLICY,seed:randomUUID()}:p.timing,windows=sourceRemakeSchedule(p.snapshot.duration_ms,timing);
  const baseSource={analysis,references,totalMs:p.snapshot.duration_ms,language:p.language,timing};
  let segments,product,speech=[];
  if(directionFile){
   check(p.product&&keyframesDir,'replacement_product_and_keyframes_required');product=p.product;
   const direction=bindReplacementDirection(await json(directionFile),baseSource,product);
   const frameRoot=join(root,'replacement',canonicalHash(direction));await mkdir(frameRoot,{recursive:true});
   segments=[];
   for(const [i,group] of direction.groups.entries()){
    const keyframe=join(frameRoot,`frame-${i}.png`);if(!await exists(keyframe))await copyMedia(join(keyframesDir,`frame-${i}.png`),keyframe);
    const imageProof=await proof(root,keyframe);check(imageProof.bytes<=8*1024*1024,'keyframe_too_large');
    const images=[imageProof,...group.product_photo_indices.map(index=>product.photos[index])];
    const loaded=[];for(const [n,image] of images.entries())loaded.push(await imageBytes(await verifyProof(root,image),n===0?'image/png':image.mime));
    const request=buildGrokV2Request({mode:'image-to-video',prompt:replacementVideoPrompt(group,p.language,windows[i].provider_duration_seconds),durationSeconds:windows[i].provider_duration_seconds,
     firstFrame:{bytes:loaded[0],mime:'image/png'},referenceImages:loaded.slice(1).map((bytes,index)=>({bytes,mime:images[index+1].mime,id:`product-${index}`,role:'product'}))});
    segments.push({...windows[i],id:`segment-${i}`,images,body:request});
   }
  }else{
   speech=await speechFor(root,p,analysis,speechFile);
   segments=planSourceFullAi({manifestId:p.id,source:p.snapshot,analysis,analysisHash:canonicalHash(analysis),references,storyboard:sourceStoryboard,audioPolicy:'preserve_original',sourceHasSpeech:!!analysis.transcript.trim(),language:p.language,timing}).segments.map((s,i)=>nativeAudioPrompt(s,speech,p.language,windows[i]));
   const prepared=[];
   for(const [i,s] of segments.entries()){
    const images=s.grok_v2.source_reference_ids.map(id=>p.frames.find(f=>f.reference_id===id)),referenceImages=[];
    for(const [index,image] of images.entries())referenceImages.push({bytes:await imageBytes(await verifyProof(root,image),'image/jpeg'),mime:'image/jpeg',id:`ref-${index}`,role:'general'});
    const body=buildGrokV2Request({mode:s.grok_v2.mode,prompt:s.grok_v2.prompt,durationSeconds:s.provider_duration_seconds,referenceImages});
    prepared.push({...windows[i],id:`segment-${i}`,images:images.map(({path,bytes,sha256})=>({path,bytes,sha256})),body});
   }
   segments=prepared;
  }
  const planId=canonicalHash({analysis,timing,requests:segments.map(s=>canonicalHash(s.body)),product:product??null});
  const prepared=[];
  for(const s of segments){const requestFile=join(root,'requests',planId,s.id+'.json');await save(requestFile,s.body);const {body,...rest}=s;prepared.push({...rest,request:await proof(root,requestFile),request_hash:canonicalHash(body)});}
  const body={schema:1,algorithm_version:VERSION,project_id:p.id,source_sha256:p.source.sha256,source_identity_hash:p.identity_hash,analysis_hash:canonicalHash(analysis),speech_hash:canonicalHash(speech),timing,duration_ms:p.snapshot.duration_ms,audio_required:p.source_has_audio,segments:prepared};
  const plan={...body,hash:canonicalHash(body)};const path=`plans/${plan.hash}.json`;
  if(p.active_plan&&p.active_plan!==path&&!newVariant)throw Error('plan_changed_use_new_variant_to_preserve_prior_job');
  await save(join(root,path),plan);await save(join(root,'analysis.json'),analysis);await save(join(root,'project.json'),{...p,timing,active_plan:path});
  const packet={version:VERSION,plan_hash:plan.hash,segments:segments.map(s=>({id:s.id,source_start_ms:s.source_start_ms,source_end_ms:s.source_end_ms,target_ms:s.crop_to_ms,request_seconds:s.provider_duration_seconds,prompt:s.body.prompt,mode:s.body.mode,images:s.images.map(x=>x.path)}))};
  await save(join(root,'agent-packet.json'),packet);
  return {plan_hash:plan.hash,total_ms:plan.duration_ms,target_ms:plan.segments.map(s=>s.crop_to_ms),requested_seconds:plan.segments.map(s=>s.provider_duration_seconds),packet:'agent-packet.json'};
 });
}
export async function addProduct(root,manifestFile){return lock(root,async()=>{
 const p=await project(root),input=await json(manifestFile);check(typeof input.name==='string'&&input.name.trim()&&input.name.length<=200&&Array.isArray(input.claims)&&input.claims.length<=20&&input.claims.every(s=>typeof s==='string'&&s.length<=500)&&Array.isArray(input.photos)&&input.photos.length>=1&&input.photos.length<=4,'invalid_product_manifest');
 const photos=[];for(const [i,image] of input.photos.entries()){
  check(['image/jpeg','image/png','image/webp'].includes(image.mime),'product_image_mime_required');
  const source=resolve(dirname(manifestFile),image.path),hash=await proof(dirname(source),source),file=join(root,'product',`${hash.sha256}-${i}.image`);
  await imageBytes(source,image.mime);await copyMedia(source,file);photos.push({...await proof(root,file),mime:image.mime});
 }
 const product={name:input.name,claims:input.claims,photos,photoRoles:input.photos.map((x,i)=>String(x.role??(i===0?'main':'detail')))};
 await save(join(root,'project.json'),{...p,product});return {product:product.name,photos:photos.length};
});}
export async function replacementBrief(root,analysisFile=join(root,'analysis.json')){
 const p=await project(root);check(p.product,'product_required');const analysis=await analysisFor(root,p,analysisFile),references=bindings(p,analysis);
 const source={analysis,references,totalMs:p.snapshot.duration_ms,language:p.language,timing:p.timing},messages=replacementPlanningMessages(source,p.product);
 await save(join(root,'replacement-brief.json'),{messages,source_references:references,product_photos:p.product.photos});
 return {brief:'replacement-brief.json',next:'Use the host agent to save replacement-direction.json, then frames-packet to prepare the actual image-generation instructions.'};
}
export async function framesPacket(root,directionFile){const p=await project(root),a=await analysisFor(root,p,join(root,'analysis.json')),source={analysis:a,references:bindings(p,a),totalMs:p.snapshot.duration_ms,language:p.language,timing:p.timing};
 check(p.product,'product_required');const d=bindReplacementDirection(await json(directionFile),source,p.product);
 const frames=d.groups.map((g,i)=>({sequence:i,output:`frame-${i}.png`,prompt:targetFramePrompt(g,d.product_identity),images:[p.frames.find(f=>f.reference_id===g.source_reference_id).path,...g.product_photo_indices.map(n=>p.product.photos[n].path)]}));
 await save(join(root,'keyframe-packet.json'),{frames});return {packet:'keyframe-packet.json',frames:frames.length};
}
async function providerConfig(file){
 const c=await json(file);check(c.contract==='grok-v2'&&['raw','bearer'].includes(c.auth)&&/^[A-Z][A-Z0-9_]{2,79}$/.test(c.token_env),'provider_config_invalid');
 const u=new URL(c.base_url);check(u.protocol==='https:'&&!u.username&&!u.password&&!u.search&&!u.hash,'provider_https_endpoint_required');
 const token=process.env[c.token_env];check(token&&!/[\r\n]/.test(token),'provider_token_env_missing');
 return {base:u.href.replace(/\/$/,''),scope:canonicalHash({base:u.href.replace(/\/$/,''),auth:c.auth,token_env:c.token_env}),headers:{Authorization:c.auth==='bearer'?'Bearer '+token:token,'content-type':'application/json',accept:'application/json'}};
}
async function boundedJson(response){check(response.ok,'provider_http_'+response.status);let length=0,chunks=[];for await(const chunk of response.body){length+=chunk.length;check(length<=1024*1024,'provider_response_too_large');chunks.push(chunk);}return JSON.parse(Buffer.concat(chunks).toString());}
const validTask=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,180}$/.test(id);
async function downloadResult(root,plan,segment,task,c){
 const response=await fetch(`${c.base}/videos/${task}/content`,{headers:c.headers,redirect:'error',signal:AbortSignal.timeout(180000)});check(response.ok,'provider_download_http_'+response.status);
 const path=join(root,'clips',plan.hash,segment.id+'.mp4');await mkdir(dirname(path),{recursive:true});const tmp=path+'.partial';
 const f=await open(tmp,'w',0o600);let size=0;
 try{for await(const chunk of response.body){size+=chunk.length;check(size<=MAX_BYTES,'provider_video_too_large');await f.write(chunk);}await f.sync();}finally{await f.close();}
 const declared=response.headers.get('content-length');check(size>0&&(!declared||Number(declared)===size),'provider_download_incomplete');await probe(tmp);await rename(tmp,path);return proof(root,path);
}
export async function providerStep(root,configFile,{submit=false}={}){
 return lock(root,async()=>{
  const {plan}=await context(root),j=await journal(root,plan);await assertJournal(root,plan,j);const c=await providerConfig(configFile);
  for(const segment of plan.segments){
   let a=j.segments[segment.id];
   if(a){check(a.request_hash===segment.request_hash,'attempt_request_changed');if(a.provider_scope)check(a.provider_scope===c.scope,'provider_scope_changed');}
   if(a?.state==='complete'){await verifyProof(root,a.artifact);continue;}
   if(a?.state==='unknown'||a?.state==='submitting')throw Error('submission_unconfirmed:'+segment.id+': recover the original provider task; do not resubmit');
   if(a?.state==='failed')continue;
   if(!a&&submit){
    const body=await json(await verifyProof(root,segment.request));check(canonicalHash(body)===segment.request_hash,'request_changed');
    a={state:'submitting',request_hash:segment.request_hash,provider_scope:c.scope,started_at:new Date().toISOString()};j.segments[segment.id]=a;
    await save(journalPath(root,plan),j);
    try{
     const result=await boundedJson(await fetch(c.base+'/videos',{method:'POST',headers:c.headers,body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(300000)}));
     check(validTask(result.id),'provider_task_id_missing');Object.assign(a,{state:'submitted',provider_task_id:result.id});await save(journalPath(root,plan),j);
    }catch(error){a.state='unknown';a.error='submit_outcome_unconfirmed';await save(journalPath(root,plan),j);throw Error('submission_unconfirmed:'+segment.id);}
   }
   if(a?.state==='submitted'){
    const result=await boundedJson(await fetch(`${c.base}/videos/${a.provider_task_id}`,{headers:c.headers,redirect:'error',signal:AbortSignal.timeout(30000)}));
    check(result.id===a.provider_task_id&&(!result.model||result.model==='grok-bot-video'),'provider_response_identity_mismatch');
    if(result.status==='completed'){a.artifact=await downloadResult(root,plan,segment,a.provider_task_id,c);a.state='complete';a.origin='customer_provider';}
    else if(result.status==='failed')a.state='failed';
    a.checked_at=new Date().toISOString();await save(journalPath(root,plan),j);
   }
  }
  return {plan_hash:plan.hash,segments:Object.entries(j.segments).map(([id,a])=>({id,state:a.state,task:a.provider_task_id??null})),next:'Run refresh to poll existing tasks; assemble after all segments complete.'};
 });
}
export async function attachClip(root,id,file,taskId){return lock(root,async()=>{
 const {plan}=await context(root),j=await journal(root,plan),s=plan.segments.find(s=>s.id===id);check(s,'unknown_segment');await assertJournal(root,plan,j);
 const old=j.segments[id];check(!old?.artifact,'completed_clip_preserved');check(!old?.provider_task_id||old.provider_task_id===taskId,'original_provider_identity_required');
 if(old?.state==='unknown'||old?.state==='submitting')check(validTask(taskId),'original_task_identity_required_for_unknown_submission');
 const dest=join(root,'clips',plan.hash,id+'.mp4');await copyMedia(file,dest);await probe(dest);
 j.segments[id]={...old,state:'complete',request_hash:s.request_hash,provider_task_id:taskId??old?.provider_task_id??null,origin:'agent_supplied_file',artifact:await proof(root,dest)};
 await save(journalPath(root,plan),j);return {segment:id,state:'complete'};
});}
export async function bindTask(root,id,taskId){return lock(root,async()=>{
 check(validTask(taskId),'invalid_task_id');const {plan}=await context(root),j=await journal(root,plan),a=j.segments[id];
 await assertJournal(root,plan,j);
 check(a&&['unknown','submitting'].includes(a.state)&&!a.provider_task_id,'no_unknown_submission_to_recover');a.provider_task_id=taskId;a.state='submitted';await save(journalPath(root,plan),j);return {segment:id,task:taskId,next:'refresh'};
});}
export async function assemble(root){return lock(root,async()=>{
 const {p,plan}=await context(root),j=await journal(root,plan);await assertJournal(root,plan,j);check(plan.segments.every(s=>j.segments[s.id]?.state==='complete'),'segments_incomplete');
 if(j.output){await verifyProof(root,j.output.video);if(j.output.download)await verifyProof(root,j.output.download);return j.output;}
 const output=await render(root,plan,j.segments,{audioRequired:plan.audio_required});
 await save(join(root,'renders',plan.hash,'delivery.json'),{algorithm_version:VERSION,source_sha256:p.source.sha256,plan_hash:plan.hash,timing:plan.timing,segments:plan.segments.map(s=>({id:s.id,target_ms:s.crop_to_ms,requested_seconds:s.provider_duration_seconds,provider_task_id:j.segments[s.id].provider_task_id,origin:j.segments[s.id].origin})),...output});
 j.output=output;await save(journalPath(root,plan),j);return output;
});}
export async function status(root){const p=await project(root);let result={version:VERSION,project:p.id,source_verified:true,has_plan:!!p.active_plan};if(!p.active_plan)return result;
 const {plan}=await context(root),j=await journal(root,plan);await assertJournal(root,plan,j);for(const a of Object.values(j.segments))if(a.artifact)await verifyProof(root,a.artifact);if(j.output){await verifyProof(root,j.output.video);if(j.output.download)await verifyProof(root,j.output.download);}
 return {...result,plan_hash:plan.hash,segments:plan.segments.map(s=>({id:s.id,target_ms:s.crop_to_ms,requested_seconds:s.provider_duration_seconds,state:j.segments[s.id]?.state??'prepared'})),output:j.output??null};}
async function main(){
 check(Number(process.versions.node.split('.')[0])>=22,'node_22_or_newer_required');
 const [command,...args]=process.argv.slice(2),opts={};for(let i=0;i<args.length;i++){check(args[i].startsWith('--'),'expected_named_option');const k=args[i].slice(2);opts[k]=args[i+1]&&!args[i+1].startsWith('--')?args[++i]:true;}
 if(command==='doctor'){const dependencies={};for(const cmd of ['node','ffmpeg','ffprobe','yt-dlp']){try{dependencies[cmd]=(await run(cmd,[cmd==='ffmpeg'||cmd==='ffprobe'?'-version':'--version'],10000)).stdout.split('\n')[0];}catch{dependencies[cmd]='unavailable';}}return {version:VERSION,dependencies,required:['node >=22','ffmpeg with libx264 and AAC','ffprobe'],optional:['yt-dlp for URL imports'],video_compute:'customer-supplied Grok v2 endpoint or actual host video tools'};}
 const required=k=>{check(typeof opts[k]==='string'&&opts[k].trim(),'--'+k+' is required');return opts[k];};
 const root=resolve(required('project'));
 if(command==='init')return initProject(root,resolve(required('source')),{language:opts.language});
 if(command==='import-url'){
  check(typeof opts.url==='string','--url is required');const u=new URL(opts.url);check(u.protocol==='https:'&&(/^(?:www\.|m\.|vm\.|vt\.)?tiktok\.com$/i.test(u.hostname))&&!u.username&&!u.password,'tiktok_https_url_required');
  check(!await exists(join(root,'project.json')),'project_already_exists');await mkdir(root,{recursive:true});
  const output=join(root,'import.mp4');await run('yt-dlp',['--ignore-config','--no-playlist','--no-cache-dir','--use-extractors','TikTok,TikTokVM','--max-filesize',String(MAX_BYTES),'-f','best[format_id!*=watermark]','--merge-output-format','mp4','--no-overwrites','-o',output,'--',u.href],180000);
  return initProject(root,output,{language:opts.language});
 }
 if(command==='plan')return buildPlan(root,{analysisFile:opts.analysis?resolve(opts.analysis):undefined,newVariant:opts['new-variant']===true,directionFile:opts.direction?resolve(opts.direction):undefined,keyframesDir:opts.keyframes?resolve(opts.keyframes):undefined,speechFile:opts.speech?resolve(opts.speech):undefined});
 if(command==='product')return addProduct(root,resolve(required('manifest')));
 if(command==='replacement-brief')return replacementBrief(root);
 if(command==='frames-packet')return framesPacket(root,resolve(required('direction')));
 if(command==='generate'||command==='refresh')return providerStep(root,resolve(required('provider')),{submit:command==='generate'});
 if(command==='attach')return attachClip(root,required('segment'),resolve(required('video')),opts['task-id']);
 if(command==='bind-task')return bindTask(root,required('segment'),required('task-id'));
 if(command==='assemble')return assemble(root);
 if(command==='status')return status(root);
 if(command==='recover-lock'){const path=join(root,'.operation-lock'),l=await json(path);check(Number.isSafeInteger(l.pid)&&l.pid>0,'invalid_lock');try{process.kill(l.pid,0);throw Error('recorded_process_is_still_running');}catch(e){if(e.code!=='ESRCH')throw e;}await unlink(path);return {recovered:true,next:'status; unknown provider submissions still require original task recovery'};}
 throw Error('Commands: doctor, init, import-url, plan, product, replacement-brief, frames-packet, generate, refresh, attach, bind-task, assemble, status, recover-lock');
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))main().then(x=>console.log(JSON.stringify(x,null,2))).catch(e=>{console.error(JSON.stringify({error:e.code??e.message??'failed'}));process.exitCode=1;});
