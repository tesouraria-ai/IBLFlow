'use client';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Copy, Loader2, RefreshCw, Square } from 'lucide-react';
import { MenuRecolhivel } from '@/components/menu-recolhivel';
import { TABELAS_MIGRACAO, type LinhaResumo } from '@/lib/migracao-dados';

// Funções de servidor carregadas sob demanda: a tela de Configurações não arrasta o middleware para o carregamento.
const fns = () => import('@/lib/migracao-dados.functions');
const mensagem = (e: unknown) => (e instanceof Error ? e.message : 'Erro inesperado.');
type Progresso = { tabela: string; gravadas: number; total: number };

/** Seção "Migração de dados (temporária)" de Configurações. Não aparece se MIGRACAO_ATIVA não for "sim" no servidor. */
export function MigracaoDadosSecao({ chave }: { chave: string }) {
  const [ativa, setAtiva] = useState(false);
  useEffect(() => {
    let ativo = true;
    fns().then(m => m.migracaoStatus()).then(r => { if (ativo) setAtiva(r.ativa); }).catch(() => { if (ativo) setAtiva(false); });
    return () => { ativo = false; };
  }, []);
  if (!ativa) return null;
  return <MenuRecolhivel titulo="Migração de dados (temporária)" descricao="Copia os dados do ConciliaFlow para este banco, em lotes. Só administrador." chave={chave}>
    <MigracaoDadosAdmin />
  </MenuRecolhivel>;
}

export function MigracaoDadosAdmin() {
  const [linhas, setLinhas] = useState<LinhaResumo[] | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [progresso, setProgresso] = useState<Progresso | null>(null);
  const parar = useRef(false);

  const atualizar = async () => {
    try { const r = await (await fns()).migracaoResumo(); setLinhas(r.tabelas); }
    catch (e) { toast.error(mensagem(e)); }
  };
  useEffect(() => { void atualizar(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /** Copia uma tabela em lotes pelo cliente, até acabar ou até o administrador parar. */
  const copiarTabela = async (nome: string, total: number): Promise<'ok' | 'parou' | 'erro'> => {
    setProgresso({ tabela: nome, gravadas: 0, total });
    let cursor: string | null = null;
    let gravadas = 0;
    try {
      const { migracaoCopiarLote } = await fns();
      do {
        const r: { gravadas: number; proximoCursor: string | null; totalLocal: number } = await migracaoCopiarLote({ data: { tabela: nome, cursor } });
        gravadas += r.gravadas;
        cursor = r.proximoCursor;
        setProgresso({ tabela: nome, gravadas, total });
        if (parar.current && cursor) return 'parou';
      } while (cursor);
      return 'ok';
    } catch (e) {
      toast.error(`${nome}: ${mensagem(e)}`);
      return 'erro';
    }
  };

  const copiarUma = async (linha: LinhaResumo) => {
    parar.current = false;
    setOcupado(linha.tabela);
    const resultado = await copiarTabela(linha.tabela, linha.origem ?? 0);
    setOcupado(null); setProgresso(null);
    if (resultado === 'ok') toast.success(`${linha.tabela}: cópia concluída.`);
    else if (resultado === 'parou') toast.info(`${linha.tabela}: parado após o lote atual.`);
    await atualizar();
  };

  const copiarNaOrdem = async () => {
    const copiaveis = (linhas ?? []).filter(l => l.copiavel);
    if (!window.confirm(`Copiar ${copiaveis.length} tabelas na ordem mostrada? Pode levar muito tempo. Nada é apagado no banco.`)) return;
    parar.current = false;
    setOcupado('todas');
    for (const linha of copiaveis) {
      setOcupado(`todas: ${linha.tabela}`);
      const resultado = await copiarTabela(linha.tabela, linha.origem ?? 0);
      if (resultado !== 'ok') { toast.info(resultado === 'parou' ? 'Cópia parada.' : `Cópia interrompida em ${linha.tabela}.`); break; }
    }
    setOcupado(null); setProgresso(null);
    await atualizar();
  };

  const pararCopia = () => { parar.current = true; toast.info('Parando após o lote atual…'); };
  const ocupadoAgora = ocupado !== null;

  return <div className="space-y-4" data-testid="migracao-dados">
    <p className="text-sm font-medium text-amber-700 dark:text-amber-400">Rode só depois que o administrador do banco liberar a carga de movimentos.</p>
    <p className="text-xs text-muted-foreground">Ordem de carga: {TABELAS_MIGRACAO.map((t, i) => `${i + 1}. ${t.nome}${t.chave === null ? ' (não copiada)' : ''}`).join(' · ')}</p>
    <div className="flex gap-2 flex-wrap">
      <button type="button" onClick={() => void atualizar()} disabled={ocupadoAgora} className="px-3 py-2 rounded-lg border text-sm disabled:opacity-50 inline-flex items-center gap-1"><RefreshCw className="w-4 h-4" /> Atualizar contagens</button>
      <button type="button" onClick={() => void copiarNaOrdem()} disabled={ocupadoAgora || !linhas} className="px-3 py-2 rounded-lg bg-primary text-primary-foreground text-sm disabled:opacity-50 inline-flex items-center gap-1"><Copy className="w-4 h-4" /> Copiar na ordem</button>
      {ocupadoAgora && <button type="button" onClick={pararCopia} className="px-3 py-2 rounded-lg bg-red-600 text-white text-sm inline-flex items-center gap-1"><Square className="w-4 h-4" /> Parar</button>}
    </div>
    {progresso && <div className="space-y-1" aria-live="polite">
      <p className="text-xs text-muted-foreground">{progresso.tabela}: {progresso.gravadas.toLocaleString('pt-BR')} de {progresso.total.toLocaleString('pt-BR')} linha(s) da origem</p>
      <div role="progressbar" aria-label={`Progresso de ${progresso.tabela}`} aria-valuemin={0} aria-valuemax={progresso.total} aria-valuenow={progresso.gravadas} className="h-2 w-full rounded bg-muted overflow-hidden">
        <div className="h-full bg-primary" style={{ width: `${progresso.total > 0 ? Math.min(100, (progresso.gravadas / progresso.total) * 100) : 100}%` }} />
      </div>
    </div>}
    {!linhas ? <Loader2 className="w-4 h-4 animate-spin" /> : <div className="overflow-x-auto"><table className="w-full text-sm" aria-label="Migração: contagens">
      <thead className="bg-muted/50"><tr><th className="text-left p-2">Tabela</th><th className="text-right p-2">Origem</th><th className="text-right p-2">Local</th><th className="text-right p-2">Diferença</th><th className="p-2" /></tr></thead>
      <tbody>{linhas.map(l => <tr key={l.tabela} className="border-t" data-tabela={l.tabela}>
        <td className="p-2 font-mono text-xs">{l.tabela}{l.erro && <span className="block text-red-700 font-sans">{l.erro}</span>}</td>
        <td className="p-2 text-right">{l.origem ?? '—'}</td>
        <td className="p-2 text-right">{l.local ?? '—'}</td>
        <td className="p-2 text-right">{l.diferenca ?? '—'}</td>
        <td className="p-2 text-right whitespace-nowrap">{l.copiavel
          ? <button type="button" onClick={() => void copiarUma(l)} disabled={ocupadoAgora || l.origem === null} className="px-2 py-1 rounded border text-xs disabled:opacity-50">{ocupado === l.tabela ? <Loader2 className="w-3.5 h-3.5 inline animate-spin" /> : 'Copiar'}</button>
          : <span className="text-xs text-muted-foreground">sem chave: não copiada</span>}</td>
      </tr>)}</tbody>
    </table></div>}
  </div>;
}
