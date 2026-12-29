import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createReadStream} from 'node:fs';
import {mkdir,stat,writeFile,copyFile,realpath,lstat,readFile} from 'node:fs/promises';
import {resolve,join,relative,isAbsolute,dirname} from 'node:path';
import {createHash} from 'node:crypto';
import {PHONE_FILTER,phoneMuxArgs,exportPhoneMov} from './phone-finish.mjs';

const execute=promisify(execFile);
export const MAX_BYTES=128*1024*1024;
export const check=(condition,message)=>{if(!condition)throw Error(message);};
export async function run(binary,args,timeout=240000){
 try{return await execute(binary,args,{timeout,maxBuffer:2*1024*1024,windowsHide:true,env:{...process.env,OMP_NUM_THREADS:'1',OPENBLAS_NUM_THREADS:'1'}});}
 catch(error){throw Error(`${binary}_failed:${error.code??'process'}:${String(error.stderr??'').slice(-1200)}`);}
}
export async function hashFile(file){const hash=createHash('sha256');for await(const b of createReadStream(file))hash.update(b);return hash.digest('hex');}
export async function localPath(root,name){
 check(typeof name==='string'&&name.length<=500&&!isAbsolute(name)&&!name.split(/[\\/]/).some(x=>!x||x==='.'||x==='..'),'invalid_project_path');
 const target=resolve(root,name),actual=await realpath(target),base=await realpath(root);
 check(actual.startsWith(base+'/')||actual.startsWith(base+'\\'),'project_path_escape');return actual;
}
export async function proof(root,file){return {path:relative(root,file).replaceAll('\\','/'),bytes:(await stat(file)).size,sha256:await hashFile(file)};}
export async function verifyProof(root,item){
 const file=await localPath(root,item.path),size=(await stat(file)).size;
 check(size===item.bytes&&size<=MAX_BYTES&&await hashFile(file)===item.sha256,'artifact_changed:'+item.path);return file;
}
export async function copyMedia(source,destination){
 const info=await lstat(source);check(info.isFile()&&info.size>0&&info.size<=MAX_BYTES,'source_size_or_type_invalid');
 await mkdir(dirname(destination),{recursive:true});await copyFile(source,destination);return destination;
}
export async function imageBytes(file,mime){
 const info=await lstat(file);check(info.isFile()&&info.size>0&&info.size<=8*1024*1024,'image_size_or_type_invalid');
 const b=await readFile(file);
 const actual=b.length>=3&&b[0]===255&&b[1]===216&&b[2]===255?'image/jpeg':b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))?'image/png':b.toString('ascii',0,4)==='RIFF'&&b.toString('ascii',8,12)==='WEBP'?'image/webp':null;
 check(actual&&actual===mime,'image_mime_mismatch');return b;
}
const inputArgs=['-v','error','-nostdin','-protocol_whitelist','file,pipe','-threads','1'];
export async function probe(file){
 const size=(await stat(file)).size;check(size>0&&size<=MAX_BYTES,'video_size_invalid');
 const {stdout}=await run('ffprobe',['-v','error','-protocol_whitelist','file,pipe','-count_frames','-show_streams','-show_format','-of','json',file],30000);
 const info=JSON.parse(stdout),video=info.streams.find(s=>s.codec_type==='video'),audio=info.streams.find(s=>s.codec_type==='audio');
 const seconds=Number(video?.duration??info.format?.duration);check(video&&seconds>0&&seconds<=125&&video.width*video.height<=3840*2160,'video_invalid');
 return {duration_ms:Math.round(seconds*1000),width:video.width,height:video.height,has_audio:!!audio,video,audio};
}
export async function extract(root,source,durationMs){
 await mkdir(join(root,'frames'),{recursive:true});
 const count=Math.min(90,Math.max(2,Math.ceil(durationMs/1000))),step=durationMs/count;
 await run('ffmpeg',[...inputArgs,'-i',source,'-an','-vf',`fps=${1000/step}:start_time=0:round=down,scale=360:640:force_original_aspect_ratio=decrease`,
  '-frames:v',String(count),'-q:v','3','-filter_threads','1','-threads','1','-y',join(root,'frames','frame-%03d.jpg')]);
 const frames=[];
 for(let i=0;i<count;i++){
  const file=join(root,'frames',`frame-${String(i+1).padStart(3,'0')}.jpg`);
  const item=await proof(root,file);check(item.bytes<=8*1024*1024,'frame_too_large');
  frames.push({...item,ordinal:i,source_time_ms:Math.min(durationMs-1,Math.round(i*step))});
 }
 return frames;
}
const tempo=value=>{const factors=[];while(value>2){factors.push(2);value/=2;}while(value<.5){factors.push(.5);value/=.5;}factors.push(value);return factors.map(n=>'atempo='+n.toFixed(10)).join(',');};

/** Filesystem adapter for the deployed RemakeAds FFmpeg assembly filters.
 * Per-segment output windows come from the unchanged nonuniform planner. */
export async function render(root,plan,clips,{audioRequired=false,finish='phone-sdr-v1'}={}){
 const folder=join(root,'renders',plan.hash);await mkdir(folder,{recursive:true});
 const fps=finish==='phone-sdr-v1'?30:24,parts=[];let elapsed=0;
 for(const segment of plan.segments){
  const clip=clips[segment.id];check(clip?.artifact,'segment_not_ready:'+segment.id);
  const file=await verifyProof(root,clip.artifact),info=await probe(file);
  check(!['smpte2084','arib-std-b67'].includes(info.video.color_transfer),'hdr_input_requires_tonemapping');
  const start=Math.round(elapsed*fps/1000);elapsed+=segment.crop_to_ms;
  const frames=Math.round(elapsed*fps/1000)-start;
  parts.push({file,info,frames,seconds:frames/fps});
 }
 const hasAudio=parts.some(p=>p.info.has_audio);check(!audioRequired||hasAudio,'required_generated_audio_missing');
 const normalized=[];let bytes=0;
 for(const [i,p] of parts.entries()){
  const file=join(folder,`part-${i}.mp4`),filter=`${finish==='phone-sdr-v1'?PHONE_FILTER+',':''}setpts=${(p.seconds*1000/p.info.duration_ms).toFixed(10)}*(PTS-STARTPTS),fps=${fps},scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280,setsar=1,format=yuv420p,tpad=stop_mode=clone:stop_duration=1,trim=end_frame=${p.frames}`;
  const args=[...inputArgs,'-i',p.file,'-map','0:v:0','-vf',filter,'-frames:v',String(p.frames),'-c:v','libx264','-preset','veryfast','-crf',finish==='phone-sdr-v1'?'18':'23','-pix_fmt','yuv420p'];
  if(finish==='phone-sdr-v1')args.push('-color_primaries','bt709','-color_trc','bt709','-colorspace','bt709','-color_range','tv','-video_track_timescale','600');
  if(hasAudio&&p.info.has_audio)args.push('-map','0:a:0','-af',`${tempo(p.info.duration_ms/1000/p.seconds)},apad,atrim=duration=${p.seconds},asetpts=PTS-STARTPTS`,'-c:a','aac','-ar','48000','-ac','2','-b:a','128k');
  else if(hasAudio)args.push('-filter_complex',`anullsrc=r=48000:cl=stereo,atrim=duration=${p.seconds}[gap]`,'-filter_complex_threads','1','-map','[gap]','-c:a','aac','-ar','48000','-ac','2','-b:a','128k');
  else args.push('-an');
  args.push('-filter_threads','1','-threads','1','-t',String(p.seconds),'-fs',String(MAX_BYTES),'-movflags','+faststart','-y',file);
  await run('ffmpeg',args);bytes+=(await stat(file)).size;check(bytes<=MAX_BYTES,'normalized_output_too_large');normalized.push(file);
 }
 const list=join(folder,'concat.txt');
 await writeFile(list,normalized.map((file,i)=>`file 'part-${i}.mp4'\nduration ${parts[i].seconds.toFixed(9)}`).join('\n')+'\n');
 const video=join(folder,'remake.mp4'),mov=join(folder,'remake.mov'),poster=join(folder,'poster.jpg'),seconds=elapsed/1000;
 await run('ffmpeg',[...inputArgs,'-f','concat','-safe','1','-i',list,'-map','0:v:0','-map','0:a?','-c','copy',...(finish==='phone-sdr-v1'?phoneMuxArgs():[]),'-t',String(seconds),'-movflags','+faststart','-fs',String(MAX_BYTES),'-y',video]);
 const info=await probe(video),expectedFrames=Math.round(elapsed*fps/1000);
 check(info.video.codec_name==='h264'&&info.width===720&&info.height===1280&&Number(info.video.nb_read_frames)===expectedFrames&&Math.abs(info.duration_ms-elapsed)<=1000/fps+1&&info.has_audio===hasAudio,'output_validation_failed');
 const decoded=await run('ffmpeg',[...inputArgs,'-v',audioRequired?'info':'error','-xerror','-i',video,'-map','0:v:0','-map','0:a?',...(audioRequired?['-af','volumedetect']:[]),'-filter_threads','1','-threads','1','-f','null','-']);
 if(audioRequired){const peak=/max_volume:\s*(-?(?:\d+(?:\.\d+)?|inf))\s*dB/.exec(decoded.stderr);check(peak&&Number(peak[1])>-91,'output_audio_is_silent');}
 await run('ffmpeg',[...inputArgs,'-i',video,'-frames:v','1','-q:v','3','-filter_threads','1','-threads','1','-y',poster]);
 let download;
 if(finish==='phone-sdr-v1'){await exportPhoneMov(video,mov,async(binary,args)=>run(binary,args));const m=await probe(mov);check(Number(m.video.nb_read_frames)===expectedFrames&&Math.abs(m.duration_ms-info.duration_ms)<=2,'mov_validation_failed');download=await proof(root,mov);}
 return {video:await proof(root,video),poster:await proof(root,poster),...(download?{download}:{}),duration_ms:info.duration_ms,fps,frames:expectedFrames,has_audio:hasAudio,finish,full_decode:true,capture_origin:'processed',device_metadata:finish==='phone-sdr-v1'?'simulated':'none'};
}
