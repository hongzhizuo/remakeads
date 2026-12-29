// Frozen into new generation inputs; absent on historical jobs and retries.
export const FRAME_INTERPOLATION = 'mci-v1';
// Motion estimation is CPU work. Keep its deadline below the caller, lease and
// durable-step deadlines, rather than inheriting the legacy eight-minute cap.
export const MOTION_ASSEMBLY_WALL_MS = 22 * 60 * 1000;
export const MOTION_ASSEMBLY_REQUEST_MS = 23 * 60 * 1000;
export const MOTION_ASSEMBLY_LEASE_MS = 24 * 60 * 1000;

// FFmpeg 5.1 and 6.1 both support this bounded bilateral search. Scene changes
// select a neighbouring frame instead of inventing a transition across a cut.
export const motionFrameFilter = fps => `minterpolate=fps=${fps}:mi_mode=mci:mc_mode=obmc:me_mode=bilat:me=epzs:mb_size=16:search_param=4:vsbmc=0:scd=fdiff:scd_threshold=10`;
