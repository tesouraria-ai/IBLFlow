'use client';
import { SelectBusca } from '@/components/select-busca';
import { AlertTriangle } from 'lucide-react';
import { formatDate, ordenarContasBancarias } from '@/lib/utils';
import type { ContaBancaria } from '@/lib/types';

export type IdentificacaoExtrato = {
  /** A conta foi identificada pelo número no arquivo (mesma regra de sempre: detectarConta + mapa da importação). */
  identificada: boolean;
  conta: string; agencia?: string; empresa: string; filial: string;
  /** Número lido do arquivo quando ele não está no mapa (para mostrar). */
  numeroLido?: string;
  /** Empresa/filial do arquivo diferente do cadastro de contas (ou conta fora do cadastro). */
  conferir?: { arquivo: string; cadastro: string };
};

const Cartao = ({ titulo, valor, detalhe, alerta, rotulo }: { titulo: string; valor: string; detalhe?: string; alerta?: boolean; rotulo: string }) => (
  <div className={`rounded-lg p-3 border shadow-sm min-w-0 ${alerta ? 'bg-amber-50 border-amber-300 dark:bg-amber-950/40 dark:border-amber-700' : 'bg-card'}`} data-cartao={rotulo}>
    <p className="text-xs text-muted-foreground">{titulo}</p>
    <p className={`text-sm font-medium break-words ${alerta ? 'text-amber-800 dark:text-amber-300' : ''}`} title={valor}>{valor}</p>
    {detalhe && <p className="text-[11px] text-muted-foreground">{detalhe}</p>}
  </div>
);

/** De quem é o extrato: conta, empresa, filial, período e data de corte (nas etapas Conferir, Classificar e Enviar). */
export function CabecalhoExtrato({ arquivo, linhas, id, de, ate, corte, escolha }: {
  arquivo?: string; linhas?: number; id: IdentificacaoExtrato; de?: string; ate?: string; corte?: string;
  /** Escolha manual da conta (só quando não identificada): contas permitidas ao usuário. */
  escolha?: { opcoes: ContaBancaria[]; valor?: number; onChange: (id: number | undefined) => void };
}) {
  const semConta = !id.identificada && !escolha?.valor;
  const nao = 'Não identificada';
  return (
    <div className="space-y-2" data-cabecalho-extrato>
      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-3">
        {linhas !== undefined && <Cartao rotulo="linhas" titulo="Linhas lidas" valor={String(linhas)} />}
        {arquivo !== undefined && <Cartao rotulo="arquivo" titulo="Arquivo" valor={arquivo} />}
        <Cartao rotulo="conta" titulo="Conta" valor={semConta ? nao : id.conta || '—'} alerta={semConta}
          detalhe={[id.agencia ? `Agência ${id.agencia}` : '', semConta && id.numeroLido ? `Número lido: ${id.numeroLido}` : ''].filter(Boolean).join(' · ') || undefined} />
        <Cartao rotulo="empresa" titulo="Empresa" valor={semConta ? nao : id.empresa || '—'} alerta={semConta} />
        <Cartao rotulo="filial" titulo="Filial" valor={semConta ? nao : id.filial || '—'} alerta={semConta} />
        <Cartao rotulo="periodo" titulo="Período lido" valor={de ? `${formatDate(de)} a ${formatDate(ate ?? de)}` : '—'} />
        <Cartao rotulo="corte" titulo="Data de corte" valor={corte ? formatDate(corte) : '—'} />
      </div>
      {escolha && !id.identificada && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/40 dark:border-amber-700 p-3 text-sm" data-escolha-conta>
          <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
          <span className="text-amber-900 dark:text-amber-200">Conta não identificada pelo número do arquivo: escolha a conta para continuar.</span>
          <SelectBusca className="field max-w-md" aria-label="Conta do extrato" value={escolha.valor ?? ''} onChange={e => escolha.onChange(e.target.value ? Number(e.target.value) : undefined)}>
            <option value="">Escolha a conta…</option>
            {ordenarContasBancarias(escolha.opcoes).map(o => <option key={o.id} value={o.id}>{o.nome} · {o.empresaNome ?? '—'} · {o.filial || 'sem filial'}</option>)}
          </SelectBusca>
        </div>
      )}
      {id.conferir && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/40 dark:border-amber-700 p-3 text-sm text-amber-900 dark:text-amber-200" role="status" data-conferir-conta>
          <p className="font-medium flex items-center gap-1"><AlertTriangle className="w-4 h-4" /> Conferir conta</p>
          <p className="text-xs">Arquivo: {id.conferir.arquivo}</p>
          <p className="text-xs">Cadastro de contas: {id.conferir.cadastro}</p>
        </div>
      )}
    </div>
  );
}
