import type { ReactNode } from 'react';
// Signing/verification links must always load the deployed version (including old links).
export const dynamic = 'force-dynamic';
export const revalidate = 0;
export default function ReceiptSigningLayout({children}:{children:ReactNode}) { return children; }
