'use client';
import { SelectBusca } from '@/components/select-busca';
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { comValorAtual, valorDoCadastro, type Opcao } from '@/lib/opcoes-edicao';
import { sentidoNaEdicao } from '@/lib/utils';

/** Limite de erro local: um erro ao desenhar uma linha não derruba a tela inteira. */
export class LimiteErroLinha extends Component<{ fallback: (erro: Error) => ReactNode; children: ReactNode }, { erro: Error | null }> {
  override state: { erro: Error | null } = { erro: null };
  static getDerivedStateFromError(erro: Error) { return { erro }; }
  override componentDidCatch(erro: Error, info: ErrorInfo) { console.error('[edicao] erro ao abrir lançamento', erro, info.componentStack); }
  override render() { return this.state.erro ? this.props.fallback(this.state.erro) : this.props.children; }
}

/** Executa a função de desenho dentro de um componente filho, para que o LimiteErroLinha consiga capturar o erro. */
export function Desenhar({ children }: { children: () => ReactNode }) {
  return <>{children()}</>;
}

/** Linha mostrada no lugar de um lançamento que não pôde ser aberto. */
export function LinhaComErro({ id, colunas, erro, onFechar }: { id: string; colunas: number; erro: Error; onFechar: () => void }) {
  return (
    <tr className="border-t border-border/50 bg-red-50">
      <td colSpan={colunas} className="py-2.5 px-3 text-sm text-red-800">
        <div className="flex flex-wrap items-center gap-3">
          <span>Não foi possível abrir este lançamento <code className="text-xs">{id}</code>.</span>
          <span className="text-xs text-red-700/80">{erro.message}</span>
          <button onClick={onFechar} className="ml-auto text-xs px-2 py-1 rounded border border-red-300 hover:bg-red-100">Fechar edição</button>
        </div>
      </td>
    </tr>
  );
}

/** Select com valores do cadastro. Mantém o valor atual (comValorAtual) e mostra aviso quando não há opções. */
export function SelectCadastro({ value, opcoes, onChange, disabled, rotulo, chave }: {
  value?: string | null; opcoes: Opcao[] | null | undefined; onChange: (v: string) => void; disabled?: boolean; rotulo: string;
  /** Comparação com o cadastro sem diferença de escrita (ex.: empresa e filial); sem ela, texto exato. */
  chave?: (s: string) => string;
}) {
  const valor = valorDoCadastro(opcoes, value, chave);
  const lista = comValorAtual(opcoes, valor);
  if (lista.length === 0) return <span className="text-xs italic text-muted-foreground">Sem opções cadastradas</span>;
  return (
    <SelectBusca value={valor} onChange={e => onChange(e.target.value)} disabled={disabled} aria-label={rotulo}
      className="w-full text-xs border border-border rounded px-2 py-1 disabled:bg-muted">
      <option value="">Selecione</option>
      {lista.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
    </SelectBusca>
  );
}

/** Aviso de sentido na linha em edição: vermelho quando a classificação escolhida é do lado contrário (o salvamento é
 *  recusado); âmbar quando a classificação já gravada estava contrária (a linha continua editável). */
export function AvisoSentido({ m, campos }: { m: any; campos: any }) {
  const { bloqueio, aviso } = sentidoNaEdicao(m, campos);
  if (bloqueio) return <span className="block text-[10px] leading-tight text-red-700 dark:text-red-400 mt-0.5" role="alert" data-erro-sentido>{bloqueio}</span>;
  if (aviso) return <span className="block text-[10px] leading-tight text-amber-700 dark:text-amber-300 mt-0.5" role="note" data-aviso-sentido>{aviso}</span>;
  return null;
}
