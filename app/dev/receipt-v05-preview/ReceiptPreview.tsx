'use client';
import {ReceiptAdmin} from '@/features/receipt-pilot/ReceiptAdmin';
import type {User} from 'firebase/auth';
const mockUser={getIdToken:async()=>'fixture-only'} as User;
export function ReceiptPreview(){return <main className="min-h-screen bg-slate-100 p-3 sm:p-8"><ReceiptAdmin user={mockUser} invoices={[]} comissoes={[]} commissionRegistry={<p>Cadastro de designações (fixture)</p>}/></main>}
