import { SelectBusca } from '@/components/select-busca';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { ehContaFicha, SOCIOS } from '@/lib/socios';
import { geraCreditoNaFicha, socioDoLancamento } from '@/lib/ficha-credito';
import { Button } from '@/components/ui/button';
import { SelectCadastro, AvisoSentido } from '@/components/edicao-lancamento';
import { CampoCompetencia } from '@/components/campo-competencia';
import { empresaCanonica, formatCurrency, sentidoInformado } from '@/lib/utils';
import { conferirFilialDaEdicao } from '@/lib/cadastro-empresa-filial';
import { sugerirDescricaoResumo } from '@/lib/fechamento-resumo';
import { chaveEmpresa, chaveFilial, filiaisDaEmpresa, opcoesBancos } from '@/lib/opcoes-edicao';
import { CampoClassificacaoPlano } from '@/components/campo-classificacao-plano';
import { motivoVencimentoBloqueado } from '@/lib/vencimento-edicao';
import { competenciaAoMudarVencimento } from '@/lib/competencia';
import { AvisoAlteradoPorOutro } from '@/components/aviso-alterado';
import { CampoReais } from '@/components/campo-reais';
import { ROTULO_NAO_DEFINIDO, ROTULO_TIPO_DESPESA, TIPOS_DESPESA } from '@/lib/tipo-despesa';

export function EditarLancamentoDialog({ m, form, setForm, sentido, planos, bancos, empresas = [], isAdmin = false, salvando = false, onSalvar, onCancelar, alterado, onAtualizar, avisoResumo, nomesResumo = [], aviso }: {
  m: any; form: any; setForm: (form: any) => void; planos: any[]; bancos: any[];
  /** Sentido do lançamento: despesa (Contas a Pagar) 'saida'; receita (Receitas) 'entrada'. Define a lista do campo
   *  Classificação · Plano; a coluna ENTRADA/SAÍDA da linha (extrato), quando existe, vale antes. */
  sentido: 'entrada' | 'saida';
  empresas?: { nome: string }[]; isAdmin?: boolean; salvando?: boolean;
  onSalvar: () => void; onCancelar: () => void; alterado: boolean; onAtualizar: () => void;
  /** Aviso da flag "Entra no resumo do fechamento?" ligada num lançamento que já soma nas receitas/despesas (bloqueia salvar). */
  avisoResumo?: string | null;
  /** Nomes já usados em "Descrição no resumo" (autocomplete). */
  nomesResumo?: string[];
  /** Aviso no topo do formulário (ex.: Conciliação — "Conciliado: trocar o plano não altera a conciliação"). */
  aviso?: string | null;
}) {
  // Empresa e filial do cadastro: filial fora do cadastro bloqueia o Salvar; filial de outra empresa só avisa.
  const cadastro = conferirFilialDaEdicao(form, bancos, empresas);
  // Empresa trocada: filial e banco que não são da nova empresa ficam em branco ("Selecione") — as listas dependentes
  // vêm sempre da empresa atual do formulário.
  const trocarEmpresa = (empresa: string) => {
    const filialOk = !form.filial || filiaisDaEmpresa(bancos, empresa).some(f => chaveFilial(f) === chaveFilial(form.filial));
    const bancoOk = !form.banco || opcoesBancos(bancos, empresa).some(o => o.value === form.banco);
    setForm({ ...form, empresa, ...(filialOk ? {} : { filial: '' }), ...(bancoOk ? {} : { banco: '' }) });
  };
  // Banco "Ficha Sócio" que gera crédito: pede o sócio (sugestão pela descrição/plano; sem sugestão única, obrigatório).
  const pedeSocio = !!m && ehContaFicha(form.banco) && geraCreditoNaFicha({ ...m, ...form, valor: 1 });
  const sugestaoSocio = pedeSocio ? socioDoLancamento({ ...m, ...form, socio: m?.socio }) : undefined;
  const socioNaTela = form.socio || sugestaoSocio || '';
  return <Dialog open={!!m} onOpenChange={open => { if (!open) onCancelar(); }}>
    <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
      <DialogHeader><DialogTitle>Editar lançamento</DialogTitle><DialogDescription>{m?.id}</DialogDescription></DialogHeader>
      {m && <form onSubmit={e => { e.preventDefault(); onSalvar(); }} className="space-y-4">
        {alterado && <AvisoAlteradoPorOutro onAtualizar={onAtualizar} />}
        {aviso && <p className="text-xs text-amber-800 dark:text-amber-300" role="note" data-aviso-conciliado>{aviso}</p>}
        <label className="block space-y-1 text-sm">Descrição<textarea aria-label="Descrição" className="field w-full min-h-24" value={form.item ?? ''} onChange={e => setForm({ ...form, item: e.target.value })} /></label>
        <AvisoSentido m={m} campos={form} />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {isAdmin && <label className="space-y-1 text-sm">Empresa<SelectCadastro rotulo="Empresa" chave={chaveEmpresa} value={form.empresa} disabled={salvando} onChange={trocarEmpresa} opcoes={[...new Set(empresas.map(e => empresaCanonica(e.nome)).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR')).map(nome => ({ value: nome, label: nome }))} /></label>}
          {/* Classificação e plano num campo só; os dois continuam gravados separados. Valor antigo fora do catálogo fica
              visível com aviso e só precisa ser trocado se o usuário alterar (validação da gravação, na tela). */}
          <label className="space-y-1 text-sm sm:col-span-2">Classificação · Plano<CampoClassificacaoPlano classificacao={form.classificacao} planoContas={form.planoContas} sentido={sentidoInformado(m) ?? sentido}
            planoReceitas={planos} planoDespesas={[]} disabled={salvando} className="w-full text-xs border border-border rounded px-2 py-1 disabled:bg-muted"
            onChange={v => setForm({ ...form, classificacao: v.classificacao, planoContas: v.planoContas })} /></label>
          <label className="space-y-1 text-sm">Banco<SelectCadastro rotulo="Banco" value={form.banco} onChange={v => setForm({ ...form, banco: v })} opcoes={opcoesBancos(bancos, form.empresa)} /></label>
          {pedeSocio && <label className="space-y-1 text-sm" data-campo-socio>Sócio (Ficha Sócio)
            <SelectBusca aria-label="Sócio da Ficha Sócio" className="field w-full" value={socioNaTela} onChange={e => setForm({ ...form, socio: e.target.value })} disabled={salvando}>
              <option value="">{sugestaoSocio ? '' : 'Escolha o sócio…'}</option>
              {SOCIOS.map(n => <option key={n} value={n}>{n}{n === sugestaoSocio && !form.socio ? ' (sugerido)' : ''}</option>)}
            </SelectBusca>
            <span className="block text-[11px] text-muted-foreground">{sugestaoSocio ? 'Sugerido pela descrição; o crédito vai para a ficha deste sócio.' : 'Obrigatório: o crédito vai para a ficha deste sócio.'}</span></label>}
          <label className="space-y-1 text-sm">Filial<SelectCadastro rotulo="Filial" chave={chaveFilial} value={form.filial} onChange={v => setForm({ ...form, filial: v })} opcoes={filiaisDaEmpresa(bancos, form.empresa).map(f => ({ value: f, label: f }))} />
            {cadastro.bloqueio && <span className="block text-[11px] text-red-700 dark:text-red-400" role="alert" data-filial-nao-cadastrada>{cadastro.bloqueio}: escolha uma filial cadastrada.</span>}
            {cadastro.aviso && <span className="block text-[11px] text-sky-800 dark:text-sky-300" role="note" data-aviso-filial>{cadastro.aviso}</span>}</label>
          {'valor' in form && <label className="space-y-1 text-sm">Valor<CampoReais aria-label="Valor" className="field w-full" value={form.valor ?? ''} onChange={valor => setForm({ ...form, valor })} /></label>}
          {'valor' in form && m && (m as any).ixcValorTitulo !== undefined && <p className="text-[11px] text-muted-foreground" data-ixc-valor-titulo>Título IXC: valor original {formatCurrency(Number((m as any).ixcValorTitulo) || 0)}{Number((m as any).ixcJurosMulta) ? ` · juros/multa ${Number((m as any).ixcJurosMulta) > 0 ? '+' : ''}${formatCurrency(Number((m as any).ixcJurosMulta))}` : ''} (valor pago = total do IXC)</p>}
          {'formaPagamento' in form && <label className="space-y-1 text-sm">Forma de pagamento<SelectBusca aria-label="Forma de pagamento" className="field w-full" value={form.formaPagamento ?? ''} onChange={e => setForm({ ...form, formaPagamento: e.target.value })}>{[...new Set([...FORMAS_PAGAMENTO, form.formaPagamento ?? ''])].map(o => <option key={o} value={o}>{o ? (o === 'Debito em Conta' ? 'Débito em conta' : o === 'Transferencia' ? 'Transferência' : o) : '—'}</option>)}</SelectBusca></label>}
          {'dataVencimento' in form && <label className="space-y-1 text-sm">Data de vencimento<input aria-label="Vencimento" type="date" className="field w-full disabled:bg-muted" value={form.dataVencimento ?? ''} disabled={!!motivoVencimentoBloqueado(m) || salvando} aria-describedby={motivoVencimentoBloqueado(m) ? 'vencimento-bloqueado' : undefined} onChange={e => { const v = e.target.value; const c = competenciaAoMudarVencimento({ competencia: form.competencia, manual: !!form.competenciaManual }, v); setForm({ ...form, dataVencimento: v, competencia: c.competencia, competenciaManual: c.manual }); }} />{motivoVencimentoBloqueado(m) && <span id="vencimento-bloqueado" className="block text-[11px] text-muted-foreground" data-vencimento-bloqueado>{motivoVencimentoBloqueado(m)}</span>}</label>}
          {/* Tipo de despesa: só quando a tela o pede (Contas a Pagar). Não definido é o padrão e não bloqueia o salvamento. */}
          {'tipoDespesa' in form && <label className="space-y-1 text-sm">Tipo de despesa<SelectBusca aria-label="Tipo de despesa" className="field w-full" value={form.tipoDespesa ?? ''} disabled={salvando}
            onChange={e => setForm({ ...form, tipoDespesa: e.target.value })}>
            <option value="">{ROTULO_NAO_DEFINIDO}</option>
            {TIPOS_DESPESA.map(t => <option key={t} value={t}>{ROTULO_TIPO_DESPESA[t]}</option>)}
          </SelectBusca></label>}
          <label className="space-y-1 text-sm">Competência<CampoCompetencia className="field w-full" value={form.competencia ?? ''} vencimento={form.dataVencimento} manual={!!form.competenciaManual} onChange={v => setForm({ ...form, competencia: v, competenciaManual: true })} onUsarVencimento={() => setForm({ ...form, competencia: String(form.dataVencimento ?? '').slice(0, 7), competenciaManual: false })} /></label>
        </div>
        {/* Sem a caixa (perfil que não é admin/aprovador): só a etiqueta, se o lançamento já estiver marcado. */}
        {!('entraResumoFechamento' in form) && m?.entraResumoFechamento === true && <p><span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300" data-etiqueta-resumo>No resumo do fechamento</span></p>}
        {'entraResumoFechamento' in form && <div className="space-y-1">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!form.entraResumoFechamento} disabled={salvando} onChange={e => setForm({ ...form, entraResumoFechamento: e.target.checked,
            // Ao marcar: sugestão automática da "Descrição no resumo" (o usuário pode trocar).
            ...(e.target.checked && !String(form.descricaoResumoFechamento ?? '').trim() ? { descricaoResumoFechamento: sugerirDescricaoResumo({ ...m, ...form }) } : {}) })} aria-label="Entra no resumo do fechamento?" /> Entra no resumo do fechamento?</label>
          {form.entraResumoFechamento && <label className="block space-y-1 text-sm">Descrição no resumo
            <input list="nomes-descricao-resumo" aria-label="Descrição no resumo" className="field w-full uppercase" value={form.descricaoResumoFechamento ?? ''} placeholder={sugerirDescricaoResumo({ ...m, ...form })} disabled={salvando}
              onChange={e => setForm({ ...form, descricaoResumoFechamento: e.target.value.toUpperCase() })} />
            <datalist id="nomes-descricao-resumo">{nomesResumo.map(n => <option key={n} value={n} />)}</datalist>
            <span className="block text-[11px] text-muted-foreground">Nome da linha agrupada na guia Resumo saldos (ex.: RECEITA RENTABILIDADE). Vazio: usa a sugestão.</span>
          </label>}
          <p className="text-[11px] text-muted-foreground">Para repasses, transferências, rendimentos, consórcios, reembolsos e outros que não somam nas receitas/despesas: só acrescenta o lançamento à guia Resumo saldos do Fechamento.</p>
          {avisoResumo && <p className="text-xs text-red-700 dark:text-red-400" role="alert" data-aviso-resumo>{avisoResumo}</p>}
        </div>}
        <div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={onCancelar} disabled={salvando}>Cancelar</Button><Button type="submit" disabled={alterado || salvando || !!avisoResumo || !!cadastro.bloqueio}>{salvando ? 'Salvando…' : 'Salvar'}</Button></div>
      </form>}
    </DialogContent>
  </Dialog>;
}
const FORMAS_PAGAMENTO = ['', 'Debito em Conta', 'Boleto', 'Pix', 'TED', 'Transferencia', 'Dinheiro'];
