'use client';

import { SelectBusca } from '@/components/select-busca';
import { CampoClassificacaoPlano } from '@/components/campo-classificacao-plano';
import { geraCreditoNaFicha, socioDoLancamento, socioParaGravar } from '@/lib/ficha-credito';
import { ehContaFicha, SOCIOS } from '@/lib/socios';
import { empresaLiberadaNoApp } from '@/lib/utils';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { competenciaPadrao, erroSentidoClassificacao } from '@/lib/utils';
import { useStore } from '@/lib/store';
import { contaPertenceEmpresa, filiaisDoGrupo, generateId, grupoCanonico, ordenarContasBancarias } from '@/lib/utils';
import { X } from 'lucide-react';
import { toast } from 'sonner';
import { AVISO_NAO_ENCONTRADO, AVISO_SEM_CONTA, verificarManualNoExtrato } from '@/lib/lancamento-manual';
import { CampoCompetencia } from '@/components/campo-competencia';
import { CampoReais } from '@/components/campo-reais';
import { validarValor } from '@/lib/valor-reais';
import { competenciaAoMudarVencimento, normalizarCompetencia } from '@/lib/competencia';
import { erroFlagResumo, nomesDeDescricaoResumo, normalizarDescricaoResumo, sugerirDescricaoResumo } from '@/lib/fechamento-resumo';
import { useTiposReceita } from '@/components/resumo-por-tipo';
import { useCanAprovar } from '@/hooks/use-can-aprovar';
import { camposHerdadosNovo, camposTipoEscolhido, fornecedorDoTipo, planosComTipoPadrao, ROTULO_NAO_DEFINIDO, ROTULO_TIPO_DESPESA, TIPOS_DESPESA, tipoHerdado, valorDoCampoTipo, type TipoDespesa } from '@/lib/tipo-despesa';
import { usuarioAtual } from '@/lib/usuario-atual';
import type { Movimento } from '@/lib/types';
import { nomeParaRegistro } from '@/lib/aprovacoes-regras';

interface Props { tipo: 'despesa' | 'receita'; onClose: () => void; }

const FORMAS_PAGAMENTO = ['Boleto', 'Transferência', 'Pix', 'Ted', 'Débito em conta', 'Conta Salário'];

function hoje(): string { return new Date().toISOString().slice(0, 10); }

export function NovoLancamentoDialog({ tipo, onClose }: Props) {
  const { bancos, empresas, planoDespesas, planoReceitas, empresaSelecionada, addMovimentos, tiposDespesaLembrados, lembrarTipoDespesa } = useStore();
  const empresasOpcoes = useMemo(() => [...new Set((empresas ?? []).map(e => grupoCanonico(e.nome) ?? e.nome))].filter(empresaLiberadaNoApp), [empresas]);
  const empresaInicial = empresaSelecionada && empresaSelecionada !== 'Todas' ? (grupoCanonico(empresaSelecionada) ?? empresaSelecionada) : (empresasOpcoes[0] ?? '');
  const [empresa, setEmpresa] = useState(empresaInicial);
  const [dataVencimento, setDataVencimento] = useState(hoje());
  // Competência (AAAA-MM): preenchida pelo mês do vencimento até o usuário escolher outra (aí a escolha manual prevalece).
  const [comp, setComp] = useState({ competencia: hoje().slice(0, 7), manual: false });
  const mudarVencimento = (v: string) => { setDataVencimento(v); setComp(c => competenciaAoMudarVencimento(c, v)); };
  const [classificacao, setClassificacao] = useState('');
  const [planoContas, setPlanoContas] = useState('');
  const [item, setItem] = useState('');
  const [formaPagamento, setFormaPagamento] = useState('');
  const [banco, setBanco] = useState('');
  const [socio, setSocio] = useState('');
  const [filial, setFilial] = useState('');
  const [valor, setValor] = useState('');
  const [erro, setErro] = useState('');
  // "Entra no resumo do fechamento?" (desligada por padrão): só acrescenta o lançamento à guia Resumo saldos do Fechamento.
  const [resumoFechamento, setResumoFechamento] = useState(false);
  const { tipos: tiposReceita } = useTiposReceita();
  // Só admin e aprovador marcam (mesmo acesso da tela Fechamento); para os demais, nem a caixa nem o texto aparecem.
  const podeResumo = useCanAprovar();
  const [descricaoResumo, setDescricaoResumo] = useState('');
  const nomesResumo = useMemo(() => nomesDeDescricaoResumo([]), []);
  // Tipo de despesa (só despesa): escolhido à mão (null = ainda não mexeu → mostra a sugestão, que é herdada ao salvar).
  const [tipoEscolhido, setTipoEscolhido] = useState<string | null>(null);
  const [quemGrava, setQuemGrava] = useState<string | null>(null);
  useEffect(() => { usuarioAtual().then(u => setQuemGrava(nomeParaRegistro(u as any))).catch(() => {}); }, []);
  const sugestaoTipo = useMemo(() => tipo === 'despesa'
    ? tipoHerdado({ item, planoContas }, { escolhas: tiposDespesaLembrados ?? {}, planoPadrao: planosComTipoPadrao(planoDespesas ?? []) })
    : null, [tipo, item, planoContas, tiposDespesaLembrados, planoDespesas]);

  // Banco "Ficha Sócio" que gera crédito: pede o sócio (sugestão pela descrição/plano).
  const pedeSocio = ehContaFicha(banco) && geraCreditoNaFicha({ banco, item, planoContas, valor: 1 });
  const sugestaoSocio = pedeSocio ? socioDoLancamento({ item, planoContas }) : undefined;
  const bancosEmpresa = useMemo(() => ordenarContasBancarias((bancos ?? []).filter(b => b.ativa !== false && contaPertenceEmpresa(b, empresa))), [bancos, empresa]);
  const filiais = useMemo(() => [...new Set([...filiaisDoGrupo(empresa), ...bancosEmpresa.map(b => b.filial).filter(Boolean)])] as string[], [bancosEmpresa, empresa]);
  const bancosFilial = bancosEmpresa;
  const selecionarEmpresa = (nome: string) => { setEmpresa(nome); setFilial(''); setBanco(''); setPlanoContas(''); };
  const selecionarFilial = (nome: string) => { setFilial(nome); setBanco(''); };

  const salvar = () => {
    if (!normalizarCompetencia(comp.competencia)) { setErro('Informe a competência.'); return; }
    // Despesa sem data de pagamento pode ficar sem conta (a conta é exigida ao pagar).
    if (!empresa || !dataVencimento || !classificacao || !planoContas || !item.trim() || !formaPagamento || (!banco && tipo !== 'despesa') || !filial) {
      setErro('Preencha todos os campos obrigatórios.'); return;
    }
    // Valor: maior que zero (sem negativo); vazio, zero ou inválido não salva.
    const { valor: numero, erro: erroValor } = validarValor(valor);
    if (erroValor || numero === null) { setErro(erroValor ?? 'Informe um valor válido'); return; }
    // Receita é entrada; despesa é saída: classificação do lado contrário não é gravada.
    const erroSentido = erroSentidoClassificacao(classificacao, tipo === 'receita' ? 'entrada' : 'saida');
    if (erroSentido) { setErro(erroSentido); return; }
    // Tipo de despesa: escolhido à mão (grava e lembra fornecedor + plano); senão herda a sugestão (criação); senão nada.
    const tipoDaTela = tipo === 'despesa' && tipoEscolhido !== null ? valorDoCampoTipo(tipoEscolhido) : null;
    const tipoDespesa: Partial<Movimento> = tipo !== 'despesa' ? {}
      : tipoDaTela !== null ? camposTipoEscolhido(tipoDaTela, quemGrava, new Date().toISOString())
      : sugestaoTipo ? camposHerdadosNovo({ item: item.trim(), planoContas }, { escolhas: tiposDespesaLembrados ?? {}, planoPadrao: planosComTipoPadrao(planoDespesas ?? []) }) as Partial<Movimento>
      : {};
    const novo = {
      ...tipoDespesa,
      id: generateId(), dataLancamento: dataVencimento, dataVencimento, classificacao, planoContas,
      item: item.trim(), formaPagamento, banco, centroCusto: '', competencia: normalizarCompetencia(comp.competencia) || competenciaPadrao({ dataPagamento: '', dataVencimento }), filial, valor: numero, dataPagamento: '',
      status: 'pendente' as const, origem: 'manual' as const, empresaNome: empresa, lote: `MANUAL-${Date.now()}`,
      ...(podeResumo && resumoFechamento ? { entraResumoFechamento: true, ...(normalizarDescricaoResumo(descricaoResumo) ? { descricaoResumoFechamento: normalizarDescricaoResumo(descricaoResumo) } : {}) } : {}),
    };
    // Flag num lançamento que já soma nas receitas/despesas: seria contado duas vezes (não salva).
    const erroResumo = erroFlagResumo(novo, podeResumo && resumoFechamento, tiposReceita);
    if (erroResumo) { setErro(erroResumo); return; }
    // Banco "Ficha Sócio" que gera crédito: exige o sócio (o crédito na ficha dele é criado depois de gravar).
    const ficha = socioParaGravar(novo, socio);
    if (ficha.erro) { setErro(ficha.erro); return; }
    addMovimentos([ficha.socio ? { ...novo, socio: ficha.socio } as typeof novo : novo]);
    // Escolha à mão de Fixa ou Variável vale como lembrança para o próximo lançamento deste fornecedor + plano.
    if (tipoDaTela) lembrarTipoDespesa(item.trim(), planoContas, tipoDaTela);
    onClose();
    // Verificação de duplicidade com o extrato: só avisa, nunca bloqueia (a gravação já foi feita).
    verificarManualNoExtrato(novo)
      .then(r => {
        if (r === 'sem_conta') toast.warning(`${tipo === 'receita' ? 'Receita' : 'Despesa'}: ${AVISO_SEM_CONTA}.`);
        else if (r === 'nao_encontrado') toast.warning(`${AVISO_NAO_ENCONTRADO}.`);
      })
      .catch(e => { console.warn('[novo lançamento] verificação no extrato', e); toast.warning('Lançado. Não foi possível procurar no extrato agora.'); });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-xl bg-card border shadow-xl p-6">
        <div className="flex items-center justify-between mb-5"><div><h2 className="text-xl font-bold">{tipo === 'receita' ? 'Nova Receita' : 'Novo Lançamento'}</h2><p className="text-sm text-muted-foreground mt-1">Campos com * são obrigatórios.</p></div><button onClick={onClose} className="p-2 rounded-lg hover:bg-muted" aria-label="Fechar"><X className="w-5 h-5" /></button></div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Field label="Empresa *"><SelectBusca recentes="novo-lancamento-empresa" required value={empresa} onChange={e => selecionarEmpresa(e.target.value)} className="field"><option value="">Selecione</option>{empresasOpcoes.map(nome => <option key={nome} value={nome}>{nome}</option>)}</SelectBusca></Field>
          <Field label="Filial da despesa *"><SelectBusca recentes="novo-lancamento-filial" required value={filial} onChange={e => selecionarFilial(e.target.value)} className="field"><option value="">Selecione a filial</option>{filiais.map(f => <option key={f} value={f}>{f}</option>)}</SelectBusca></Field>
          <Field label="Vencimento *"><input required type="date" value={dataVencimento} onChange={e => mudarVencimento(e.target.value)} className="field" aria-label="Vencimento" /></Field>
          <Field label="Competência *"><CampoCompetencia value={comp.competencia} onChange={v => setComp({ competencia: v, manual: true })} vencimento={dataVencimento} manual={comp.manual} onUsarVencimento={() => setComp({ competencia: dataVencimento.slice(0, 7), manual: false })} /></Field>
          {/* Classificação e plano num campo só (despesa: só despesas; receita: só receitas); gravados separados. */}
          <Field label="Classificação · Plano *"><CampoClassificacaoPlano classificacao={classificacao} planoContas={planoContas} sentido={tipo === 'receita' ? 'entrada' : 'saida'}
            planoReceitas={planoReceitas} planoDespesas={planoDespesas} required recentes="novo-lancamento-classificacao-plano" className="field"
            onChange={v => { setClassificacao(v.classificacao); setPlanoContas(v.planoContas); }} /></Field>
          <Field label="Descrição / dados para pagamento *"><textarea required value={item} onChange={e => setItem(e.target.value)} placeholder="Descrição, código de barras, código Pix ou outras instruções" rows={4} className="field min-h-[96px] resize-y" /></Field>
          <Field label="Forma de pagamento *"><SelectBusca recentes="novo-lancamento-forma" required value={formaPagamento} onChange={e => setFormaPagamento(e.target.value)} className="field"><option value="">Selecione</option>{FORMAS_PAGAMENTO.map(f => <option key={f} value={f}>{f}</option>)}</SelectBusca></Field>
          <Field label={tipo === 'despesa' ? 'Banco ou caixa da empresa (opcional até pagar)' : 'Banco ou caixa da empresa *'}><SelectBusca recentes="novo-lancamento-banco" required={tipo !== 'despesa'} value={banco} onChange={e => setBanco(e.target.value)} className="field"><option value="">Selecione a conta da empresa</option>{bancosFilial.map(b => <option key={b.id} value={b.nome}>{b.nome}</option>)}</SelectBusca></Field>
          {pedeSocio && <Field label={sugestaoSocio ? 'Sócio (Ficha Sócio)' : 'Sócio (Ficha Sócio) *'}><SelectBusca aria-label="Sócio da Ficha Sócio" value={socio || sugestaoSocio || ''} onChange={e => setSocio(e.target.value)} className="field"><option value="">Escolha o sócio…</option>{SOCIOS.map(n => <option key={n} value={n}>{n}{n === sugestaoSocio && !socio ? ' (sugerido)' : ''}</option>)}</SelectBusca></Field>}
          <Field label="Valor *"><CampoReais required aria-label="Valor" value={valor} onChange={setValor} placeholder="0,00" className="field text-right" /></Field>
          {tipo === 'despesa' && <Field label="Tipo de despesa"><SelectBusca aria-label="Tipo de despesa" value={tipoEscolhido ?? sugestaoTipo?.tipo ?? ''} onChange={e => setTipoEscolhido(e.target.value)} className="field">
            <option value="">{ROTULO_NAO_DEFINIDO}</option>
            {TIPOS_DESPESA.map(t => <option key={t} value={t}>{ROTULO_TIPO_DESPESA[t]}{tipoEscolhido === null && sugestaoTipo?.tipo === t ? ' (sugerido)' : ''}</option>)}
          </SelectBusca>{tipoEscolhido === null && sugestaoTipo && <span className="block text-[11px] text-muted-foreground font-normal">Sugerido {sugestaoTipo.origem === 'lembrado' ? 'pelo fornecedor e plano' : 'pelo plano'}; escolha outro se precisar.</span>}</Field>}
        </div>
        {podeResumo && <>
          <label className="mt-4 flex items-center gap-2 text-sm"><input type="checkbox" checked={resumoFechamento} onChange={e => { setResumoFechamento(e.target.checked); if (e.target.checked && !descricaoResumo.trim()) setDescricaoResumo(sugerirDescricaoResumo({ item, planoContas })); }} aria-label="Entra no resumo do fechamento?" /> Entra no resumo do fechamento?</label>
          {resumoFechamento && <label className="block space-y-1 text-sm mt-2">Descrição no resumo
            <input list="nomes-descricao-resumo-novo" aria-label="Descrição no resumo" className="field w-full uppercase" value={descricaoResumo} placeholder={sugerirDescricaoResumo({ item, planoContas })} onChange={e => setDescricaoResumo(e.target.value.toUpperCase())} />
            <datalist id="nomes-descricao-resumo-novo">{nomesResumo.map(n => <option key={n} value={n} />)}</datalist>
          </label>}
          <p className="text-[11px] text-muted-foreground">Para repasses, transferências, rendimentos, consórcios, reembolsos e outros que não somam nas receitas/despesas: só acrescenta o lançamento à guia Resumo saldos do Fechamento.</p>
        </>}
        {erro && <p className="mt-4 rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">{erro}</p>}
        <div className="flex justify-end gap-3 mt-6"><button onClick={onClose} className="px-4 py-2 rounded-lg border hover:bg-muted">Cancelar</button><button onClick={salvar} className="px-5 py-2 rounded-lg bg-primary text-primary-foreground font-medium hover:bg-primary/90">Salvar lançamento</button></div>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) { return <label className="space-y-1.5 text-sm font-medium"><span>{label}</span>{children}</label>; }
