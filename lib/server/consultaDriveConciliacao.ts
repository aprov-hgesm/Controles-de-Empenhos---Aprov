import { collection, getDocsFromServer, type Firestore } from 'firebase/firestore';
import type { Empenho } from '../types';
import { conciliar, type NotaParaConciliacao } from '../consulta-drive/conciliacao';

type Escopo = { workspaceId: string; ug: string };

/** O servidor fornece a sessão Firestore do usuário e valida flag, fundador e UG em cada chamada. */
export async function consultarConciliacao(
  autorizar: () => Promise<Escopo & { db: Firestore }>, pendencia: Escopo & { nota: NotaParaConciliacao },
) {
  const { db, workspaceId, ug } = await autorizar();
  if (!workspaceId || workspaceId.includes('/') || !ug || workspaceId !== pendencia.workspaceId || ug !== pendencia.ug) {
    throw new Error('Pendência fora do escopo autorizado');
  }
  const snapshot = await getDocsFromServer(collection(db, 'workspaces', workspaceId, 'empenhos'));
  const lidoEm = new Date().toISOString();
  const empenhos = snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id }) as Empenho);
  return { workspaceId, ug, lidoEm, ...conciliar(pendencia.nota, empenhos) };
}
