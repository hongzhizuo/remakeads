import { open } from 'node:fs/promises';

// This is an export preset, not evidence of camera capture or a detector result.
export const PHONE_FINISH = 'phone-sdr-v1';
export const PHONE_FILTER = 'deflicker=size=5:mode=am,hqdn3d=1.5:1.125:2.25:1.6875';
// Encode normalized clips at this same 600Hz clock: FFmpeg 5.1 applies copy
// bitstream filters after timestamp rescaling, while 6.1 uses the input clock.
// Explicit PTS/DTS retain B-frame ordering; duration fixes the final sample.
export const phoneMuxArgs = () => ['-map_metadata', '-1', '-map_metadata:s', '-1', '-map_chapters', '-1',
  '-fflags', '+bitexact', '-metadata', 'encoder=', '-metadata:s:v:0', 'encoder=H.264',
  '-metadata:s:v:0', 'handler_name=Core Media Video', '-metadata:s:a:0', 'handler_name=Core Media Audio',
  '-video_track_timescale', '600', '-bsf:v', 'filter_units=remove_types=6,setts=pts=STARTPTS+20*round((PTS-STARTPTS)/20):dts=STARTPTS+20*round((DTS-STARTPTS)/20):duration=20'];

/** FFmpeg's MOV muxer hardcodes FFMP in the video sample entry. Edit only that
 * validated field, never search/replace the compressed picture or audio bytes.
 * The enclosing assembly receipt records that this is a simulated export. */
export async function setMovVideoVendor(path) {
  const file = await open(path, 'r+');
  try {
    const size = (await file.stat()).size;
    const header = Buffer.alloc(16);
    let moov;
    for (let offset = 0, count = 0; offset < size && count < 64; count++) {
      if ((await file.read(header, 0, 16, offset)).bytesRead < 8) throw Error('MOV_ATOM_INVALID');
      const short = header.readUInt32BE(0), length = short === 1 ? Number(header.readBigUInt64BE(8)) : short || size - offset;
      const head = short === 1 ? 16 : 8;
      if (!Number.isSafeInteger(length) || length < head || offset + length > size) throw Error('MOV_ATOM_INVALID');
      if (header.toString('ascii', 4, 8) === 'moov') { moov = { offset, length, head }; break; }
      offset += length;
    }
    if (!moov || moov.length > 4 * 1024 * 1024) throw Error('MOV_METADATA_LIMIT');
    const data = Buffer.alloc(moov.length);
    if ((await file.read(data, 0, data.length, moov.offset)).bytesRead !== data.length) throw Error('MOV_ATOM_INVALID');
    let changed = 0;
    function walk(start, end, parents) {
      for (let at = start; at < end;) {
        if (at + 8 > end) throw Error('MOV_ATOM_INVALID');
        const length = data.readUInt32BE(at), kind = data.toString('ascii', at + 4, at + 8);
        if (length < 8 || at + length > end) throw Error('MOV_ATOM_INVALID');
        const chain = [...parents, kind].join('/');
        if (['trak', 'mdia', 'minf', 'stbl'].includes(kind)) walk(at + 8, at + length, [...parents, kind]);
        if (chain === 'trak/mdia/minf/stbl/stsd') {
          if (length < 16 || data.readUInt32BE(at + 12) !== 1) throw Error('MOV_SAMPLE_ENTRY_INVALID');
          const entry = at + 16, entrySize = data.readUInt32BE(entry);
          if (entry + entrySize > at + length || entrySize < 8) throw Error('MOV_SAMPLE_ENTRY_INVALID');
          if (data.toString('ascii', entry + 4, entry + 8) === 'avc1') {
            if (entrySize < 86) throw Error('MOV_SAMPLE_ENTRY_INVALID');
            if (data.toString('ascii', entry + 20, entry + 24) !== 'FFMP') throw Error('MOV_VENDOR_UNEXPECTED');
            data.write('appl', entry + 20, 4, 'ascii'); changed++;
          }
        }
        at += length;
      }
    }
    walk(moov.head, data.length, []);
    if (changed !== 1) throw Error('MOV_VIDEO_ENTRY_MISSING');
    await file.write(data, 0, data.length, moov.offset);
  } finally { await file.close(); }
}

export async function exportPhoneMov(input, output, execute) {
  await execute('ffmpeg', ['-v', 'error', '-nostdin', '-protocol_whitelist', 'file,pipe', '-threads', '1', '-i', input,
    '-map', '0:v:0', '-map', '0:a:0?', '-c', 'copy', ...phoneMuxArgs(),
    '-metadata', 'com.apple.quicktime.make=Apple', '-metadata', 'com.apple.quicktime.model=iPhone 15',
    '-movflags', '+faststart+use_metadata_tags', '-f', 'mov', '-y', output]);
  await setMovVideoVendor(output);
}
