'use client';
import { SelectBusca } from '@/components/select-busca';
import { useMemo, useState, type ReactNode } from 'react';
import { useServerFn } from '@tanstack/react-start';
import { useStore } from '@/lib/store';
import { useIsAdmin } from '@/hooks/use-is-admin';
import { excluirConta, marcarConciliacaoContas, salvarConta } from '@/lib/admin.functions';
import { entraNaConciliacao } from '@/lib/conta-conciliacao';
import { contaDeTodasEmpresas, contaDoLancamento, contaPertenceEmpresa, filiaisDoGrupo, formatCurrency, grupoCanonico, ordenarContasBancarias } from '@/lib/utils';
import type { ContaBancaria } from '@/lib/types';
import { Landmark, Plus, Pencil, Trash2, Lock, Loader2, X, Power } from 'lucide-react';
import { toast } from 'sonner';
import { CampoReais } from '@/components/campo-reais';
import { MSG_VALOR_INVALIDO, validarValor } from '@/lib/valor-reais';

type Form = { id?: number; nome: string; empresaNome: string; filial: string; saldoInicial: string; tipo: 'banco' | 'caixa'; ativa: boolean; entraConciliacao: boolean };
const formVazio = (empresa: string): Form => ({ nome: '', empresaNome: empresa, filial: '', saldoInicial: '0', tipo: 'banco', ativa: true, entraConciliacao: true });
/** Valor do select para a conta de todas as empresas e filiais (mesma regra de contaDeTodasEmpresas). */
export const EMPRESA_TODAS = 'TODAS';
const empresaDoForm = (b: ContaBancaria) => contaDeTodasEmpresas(b) ? EMPRESA_TODAS : (grupoCanonico(b.empresaNome) ?? b.empresaNome ?? '');
const formDaConta = (b: ContaBancaria, ativa = b.ativa !== false): Form => {
  const empresaNome = empresaDoForm(b);
  return { id: b.id, nome: b.nome, empresaNome, filial: empresaNome === EMPRESA_TODAS ? '' : (b.filial ?? ''), saldoInicial: String(b.saldoInicial ?? 0), tipo: b.tipo === 'caixa' ? 'caixa' : 'banco', ativa, entraConciliacao: entraNaConciliacao(b) };
};

export function ContasBancarias() {
  const { bancos, empresas, empresaSelecionada, aplicarConta, removerContaLocal } = useStore();
  const isAdmin = useIsAdmin();
  const salvar = useServerFn(salvarConta);
  const excluir = useServerFn(excluirConta);
  const marcarConciliacao = useServerFn(marcarConciliacaoContas);
  const [filtroConciliacao, setFiltroConciliacao] = useState<'Todas' | 'Sim' | 'Não'>('Todas');
  const [selecionadas, setSelecionadas] = useState<Set<number>>(new Set());
  const [filtroEmpresa, setFiltroEmpresa] = useState(empresaSelecionada ?? 'Todas');
  const [mostrarInativas, setMostrarInativas] = useState(true);
  const [form, setForm] = useState<Form | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [paraExcluir, setParaExcluir] = useState<{ conta: ContaBancaria; lancamentos?: number } | null>(null);

  const empresasOpcoes = useMemo(() => [...new Set((empresas ?? []).map(e => grupoCanonico(e.nome) ?? e.nome))].filter(e => !contaDeTodasEmpresas({ empresaNome: e })).sort(), [empresas]);
  const contas = useMemo(() => ordenarContasBancarias((bancos ?? []).filter(b =>
    contaPertenceEmpresa(b, filtroEmpresa) && (mostrarInativas || b.ativa !== false)
    && (filtroConciliacao === 'Todas' || entraNaConciliacao(b) === (filtroConciliacao === 'Sim')))), [bancos, filtroEmpresa, mostrarInativas, filtroConciliacao]);
  // Seleção (só administrador) para marcar/desmarcar "Entra na conciliação" em lote; fica só o que está visível.
  const marcadas = contas.filter(b => selecionadas.has(b.id));
  const todasVisiveis = contas.length > 0 && marcadas.length === contas.length;
  const alternar = (id: number) => setSelecionadas(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const alternarTodas = () => setSelecionadas(todasVisiveis ? new Set() : new Set(contas.map(b => b.id)));
  const aplicarConciliacao = async (ids: number[], entra: boolean) => {
    if (!ids.length) return;
    setSalvando(true);
    try {
      const atualizadas = await marcarConciliacao({ data: { ids, entra } });
      for (const c of atualizadas as ContaBancaria[]) aplicarConta(c);
      toast.success(`${ids.length} conta(s) ${entra ? 'na conciliação' : 'fora da conciliação'}.`);
      setSelecionadas(new Set());
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível gravar.'); }
    finally { setSalvando(false); }
  };

  const abrirNova = () => setForm(formVazio(filtroEmpresa !== 'Todas' ? (grupoCanonico(filtroEmpresa) ?? filtroEmpresa) : ''));
  const abrirEdicao = (b: ContaBancaria) => setForm(formDaConta(b));

  const gravar = async (dados: Form) => {
    const { valor: saldo, erro: erroSaldo } = validarValor(dados.saldoInicial, { zero: true, negativo: true });
    const todas = dados.empresaNome === EMPRESA_TODAS;
    if (!dados.nome.trim() || !dados.empresaNome) { toast.error('Preencha nome, empresa e um saldo inicial válido.'); return false; }
    if (erroSaldo || saldo === null) { toast.error(MSG_VALOR_INVALIDO); return false; }
    setSalvando(true);
    try {
      const conta = await salvar({ data: { id: dados.id, nome: dados.nome.trim(), empresaNome: dados.empresaNome, filial: todas ? '' : dados.filial.trim(), saldoInicial: saldo, tipo: dados.tipo, ativa: dados.ativa, entraConciliacao: dados.entraConciliacao } });
      aplicarConta(conta as ContaBancaria);
      toast.success(dados.id ? 'Conta atualizada.' : 'Conta cadastrada.');
      return true;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível salvar a conta.');
      return false;
    } finally { setSalvando(false); }
  };

  const confirmarExclusao = async () => {
    if (!paraExcluir) return;
    setSalvando(true);
    try {
      const r = await excluir({ data: { id: paraExcluir.conta.id } });
      if (r.excluida) { removerContaLocal(paraExcluir.conta.id); toast.success('Conta excluída.'); setParaExcluir(null); }
      else setParaExcluir({ ...paraExcluir, lancamentos: r.lancamentos });
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível excluir a conta.'); }
    finally { setSalvando(false); }
  };

  const inativar = async (b: ContaBancaria, ativa: boolean) => {
    const ok = await gravar(formDaConta(b, ativa));
    if (ok) setParaExcluir(null);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight flex items-center gap-2"><Landmark className="w-6 h-6 text-primary" /> Contas Bancárias</h1>
          <p className="text-sm text-muted-foreground mt-1">Cadastro de contas de banco e caixas por empresa.</p>
        </div>
        {isAdmin
          ? <button onClick={abrirNova} className="flex items-center gap-2 bg-primary text-primary-foreground px-4 py-2 rounded-lg text-sm font-medium hover:bg-primary/90"><Plus className="w-4 h-4" /> Nova conta</button>
          : <span className="flex items-center gap-1.5 text-xs text-muted-foreground"><Lock className="w-3.5 h-3.5" /> Somente administradores podem alterar contas</span>}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <SelectBusca value={filtroEmpresa} onChange={e => setFiltroEmpresa(e.target.value)} className="field max-w-xs" aria-label="Filtrar por empresa">
          <option value="Todas">Todas as empresas</option>
          {empresasOpcoes.map(e => <option key={e} value={e}>{e}</option>)}
        </SelectBusca>
        <SelectBusca value={filtroConciliacao} onChange={e => setFiltroConciliacao(e.target.value as any)} className="field max-w-xs" aria-label="Filtrar por conciliação">
          <option value="Todas">Conciliação: todas</option>
          <option value="Sim">Na conciliação</option>
          <option value="Não">Fora da conciliação</option>
        </SelectBusca>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={mostrarInativas} onChange={e => setMostrarInativas(e.target.checked)} /> Mostrar inativas</label>
        <span className="text-xs text-muted-foreground">{contas.length} conta(s)</span>
      </div>

      {isAdmin && marcadas.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 px-3 py-2 rounded-lg border bg-primary/5" role="toolbar" aria-label="Ações nas contas selecionadas">
          <span className="text-sm font-medium">{marcadas.length} conta(s) selecionada(s)</span>
          <button type="button" disabled={salvando} onClick={() => aplicarConciliacao(marcadas.map(b => b.id), true)} className="text-sm px-3 py-1.5 rounded-lg border hover:bg-muted disabled:opacity-50">Marcar na conciliação</button>
          <button type="button" disabled={salvando} onClick={() => aplicarConciliacao(marcadas.map(b => b.id), false)} className="text-sm px-3 py-1.5 rounded-lg border border-amber-300 text-amber-800 hover:bg-amber-50 disabled:opacity-50">Tirar da conciliação</button>
          <button type="button" onClick={() => setSelecionadas(new Set())} className="text-sm px-3 py-1.5 rounded-lg hover:bg-muted">Limpar seleção</button>
          <span className="text-xs text-muted-foreground">Fora da conciliação: a conta continua recebendo lançamentos e aparecendo na Apuração de Saldos, em Contas a Pagar, Receitas, Relatórios e Fechamento; só sai do Calendário e da Conciliação.</span>
        </div>
      )}

      <div className="bg-card rounded-xl border shadow-sm overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-muted/50">
            <tr>
              {isAdmin && <th className="p-3 w-8"><input type="checkbox" aria-label="Selecionar todas as contas visíveis" checked={todasVisiveis} onChange={alternarTodas} /></th>}
              <th className="text-left p-3 font-medium">Conta</th>
              <th className="text-left p-3 font-medium">Empresa</th>
              <th className="text-left p-3 font-medium">Filial</th>
              <th className="text-left p-3 font-medium">Tipo</th>
              <th className="text-right p-3 font-medium">Saldo inicial</th>
              <th className="text-center p-3 font-medium">Situação</th>
              <th className="text-center p-3 font-medium">Conciliação</th>
              {isAdmin && <th className="text-right p-3 font-medium">Ações</th>}
            </tr>
          </thead>
          <tbody>
            {contas.map(b => (
              <tr key={b.id} className={`border-t ${b.ativa === false ? 'text-muted-foreground' : ''}`} data-conta={b.nome}>
                {isAdmin && <td className="p-3"><input type="checkbox" aria-label={`Selecionar ${b.nome}`} checked={selecionadas.has(b.id)} onChange={() => alternar(b.id)} /></td>}
                <td className="p-3 font-medium">{b.nome}</td>
                <td className="p-3 text-xs">{contaDeTodasEmpresas(b) ? 'Todas as empresas' : (b.empresaNome ?? '-')}</td>
                <td className="p-3 text-xs">{contaDeTodasEmpresas(b) ? 'Todas as filiais' : (b.filial || '-')}</td>
                <td className="p-3 text-xs">{b.tipo === 'caixa' ? 'Caixa' : 'Banco'}</td>
                <td className="p-3 text-right font-mono">{formatCurrency(b.saldoInicial)}</td>
                <td className="p-3 text-center">
                  <span className={`text-xs px-2 py-0.5 rounded-full ${b.ativa === false ? 'bg-muted text-muted-foreground' : 'bg-green-50 text-green-700'}`}>{b.ativa === false ? 'Inativa' : 'Ativa'}</span>
                </td>
                <td className="p-3 text-center" data-conciliacao={entraNaConciliacao(b) ? 'sim' : 'nao'}>
                  {isAdmin
                    ? <button type="button" disabled={salvando} onClick={() => aplicarConciliacao([b.id], !entraNaConciliacao(b))} title={entraNaConciliacao(b) ? 'Tirar da conciliação' : 'Marcar na conciliação'} aria-label={`Entra na conciliação: ${b.nome}`} aria-pressed={entraNaConciliacao(b)}
                      className={`text-xs px-2 py-0.5 rounded-full ${entraNaConciliacao(b) ? 'bg-sky-50 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300' : 'bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300'}`}>{entraNaConciliacao(b) ? 'Sim' : 'Não'}</button>
                    : <span className={`text-xs px-2 py-0.5 rounded-full ${entraNaConciliacao(b) ? 'bg-sky-50 text-sky-800' : 'bg-amber-50 text-amber-800'}`}>{entraNaConciliacao(b) ? 'Sim' : 'Não'}</span>}
                </td>
                {isAdmin && (
                  <td className="p-3">
                    <div className="flex justify-end gap-1">
                      <button onClick={() => abrirEdicao(b)} className="p-1.5 rounded hover:bg-muted" title="Editar"><Pencil className="w-4 h-4" /></button>
                      <button onClick={() => inativar(b, b.ativa === false)} disabled={salvando} className="p-1.5 rounded hover:bg-muted" title={b.ativa === false ? 'Reativar' : 'Inativar'}><Power className="w-4 h-4" /></button>
                      <button onClick={() => setParaExcluir({ conta: b })} className="p-1.5 rounded hover:bg-red-50 text-red-700" title="Excluir"><Trash2 className="w-4 h-4" /></button>
                    </div>
                  </td>
                )}
              </tr>
            ))}
            {contas.length === 0 && <tr><td colSpan={9} className="p-8 text-center text-muted-foreground">Nenhuma conta encontrada.</td></tr>}
          </tbody>
        </table>
      </div>

      {form && isAdmin && (
        <Modal titulo={form.id ? 'Editar conta' : 'Nova conta'} onClose={() => setForm(null)}>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="text-sm space-y-1 sm:col-span-2"><span>Nome *</span>
              <input value={form.nome} onChange={e => setForm({ ...form, nome: e.target.value })} placeholder="Ex.: RONDON / 24278-0" className="field" autoFocus />
            </label>
            <label className="text-sm space-y-1"><span>Empresa *</span>
              <SelectBusca aria-label="Empresa" value={form.empresaNome} onChange={e => setForm({ ...form, empresaNome: e.target.value, filial: '' })} className="field">
                <option value="">Selecione</option>
                <option value={EMPRESA_TODAS}>Todas as empresas (todas as filiais)</option>
                {empresasOpcoes.map(e => <option key={e} value={e}>{e}</option>)}
              </SelectBusca>
            </label>
            <label className="text-sm space-y-1"><span>Filial</span>
              {form.empresaNome === EMPRESA_TODAS
                ? <input value="" disabled aria-label="Filial" placeholder="Todas as filiais" className="field disabled:opacity-60" />
                : <input value={form.filial} onChange={e => setForm({ ...form, filial: e.target.value })} list="filiais-conta" aria-label="Filial" placeholder="Opcional" className="field" />}
              {form.empresaNome !== EMPRESA_TODAS && <datalist id="filiais-conta">{filiaisDoGrupo(form.empresaNome).map(f => <option key={f} value={f} />)}</datalist>}
            </label>
            <label className="text-sm space-y-1"><span>Saldo inicial *</span>
              <CampoReais negativo aria-label="Saldo inicial" value={form.saldoInicial} onChange={saldoInicial => setForm({ ...form, saldoInicial })} className="field text-right font-mono" />
            </label>
            <label className="text-sm space-y-1"><span>Tipo *</span>
              <SelectBusca value={form.tipo} onChange={e => setForm({ ...form, tipo: e.target.value as Form['tipo'] })} className="field">
                <option value="banco">Banco</option><option value="caixa">Caixa</option>
              </SelectBusca>
            </label>
            <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={form.ativa} onChange={e => setForm({ ...form, ativa: e.target.checked })} /> Conta ativa</label>
            <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={form.entraConciliacao} onChange={e => setForm({ ...form, entraConciliacao: e.target.checked })} aria-label="Entra na conciliação" /> Entra na conciliação (Calendário e Conciliação)</label>
          </div>
          {form.id && <p className="text-xs text-muted-foreground mt-3">Os lançamentos ficam ligados ao nome da conta. Se a conta já tiver lançamentos, o nome não pode ser alterado.</p>}
          <div className="flex justify-end gap-2 mt-5">
            <button onClick={() => setForm(null)} className="px-4 py-2 rounded-lg border text-sm">Cancelar</button>
            <button onClick={async () => { if (await gravar(form)) setForm(null); }} disabled={salvando} className="px-4 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-medium disabled:opacity-50 flex items-center gap-2">
              {salvando && <Loader2 className="w-4 h-4 animate-spin" />} Salvar
            </button>
          </div>
        </Modal>
      )}

      {paraExcluir && isAdmin && (
        <Modal titulo="Excluir conta" onClose={() => setParaExcluir(null)}>
          {paraExcluir.lancamentos === undefined ? <>
            <p className="text-sm">Excluir a conta <strong>{paraExcluir.conta.nome}</strong> ({paraExcluir.conta.empresaNome})? A exclusão só é feita se a conta não tiver lançamentos.</p>
            {(() => {
              const ativa = paraExcluir.conta.ativa === false ? contaDoLancamento({ banco: paraExcluir.conta.nome, empresaNome: paraExcluir.conta.empresaNome }, bancos ?? []) : undefined;
              return ativa && ativa.id !== paraExcluir.conta.id
                ? <p className="text-xs text-muted-foreground mt-2">Os lançamentos "{paraExcluir.conta.nome}" desta empresa estão ligados à conta ativa {ativa.nome} ({ativa.empresaNome}). Excluir apaga só o cadastro desta conta inativa; nenhum lançamento é alterado.</p>
                : null;
            })()}
            <div className="flex justify-end gap-2 mt-5">
              <button onClick={() => setParaExcluir(null)} className="px-4 py-2 rounded-lg border text-sm">Cancelar</button>
              <button onClick={confirmarExclusao} disabled={salvando} className="px-4 py-2 rounded-lg bg-red-600 text-white text-sm font-medium disabled:opacity-50 flex items-center gap-2">{salvando && <Loader2 className="w-4 h-4 animate-spin" />} Excluir</button>
            </div>
          </> : <>
            <p className="text-sm">A conta <strong>{paraExcluir.conta.nome}</strong> tem <strong>{paraExcluir.lancamentos}</strong> lançamento(s) e não pode ser excluída. Você pode inativá-la: ela deixa de aparecer nas listas de seleção, mas o histórico é mantido.</p>
            <p className="text-xs text-muted-foreground mt-2">{paraExcluir.conta.ativa === false
              ? 'Esta conta já está inativa: continua no histórico (aparece com "Mostrar inativas") e não recebe lançamentos novos.'
              : 'Inativar não apaga nada: a conta continua no histórico (aparece com "Mostrar inativas") e deixa de receber lançamentos novos.'}</p>
            <div className="flex justify-end gap-2 mt-5">
              <button onClick={() => setParaExcluir(null)} className="px-4 py-2 rounded-lg border text-sm">Cancelar</button>
              {paraExcluir.conta.ativa !== false && <button onClick={() => inativar(paraExcluir.conta, false)} disabled={salvando} className="px-4 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-medium disabled:opacity-50">Inativar conta</button>}
            </div>
          </>}
        </Modal>
      )}
    </div>
  );
}

function Modal({ titulo, onClose, children }: { titulo: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-card rounded-xl border shadow-lg w-full max-w-lg p-5" onClick={e => e.stopPropagation()} role="dialog" aria-label={titulo}>
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-display font-semibold text-lg">{titulo}</h2>
          <button onClick={onClose} className="p-1 rounded hover:bg-muted" aria-label="Fechar"><X className="w-4 h-4" /></button>
        </div>
        {children}
      </div>
    </div>
  );
}
