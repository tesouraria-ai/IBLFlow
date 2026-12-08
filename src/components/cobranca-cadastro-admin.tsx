// Cadastro da Cobrança de baixas (Configurações, só admin): um cartão por analista (usuário do app, nomes no SISGP/IXC e
// as empresas que ele cobra em chips, com o sistema aplicado a todas elas) e as exceções (filial ou sistema diferente).
// Feriados e a liberação para analistas ficam como estavam. O formato gravado não muda: os cartões são convertidos para as
// mesmas listas de antes (cobranca-cartoes.ts) e validados pela mesma regra do servidor.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useServerFn } from '@tanstack/react-start';
import { toast } from 'sonner';
import { listarUsuarios } from '@/lib/admin.functions';
import { definirLiberacaoCobranca, lerCadastroCobranca, salvarCadastroCobranca } from '@/lib/cobranca-baixas.functions';
import { normalizarCadastroCobranca, validarCadastroCobranca } from '@/lib/cobranca-cadastro';
import {
  alternarEmpresa, dosCartoes, empresasSemAnalista, paraCartoes, removerCartao,
  type CartaoAnalista, type Responsabilidade, type Sistema,
} from '@/lib/cobranca-cartoes';

const campo = 'h-9 rounded-md border bg-background px-2 text-sm';
const botao = 'h-9 px-3 rounded-md border text-sm hover:bg-muted';
const chip = 'rounded-full border px-3 py-1 text-xs hover:bg-muted aria-pressed:bg-emerald-600 aria-pressed:text-white aria-pressed:border-emerald-600';

const listaDeNomes = (texto: string) => texto.split(/[,\n;]/).map(s => s.trim()).filter(Boolean);
const OPCOES_SISTEMA: { valor: '' | Sistema; rotulo: string }[] = [
  { valor: '', rotulo: 'Todos' }, { valor: 'SISGP', rotulo: 'Só SISGP' }, { valor: 'IXC', rotulo: 'Só IXC' },
];

export function CobrancaCadastroAdmin() {
  const ler = useServerFn(lerCadastroCobranca);
  const lerUsuarios = useServerFn(listarUsuarios);
  const salvar = useServerFn(salvarCadastroCobranca);
  const definirLiberacao = useServerFn(definirLiberacaoCobranca);
  const [liberada, setLiberada] = useState(false);
  const [mudandoLiberacao, setMudandoLiberacao] = useState(false);
  const [carregando, setCarregando] = useState(true);
  const [salvando, setSalvando] = useState(false);
  const [cartoes, setCartoes] = useState<CartaoAnalista[]>([]);
  const [feriados, setFeriados] = useState<string[]>([]);
  const [usuarios, setUsuarios] = useState<{ id: string; nome: string; email: string }[]>([]);
  const [novoFeriado, setNovoFeriado] = useState('');
  const [erros, setErros] = useState<string[]>([]);
  const [empresasCadastradas, setEmpresasCadastradas] = useState<string[]>([]);
  // Identificadores só da tela (chaves do React e das linhas): nunca vão para o banco.
  const proximoId = useRef(1);

  const comIds = (lista: CartaoAnalista[]): CartaoAnalista[] => lista.map(c => ({
    ...c, id: proximoId.current++, excecoes: c.excecoes.map(e => ({ ...e, id: proximoId.current++ })),
  }));

  useEffect(() => {
    let ativo = true;
    Promise.all([ler(), lerUsuarios()]).then(([c, us]: any[]) => {
      if (!ativo) return;
      // Garante as listas em cada item: a tela lê nomes e empresas sem verificar (um item sem lista quebraria o desenho).
      const analistas = (c.analistas ?? []).map((a: any) => ({ ...a, nomes: Array.isArray(a?.nomes) ? a.nomes : [] }));
      const atribuicoes = (c.atribuicoes ?? []).map((a: any) => ({ ...a, empresas: Array.isArray(a?.empresas) ? a.empresas : [] }));
      setCartoes(comIds(paraCartoes({ analistas, atribuicoes })));
      setFeriados(Array.isArray(c.feriados) ? c.feriados : []);
      setEmpresasCadastradas(c.empresasCadastradas ?? []);
      setLiberada(c.liberadaParaAnalistas === true);
      setUsuarios((us ?? []).map((u: any) => ({ id: u.id, nome: u.nome, email: u.email })));
    }).catch(() => toast.error('Não foi possível carregar o cadastro da cobrança.'))
      .finally(() => { if (ativo) setCarregando(false); });
    return () => { ativo = false; };
  }, []);

  const alternarLiberacao = async (nova: boolean) => {
    setMudandoLiberacao(true);
    try {
      await definirLiberacao({ data: { liberada: nova } } as any);
      setLiberada(nova);
      toast.success(nova ? 'Cobrança liberada para os analistas.' : 'Cobrança visível só para o administrador.');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível mudar a liberação.');
    } finally {
      setMudandoLiberacao(false);
    }
  };

  const atualizarCartao = (id: number, parte: Partial<CartaoAnalista>) =>
    setCartoes(l => l.map(c => (c.id === id ? { ...c, ...parte } : c)));
  // Chip: liga/desliga a empresa no escopo principal do cartão (o sistema do cartão vale para todas as marcadas).
  const alternarEmpresaDoCartao = (id: number, nome: string) =>
    setCartoes(l => l.map(c => (c.id === id ? { ...c, empresas: alternarEmpresa(c.empresas, nome) } : c)));
  const atualizarExcecao = (cartaoId: number, excId: number, parte: Partial<Responsabilidade>) =>
    setCartoes(l => l.map(c => (c.id !== cartaoId ? c : { ...c, excecoes: c.excecoes.map(e => (e.id === excId ? { ...e, ...parte } : e)) })));
  const adicionarExcecao = (cartaoId: number) =>
    setCartoes(l => l.map(c => (c.id !== cartaoId ? c : { ...c, excecoes: [...c.excecoes, { id: proximoId.current++, empresas: [] }] })));
  const removerExcecao = (cartaoId: number, excId: number) =>
    setCartoes(l => l.map(c => (c.id !== cartaoId ? c : { ...c, excecoes: c.excecoes.filter(e => e.id !== excId) })));
  const adicionarAnalista = () =>
    setCartoes(l => [...l, { id: proximoId.current++, usuario: '', nomes: [], empresas: [], excecoes: [] }]);
  // Remover o analista tira o cartão inteiro, com as exceções dele.
  const removerAnalista = (indice: number) => setCartoes(l => removerCartao(l, indice));

  // Empresas do catálogo sem nenhum analista (aviso; não bloqueia o salvamento).
  const semAnalista = useMemo(() => empresasSemAnalista(cartoes, empresasCadastradas), [cartoes, empresasCadastradas]);

  const salvarTudo = async () => {
    const cadastro = { ...dosCartoes(cartoes), feriados };
    const erro = validarCadastroCobranca(cadastro);
    setErros(erro);
    if (erro.length) { toast.error('Corrija os pontos do cadastro antes de salvar.'); return; }
    setSalvando(true);
    try {
      // Só o cadastro: a liberação para analistas é gravada à parte (não sai desatualizada daqui).
      const { analistas, atribuicoes, feriados: fer } = normalizarCadastroCobranca(cadastro);
      await salvar({ data: { analistas, atribuicoes, feriados: fer } } as any);
      toast.success('Cadastro da cobrança salvo.');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível salvar o cadastro.');
    } finally {
      setSalvando(false);
    }
  };

  if (carregando) return <p className="text-sm text-muted-foreground">Carregando cadastro…</p>;

  return <div className="space-y-6">
    <section className="space-y-2 rounded-md border p-3">
      <label className="flex items-center gap-2 text-sm font-medium">
        <input type="checkbox" data-liberar-cobranca checked={liberada} disabled={mudandoLiberacao} onChange={e => alternarLiberacao(e.target.checked)} />
        Cobrança de baixas visível para analistas
      </label>
      <p className="text-xs text-muted-foreground">Desligada (padrão): só o administrador vê o item do menu e a tela, inclusive pela URL. Ligada: aprovadores veem todas as empresas; analistas veem só as pendências que são deles.</p>
    </section>

    <section className="space-y-3">
      <h4 className="font-medium text-sm">Analistas e atribuições</h4>
      <p className="text-xs text-muted-foreground">Um cartão por analista: o usuário do app, os nomes com que ele aparece no SISGP e no IXC (um nome só pode estar em um analista) e as empresas que ele cobra. A atribuição vale quando a pendência não tem analista pelo "conciliado por"; a mais específica vence.</p>
      {cartoes.map((c, i) => <article key={c.id} className="rounded-lg border p-3 space-y-3" data-cartao-analista={c.usuario} aria-label={`Analista ${c.nome || c.usuario || 'sem usuário'}`}>
        <div className="grid gap-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-start">
          <select className={campo} value={c.usuario} onChange={e => atualizarCartao(c.id!, { usuario: e.target.value })} aria-label="Usuário do app">
            <option value="">Escolha o usuário…</option>
            {usuarios.map(u => <option key={u.id} value={u.id}>{u.nome || u.email || u.id}</option>)}
          </select>
          <textarea key={`${c.id}-${c.nomes.length}`} className={`${campo} h-9 py-1`} placeholder="Nomes no SISGP/IXC, separados por vírgula" defaultValue={c.nomes.join(', ')} onBlur={e => atualizarCartao(c.id!, { nomes: listaDeNomes(e.target.value) })} aria-label="Aparece no SISGP/IXC como" />
          <button className={botao} onClick={() => removerAnalista(i)}>Remover analista</button>
        </div>

        <fieldset className="space-y-2 border-t pt-3">
          <legend className="text-xs font-medium">Empresas que cobra</legend>
          <div className="flex flex-wrap gap-2">
            {[...new Set([...empresasCadastradas, ...c.empresas])].sort((x, y) => x.localeCompare(y, 'pt-BR')).map(n => {
              const marcada = c.empresas.includes(n);
              return <button key={n} type="button" aria-pressed={marcada} className={chip} data-empresa-chip={n}
                onClick={() => alternarEmpresaDoCartao(c.id!, n)}>
                {empresasCadastradas.includes(n) ? n : `${n} (não cadastrada)`}
              </button>;
            })}
          </div>
          {!c.empresas.length && <p className="text-xs text-muted-foreground">Nenhuma empresa marcada: este analista só recebe pendências pelo "conciliado por".</p>}
        </fieldset>

        <fieldset className="space-y-1">
          <legend className="text-xs font-medium">Sistema das empresas marcadas</legend>
          <div className="flex flex-wrap gap-3">
            {OPCOES_SISTEMA.map(o => <label key={o.valor || 'todos'} className="flex items-center gap-1 text-sm">
              <input type="radio" name={`sistema-${c.id}`} value={o.valor} checked={(c.sistema ?? '') === o.valor}
                onChange={() => atualizarCartao(c.id!, { sistema: o.valor || undefined })} />
              {o.rotulo}
            </label>)}
          </div>
        </fieldset>

        <details className="rounded-md border p-2" data-excecoes>
          <summary className="cursor-pointer text-sm font-medium">Exceções (filial ou sistema diferente){c.excecoes.length ? ` · ${c.excecoes.length}` : ''}</summary>
          <div className="space-y-3 pt-3">
            <label className="grid gap-1 text-xs font-medium md:max-w-sm">
              Nome de exibição
              <input className={campo} placeholder="Nome de exibição" value={c.nome ?? ''} onChange={e => atualizarCartao(c.id!, { nome: e.target.value })} aria-label="Nome de exibição" />
            </label>
            {c.excecoes.map(e => <div key={e.id} className="grid gap-2 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,0.8fr)_auto] items-center">
              <select multiple size={3} className={`${campo} h-auto py-1`} value={e.empresas} onChange={ev => atualizarExcecao(c.id!, e.id!, { empresas: Array.from(ev.target.selectedOptions).map(o => o.value) })} aria-label="Empresas da exceção">
                {[...new Set([...empresasCadastradas, ...e.empresas])].sort((x, y) => x.localeCompare(y, 'pt-BR')).map(n => <option key={n} value={n}>{empresasCadastradas.includes(n) ? n : `${n} (não cadastrada)`}</option>)}
              </select>
              <input className={campo} placeholder="Filial (opcional)" value={e.filial ?? ''} onChange={ev => atualizarExcecao(c.id!, e.id!, { filial: ev.target.value || undefined })} aria-label="Filial da exceção" />
              <select className={campo} value={e.sistema ?? ''} onChange={ev => atualizarExcecao(c.id!, e.id!, { sistema: (ev.target.value || undefined) as Sistema | undefined })} aria-label="Sistema da exceção">
                <option value="">Todos</option><option value="SISGP">SISGP</option><option value="IXC">IXC</option>
              </select>
              <button className={botao} onClick={() => removerExcecao(c.id!, e.id!)} aria-label="Remover exceção">Remover</button>
            </div>)}
            <button className={botao} onClick={() => adicionarExcecao(c.id!)}>+ Exceção</button>
          </div>
        </details>
      </article>)}
      <button className={botao} onClick={adicionarAnalista}>+ Analista</button>
      {semAnalista.length > 0 && <div role="status" data-empresas-sem-analista className="text-sm rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
        <strong>Empresas sem analista ({semAnalista.length}):</strong> {semAnalista.join(', ')}. Não impede o salvamento; as pendências dessas empresas ficam sem responsável pela atribuição.
      </div>}
    </section>

    <section className="space-y-2">
      <h4 className="font-medium text-sm">Feriados</h4>
      <p className="text-xs text-muted-foreground">Feriados não contam como dia útil na tolerância de 1 dia útil. Domingo já não conta.</p>
      <div className="flex flex-wrap gap-2 items-center">
        {feriados.map(d => <span key={d} className="inline-flex items-center gap-1 rounded-full border px-2 py-1 text-xs">
          {d.split('-').reverse().join('/')}
          <button aria-label={`Remover feriado ${d}`} onClick={() => setFeriados(f => f.filter(x => x !== d))}>×</button>
        </span>)}
        {!feriados.length && <span className="text-xs text-muted-foreground">Nenhum feriado cadastrado.</span>}
      </div>
      <div className="flex gap-2">
        <input type="date" className={campo} value={novoFeriado} onChange={e => setNovoFeriado(e.target.value)} aria-label="Novo feriado" />
        <button className={botao} disabled={!novoFeriado} onClick={() => { setFeriados(f => [...f, novoFeriado]); setNovoFeriado(''); }}>+ Feriado</button>
      </div>
    </section>

    {erros.length > 0 && <ul role="alert" className="text-sm text-red-600 list-disc pl-5">{erros.map(e => <li key={e}>{e}</li>)}</ul>}
    <button className={`${botao} bg-primary text-primary-foreground`} disabled={salvando} onClick={salvarTudo}>{salvando ? 'Salvando…' : 'Salvar cadastro da cobrança'}</button>
  </div>;
}
