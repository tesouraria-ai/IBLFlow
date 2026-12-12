// Cobrança de baixas: o que está pendente de baixa, de lançamento, de correção ou de cancelamento, por analista, empresa e
// sistema. Só lê os sistemas; a lista vem do servidor já filtrada pelo escopo de quem pede.
import { CabecalhoTela } from '@/components/ui/cabecalho-tela';
import { useEffect, useMemo, useState } from 'react';
import { useServerFn } from '@tanstack/react-start';
import { toast } from 'sonner';
import { ROTULO_TIPO_COBRANCA, TIPOS_COBRANCA, mensagemCobranca, type PendenciaCobranca, type TipoPendenciaCobranca } from '@/lib/cobranca-baixas';
import { atribuirCobranca, corrigirPlanoNoAppCobranca, decidirPlanoCobranca, lerCobranca } from '@/lib/cobranca-baixas.functions';
import {
  COR_IDADE, FILTROS_VAZIOS, ROTULO_IDADE, cartoesPor, filtrarCobranca, linhasExcelCobranca, pendenciasDoAnalista, type CartaoCobranca, type FiltrosCobranca,
} from '@/lib/cobranca-tela';
import { gerarXlsxAbas } from '@/lib/xlsx-writer';
import { formatCurrency } from '@/lib/utils';

type Dados = Awaited<ReturnType<typeof lerCobranca>>;

const campo = 'h-9 rounded-md border bg-background px-2 text-sm';
const botao = 'h-9 px-3 rounded-md border text-sm hover:bg-muted disabled:opacity-50';
const dataBr = (iso: string) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—');
const horaBr = (iso: string) => new Date(Date.parse(iso) - 3 * 3600_000).toISOString().slice(11, 16);
const rotuloRanking = (chave: string) => { const [tipo, sistema, id] = chave.split('|'); return `${ROTULO_TIPO_COBRANCA[tipo as TipoPendenciaCobranca] ?? tipo} · ${sistema} · ${id}`; };

function baixarArquivo(nome: string, bytes: Uint8Array<ArrayBuffer>) {
  const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = nome; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Cartao({ titulo, cartoes, onFiltrar }: { titulo: string; cartoes: CartaoCobranca[]; onFiltrar: (chave: string) => void }) {
  return <section className="space-y-2">
    <h3 className="text-sm font-semibold">{titulo}</h3>
    {!cartoes.length && <p className="text-xs text-muted-foreground">Nada pendente.</p>}
    <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
      {cartoes.map(c => <button key={c.chave} onClick={() => onFiltrar(c.chave)} className="text-left rounded-xl border bg-card p-3 hover:bg-muted/50">
        <div className="font-medium text-sm truncate">{c.rotulo}</div>
        <div className="mt-1 flex items-baseline gap-3 text-xs">
          <span><strong className="text-base">{c.quantidade}</strong> pendente{c.quantidade === 1 ? '' : 's'}</span>
          <span>{formatCurrency(c.valor)}</span>
        </div>
        <div className={`mt-1 text-xs ${COR_IDADE[c.maisAntiga > 7 ? 'mais7' : c.maisAntiga > 2 ? 'de3a7' : 'ate2']}`}>
          Mais antiga: {c.maisAntiga} dia{c.maisAntiga === 1 ? '' : 's'}
        </div>
      </button>)}
    </div>
  </section>;
}

export function CobrancaBaixas() {
  const ler = useServerFn(lerCobranca);
  const atribuir = useServerFn(atribuirCobranca);
  const [dados, setDados] = useState<Dados | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [filtros, setFiltros] = useState<FiltrosCobranca>(FILTROS_VAZIOS);
  // "Falta lançar" (saídas do extrato sem título no sistema) fica atrás de um filtro próprio, desligado por padrão.
  const [mostrarLancar, setMostrarLancar] = useState(false);
  const decidir = useServerFn(decidirPlanoCobranca);
  const corrigir = useServerFn(corrigirPlanoNoAppCobranca);

  const carregar = () => {
    setCarregando(true);
    ler().then(d => { setDados(d as Dados); setErro(null); })
      .catch(e => setErro(e instanceof Error ? e.message : 'Não foi possível carregar a cobrança.'))
      .finally(() => setCarregando(false));
  };
  useEffect(() => { carregar(); }, []);

  const nomeDe = useMemo(() => {
    const m = new Map((dados?.analistas ?? []).map(a => [a.usuario, a.nome]));
    return (usuario?: string) => (usuario ? (m.get(usuario) || usuario) : 'Sem responsável');
  }, [dados]);

  const pendencias: PendenciaCobranca[] = (dados?.pendencias ?? []).filter(p => mostrarLancar || p.tipo !== 'falta_lancar');
  const filtradas = useMemo(() => filtrarCobranca(pendencias, filtros), [pendencias, filtros]);
  const empresas = useMemo(() => [...new Set(pendencias.map(p => p.empresa))].sort(), [pendencias]);
  const valorTotal = useMemo(() => Math.round(pendencias.reduce((s, p) => s + p.valor, 0) * 100) / 100, [pendencias]);

  if (erro) return <div className="rounded-xl border p-4 text-sm"><p role="alert" className="text-red-600">{erro}</p></div>;
  if (carregando && !dados) return <p className="text-sm text-muted-foreground">Carregando cobrança…</p>;
  if (!dados) return null;

  const porAnalista = cartoesPor(pendencias, p => p.responsavel.usuario ?? '_sem', k => (k === '_sem' ? 'Sem responsável' : nomeDe(k)));
  const porEmpresa = cartoesPor(pendencias, p => p.empresa, k => k);
  const porSistema = cartoesPor(pendencias, p => p.sistema, k => (k === 'SEM_TITULO' ? 'Sem título (extrato)' : k));
  const ind = dados.indicadores;
  const leituraSisgp = dados.leituras?.sisgp;
  const leituraIxc = dados.leituras?.ixc;

  const copiarMensagem = (usuario: string) => {
    const lista = pendenciasDoAnalista(pendencias, usuario);
    navigator.clipboard?.writeText(mensagemCobranca(nomeDe(usuario), lista))
      .then(() => toast.success('Mensagem copiada.'))
      .catch(() => toast.error('Não foi possível copiar a mensagem.'));
  };
  const exportar = () => {
    const dia = new Date().toISOString().slice(0, 10);
    baixarArquivo(`cobranca-baixas-${dia}.xlsx`, gerarXlsxAbas([{ nome: 'Cobrança', linhas: linhasExcelCobranca(filtradas, nomeDe) }]));
  };
  const decidirAppCerto = (chave: string) => {
    decidir({ data: { chave } } as any)
      .then(() => { toast.success('Decisão registrada: o app está certo. A pendência segue até o sistema ser corrigido.'); carregar(); })
      .catch(e => toast.error(e instanceof Error ? e.message : 'Não foi possível registrar a decisão.'));
  };
  const corrigirNoApp = (chave: string) => {
    if (!window.confirm('Trocar o plano do lançamento no app pelo plano do sistema? A pendência será fechada.')) return;
    corrigir({ data: { chave } } as any)
      .then(() => { toast.success('Plano corrigido no app e pendência fechada.'); carregar(); })
      .catch(e => toast.error(e instanceof Error ? e.message : 'Não foi possível corrigir o plano no app.'));
  };
  const mudarResponsavel = (chave: string, usuario: string) => {
    atribuir({ data: { chave, usuario: usuario || null } } as any)
      .then(() => { toast.success('Responsável atualizado.'); carregar(); })
      .catch(e => toast.error(e instanceof Error ? e.message : 'Não foi possível atribuir.'));
  };

  return <div className="space-y-6">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <CabecalhoTela grupo="Operar" titulo="Cobrança de baixas" contexto={<><span className="text-sm text-muted-foreground">{pendencias.length} pendente{pendencias.length === 1 ? '' : 's'} · {formatCurrency(valorTotal)}
          {dados.atualizadoEm && <> · atualizado em {dataBr(dados.atualizadoEm)} às {horaBr(dados.atualizadoEm)}</>}
          {!dados.atualizadoEm && <> · ainda não calculado</>}</span></>} />
      <div className="flex gap-2">
        <button className={botao} onClick={carregar} disabled={carregando}>Atualizar tela</button>
        <button className={botao} onClick={exportar} disabled={!filtradas.length}>Exportar Excel</button>
      </div>
    </div>

    {leituraSisgp && !leituraSisgp.valida && <p role="status" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
      Leitura do SISGP desatualizada{leituraSisgp.ultima ? ` desde ${dataBr(leituraSisgp.ultima)}` : ''}: os títulos do SISGP não geram "falta baixar" nem "vencido sem baixa" até a próxima leitura.
    </p>}
    {leituraIxc && !leituraIxc.valida && <p role="status" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
      Leitura do IXC desatualizada{leituraIxc.ultima ? ` desde ${dataBr(leituraIxc.ultima)}` : ''}: os títulos do IXC não geram tipos de origem até a próxima sincronização completa.
    </p>}

    <div className="grid gap-3 md:grid-cols-4">
      <div className="rounded-xl border bg-card p-3"><div className="text-xs text-muted-foreground">Abertas</div><div className="text-xl font-semibold">{pendencias.length}</div></div>
      <div className="rounded-xl border bg-card p-3"><div className="text-xs text-muted-foreground">Valor</div><div className="text-xl font-semibold">{formatCurrency(valorTotal)}</div></div>
      <div className="rounded-xl border bg-card p-3"><div className={`text-xs ${COR_IDADE.mais7}`}>Mais de 7 dias</div><div className="text-xl font-semibold">{ind.abertasPorIdade.mais7}</div></div>
      <div className="rounded-xl border bg-card p-3"><div className="text-xs text-muted-foreground">Resolvidas na semana</div><div className="text-xl font-semibold">{ind.resolvidasNaSemana}</div></div>
    </div>

    <div className="grid gap-6 lg:grid-cols-2">
      <Cartao titulo="Por analista" cartoes={porAnalista} onFiltrar={k => setFiltros({ ...filtros, analista: k })} />
      <Cartao titulo="Por empresa" cartoes={porEmpresa} onFiltrar={k => setFiltros({ ...filtros, empresa: k })} />
    </div>
    <Cartao titulo="Por sistema" cartoes={porSistema} onFiltrar={k => setFiltros({ ...filtros, sistema: k })} />

    {!!porAnalista.length && <section className="space-y-2">
      <h3 className="text-sm font-semibold">Mensagem de cobrança</h3>
      <div className="flex flex-wrap gap-2">
        {porAnalista.filter(c => c.chave !== '_sem').map(c => <button key={c.chave} className={botao} onClick={() => copiarMensagem(c.chave)}>Copiar mensagem · {c.rotulo}</button>)}
      </div>
    </section>}

    <section className="space-y-2">
      <h3 className="text-sm font-semibold">Filtros</h3>
      <div className="flex flex-wrap gap-2">
        <select className={campo} value={filtros.analista} onChange={e => setFiltros({ ...filtros, analista: e.target.value })} aria-label="Analista">
          <option value="">Todos os analistas</option><option value="_sem">Sem responsável</option>
          {(dados.analistas ?? []).map(a => <option key={a.usuario} value={a.usuario}>{a.nome || a.usuario}</option>)}
        </select>
        <select className={campo} value={filtros.empresa} onChange={e => setFiltros({ ...filtros, empresa: e.target.value })} aria-label="Empresa">
          <option value="">Todas as empresas</option>{empresas.map(e => <option key={e} value={e}>{e}</option>)}
        </select>
        <select className={campo} value={filtros.sistema} onChange={e => setFiltros({ ...filtros, sistema: e.target.value })} aria-label="Sistema">
          <option value="">Todos os sistemas</option><option value="SISGP">SISGP</option><option value="IXC">IXC</option><option value="SEM_TITULO">Sem título</option>
        </select>
        <select className={campo} value={filtros.tipo} onChange={e => setFiltros({ ...filtros, tipo: e.target.value })} aria-label="Tipo">
          <option value="">Todos os tipos</option>{TIPOS_COBRANCA.map(t => <option key={t} value={t}>{ROTULO_TIPO_COBRANCA[t]}</option>)}
        </select>
        <select className={campo} value={filtros.idade} onChange={e => setFiltros({ ...filtros, idade: e.target.value })} aria-label="Idade">
          <option value="">Qualquer idade</option>{(Object.keys(ROTULO_IDADE) as (keyof typeof ROTULO_IDADE)[]).map(k => <option key={k} value={k}>{ROTULO_IDADE[k]}</option>)}
        </select>
        <button className={botao} onClick={() => setFiltros(FILTROS_VAZIOS)}>Limpar</button>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={mostrarLancar} onChange={e => setMostrarLancar(e.target.checked)} data-mostrar-falta-lancar />Mostrar "Falta lançar" (saídas do extrato sem título no sistema)</label>
      </div>
    </section>

    <section className="space-y-2">
      <h3 className="text-sm font-semibold">Pendências ({filtradas.length})</h3>
      <div className="overflow-x-auto rounded-xl border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left text-xs">
            <tr><th className="p-2">Tipo</th><th className="p-2">Sistema</th><th className="p-2">Empresa / filial</th><th className="p-2">Título</th><th className="p-2">Fornecedor</th><th className="p-2 text-right">Valor</th><th className="p-2">Fato</th><th className="p-2 text-right">Dias</th><th className="p-2">Responsável</th><th className="p-2">O que corrigir</th><th className="p-2">Evidência</th></tr>
          </thead>
          <tbody>
            {filtradas.map(p => <tr key={p.chave} className="border-t">
              <td className="p-2">{ROTULO_TIPO_COBRANCA[p.tipo]}</td>
              <td className="p-2">{p.sistema}</td>
              <td className="p-2">{p.empresa}{p.filial ? ` / ${p.filial}` : ''}</td>
              <td className="p-2">{p.titulo}</td>
              <td className="p-2">{p.fornecedor}</td>
              <td className="p-2 text-right">{formatCurrency(p.valor)}</td>
              <td className="p-2">{dataBr(p.dataFato)}</td>
              <td className={`p-2 text-right font-medium ${COR_IDADE[p.diasAtraso > 7 ? 'mais7' : p.diasAtraso > 2 ? 'de3a7' : 'ate2']}`}>{p.diasAtraso}</td>
              <td className="p-2">
                {dados.podeAtribuir ? <select className={`${campo} h-8`} value={p.responsavel.usuario ?? ''} onChange={e => mudarResponsavel(p.chave, e.target.value)} aria-label={`Responsável de ${p.titulo}`}>
                  <option value="">Sem responsável</option>
                  {(dados.analistas ?? []).map(a => <option key={a.usuario} value={a.usuario}>{a.nome || a.usuario}</option>)}
                </select> : nomeDe(p.responsavel.usuario)}
              </td>
              <td className="p-2 text-xs" data-motivos={p.tipo === 'falta_corrigir' ? 'sim' : undefined}>
                {(p.motivos ?? []).map((m, i) => <div key={i} data-motivo={m.campo}>{m.texto}</div>)}
                {p.decisaoPlano && <div className="text-muted-foreground" data-decisao-plano>Decidido: o app está certo, por {nomeDe(p.decisaoPlano.usuario)} em {dataBr(p.decisaoPlano.em)}</div>}
                {dados.podeAtribuir && p.motivos?.some(m => m.campo === 'plano') && (
                  <div className="mt-1 flex flex-wrap gap-1">
                    <button className={botao} onClick={() => decidirAppCerto(p.chave)} data-decidir-app-certo>O app está certo — corrigir no sistema</button>
                    <button className={botao} onClick={() => corrigirNoApp(p.chave)} data-corrigir-no-app>O sistema está certo — corrigir no app</button>
                  </div>
                )}
              </td>
              <td className="p-2 text-xs text-muted-foreground" title="Id do lançamento no app">{p.evidenciaId}</td>
            </tr>)}
            {!filtradas.length && <tr><td colSpan={10} className="p-4 text-center text-muted-foreground">Nenhuma pendência com esses filtros.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>

    <section className="grid gap-4 md:grid-cols-2">
      <div className="rounded-xl border bg-card p-3 space-y-1 text-sm">
        <h3 className="font-semibold">Indicadores</h3>
        <p>Tempo médio de resolução (dias): {Object.entries(ind.tempoMedioPorAnalista).map(([u, d]) => `${nomeDe(u === 'sem' ? undefined : u)} ${d}`).join(' · ') || '—'}</p>
        <p>Resolvidas na semana: {ind.resolvidasNaSemana}</p>
        <p>Abertas por idade: até 2 dias {ind.abertasPorIdade.ate2} · 3 a 7 dias {ind.abertasPorIdade.de3a7} · mais de 7 dias {ind.abertasPorIdade.mais7}</p>
      </div>
      <div className="rounded-xl border bg-card p-3 text-sm">
        <h3 className="font-semibold mb-1">Mais antigas</h3>
        <ol className="list-decimal pl-5 space-y-0.5">
          {ind.ranking.map(r => <li key={r.chave}>{rotuloRanking(r.chave)} — {r.diasAtraso} dias</li>)}
          {!ind.ranking.length && <li className="list-none text-muted-foreground">Nada pendente.</li>}
        </ol>
      </div>
    </section>
  </div>;
}
