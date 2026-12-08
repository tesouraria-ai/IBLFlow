import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Trash2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { AVISOS, PRIORIDADES, RECORRENCIAS, type AvisarDiasAntes, type Demanda, type Prioridade, type Recorrencia } from '@/lib/atividades';
import { criarDemanda, atualizarDemanda, excluirDemanda, type Destino, type DadosDemanda, type Pessoa } from '@/lib/atividades-banco';
import { useAtividades } from '@/lib/atividades-store';
import { cn } from '@/lib/utils';

const CAMPO = 'h-11 w-full rounded-xl border border-input bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary';
const ROTULO = 'flex flex-col gap-1.5 text-sm font-medium';

type Props = {
  aberto: boolean;
  aoFechar: () => void;
  /** null = nova atividade. */
  demanda: Demanda | null;
  pessoas: Pessoa[];
  analistas: string[];
  empresas: string[];
  aoSalvar: () => void;
};

/** Nova atividade ou edição/exclusão. Mesmo formulário do protótipo: título, descrição, empresa, atribuição, prazo,
 *  prioridade, aviso e repetição. Na edição, "todos os analistas" mantém a conclusão de quem já concluiu. */
export function AtividadeDialog({ aberto, aoFechar, demanda, pessoas, analistas, empresas, aoSalvar }: Props) {
  const [titulo, setTitulo] = useState('');
  const [descricao, setDescricao] = useState('');
  const [empresa, setEmpresa] = useState('');
  const [destino, setDestino] = useState<string>('todos');
  const [prazo, setPrazo] = useState('');
  const [prioridade, setPrioridade] = useState<Prioridade>('media');
  const [avisar, setAvisar] = useState<AvisarDiasAntes>(2);
  const [recorrencia, setRecorrencia] = useState<Recorrencia>('nenhuma');
  const [gravando, setGravando] = useState(false);
  const [confirmarExclusao, setConfirmarExclusao] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    if (!aberto) return;
    setErro(null);
    setConfirmarExclusao(false);
    if (demanda) {
      setTitulo(demanda.titulo);
      setDescricao(demanda.descricao ?? '');
      setEmpresa(demanda.empresa ?? '');
      const pessoasDaDemanda = demanda.atribuicoes.filter(a => a.usuarioId !== null).map(a => a.usuarioId as string);
      setDestino(demanda.atribuicoes.some(a => a.usuarioId === null) || !pessoasDaDemanda.length ? 'todos' : pessoasDaDemanda[0]);
      setPrazo(demanda.prazo);
      setPrioridade(demanda.prioridade);
      setAvisar(demanda.avisarDiasAntes);
      setRecorrencia(demanda.recorrencia);
    } else {
      setTitulo('');
      setDescricao('');
      setEmpresa('');
      setDestino('todos');
      setPrazo('');
      setPrioridade('media');
      setAvisar(2);
      setRecorrencia('nenhuma');
    }
  }, [aberto, demanda]);

  const analistasPorNome = [...pessoas.filter(p => analistas.includes(p.id))].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));

  const montar = (): { dados: DadosDemanda; destino: Destino } | string => {
    if (!titulo.trim()) return 'Informe o título.';
    if (!prazo) return 'Informe o prazo.';
    const dados: DadosDemanda = {
      titulo, descricao, empresa: empresa || null, prazo, prioridade, tipo: 'atividade', recorrencia, avisarDiasAntes: avisar,
    };
    const alvo: Destino = destino === 'todos' ? { todos: true } : { todos: false, usuarios: [destino] };
    return { dados, destino: alvo };
  };

  const salvar = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = montar();
    if (typeof r === 'string') { setErro(r); return; }
    setGravando(true);
    setErro(null);
    try {
      if (demanda) await atualizarDemanda(demanda.id, r.dados, r.destino);
      else await criarDemanda(r.dados, r.destino);
      toast.success(demanda ? 'Atividade atualizada.' : 'Atividade criada.');
      await useAtividades.getState().carregar();
      aoSalvar();
      aoFechar();
    } catch (err: any) {
      setErro(err?.message ?? 'Não foi possível salvar.');
    } finally {
      setGravando(false);
    }
  };

  const excluir = async () => {
    if (!demanda) return;
    setGravando(true);
    try {
      await excluirDemanda(demanda.id);
      toast.success('Atividade excluída.');
      await useAtividades.getState().carregar();
      aoSalvar();
      aoFechar();
    } catch (err: any) {
      setErro(err?.message ?? 'Não foi possível excluir.');
    } finally {
      setGravando(false);
    }
  };

  return (
    <Dialog open={aberto} onOpenChange={(v) => { if (!v && !gravando) aoFechar(); }}>
      <DialogContent className="max-w-lg max-h-[92vh] overflow-y-auto">
        <form onSubmit={salvar} className="flex flex-col gap-4" aria-label={demanda ? 'Editar atividade' : 'Nova atividade'}>
          <DialogHeader>
            <DialogTitle>{demanda ? 'Editar atividade' : 'Nova atividade'}</DialogTitle>
            <DialogDescription>Atribua a um analista específico ou a todos. Cada analista marca a própria conclusão.</DialogDescription>
          </DialogHeader>

          <label className={ROTULO}>Título
            <Input value={titulo} onChange={e => setTitulo(e.target.value)} placeholder="Ex.: Conciliar extrato Itaú – LA" maxLength={200} required />
          </label>

          <label className={ROTULO}>Descrição (opcional)
            <Textarea value={descricao} onChange={e => setDescricao(e.target.value)} rows={3} className="text-sm" placeholder="Detalhes, passos, referências" />
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className={ROTULO}>Empresa
              <select className={CAMPO} value={empresa} onChange={e => setEmpresa(e.target.value)}>
                <option value="">Geral (sem empresa)</option>
                {empresas.map(n => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
            <label className={ROTULO}>Atribuir para
              <select className={CAMPO} value={destino} onChange={e => setDestino(e.target.value)}>
                <option value="todos">Todos os analistas</option>
                {analistasPorNome.map(p => <option key={p.id} value={p.id}>{p.nome}</option>)}
              </select>
            </label>
            <label className={ROTULO}>Prazo
              <input type="date" className={CAMPO} value={prazo} onChange={e => setPrazo(e.target.value)} required />
            </label>
            <label className={ROTULO}>Avisar
              <select className={CAMPO} value={avisar} onChange={e => setAvisar(Number(e.target.value) as AvisarDiasAntes)}>
                {AVISOS.map(a => <option key={a.valor} value={a.valor}>{a.rotulo}</option>)}
              </select>
            </label>
            <label className={ROTULO}>Repetir
              <select className={CAMPO} value={recorrencia} onChange={e => setRecorrencia(e.target.value as Recorrencia)}>
                {RECORRENCIAS.map(r => <option key={r.valor} value={r.valor}>{r.rotulo}</option>)}
              </select>
            </label>
          </div>

          <fieldset className="flex flex-col gap-1.5">
            <legend className="text-sm font-medium mb-1.5">Prioridade</legend>
            <div className="flex gap-2">
              {PRIORIDADES.map(p => (
                <button
                  key={p.valor}
                  type="button"
                  aria-pressed={prioridade === p.valor}
                  onClick={() => setPrioridade(p.valor)}
                  className={cn(
                    'flex-1 h-10 rounded-xl border-[1.5px] text-sm font-semibold transition-colors',
                    prioridade === p.valor
                      ? (p.valor === 'alta' ? 'border-red-600 bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-300'
                        : p.valor === 'media' ? 'border-amber-600 bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300'
                        : 'border-slate-500 bg-slate-100 text-slate-700 dark:bg-slate-500/15 dark:text-slate-300')
                      : 'border-border bg-card text-muted-foreground hover:bg-muted',
                  )}
                >
                  {p.rotulo}
                </button>
              ))}
            </div>
          </fieldset>

          {erro && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{erro}</p>}

          <DialogFooter className="flex-col-reverse sm:flex-row sm:justify-between gap-2">
            {demanda ? (
              confirmarExclusao ? (
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm text-red-700 dark:text-red-300">Excluir esta atividade?</span>
                  <Button type="button" variant="destructive" size="sm" onClick={excluir} disabled={gravando}>Sim, excluir</Button>
                  <Button type="button" variant="ghost" size="sm" onClick={() => setConfirmarExclusao(false)}>Não</Button>
                </div>
              ) : (
                <Button type="button" variant="ghost" className="text-red-700 dark:text-red-300" onClick={() => setConfirmarExclusao(true)}>
                  <Trash2 className="w-4 h-4 mr-2" />Excluir
                </Button>
              )
            ) : <span />}
            <div className="flex gap-2 justify-end">
              <Button type="button" variant="outline" onClick={aoFechar} disabled={gravando}>Cancelar</Button>
              <Button type="submit" loading={gravando} disabled={gravando}>Salvar</Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
