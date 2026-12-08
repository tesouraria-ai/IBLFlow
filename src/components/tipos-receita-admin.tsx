'use client';
import { SelectBusca } from '@/components/select-busca';
import { useState } from 'react';
import { ArrowDown, ArrowUp, Loader2, Plus, Save, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useTiposReceita } from '@/components/resumo-por-tipo';
import { contarUsoNoBanco, excluirTipoReceita, reordenarTiposReceita, ROTULOS_REGRA, salvarTipoReceita, type RegraTipo, type TipoReceita } from '@/lib/tipos-receita';

type Rascunho = TipoReceita & { valoresTexto: string };
const paraRascunho = (t: TipoReceita): Rascunho => ({ ...t, valoresTexto: t.regra_valores.join('; ') });
const valoresDe = (texto: string) => texto.split(/[;\n]/).map(v => v.trim()).filter(Boolean);

/** Configurações > Tipos de receita (admin): renomear, reordenar, criar e excluir (tipo em uso não sai). */
export function TiposReceitaAdmin({ isAdmin }: { isAdmin: boolean }) {
  const [versao, setVersao] = useState(0);
  const { tipos, padrao, carregando } = useTiposReceita(versao);
  const [edicao, setEdicao] = useState<Record<string, Rascunho>>({});
  const [novo, setNovo] = useState<Rascunho>({ nome: '', ordem: 0, regra_tipo: 'descricao_comeca', regra_valores: [], valoresTexto: '' });
  const [ocupado, setOcupado] = useState<string | null>(null);
  const podeEditar = isAdmin && !padrao;
  const chave = (t: TipoReceita) => String(t.id ?? t.nome);
  const atual = (t: TipoReceita) => edicao[chave(t)] ?? paraRascunho(t);
  const alterar = (t: TipoReceita, mud: Partial<Rascunho>) => setEdicao(e => ({ ...e, [chave(t)]: { ...atual(t), ...mud } }));

  const executar = async (id: string, fn: () => Promise<void | false>, ok: string) => {
    setOcupado(id);
    try { if ((await fn()) === false) return; toast.success(ok); setEdicao({}); setVersao(v => v + 1); }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível salvar.'); }
    finally { setOcupado(null); }
  };
  const salvar = (t: TipoReceita) => { const r = atual(t); return executar(chave(t), () => salvarTipoReceita({ ...r, regra_valores: valoresDe(r.valoresTexto) }), 'Tipo de receita salvo.'); };
  const criar = () => executar('novo', async () => {
    await salvarTipoReceita({ ...novo, ordem: (tipos.at(-1)?.ordem ?? 0) + 1, regra_valores: valoresDe(novo.valoresTexto) });
    setNovo({ nome: '', ordem: 0, regra_tipo: 'descricao_comeca', regra_valores: [], valoresTexto: '' });
  }, 'Tipo de receita criado.');
  const mover = (i: number, delta: -1 | 1) => {
    const lista = [...tipos]; const j = i + delta;
    if (j < 0 || j >= lista.length) return;
    [lista[i], lista[j]] = [lista[j], lista[i]];
    return executar(chave(lista[j]), () => reordenarTiposReceita(lista), 'Ordem salva.');
  };
  const excluir = (t: TipoReceita) => executar(chave(t), async () => {
    const uso = await contarUsoNoBanco(t);
    if (uso === null) throw new Error('Não foi possível verificar se o tipo está em uso; nada foi excluído.');
    if (uso > 0) throw new Error(`O tipo "${t.nome}" está em uso em ${uso} receita(s) e não pode ser excluído. Altere a regra ou renomeie.`);
    if (!window.confirm(`Excluir o tipo "${t.nome}"?`)) return false;
    await excluirTipoReceita(t, 0);
  }, 'Tipo de receita excluído.');

  const seletorRegra = (valor: RegraTipo, onChange: (r: RegraTipo) => void, rotulo: string) => (
    <SelectBusca value={valor} onChange={e => onChange(e.target.value as RegraTipo)} disabled={!podeEditar} className="field" aria-label={rotulo}>
      {(Object.keys(ROTULOS_REGRA) as RegraTipo[]).map(r => <option key={r} value={r}>{ROTULOS_REGRA[r]}</option>)}
    </SelectBusca>
  );

  return (
    <div className="bg-card rounded-xl border shadow-sm p-5 space-y-3">
      <p className="text-xs text-muted-foreground">
        Usados na aba Receitas › Resumo por tipo. A regra é avaliada na ordem da lista: vale a primeira que casar; sem nenhuma, a receita fica em "Sem tipo".
        Vários valores: separe com ponto e vírgula. Comparação sem acento e sem diferença de maiúsculas.
        {padrao && ' A tabela de configuração ainda não existe no banco: valem os tipos padrão e a edição fica desativada.'}
        {!isAdmin && ' Somente o administrador pode alterar.'}
      </p>
      {carregando ? <Loader2 className="w-4 h-4 animate-spin" /> : (
        <div className="space-y-2">
          {tipos.map((t, i) => {
            const r = atual(t); const id = chave(t);
            return (
              <div key={id} className="flex flex-wrap items-center gap-2 border rounded-lg p-2">
                <span className="text-xs text-muted-foreground w-5 text-right">{i + 1}</span>
                <input value={r.nome} onChange={e => alterar(t, { nome: e.target.value })} readOnly={!podeEditar} className="field w-40" aria-label={`Nome do tipo ${t.nome}`} />
                {seletorRegra(r.regra_tipo, v => alterar(t, { regra_tipo: v }), `Regra do tipo ${t.nome}`)}
                <input value={r.valoresTexto} onChange={e => alterar(t, { valoresTexto: e.target.value })} readOnly={!podeEditar} className="field flex-1 min-w-[180px]" aria-label={`Valores da regra ${t.nome}`} />
                {podeEditar && <>
                  <button type="button" onClick={() => salvar(t)} disabled={!!ocupado || !edicao[id]} className="p-1.5 rounded hover:bg-muted disabled:opacity-30" aria-label={`Salvar ${t.nome}`} title="Salvar">{ocupado === id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}</button>
                  <button type="button" onClick={() => mover(i, -1)} disabled={!!ocupado || i === 0} className="p-1.5 rounded hover:bg-muted disabled:opacity-30" aria-label={`Subir ${t.nome}`}><ArrowUp className="w-4 h-4" /></button>
                  <button type="button" onClick={() => mover(i, 1)} disabled={!!ocupado || i === tipos.length - 1} className="p-1.5 rounded hover:bg-muted disabled:opacity-30" aria-label={`Descer ${t.nome}`}><ArrowDown className="w-4 h-4" /></button>
                  <button type="button" onClick={() => excluir(t)} disabled={!!ocupado} className="p-1.5 rounded hover:bg-red-100 hover:text-red-700 disabled:opacity-30" aria-label={`Excluir ${t.nome}`} title="Excluir (bloqueado se estiver em uso)"><Trash2 className="w-4 h-4" /></button>
                </>}
              </div>
            );
          })}
          {podeEditar && (
            <div className="flex flex-wrap items-center gap-2 border border-dashed rounded-lg p-2">
              <input value={novo.nome} onChange={e => setNovo({ ...novo, nome: e.target.value })} placeholder="Novo tipo" className="field w-40" aria-label="Nome do novo tipo" />
              {seletorRegra(novo.regra_tipo, v => setNovo({ ...novo, regra_tipo: v }), 'Regra do novo tipo')}
              <input value={novo.valoresTexto} onChange={e => setNovo({ ...novo, valoresTexto: e.target.value })} placeholder="Valores (separe com ;)" className="field flex-1 min-w-[180px]" aria-label="Valores da regra do novo tipo" />
              <button type="button" onClick={criar} disabled={!!ocupado || !novo.nome.trim() || !valoresDe(novo.valoresTexto).length} className="px-3 py-2 rounded-lg bg-primary text-primary-foreground text-sm disabled:opacity-50"><Plus className="w-4 h-4 inline mr-1" />Criar tipo</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
