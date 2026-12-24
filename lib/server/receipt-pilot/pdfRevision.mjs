// Only the rendered copy's cache identity changes. The sealed manifest, member
// signature hashes, declaration and verification keys remain byte-for-byte intact.
import {createHash} from 'node:crypto';
import {canonicalJson} from './domain.mjs';

export const CONSOLIDATED_RENDERER_VERSION=4;
export function receiptPdfRevision(members,states={},options={}){
 const records=members.map(m=>[m.memberId,states[m.memberId]?.signatureHash||null,states[m.memberId]?.revokedAt||null]);
 // New remessas use the institutional renderer from their first unsigned copy.
 // Existing active synthetic remessas receive a new derivative only after a
 // real test signature exists; closed historical and old institutional batches
 // keep their old cache identity. No writes occur until a normal render action.
 const version=options.synthetic===true&&!options.closed&&records.some(r=>!!r[1])
   ? CONSOLIDATED_RENDERER_VERSION : [2,3,CONSOLIDATED_RENDERER_VERSION].includes(options.rendererVersion)?options.rendererVersion:null;
 const officialComplete=members.length>0&&members.every(m=>states[m.memberId]?.signatureHash&&!states[m.memberId]?.revokedAt&&['archived','pending-review','validated'].includes(states[m.memberId]?.govStatus));
 const source=options.official===true?['receipt-institutional-renderer',1,records,officialComplete]:version?['receipt-consolidated-renderer',version,records]:records;
 return createHash('sha256').update(canonicalJson(source)).digest('hex');
}
