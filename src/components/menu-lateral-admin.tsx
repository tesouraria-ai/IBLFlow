'use client';
import { SelectBusca } from '@/components/select-busca';
import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { carregarMenu, GRUPOS_MENU, MENU_PADRAO, menuEmGrupos, moverItem, mudarGrupo, salvarMenu, type ItemMenu } from '@/lib/menu';

/** Configurações > Menu lateral (somente administrador): ordem dos itens e grupo de cada um. Vale para todos. */
export function MenuLateralAdmin({ isAdmin }: { isAdmin: boolean }) {
  const [itens, setItens] = useState<ItemMenu[] | null>(null);
  const [origem, setOrigem] = useState<{ origem: string; erro?: string } | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [alterado, setAlterado] = useState(false);
  useEffect(() => { if (isAdmin) carregarMenu().then(r => { setItens(r.itens); setOrigem({ origem: r.origem, erro: r.erro }); }); }, [isAdmin]);
  if (!isAdmin) return null;
  if (!itens) return <p className="text-sm flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Carregando o menu…</p>;
  const mudar = (novo: ItemMenu[]) => { setItens(novo); setAlterado(true); };
  const salvar = async () => {
    setSalvando(true);
    try { await salvarMenu(itens, isAdmin); setAlterado(false); setOrigem({ origem: 'banco' }); toast.success('Menu salvo para todos os usuários.'); }
    catch (e: any) { console.error('[menu]', e); toast.error(e?.message ?? String(e)); }
    finally { setSalvando(false); }
  };
  return (
    <section className="space-y-3" aria-label="Menu lateral">
      <p className="text-xs text-muted-foreground">Ordem e grupo de cada item do menu. A configuração vale para todos os usuários; só o administrador altera.
        {origem?.origem === 'padrao' && ' Usando a ordem padrão'}{origem?.erro ? ` (não foi possível ler a configuração: ${origem.erro})` : origem?.origem === 'padrao' ? '.' : ''}</p>
      <div className="grid gap-3 md:grid-cols-2">
        {menuEmGrupos(itens).map(({ grupo, itens: doGrupo }) => (
          <div key={grupo} className="border rounded-lg p-3 space-y-1" data-grupo-menu={grupo}>
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{grupo}</p>
            {doGrupo.map((i, k) => (
              <div key={i.id} className="flex items-center gap-2 text-sm" data-item-menu={i.id}>
                <span className="flex-1">{i.rotulo}</span>
                <button type="button" disabled={k === 0} onClick={() => mudar(moverItem(itens, i.id, -1))} className="p-1 rounded hover:bg-muted disabled:opacity-30" aria-label={`Subir ${i.rotulo}`}><ArrowUp className="w-3.5 h-3.5" /></button>
                <button type="button" disabled={k === doGrupo.length - 1} onClick={() => mudar(moverItem(itens, i.id, 1))} className="p-1 rounded hover:bg-muted disabled:opacity-30" aria-label={`Descer ${i.rotulo}`}><ArrowDown className="w-3.5 h-3.5" /></button>
                <SelectBusca value={i.grupo} onChange={e => mudar(mudarGrupo(itens, i.id, e.target.value))} className="field py-0.5 text-xs w-32" aria-label={`Grupo de ${i.rotulo}`}>
                  {GRUPOS_MENU.map(g => <option key={g} value={g}>{g}</option>)}
                </SelectBusca>
              </div>
            ))}
          </div>
        ))}
      </div>
      <div className="flex gap-2">
        <button type="button" onClick={salvar} disabled={!alterado || salvando} className="px-4 py-2 rounded-lg bg-primary text-primary-foreground text-sm disabled:opacity-50 flex items-center gap-2">{salvando && <Loader2 className="w-4 h-4 animate-spin" />}Salvar menu</button>
        <button type="button" onClick={() => mudar([...MENU_PADRAO])} className="px-4 py-2 rounded-lg border text-sm">Voltar à ordem padrão</button>
      </div>
    </section>
  );
}
