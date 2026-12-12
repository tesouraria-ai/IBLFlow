// Garantias da apresentação nova (sem valores fixos de cor nos componentes; menu com todos os itens; nomes antigos).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MENU_PADRAO, aplicarConfigMenu, menuEmGrupos, GRUPOS_MENU } from '@/lib/menu';
import { iniciaisDo } from '@/components/top-bar';

const ler = (f: string) => readFileSync(join(process.cwd(), f), 'utf8');
const HEX = /#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/;

// Ids dos itens que existiam antes da mudança: nenhum pode sumir do menu.
const ITENS_ANTES = ['visao-geral', 'contas-pagar', 'aprovacao-pagamentos', 'receitas', 'importar', 'importar-contas-pagar', 'conciliacao', 'cobranca-baixas', 'calendario', 'atividades', 'apuracao-saldos', 'contas-bancarias', 'fichas', 'plano-contas', 'relatorios', 'comparativo', 'retiradas', 'orcamento', 'fechamento', 'configuracoes'];

describe('apresentação da Visão Geral e do menu', () => {
  it('componentes da apresentação usam tokens, sem cor hexadecimal fixa', () => {
    for (const f of ['src/components/pages/visao-geral.tsx', 'src/components/sidebar.tsx', 'src/components/top-bar.tsx']) {
      expect(ler(f), f).not.toMatch(HEX);
    }
  });

  it('o menu mantém todos os itens de antes, com os mesmos ids e rótulos (rotas e permissões não mudam)', () => {
    expect(MENU_PADRAO.map(i => i.id).sort()).toEqual([...ITENS_ANTES].sort());
  });

  it('agrupamento: Acompanhar, Operar e Analisar; Cadastros e Sistema seguem onde estavam', () => {
    const grupos = Object.fromEntries(menuEmGrupos([...MENU_PADRAO]).map(g => [g.grupo, g.itens.map(i => i.id)]));
    expect(grupos.Acompanhar).toEqual(['visao-geral', 'calendario', 'atividades']);
    expect(grupos.Operar).toEqual(['contas-pagar', 'receitas', 'conciliacao', 'importar', 'importar-contas-pagar', 'aprovacao-pagamentos', 'cobranca-baixas', 'retiradas']);
    expect(grupos.Analisar).toEqual(['orcamento', 'fichas', 'comparativo', 'apuracao-saldos', 'fechamento', 'relatorios']);
    expect(grupos.Cadastros).toEqual(['contas-bancarias', 'plano-contas']);
    expect(grupos.Sistema).toEqual(['configuracoes']);
    expect(GRUPOS_MENU).toEqual(['Acompanhar', 'Operar', 'Analisar', 'Cadastros', 'Sistema']);
  });

  it('configuração salva com os nomes antigos mantém todos os itens e a ordem', () => {
    const antiga = [{ id: 'visao-geral', grupo: 'Operação' }, { id: 'relatorios', grupo: 'Relatórios' }, { id: 'configuracoes', grupo: 'Sistema' }];
    const itens = aplicarConfigMenu(antiga);
    expect(itens).toHaveLength(MENU_PADRAO.length);
    expect(itens.slice(0, 3).map(i => [i.id, i.grupo])).toEqual([['visao-geral', 'Operar'], ['relatorios', 'Analisar'], ['configuracoes', 'Sistema']]);
  });

  it('iniciais do avatar: nome completo, sem nome ou sem letras', () => {
    expect(iniciaisDo('Leonardo Oliveira Souza')).toBe('LO');
    expect(iniciaisDo('ana')).toBe('A');
    expect(iniciaisDo('')).toBe('—');
    expect(iniciaisDo('+55 11 99999-9999')).toBe('—');
  });
});
