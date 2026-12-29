import {canonicalHash} from './canonical-json';
import {bindAutomaticAudio,mapAutomaticSpeech} from './source-audio-analysis';
import type {SourceAnalysis} from './source-replication-contract';
/** No circular hash: the receipt is part of final analysis, while B's binding
 * object is derived afterwards and lives only in config/preparation receipt. */
export function replacementAudioForAnalysis(analysis:SourceAnalysis,language?:string){
 if(!analysis.audio_observation)throw Error('source_audio_observation_required');
 const audio=bindAutomaticAudio(analysis.audio_observation,{id:analysis.source_snapshot_id,sha256:analysis.source_sha256,duration_ms:analysis.scenes.at(-1)!.start_ms+analysis.scenes.at(-1)!.duration_ms});
 if(analysis.transcript!==audio.transcript)throw Error('source_audio_analysis_transcript_mismatch');
 const segments=mapAutomaticSpeech(audio,analysis.scenes);
 const targetLanguage=language?.trim()||audio.language!;
 if(targetLanguage.toLowerCase().split(/[-_]/)[0]!==audio.language!.toLowerCase().split(/[-_]/)[0])throw Error('source_audio_language_mismatch');
 return {version:1,source_snapshot_id:analysis.source_snapshot_id,source_sha256:analysis.source_sha256,analysis_hash:canonicalHash(analysis),
  observation:{kind:'automatic_audio_analysis',evidence_ref:'automatic-audio:sha256:'+audio.receipt_sha256,receipt_sha256:audio.receipt_sha256,observed_at:audio.observed_at,has_audio:audio.has_audio,has_speech:true,language:targetLanguage},
  transcript:audio.transcript,segments};
}

/** Older prepared templates store a regional locale, newer ones the ASR base
 * language. Rebuild each immutable contract with its persisted locale; the
 * receipt validator still rejects a different spoken language or transcript. */
export function preparedSourceAudioMatches(analysis:SourceAnalysis,config:any,configHash:string,planAudio:any){
 const automatic=replacementAudioForAnalysis(analysis,config.source_audio?.observation?.language);
 return canonicalHash(config)===configHash&&canonicalHash(planAudio)===canonicalHash(automatic)&&
  canonicalHash(config.source_audio)===canonicalHash(automatic);
}
