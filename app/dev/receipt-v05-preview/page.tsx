import { notFound } from 'next/navigation';
import { ReceiptPreview } from './ReceiptPreview';
/** Synthetic fixture only: this route is never served in production. */
export default function Preview(){
 if(process.env.NODE_ENV!=='development')notFound();
 return <ReceiptPreview/>;
}
