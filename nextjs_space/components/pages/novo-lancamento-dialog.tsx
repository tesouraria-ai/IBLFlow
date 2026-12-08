'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { useStore } from '@/lib/store';
import { contaPertenceEmpresa, filiaisDoGrupo, generateId, grupoCanonico } from '@/lib/utils';
import { X } from 'lucide-react';

interface Props { tipo: 'despesa' | 'receita'; onClose: () => void; }

const CLASSIFICACOES_DESPESA = [
  ['2.1', 'CUSTOS COM VEICULOS'],
  ['2.2', 'CUSTOS DOS PRODUTOS E INSU.'],
  ['2.3', 'CUSTOS TRABALHISTAS'],
  ['2.4', 'DESPESAS FINANCEIRAS'],
  ['2.5', 'DESPESAS TRIBUTÁRIAS'],
  ['2.6', 'OUTRAS DESPESAS C/ IMÓVEIS'],
  ['2.7', 'OUTRAS DESPESAS OPERACIONAIS'],
  ['2.8', 'RETIRADAS DOS SÓCIOS'],
  ['2.9', 'PARCELAMENTOS'],
  ['2.10', 'REPASSES ( D )'],
] as const;
const CLASSIFICACOES_RECEITA = [['1', 'RECEITAS'], ['1.1', 'REPASSES ( C )']] as const;
const FORMAS_PAGAMENTO = ['Boleto', 'Transferência', 'Pix', 'Ted', 'Débito em conta', 'Conta Salário'];

function hoje(): string { return new Date().toISOString().slice(0, 10); }

export function NovoLancamentoDialog({ tipo, onClose }: Props) {
  const { bancos, empresas, planoDespesas, planoReceitas, empresaSelecionada, addMovimentos } = useStore();
  const empresasOpcoes = useMemo(() => [...new Set((empresas ?? []).map(e => grupoCanonico(e.nome) ?? e.nome))], [empresas]);
  const empresaInicial = empresaSelecionada && empresaSelecionada !== 'Todas' ? (grupoCanonico(empresaSelecionada) ?? empresaSelecionada) : (empresasOpcoes[0] ?? '');
  const [empresa, setEmpresa] = useState(empresaInicial);
  const [dataVencimento, setDataVencimento] = useState(hoje());
  const [classificacao, setClassificacao] = useState('');
  const [planoContas, setPlanoContas] = useState('');
  const [item, setItem] = useState('');
  const [formaPagamento, setFormaPagamento] = useState('');
  const [banco, setBanco] = useState('');
  const [filial, setFilial] = useState('');
  const [valor, setValor] = useState('');
  const [erro, setErro] = useState('');

  const classificacoes = tipo === 'receita' ? CLASSIFICACOES_RECEITA : CLASSIFICACOES_DESPESA;
  const bancosEmpresa = useMemo(() => (bancos ?? []).filter(b => contaPertenceEmpresa(b, empresa)), [bancos, empresa]);
  const filiais = useMemo(() => [...new Set([...filiaisDoGrupo(empresa), ...bancosEmpresa.map(b => b.filial).filter(Boolean)])] as string[], [bancosEmpresa, empresa]);
  const bancosFilial = bancosEmpresa;
  const planos = useMemo(() => {
    const todos = tipo === 'receita' ? (planoReceitas ?? []) : (planoDespesas ?? []);
    if (!classificacao) return [];
    const codigo = classificacoes.find(([_, nome]) => nome === classificacao)?.[0];
    return todos.filter(p => p.categoria === classificacao || p.codigoCategoria === codigo);
  }, [tipo, classificacao, planoDespesas, planoReceitas, classificacoes]);

  const selecionarEmpresa = (nome: string) => { setEmpresa(nome); setFilial(''); setBanco(''); setPlanoContas(''); };
  const selecionarClassificacao = (nome: string) => { setClassificacao(nome); setPlanoContas(''); };
  const selecionarFilial = (nome: string) => { setFilial(nome); setBanco(''); };

  const salvar = () => {
    if (!empresa || !dataVencimento || !classificacao || !planoContas || !item.trim() || !formaPagamento || !banco || !filial || !valor) {
      setErro('Preencha todos os campos obrigatórios.'); return;
    }
    const numero = Number(valor.replace(/\./g, '').replace(',', '.'));
    if (!Number.isFinite(numero) || numero <= 0) { setErro('Informe um valor válido maior que zero.'); return; }
    addMovimentos([{
      id: generateId(), dataLancamento: dataVencimento, dataVencimento, classificacao, planoContas,
      item: item.trim(), formaPagamento, banco, centroCusto: '', filial, valor: numero, dataPagamento: '',
      status: 'pendente', origem: 'manual', empresaNome: empresa, lote: `MANUAL-${Date.now()}`,
    }]);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-xl bg-card border shadow-xl p-6">
        <div className="flex items-center justify-between mb-5"><div><h2 className="text-xl font-bold">{tipo === 'receita' ? 'Nova Receita' : 'Novo Lançamento'}</h2><p className="text-sm text-muted-foreground mt-1">Campos com * são obrigatórios.</p></div><button onClick={onClose} className="p-2 rounded-lg hover:bg-muted" aria-label="Fechar"><X className="w-5 h-5" /></button></div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Field label="Empresa *"><select required value={empresa} onChange={e => selecionarEmpresa(e.target.value)} className="field"><option value="">Selecione</option>{empresasOpcoes.map(nome => <option key={nome} value={nome}>{nome}</option>)}</select></Field>
          <Field label="Filial da despesa *"><select required value={filial} onChange={e => selecionarFilial(e.target.value)} className="field"><option value="">Selecione a filial</option>{filiais.map(f => <option key={f} value={f}>{f}</option>)}</select></Field>
          <Field label="Vencimento *"><input required type="date" value={dataVencimento} onChange={e => setDataVencimento(e.target.value)} className="field" /></Field>
          <Field label="Classificação *"><select required value={classificacao} onChange={e => selecionarClassificacao(e.target.value)} className="field"><option value="">Selecione a classificação</option>{classificacoes.map(([codigo, nome]) => <option key={codigo} value={nome}>{codigo} — {nome}</option>)}</select></Field>
          <Field label="Plano de contas *"><select required value={planoContas} onChange={e => setPlanoContas(e.target.value)} disabled={!classificacao} className="field"><option value="">{classificacao ? 'Selecione o plano' : 'Escolha a classificação primeiro'}</option>{planos.map(p => <option key={`${p.codigo}-${p.nome}`} value={p.nome}>{p.codigo} — {p.nome}</option>)}</select></Field>
          <Field label="Descrição / dados para pagamento *"><textarea required value={item} onChange={e => setItem(e.target.value)} placeholder="Descrição, código de barras, código Pix ou outras instruções" rows={4} className="field min-h-[96px] resize-y" /></Field>
          <Field label="Forma de pagamento *"><select required value={formaPagamento} onChange={e => setFormaPagamento(e.target.value)} className="field"><option value="">Selecione</option>{FORMAS_PAGAMENTO.map(f => <option key={f} value={f}>{f}</option>)}</select></Field>
          <Field label="Banco ou caixa da empresa *"><select required value={banco} onChange={e => setBanco(e.target.value)} className="field"><option value="">Selecione a conta da empresa</option>{bancosFilial.map(b => <option key={b.id} value={b.nome}>{b.nome}</option>)}</select></Field>
          <Field label="Valor *"><input required type="text" inputMode="decimal" value={valor} onChange={e => setValor(e.target.value)} placeholder="0,00" className="field text-right" /></Field>
        </div>
        {erro && <p className="mt-4 rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">{erro}</p>}
        <div className="flex justify-end gap-3 mt-6"><button onClick={onClose} className="px-4 py-2 rounded-lg border hover:bg-muted">Cancelar</button><button onClick={salvar} className="px-5 py-2 rounded-lg bg-primary text-primary-foreground font-medium hover:bg-primary/90">Salvar lançamento</button></div>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) { return <label className="space-y-1.5 text-sm font-medium"><span>{label}</span>{children}</label>; }
