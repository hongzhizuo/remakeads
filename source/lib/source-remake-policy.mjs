import {ensure,hashValue,isUuid} from './provider-input-core.mjs';
export const SOURCE_REMAKE_POLICY='six-to-ten-seconds-v1';
export const SOURCE_TIMING_POLICY='nonuniform-v1';

const windowsForCount=(totalMs,count)=>Array.from({length:count},(_,i)=>{
 const start_ms=Math.round(totalMs*i/count),target_end_ms=Math.round(totalMs*(i+1)/count);
 return {start_ms,target_end_ms,crop_to_ms:target_end_ms-start_ms,provider_duration_seconds:Math.max(6,Math.ceil((target_end_ms-start_ms)/1000))};
});

/** Balance around eight seconds, absorbing the tail into the whole timeline. */
export function sourceRemakeWindows(totalMs){
 ensure(Number.isInteger(totalMs)&&totalMs>=1000&&totalMs<=120000,'source_duration_invalid');
 const minimum=Math.ceil(totalMs/10000),maximum=Math.floor(totalMs/6000);
 const count=maximum>=minimum?Math.max(minimum,Math.min(maximum,Math.round(totalMs/8000))):minimum;
 return windowsForCount(totalMs,count);
}

/** Keep each group's source content fixed while changing its output duration.
 * A frozen job seed makes retries identical. Missing timing preserves old jobs.
 * Transfers are bounded to 15% per group and conserve the exact total length. */
export function sourceRemakeSchedule(totalMs,timing){
 let source=sourceRemakeWindows(totalMs);
 if(timing){
  ensure(timing.policy===SOURCE_TIMING_POLICY&&isUuid(timing.seed),'source_timing_invalid');
  // Near the ten-second ceiling two groups cannot trade meaningful duration.
  // Leave headroom before selecting source content and reserving request cost.
  if(source.length>1&&totalMs/source.length>9000)source=windowsForCount(totalMs,source.length+1);
 }
 const durations=source.map(window=>window.crop_to_ms);
 if(timing&&source.length>1){
  const order=source.map((_,index)=>({index,key:hashValue([timing.policy,timing.seed,index])})).sort((a,b)=>a.key.localeCompare(b.key));
  for(let i=0;i+1<order.length;i+=2){
   const from=order[i].index,to=order[i+1].index;
   const room=Math.floor(Math.min(source[from].crop_to_ms*.15,source[to].crop_to_ms*.15,10000-durations[to]));
   const fraction=.6+.4*parseInt(order[i].key.slice(0,8),16)/0xffffffff;
   const transfer=Math.max(1,Math.floor(room*fraction));
   ensure(room>=transfer,'source_timing_headroom');
   durations[from]-=transfer;durations[to]+=transfer;
  }
 }
 let end=0;
 return source.map((window,index)=>{
  const start_ms=end;end+=durations[index];
  return {start_ms,target_end_ms:end,crop_to_ms:durations[index],provider_duration_seconds:Math.max(6,Math.ceil(durations[index]/1000)),source_start_ms:window.start_ms,source_end_ms:window.target_end_ms};
 });
}

/** Move storyboard boundaries with their source groups; references retain their
 * original source timestamps and scene identities. Preserve tiny scenes too.
 * @template {{start_ms:number,duration_ms:number}} T
 * @param {T[]} storyboard
 * @returns {T[]}
 */
export function retimeSourceStoryboard(storyboard,totalMs,timing){
 if(!timing)return storyboard;
 const windows=sourceRemakeSchedule(totalMs,timing),mapped=new Map();
 const boundaries=[...new Set(storyboard.flatMap(scene=>[scene.start_ms,scene.start_ms+scene.duration_ms]))].sort((a,b)=>a-b);
 for(const window of windows){
  mapped.set(window.source_start_ms,window.start_ms);mapped.set(window.source_end_ms,window.target_end_ms);
  const inside=boundaries.filter(time=>time>window.source_start_ms&&time<window.source_end_ms);let previous=window.start_ms;
  for(const [index,time] of inside.entries()){
   const ideal=window.start_ms+Math.round((time-window.source_start_ms)*window.crop_to_ms/(window.source_end_ms-window.source_start_ms));
   const target=Math.max(previous+1,Math.min(window.target_end_ms-(inside.length-index),ideal));
   ensure(target<window.target_end_ms,'source_timing_scene_too_short');mapped.set(time,target);previous=target;
  }
 }
 return storyboard.map(scene=>({...scene,start_ms:mapped.get(scene.start_ms),duration_ms:mapped.get(scene.start_ms+scene.duration_ms)-mapped.get(scene.start_ms)}));
}

export function assertSourceTiming(g){
 if(!g.source_timing)return;
 ensure(g.render_mode==='full_ai'&&g.input_mode==='no_video'&&g.provider?.id==='madeinred-grok'&&['2','3'].includes(g.provider?.contract_version)&&g.audio?.policy==='provider_native','source_timing_scope');
 const windows=sourceRemakeSchedule(g.timeline.total_ms,g.source_timing);
 ensure(windows.length===g.ai_segments.length&&windows.every((window,index)=>['start_ms','target_end_ms','crop_to_ms','provider_duration_seconds'].every(key=>window[key]===g.ai_segments[index][key])),'source_timing_mismatch');
}

/** Bind a render interval to every storyboard shot it overlaps. Source analysis
 * stays immutable; the output storyboard may use the frozen timing map. */
export function sourceSegmentSceneIds(g,segment){
 const v=segment.grok_v2;
 if(!v?.remake_policy){ensure(v?.source_scene_ids===undefined,'source_remake_policy_missing');return [segment.scene_id];}
 ensure(v.remake_policy===SOURCE_REMAKE_POLICY&&['2','3'].includes(g.provider?.contract_version)&&(g.source_reference_manifest?.length||(g.template?.source_snapshot_id&&g.product?.id&&g.product?.revision&&g.product.image_asset_ids?.length))&&
  v.mode==='reference-to-video'&&segment.provider_duration_seconds>=6&&segment.provider_duration_seconds<=10,
  'source_remake_policy_invalid');
 const expected=g.storyboard.filter(s=>s.start_ms<segment.target_end_ms&&s.start_ms+s.duration_ms>segment.start_ms).map(s=>s.id);
 ensure(expected.length>0&&segment.scene_id===expected[0]&&hashValue(expected)===hashValue(v.source_scene_ids),
  'source_remake_scene_binding');
 return expected;
}
