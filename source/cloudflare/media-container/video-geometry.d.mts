export type VideoAspectRatio='9:16'|'16:9'|'1:1'|'4:3'|'3:4'|'3:2'|'2:3';
export type VideoGeometry={aspect_ratio:VideoAspectRatio;width:number;height:number};
export const VIDEO_GEOMETRIES:Readonly<Record<VideoAspectRatio,Readonly<{width:number;height:number}>>>;
export function closestVideoAspectRatio(width:number,height:number):VideoAspectRatio;
export function generationVideoGeometry(spec:unknown):VideoGeometry;
export function providerVideoGeometryMatches(status:{resolution?:unknown;width?:unknown;height?:unknown},geometry:VideoGeometry):boolean;
export function receiptVideoGeometryMatches(receipt:unknown):boolean;
