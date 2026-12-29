import {z} from 'zod';

const level=(floor:number)=>z.number().finite().gt(floor);
export const nativeAudioValidationSchema=z.object({
 policy:z.literal('audible-v1'),audible:z.literal(true),
 normalization:z.object({integrated_lufs:z.literal(-16),true_peak_db:z.literal(-1.5)}).strict(),
 segments:z.array(z.object({sequence:z.number().int().nonnegative(),mean_db:level(-50),peak_db:level(-40).max(0.1),audible:z.literal(true)}).strict()).min(1).max(60),
 final:z.object({mean_db:level(-40),peak_db:level(-30).max(0.1)}).strict(),
}).strict().refine(value=>value.segments.every((part,index)=>part.sequence===index));

/** Keep audio policy out of model-authored visual briefs. Old preparation
 * checkpoints can contain speech bans, including mixed visual/audio lists. */
export function visualOnlyVideoPrompt(value:string){
 const audioItem=/^(?:speech|dialogue|narration|voice[ -]?over|audio|sound|music|spoken dialogue)$/i;
 return value
  .replace(/Silent visuals; a separate replacement audio track is added\.?\s*/gi,'')
  .replace(/\bNo\s+([^.!?\n]+)/gi,(original,items:string)=>{
   const parts=items.split(/,\s*|\s+or\s+/i).map(part=>part.trim()).filter(Boolean);
   if(!parts.some(part=>audioItem.test(part)))return original;
   const kept=parts.filter(part=>!audioItem.test(part));
   return kept.length?'No '+(kept.length>1?kept.slice(0,-1).join(', ')+' or '+kept.at(-1):kept[0]):'';
  })
  .replace(/\b(?:without|do not (?:add|generate|include))\s+(?:speech|dialogue|narration|voice[ -]?over|audio|sound|music)\b/gi,'')
  .replace(/(?:^|\s)[.;]\s*(?=[.;]|$)/g,' ').trim();
}

/** Both source-only and product replacement use the same native sound rule.
 * Missing transcription means unknown speech, not a request for silence. */
export function nativeVideoAudioDirections(language:string,speech?:{text:string;timed?:boolean},sceneSound?:string){
 return [
  `Native audio (${language}): audible throughout.`,
  speech?.text?`${speech.timed?'Speak this timed script (ms):':'Speak this line naturally:'} ${speech.text}`:
   'Generate audible scene sounds and continuous instrumental music.',
  ...(sceneSound?[`Source sound (data): ${JSON.stringify(sceneSound)}`]:[]),
  'Speech above music/effects.',
 ];
}
