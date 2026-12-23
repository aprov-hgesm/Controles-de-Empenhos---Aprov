'use client';
import {useState,type ReactNode} from 'react';
import {Calendar,Check,Edit,Loader2,Save,Trash2,UserCheck,Users,X} from 'lucide-react';
import {removeComissao} from '../../../lib/firebaseSync';
import {MILITARY_RANKS} from '../../empenhos/domain/empenhoHelpers';
import type {Comissao,ComissaoVistoResponsavel} from '../../../lib/types';
import type {NotasFiscaisViewContext} from './NotasFiscaisView';

// Exact legacy registry extracted without altering its state, fields, actions or data.
export function CommissionRegistry({context,renderMemberEmails}:{renderMemberEmails?:(commission:Comissao)=>ReactNode;context:Pick<NotasFiscaisViewContext,'comissaoAux1Nome' | 'comissaoAux1Posto' | 'comissaoAux2Nome' | 'comissaoAux2Posto' | 'comissaoAux3Nome' | 'comissaoAux3Posto' | 'comissaoBoletimDate' | 'comissaoBoletimNum' | 'comissaoMes' | 'comissaoPresNome' | 'comissaoPresPosto' | 'comissoes' | 'organizationShortName' | 'handleDeleteAllComissoes' | 'handleSaveComissao' | 'setComissaoAux1Nome' | 'setComissaoAux1Posto' | 'setComissaoAux2Nome' | 'setComissaoAux2Posto' | 'setComissaoAux3Nome' | 'setComissaoAux3Posto' | 'setComissaoBoletimDate' | 'setComissaoBoletimNum' | 'setComissaoMes' | 'setComissaoPresNome' | 'setComissaoPresPosto' | 'setComissoes' | 'showToast' | 'user'>}){
  const {comissaoAux1Nome, comissaoAux1Posto, comissaoAux2Nome, comissaoAux2Posto, comissaoAux3Nome, comissaoAux3Posto, comissaoBoletimDate, comissaoBoletimNum, comissaoMes, comissaoPresNome, comissaoPresPosto, comissoes, organizationShortName, handleDeleteAllComissoes, handleSaveComissao, setComissaoAux1Nome, setComissaoAux1Posto, setComissaoAux2Nome, setComissaoAux2Posto, setComissaoAux3Nome, setComissaoAux3Posto, setComissaoBoletimDate, setComissaoBoletimNum, setComissaoMes, setComissaoPresNome, setComissaoPresPosto, setComissoes, showToast, user}=context;
  const [isSavingComissao, setIsSavingComissao] = useState(false);
  const [editingComissaoId, setEditingComissaoId] = useState<string | null>(null);
  const [comissaoVistoResponsavel, setComissaoVistoResponsavel] = useState<ComissaoVistoResponsavel>('FISCAL_ADMINISTRATIVO');
  const cancelComissaoEditing = () => {
    setEditingComissaoId(null);
    setComissaoVistoResponsavel('FISCAL_ADMINISTRATIVO');
    setComissaoBoletimNum('');
    setComissaoBoletimDate('');
    setComissaoPresNome('');
    setComissaoAux1Nome('');
    setComissaoAux2Nome('');
    setComissaoAux3Nome('');
  };

  const startComissaoEditing = (comissao: Comissao) => {
    setEditingComissaoId(comissao.id);
    setComissaoMes(comissao.mesReferencia);
    setComissaoBoletimNum(comissao.boletimNumero);
    setComissaoBoletimDate(comissao.boletimData);
    setComissaoPresPosto(comissao.presidente.postoGraduacao);
    setComissaoPresNome(comissao.presidente.nomeCompleto);
    const auxiliaries = (comissao.auxiliares || []).filter((aux) => aux?.nomeCompleto?.trim());
    setComissaoAux1Posto(auxiliaries[0]?.postoGraduacao || 'Tenente');
    setComissaoAux1Nome(auxiliaries[0]?.nomeCompleto || '');
    setComissaoAux2Posto(auxiliaries[1]?.postoGraduacao || 'Sargento');
    setComissaoAux2Nome(auxiliaries[1]?.nomeCompleto || '');
    setComissaoAux3Posto(auxiliaries[2]?.postoGraduacao || 'Cabo');
    setComissaoAux3Nome(auxiliaries[2]?.nomeCompleto || '');
    setComissaoVistoResponsavel(comissao.vistoResponsavel === 'ORDENADOR_DESPESAS'
      ? 'ORDENADOR_DESPESAS'
      : 'FISCAL_ADMINISTRATIVO');
  };

  const saveComissaoWithFeedback = async () => {
    if (isSavingComissao) return;
    setIsSavingComissao(true);
    try {
      const saved = await handleSaveComissao({
        editingId: editingComissaoId,
        vistoResponsavel: comissaoVistoResponsavel,
      });
      if (saved) {
        setEditingComissaoId(null);
        setComissaoVistoResponsavel('FISCAL_ADMINISTRATIVO');
      }
    } finally {
      setIsSavingComissao(false);
    }
  };

  return (
                <div className={"grid grid-cols-1 xl:grid-cols-12 gap-6 "+(renderMemberEmails?"":"pb-24")}>
                  {/* Left Column: Register New Committee */}
                  <div className="xl:col-span-6 bg-white p-5 sm:p-6 rounded-2xl border border-gray-100 shadow-sm space-y-6">
                    <div>
                      <h3 className="text-lg font-bold text-[#0b1c30] tracking-tight flex items-center gap-2">
                        <Users className="w-5 h-5 text-[#00288e]" /> {editingComissaoId ? 'Editar Comissão de Recebimento' : 'Cadastrar Comissão de Recebimento'}
                      </h3>
                      <p className="text-xs text-gray-500 font-medium font-semibold">As comissões são nomeadas mensalmente por Boletim da OM: {organizationShortName}</p>
                    </div>

                    <div className="space-y-4">
                      {/* Month of reference */}
                      <div>
                        <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">Mês da Comissão</label>
                        <input
                          type="month"
                          value={comissaoMes}
                          onChange={(e) => setComissaoMes(e.target.value)}
                          disabled={!!editingComissaoId}
                          className="w-full h-11 px-3 bg-gray-50 border border-gray-200 rounded-xl focus:bg-white focus:border-[#00288e] outline-none font-semibold text-sm text-[#0b1c30] transition-colors shadow-inner"
                        />
                      </div>

                      {/* Bulletin details */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">Boletim Interno nº</label>
                          <input
                            type="text"
                            placeholder="Ex: 145"
                            value={comissaoBoletimNum}
                            onChange={(e) => setComissaoBoletimNum(e.target.value)}
                            className="w-full h-11 px-3 bg-gray-50 border border-gray-200 rounded-xl focus:bg-white focus:border-[#00288e] outline-none font-semibold text-sm text-[#0b1c30] transition-colors shadow-inner"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">Data do Boletim</label>
                          <input
                            type="date"
                            value={comissaoBoletimDate}
                            onChange={(e) => setComissaoBoletimDate(e.target.value)}
                            className="w-full h-11 px-3 bg-gray-50 border border-gray-200 rounded-xl focus:bg-white focus:border-[#00288e] outline-none font-semibold text-sm text-[#0b1c30] transition-colors shadow-inner"
                          />
                        </div>
                      </div>

                      {/* President */}
                      <div className="p-4 bg-blue-50/50 rounded-xl border border-blue-100/50 space-y-3">
                        <div className="flex items-center gap-2 pb-2 border-b border-blue-100/30">
                          <UserCheck className="w-4 h-4 text-[#00288e]" />
                          <span className="text-xs font-extrabold text-[#00288e] uppercase tracking-wider">Presidente da Comissão</span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                          <div className="sm:col-span-1">
                            <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-wider mb-1">Posto/Grad.</label>
                            <select
                              value={comissaoPresPosto}
                              onChange={(e) => setComissaoPresPosto(e.target.value)}
                              className="w-full h-10 px-2 rounded-lg border border-gray-200 bg-white focus:border-[#00288e] outline-none font-bold text-xs text-[#0b1c30]"
                            >
                              {MILITARY_RANKS.map(rank => (
                                <option key={rank} value={rank}>{rank}</option>
                              ))}
                            </select>
                          </div>
                          <div className="sm:col-span-2">
                            <label className="block text-[10px] font-bold text-gray-500 uppercase tracking-wider mb-1">Nome Completo</label>
                            <input
                              type="text"
                              placeholder="Ex: Carlos Eduardo Souza Silva"
                              value={comissaoPresNome}
                              onChange={(e) => setComissaoPresNome(e.target.value)}
                              className="w-full h-10 px-3 bg-white border border-gray-200 rounded-lg focus:border-[#00288e] outline-none font-semibold text-xs text-[#0b1c30] shadow-sm"
                            />
                          </div>
                        </div>
                      </div>

                      {/* Auxiliaries */}
                      <div className="p-4 bg-gray-50/70 rounded-xl border border-gray-100 space-y-4">
                        <span className="text-xs font-extrabold text-gray-500 uppercase tracking-wider block border-b border-gray-200/50 pb-2">
                          Membros Auxiliares (até 3, opcionais)
                        </span>

                        {/* Auxiliary 1 */}
                        <div className="space-y-1">
                          <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block">1º Auxiliar</span>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div className="sm:col-span-1">
                              <select
                                value={comissaoAux1Posto}
                                onChange={(e) => setComissaoAux1Posto(e.target.value)}
                                className="w-full h-10 px-2 rounded-lg border border-gray-200 bg-white focus:border-[#00288e] outline-none font-bold text-xs text-[#0b1c30]"
                              >
                                {MILITARY_RANKS.map(rank => (
                                  <option key={rank} value={rank}>{rank}</option>
                                ))}
                              </select>
                            </div>
                            <div className="sm:col-span-2">
                              <input
                                type="text"
                                placeholder="Nome completo do 1º auxiliar"
                                value={comissaoAux1Nome}
                                onChange={(e) => setComissaoAux1Nome(e.target.value)}
                                className="w-full h-10 px-3 bg-white border border-gray-200 rounded-lg focus:border-[#00288e] outline-none font-semibold text-xs text-[#0b1c30] shadow-sm"
                              />
                            </div>
                          </div>
                        </div>

                        {/* Auxiliary 2 */}
                        <div className="space-y-1 pt-2 border-t border-gray-200/30">
                          <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block">2º Auxiliar</span>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div className="sm:col-span-1">
                              <select
                                value={comissaoAux2Posto}
                                onChange={(e) => setComissaoAux2Posto(e.target.value)}
                                className="w-full h-10 px-2 rounded-lg border border-gray-200 bg-white focus:border-[#00288e] outline-none font-bold text-xs text-[#0b1c30]"
                              >
                                {MILITARY_RANKS.map(rank => (
                                  <option key={rank} value={rank}>{rank}</option>
                                ))}
                              </select>
                            </div>
                            <div className="sm:col-span-2">
                              <input
                                type="text"
                                placeholder="Nome completo do 2º auxiliar"
                                value={comissaoAux2Nome}
                                onChange={(e) => setComissaoAux2Nome(e.target.value)}
                                className="w-full h-10 px-3 bg-white border border-gray-200 rounded-lg focus:border-[#00288e] outline-none font-semibold text-xs text-[#0b1c30] shadow-sm"
                              />
                            </div>
                          </div>
                        </div>

                        {/* Auxiliary 3 */}
                        <div className="space-y-1 pt-2 border-t border-gray-200/30">
                          <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block">3º Auxiliar</span>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div className="sm:col-span-1">
                              <select
                                value={comissaoAux3Posto}
                                onChange={(e) => setComissaoAux3Posto(e.target.value)}
                                className="w-full h-10 px-2 rounded-lg border border-gray-200 bg-white focus:border-[#00288e] outline-none font-bold text-xs text-[#0b1c30]"
                              >
                                {MILITARY_RANKS.map(rank => (
                                  <option key={rank} value={rank}>{rank}</option>
                                ))}
                              </select>
                            </div>
                            <div className="sm:col-span-2">
                              <input
                                type="text"
                                placeholder="Nome completo do 3º auxiliar"
                                value={comissaoAux3Nome}
                                onChange={(e) => setComissaoAux3Nome(e.target.value)}
                                className="w-full h-10 px-3 bg-white border border-gray-200 rounded-lg focus:border-[#00288e] outline-none font-semibold text-xs text-[#0b1c30] shadow-sm"
                              />
                            </div>
                          </div>
                        </div>

                      </div>

                      <div className="p-4 bg-slate-50 rounded-xl border border-gray-100 space-y-2">
                        <label htmlFor="comissao-visto" className="block text-xs font-extrabold text-gray-600 uppercase tracking-wider">
                          Autoridade responsável pelo visto no Termo
                        </label>
                        <select
                          id="comissao-visto"
                          value={comissaoVistoResponsavel}
                          onChange={(event) => setComissaoVistoResponsavel(event.target.value as ComissaoVistoResponsavel)}
                          className="w-full h-11 px-3 rounded-xl border border-gray-200 bg-white font-semibold text-sm text-[#0b1c30] focus:border-[#00288e] outline-none"
                        >
                          <option value="FISCAL_ADMINISTRATIVO">Fiscal Administrativo</option>
                          <option value="ORDENADOR_DESPESAS">Ordenador de Despesas</option>
                        </select>
                      </div>

                      {editingComissaoId && (
                        <button
                          type="button"
                          onClick={cancelComissaoEditing}
                          disabled={isSavingComissao}
                          className="w-full h-10 rounded-xl border border-gray-200 bg-white text-gray-600 font-bold text-xs hover:bg-gray-50 disabled:opacity-60"
                        >
                          Cancelar edição
                        </button>
                      )}

                      <button
                        onClick={saveComissaoWithFeedback}
                        disabled={isSavingComissao}
                        aria-busy={isSavingComissao}
                        className="w-full h-11 bg-[#00288e] text-white rounded-xl font-bold text-xs hover:bg-[#1e40af] transition-all flex items-center justify-center gap-2 shadow-md cursor-pointer active:scale-95 disabled:opacity-60 disabled:cursor-wait"
                      >
                        {isSavingComissao ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                        {isSavingComissao ? 'Salvando Comissão…' : editingComissaoId ? 'Salvar Alterações da Comissão' : 'Salvar Comissão de Recebimento'}
                      </button>

                    </div>
                  </div>

                  {/* Right Column: List Existing Committees */}
                  <div className="xl:col-span-6 space-y-4">
                    <div className="flex justify-between items-center px-1">
                      <div>
                        <h3 className="text-lg font-bold text-[#0b1c30] tracking-tight">Comissões Nomeadas</h3>
                        <p className="text-xs text-gray-500 font-medium">Histórico mensal de comissões ativas na {organizationShortName}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        {comissoes.length > 0 && (
                          <button
                            onClick={handleDeleteAllComissoes}
                            className="px-3 py-1.5 bg-rose-50 border border-rose-200 hover:bg-rose-100 text-rose-700 rounded-lg font-bold text-[11px] flex items-center gap-1.5 active:scale-95 transition-all shadow-sm cursor-pointer"
                            title="Apagar todas as comissões cadastradas"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Apagar Todas
                          </button>
                        )}
                        <span className="bg-blue-50 text-[#00288e] text-xs font-bold px-3 py-1 rounded-full border border-blue-100">
                          {comissoes.length} {comissoes.length === 1 ? 'comissão' : 'comissões'}
                        </span>
                      </div>
                    </div>

                    <div className={renderMemberEmails?"space-y-4":"space-y-4 overflow-y-auto max-h-[700px] pr-1"}>
                      {comissoes.length === 0 ? (
                        <div className="bg-white p-8 rounded-2xl border border-gray-100 shadow-sm text-center">
                          <Users className="w-10 h-10 text-gray-300 mx-auto mb-2" />
                          <p className="text-sm font-semibold text-gray-400">Nenhuma comissão cadastrada.</p>
                        </div>
                      ) : (
                        comissoes.map((com) => {
                          const [year, month] = com.mesReferencia.split('-');
                          const monthNames = [
                            'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
                            'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
                          ];
                          const monthName = monthNames[parseInt(month, 10) - 1] || com.mesReferencia;

                          return (
                            <div key={com.id} className="bg-white rounded-2xl border border-gray-100 p-5 shadow-sm space-y-4 hover:border-blue-100 transition-all relative group">
                              <div className="flex flex-wrap justify-between items-start gap-4">
                                <div>
                                  <h4 className="text-base font-extrabold text-[#00288e]">
                                    {monthName} de {year}
                                  </h4>
                                  <p className="text-xs text-gray-400 font-semibold mt-0.5">
                                    Mês de Referência: <span className="font-bold text-gray-600">{com.mesReferencia}</span>
                                  </p>
                                </div>
                                <div className="flex flex-wrap items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => startComissaoEditing(com)}
                                    disabled={isSavingComissao}
                                    className={renderMemberEmails?"inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-white px-3 py-2 text-xs font-bold text-[#00288e] hover:bg-blue-50 cursor-pointer transition-all active:scale-95 disabled:opacity-50":"text-gray-500 hover:text-blue-700 p-1.5 rounded-lg hover:bg-blue-50 transition-all disabled:opacity-50"}
                                    title="Editar Comissão"
                                  >
                                    <Edit className="w-4 h-4" />{renderMemberEmails&&"Editar"}
                                  </button>
                                <button
                                  onClick={async () => {
                                    if (confirm('Tem certeza que deseja excluir esta comissão?')) {
                                      if (user) {
                                        try {
                                          await removeComissao(user.uid, com.id);
                                        } catch (error) {
                                          showToast('Erro ao remover no Firebase. A comissão foi mantida.', 'error');
                                          return;
                                        }
                                      }
                                      const updated = comissoes.filter(c => c.id !== com.id);
                                      setComissoes(updated);
                                      showToast('Comissão excluída com sucesso!', 'info');
                                    }
                                  }}
                                  className={renderMemberEmails?"inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3 py-2 text-xs font-bold text-rose-700 hover:bg-rose-50 cursor-pointer transition-all active:scale-95":"text-gray-400 hover:text-red-500 p-1.5 rounded-lg hover:bg-red-50 transition-all duration-200"}
                                  title="Excluir Comissão"
                                >
                                  <Trash2 className="w-4 h-4" />{renderMemberEmails&&"Excluir"}
                                </button>
                                </div>
                              </div>

                              <div className="bg-gray-50 p-3 rounded-xl border border-gray-100 text-xs text-gray-600 space-y-1">
                                <p className="font-bold text-[#0b1c30]">Nomeação por Boletim Interno</p>
                                <p className="font-medium text-gray-500">
                                  Boletim Interno nº <span className="font-bold text-gray-700">{com.boletimNumero}</span> da {organizationShortName} de <span className="font-bold text-gray-700">
                                    {(() => {
                                      try {
                                        const [y, m, d] = com.boletimData.split('-');
                                        return `${d}/${m}/${y}`;
                                      } catch {
                                        return com.boletimData;
                                      }
                                    })()}
                                  </span>
                                </p>
                              </div>

                              <p className="text-xs font-medium text-gray-500">
                                Visto no TR: {com.vistoResponsavel === 'ORDENADOR_DESPESAS' ? 'Ordenador de Despesas' : 'Fiscal Administrativo'}
                              </p>
                              <div className="space-y-2">
                                <div className="text-[10px] text-gray-400 font-bold uppercase tracking-wider">Membros Constituintes</div>

                                {/* President item */}
                                <div className="flex items-center gap-3 bg-blue-50/40 p-2.5 rounded-lg border border-blue-50/80 text-xs">
                                  <div className="w-6 h-6 rounded-full bg-blue-100 text-[#00288e] flex items-center justify-center font-bold text-[10px] flex-shrink-0">
                                    P
                                  </div>
                                  <div>
                                    <span className="font-bold text-gray-400 block text-[9px] uppercase tracking-wider">Presidente</span>
                                    <span className="font-extrabold text-[#00288e]">{com.presidente.postoGraduacao}</span> {com.presidente.nomeCompleto}
                                  </div>
                                </div>

                                {/* Auxiliaries list */}
                                <div className="grid grid-cols-1 gap-2">
                                  {(com.auxiliares || []).filter((aux) => aux?.nomeCompleto?.trim()).map((aux, idx) => (
                                    <div key={idx} className="flex items-center gap-3 bg-gray-50/40 p-2.5 rounded-lg border border-gray-100 text-xs">
                                      <div className="w-6 h-6 rounded-full bg-gray-100 text-gray-500 flex items-center justify-center font-bold text-[10px] flex-shrink-0">
                                        A{idx + 1}
                                      </div>
                                      <div>
                                        <span className="font-bold text-gray-400 block text-[9px] uppercase tracking-wider">{idx + 1}º Auxiliar</span>
                                        <span className="font-extrabold text-gray-700">{aux.postoGraduacao}</span> {aux.nomeCompleto}
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              </div>

                              {renderMemberEmails?.(com)}
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                </div>
  );
}
