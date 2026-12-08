'use client';
// Campo único "Classificação · Plano" das telas de cadastro e edição (o mesmo formato do "Criar lançamento e conciliar").
//  - opções "CLASSIFICAÇÃO · Plano" do catálogo (planosDoSentido), com busca em qualquer parte do texto, sem acento nem
//    maiúsculas (SelectBusca; o código do plano também é buscado);
//  - sentido 'entrada' → RECEITAS e REPASSES ( C ); 'saida' → as demais (inclusive REPASSES ( D )); sem sentido → tudo,
//    agrupado em "Receitas" e "Despesas";
//  - escolher devolve { classificacao, planoContas }: os dois continuam gravados separados (nada muda no banco);
//  - valor atual fora do catálogo (ou do sentido) continua visível, com aviso; só precisa de uma escolha válida se o
//    usuário alterar (a validação da gravação é a de cada tela).
import { useMemo } from 'react';
import { SelectBusca } from '@/components/select-busca';
import { foraDoSentido, planosDoSentido } from '@/lib/conciliacao-regras';
import type { PlanoContas } from '@/lib/types';

export type SentidoCampo = 'entrada' | 'saida' | undefined;
export type ClassificacaoPlano = { classificacao: string; planoContas: string };

const SEP = '\u0001';
const chave = (classificacao: string, plano: string) => `${classificacao}${SEP}${plano}`;
const norm = (s?: string | null) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();

export function CampoClassificacaoPlano({ classificacao, planoContas, sentido, planoReceitas, planoDespesas, onChange, disabled, required, rotulo = 'Classificação · Plano', className = 'field w-full', recentes }: {
  classificacao?: string | null; planoContas?: string | null; sentido: SentidoCampo;
  planoReceitas: PlanoContas[] | null | undefined; planoDespesas: PlanoContas[] | null | undefined;
  onChange: (v: ClassificacaoPlano) => void;
  disabled?: boolean; required?: boolean; rotulo?: string; className?: string; recentes?: string;
}) {
  const receitas = useMemo(() => planosDoSentido(true, planoReceitas ?? [], planoDespesas ?? []), [planoReceitas, planoDespesas]);
  const despesas = useMemo(() => planosDoSentido(false, planoReceitas ?? [], planoDespesas ?? []), [planoReceitas, planoDespesas]);
  const lista = sentido === 'entrada' ? receitas : sentido === 'saida' ? despesas : [...receitas, ...despesas];
  const cl = String(classificacao ?? '').trim();
  const pl = String(planoContas ?? '').trim();
  // Valor atual: a opção do catálogo com a mesma classificação e plano (sem diferença de acento/maiúsculas).
  const doCatalogo = cl && pl ? lista.find(p => norm(p.categoria) === norm(cl) && norm(p.nome) === norm(pl)) : undefined;
  const atual = doCatalogo ? chave(doCatalogo.categoria, doCatalogo.nome) : cl || pl ? chave(cl, pl) : '';
  const fora = !!atual && !doCatalogo;
  const contrario = fora && !!cl && !!sentido && foraDoSentido({ classificacao: cl, entrada: sentido === 'entrada' });
  const opcao = (p: PlanoContas) => <option key={chave(p.categoria, p.nome)} value={chave(p.categoria, p.nome)} data-busca={p.codigo}>{p.categoria} · {p.nome}</option>;
  return (
    <>
      <SelectBusca value={atual} disabled={disabled} required={required} recentes={recentes} aria-label={rotulo} className={`${className} ${fora ? 'border-amber-500' : ''}`}
        onChange={e => { const [c = '', p = ''] = e.target.value ? e.target.value.split(SEP) : []; onChange({ classificacao: c, planoContas: p }); }}>
        <option value="">Escolha a classificação e o plano</option>
        {fora && <option value={atual}>{cl || '—'} · {pl || '(sem plano)'} ({contrario ? 'fora do sentido' : 'fora da lista'})</option>}
        {sentido ? lista.map(opcao) : <>
          <optgroup label="Receitas">{receitas.map(opcao)}</optgroup>
          <optgroup label="Despesas">{despesas.map(opcao)}</optgroup>
        </>}
      </SelectBusca>
      {fora && <span className="block text-[10px] leading-tight text-amber-800 dark:text-amber-300" role="note" data-classificacao-plano-fora>
        {contrario ? `${cl} é do sentido contrário: ao alterar, escolha uma opção da lista.` : pl ? 'Classificação e plano fora do catálogo: ao alterar, escolha uma opção da lista.' : 'Sem plano: escolha uma opção da lista para completar.'}
      </span>}
    </>
  );
}
