'use client';
// Revisão da programação SISGP antes de gravar (entre a prévia e o "Gravar"). Lista todos os títulos a criar ou atualizar,
// do menos para o mais confiável. Trocar plano, banco ou valor no analista; a linha mostra a prévia já ajustada pela
// revisão. Nada é gravado aqui: a tela só devolve a revisão ao pai.
import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { SelectBusca } from '@/components/select-busca';
import { alvosDaRevisao, aplicarRevisao, CONFIANCAS, descricaoParaRevisao, fornecedorParaRevisao, chaveNome, type Confianca, type PlanoProgramacao, type RevisaoSisgp } from '@/lib/sisgp';

const ROTULO: Record<Confianca, string> = { alta: 'Alta', media: 'Média', baixa: 'Baixa' };
const COR: Record<Confianca, string> = {
  alta: 'bg-emerald-50 text-emerald-700 border-emerald-200', media: 'bg-amber-50 text-amber-700 border-amber-200', baixa: 'bg-red-50 text-red-700 border-red-200',
};
const ORDEM: Record<Confianca, number> = { baixa: 0, media: 1, alta: 2 };

export function RevisaoSisgp({ plano, planos, bancos, gravando, onVoltar, onGravar }: {
  plano: PlanoProgramacao;
  planos: { nome: string; categoria?: string }[];
  bancos: string[];
  gravando: boolean;
  onVoltar: () => void;
  onGravar: (revisao: RevisaoSisgp, vincular: Set<string>) => void;
}) {
  const [revisao, setRevisao] = useState<RevisaoSisgp>({});
  const [filtroConfianca, setFiltroConfianca] = useState<'todas' | Confianca>('todas');
  const [filtroEmpresa, setFiltroEmpresa] = useState('todas');
  const [fornecedor, setFornecedor] = useState('');
  const [soDuvidas, setSoDuvidas] = useState(true);
  // Descrição: mostra 2 linhas; "ver mais" abre o texto inteiro (por título).
  const [expandidas, setExpandidas] = useState<Set<string>>(new Set());
  // Baixas pela LOJA que já existem no app: marcadas para vincular (gravam dados.sisgp no lançamento existente).
  const [vincular, setVincular] = useState<Set<string>>(new Set());
  // Lista paginada (50 por página): a tela não monta centenas de linhas de uma vez.
  const TAM = 50;
  const [pagina, setPagina] = useState(0);

  // A prévia já com a revisão aplicada: confiança, plano, banco e valor de cada linha são os que serão gravados.
  const ajustado = useMemo(() => aplicarRevisao(plano, revisao, planos), [plano, revisao, planos]);
  const todos = useMemo(() => [...ajustado.criar, ...ajustado.atualizar.map(a => a.item)], [ajustado]);
  const linhas = useMemo(() => [...todos].sort((a, b) => ORDEM[a.confianca] - ORDEM[b.confianca] || a.empresa.localeCompare(b.empresa) || a.vencimento.localeCompare(b.vencimento)), [todos]);
  const contagem = CONFIANCAS.reduce((o, c) => ({ ...o, [c]: linhas.filter(l => l.confianca === c).length }), {} as Record<Confianca, number>);
  const empresas = useMemo(() => [...new Set(todos.map(i => i.empresa))].sort(), [todos]);
  const visiveis = linhas.filter(l =>
    (filtroConfianca === 'todas' || l.confianca === filtroConfianca)
    && (filtroEmpresa === 'todas' || l.empresa === filtroEmpresa)
    && (!fornecedor.trim() || chaveNome(fornecedorParaRevisao(l.descricao)).includes(chaveNome(fornecedor)) || chaveNome(descricaoParaRevisao(l.descricao)).includes(chaveNome(fornecedor)))
    && (!soDuvidas || l.confianca !== 'alta'));

  const mudar = (id: string, campo: 'plano' | 'banco', valor: string) => setRevisao(r => ({ ...r, [id]: { ...r[id], [campo]: valor } }));
  const mudarValor = (id: string, texto: string) => {
    const n = Number(texto.replace(',', '.'));
    setRevisao(r => ({ ...r, [id]: { ...r[id], valor: Number.isFinite(n) && texto.trim() !== '' ? n : undefined } }));
  };
  // Confirmar o valor estimado: mantém o valor sugerido e tira o selo.
  const confirmarValor = (id: string) => {
    const item = todos.find(i => i.id === id);
    if (item) setRevisao(r => ({ ...r, [id]: { ...r[id], valor: item.valor } }));
  };
  const aplicarA = (id: string, escopo: 'titulo' | 'fornecedor') => {
    const r = revisao[id];
    if (!r || (!r.plano && !r.banco)) return;
    const alvos = alvosDaRevisao(plano, id, escopo);
    setRevisao(atual => {
      const n = { ...atual };
      for (const a of alvos) if (a !== id) n[a] = { ...n[a], ...(r.plano ? { plano: r.plano } : {}), ...(r.banco ? { banco: r.banco } : {}) };
      return n;
    });
  };
  const trocadas = Object.values(revisao).filter(r => r.plano || r.banco || r.valor !== undefined).length;
  useEffect(() => { setPagina(0); }, [filtroConfianca, filtroEmpresa, fornecedor, soDuvidas]);
  const totalPaginas = Math.max(1, Math.ceil(visiveis.length / TAM));
  const paginaAtual = Math.min(pagina, totalPaginas - 1);
  const daPagina = visiveis.slice(paginaAtual * TAM, paginaAtual * TAM + TAM);

  return (
    <div className="space-y-4" data-revisao-sisgp>
      <div className="bg-card rounded-xl border shadow-sm p-4 space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <h2 className="font-display font-semibold">Revisão antes de gravar ({todos.length} títulos)</h2>
          <div className="flex gap-2">
            <button type="button" onClick={onVoltar} disabled={gravando} className="px-3 py-2 rounded-lg border text-sm disabled:opacity-50">Voltar à prévia</button>
            <button type="button" onClick={() => onGravar(revisao, vincular)} disabled={gravando || (!todos.length && !vincular.size)} className="bg-primary text-primary-foreground px-4 py-2 rounded-lg text-sm font-medium disabled:opacity-50" data-gravar-revisao>
              Gravar tudo ({todos.length})
            </button>
          </div>
        </div>
        <div className="flex gap-2 flex-wrap text-xs" data-contadores-confianca>
          {(['baixa', 'media', 'alta'] as Confianca[]).map(c => <span key={c} className={`px-2 py-1 rounded-full border ${COR[c]}`}>{ROTULO[c]}: {contagem[c]}</span>)}
          <span className="px-2 py-1 text-muted-foreground">{trocadas} escolha(s) do analista nesta revisão</span>
        </div>
        <div className="flex gap-3 flex-wrap items-end text-sm">
          <label className="space-y-1"><span className="block text-xs">Confiança</span>
            <select aria-label="Filtrar por confiança" value={filtroConfianca} onChange={e => setFiltroConfianca(e.target.value as any)} className="field text-sm">
              <option value="todas">Todas</option><option value="baixa">Baixa</option><option value="media">Média</option><option value="alta">Alta</option>
            </select></label>
          <label className="space-y-1"><span className="block text-xs">Empresa</span>
            <SelectBusca aria-label="Filtrar por empresa" value={filtroEmpresa} onChange={e => setFiltroEmpresa(e.target.value)} className="field text-sm">
              <option value="todas">Todas</option>{empresas.map(e => <option key={e} value={e}>{e}</option>)}
            </SelectBusca></label>
          <label className="space-y-1"><span className="block text-xs">Fornecedor</span>
            <input aria-label="Filtrar por fornecedor" value={fornecedor} onChange={e => setFornecedor(e.target.value)} className="field text-sm" placeholder="nome" /></label>
          <label className="flex items-center gap-2 pb-2"><input type="checkbox" checked={soDuvidas} onChange={e => setSoDuvidas(e.target.checked)} data-so-duvidas /> Só dúvidas</label>
        </div>
      </div>

      {visiveis.length > TAM && (
        <div className="flex items-center gap-3 text-xs" data-paginacao-revisao>
          <button type="button" disabled={paginaAtual === 0} onClick={() => setPagina(paginaAtual - 1)} className="px-2 py-1 rounded border disabled:opacity-50">Anterior</button>
          <span>Página {paginaAtual + 1} de {totalPaginas} · {visiveis.length} títulos</span>
          <button type="button" disabled={paginaAtual >= totalPaginas - 1} onClick={() => setPagina(paginaAtual + 1)} className="px-2 py-1 rounded border disabled:opacity-50">Próxima</button>
        </div>
      )}
      {!visiveis.length ? <p className="text-sm text-muted-foreground">Nada para revisar com estes filtros.</p> : (
        <div className="overflow-x-auto bg-card rounded-xl border shadow-sm">
          <table className="w-full text-xs" aria-label="Revisão da programação SISGP">
            <thead className="bg-muted/50"><tr>
              <th className="p-2"></th><th className="text-left p-2">Confiança</th><th className="text-left p-2">Empresa</th><th className="text-left p-2">Filial</th>
              <th className="text-left p-2">Vencimento</th><th className="text-left p-2">Fornecedor</th><th className="text-right p-2">Valor</th>
              <th className="text-left p-2">Natureza SISGP</th><th className="text-left p-2">Plano</th><th className="text-left p-2">Banco</th><th className="p-2"></th>
            </tr></thead>
            <tbody>
              {daPagina.map(item => {
                const r = revisao[item.id] ?? {};
                const textoDesc = descricaoParaRevisao(item.descricao);
                const aberta = expandidas.has(item.id);
                const planoAtual = r.plano ?? item.plano;
                const bancoAtual = r.banco ?? item.banco;
                const estimado = item.sisgp.valorEstimado;
                const aDefinir = item.sisgp.valorAdefinir;
                return (
                  <tr key={item.id} className="border-t align-top" data-revisao-linha={item.id} data-confianca={item.confianca}>
                    <td className="p-2"></td>
                    <td className="p-2"><span className={`px-2 py-0.5 rounded-full border ${COR[item.confianca]}`}>{ROTULO[item.confianca]}</span>
                      <span className="block text-[10px] text-muted-foreground max-w-[220px]">{item.motivoConfianca}</span>
                      {item.historicoSugeria && !r.plano && <span className="block text-[10px] text-amber-700">histórico sugeria {item.historicoSugeria}</span>}
                      {item.pagoDinheiro && <span className="block text-[10px] text-emerald-700" data-pago-dinheiro>Pago em Dinheiro em {item.pagoDinheiro.dataPagamento}{item.pagoDinheiro.valorOriginal !== item.pagoDinheiro.valorBaixa ? ` · original ${item.pagoDinheiro.valorOriginal.toFixed(2)} · diferença ${(item.pagoDinheiro.valorBaixa - item.pagoDinheiro.valorOriginal).toFixed(2)}` : ''}</span>}
                    </td>
                    <td className="p-2">{item.empresa}</td>
                    <td className="p-2">{item.filial}{item.sisgp.filialConferir && <span className="block text-[10px] text-red-700">filial não cadastrada</span>}</td>
                    <td className="p-2">{item.vencimento}</td>
                    <td className="p-2 max-w-[280px]">
                      <div className="font-medium">{fornecedorParaRevisao(item.descricao)}</div>
                      <div className="text-[11px] text-muted-foreground">Título {item.numeroTitulo} · Centro de custo {item.sisgp.centroCusto || '—'}</div>
                      <p className="text-[11px] text-muted-foreground mt-1" style={aberta ? undefined : { display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }} data-descricao-revisao={item.id}>{textoDesc}</p>
                      {textoDesc.length > 110 && <button type="button" className="text-[11px] underline" onClick={() => setExpandidas(s => { const n = new Set(s); if (n.has(item.id)) n.delete(item.id); else n.add(item.id); return n; })}>{aberta ? 'ver menos' : 'ver mais'}</button>}
                    </td>
                    <td className="p-2 min-w-[150px] text-right">
                      <input aria-label={`Valor de ${item.id}`} inputMode="decimal" defaultValue={String(item.valor)} key={`${item.id}-${item.valor}`}
                        onBlur={e => { if (e.target.value !== String(item.valor)) mudarValor(item.id, e.target.value); }} className="field text-right font-mono text-xs w-28" />
                      {(estimado || aDefinir) && (
                        <span className={`block mt-1 px-1.5 py-0.5 rounded-full border text-[10px] ${aDefinir ? 'bg-red-50 text-red-700 border-red-200' : 'bg-amber-50 text-amber-700 border-amber-200'}`} data-selo-valor>
                          {aDefinir ? 'valor a definir' : 'Valor estimado'}
                        </span>
                      )}
                      {(estimado || aDefinir) && <span className="block text-[10px] text-muted-foreground max-w-[220px]">{item.sisgp.origemEstimativa}</span>}
                      {(estimado || aDefinir) && !aDefinir && <button type="button" className="text-[10px] underline" onClick={() => confirmarValor(item.id)}>confirmar valor</button>}
                    </td>
                    <td className="p-2">{item.sisgp.naturezaOriginal || '—'}</td>
                    <td className="p-2 min-w-[200px]">
                      <SelectBusca aria-label={`Plano de ${item.id}`} value={planoAtual} onChange={e => mudar(item.id, 'plano', e.target.value)} className="field text-xs">
                        {planoAtual && !planos.some(p => p.nome === planoAtual) && <option value={planoAtual}>{planoAtual}</option>}
                        {planos.map(p => <option key={p.nome} value={p.nome}>{p.nome}</option>)}
                      </SelectBusca>
                      <div className="flex gap-1 mt-1 flex-wrap">
                        <button type="button" className="text-[10px] underline" disabled={!r.plano} onClick={() => aplicarA(item.id, 'titulo')}>aplicar às parcelas da NF/título</button>
                        <button type="button" className="text-[10px] underline" disabled={!r.plano} onClick={() => aplicarA(item.id, 'fornecedor')}>a todos deste fornecedor</button>
                      </div>
                    </td>
                    <td className="p-2 min-w-[160px]">
                      <SelectBusca aria-label={`Banco de ${item.id}`} value={bancoAtual} onChange={e => mudar(item.id, 'banco', e.target.value)} className="field text-xs">
                        {bancoAtual && !bancos.includes(bancoAtual) && <option value={bancoAtual}>{bancoAtual}</option>}
                        {bancos.map(b => <option key={b} value={b}>{b}</option>)}
                      </SelectBusca>
                    </td>
                    <td className="p-2">{(r.plano || r.banco || r.valor !== undefined) && <button type="button" className="text-[10px] underline" onClick={() => setRevisao(s => { const n = { ...s }; delete n[item.id]; return n; })}>desfazer</button>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {plano.pagosJaExistentes.length > 0 && (
        <div className="bg-card rounded-xl border shadow-sm p-4 space-y-2 text-xs" data-ja-existentes>
          <strong>Baixas pela LOJA que já existem no app ({plano.pagosJaExistentes.length})</strong>
          <p>Estes não serão criados de novo. Vincular é opcional: grava o número do título SISGP no lançamento existente para as próximas importações reconhecerem direto.</p>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => setVincular(new Set(plano.pagosJaExistentes.map(x => x.id)))} className="px-3 py-1.5 rounded-lg border text-xs" data-vincular-todos>Vincular todos ({plano.pagosJaExistentes.length})</button>
            <button type="button" onClick={() => setVincular(new Set())} disabled={!vincular.size} className="px-3 py-1.5 rounded-lg border text-xs disabled:opacity-50">Desmarcar todos</button>
            <span className="text-muted-foreground">{vincular.size} marcado(s)</span>
          </div>
          <ul className="space-y-1">
            {plano.pagosJaExistentes.slice(0, 50).map(x => (
              <li key={x.id} className="flex items-center gap-2" data-ja-existente={x.id}>
                <input type="checkbox" aria-label={`Vincular ${x.id}`} checked={vincular.has(x.id)} onChange={e => setVincular(v => { const n = new Set(v); if (e.target.checked) n.add(x.id); else n.delete(x.id); return n; })} />
                <span>já existe no app (lançamento {x.existenteId}) · título {x.numeroTitulo} · {x.empresa} · {x.descricao} · {x.dataPagamento} · R$ {x.valor.toFixed(2)}</span>
              </li>
            ))}
          </ul>
          <span className="text-muted-foreground">Mostrando {Math.min(50, plano.pagosJaExistentes.length)} de {plano.pagosJaExistentes.length}.</span>
        </div>
      )}
    </div>
  );
}
