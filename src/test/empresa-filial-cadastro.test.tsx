import { afterEach, describe, expect, it } from 'vitest';
import {
  conferirEmpresaFilial, conferirFilialDaEdicao, empresaDoCadastroApp, empresasDoCadastro, filialDoCadastroApp, MOTIVO_NAO_CADASTRADA,
} from '@/lib/cadastro-empresa-filial';
import { aplicarEscolhas, CAMPOS, converterPlanilha, criarCasadorDeBancos, empresaDoCadastro } from '@/lib/importacao-planilha';
import { movimentosDoExtrato } from '@/lib/extrato-importacao';
import { planejarSincronizacao, type EntradaPlano } from '@/lib/ixc-sincronizacao';
import { definirFiliaisExtras, definirFiliaisRemovidas, mesmaEmpresa } from '@/lib/utils';
import type { ContaBancaria } from '@/lib/types';

// Cadastro: nomes do catálogo de empresas (como no banco) e contas com a filial exata.
const EMPRESAS = ['RA TELECOM', 'IBL', 'LA TELECOM', 'OLIVEIRA ABREU', 'ML NET', 'NET PARA', 'VE', 'H3', 'M2', 'ATALAIA'];
const BANCOS: ContaBancaria[] = [
  { id: 1, nome: 'AÇAILÂNDIA / 21754-9', empresaNome: 'RA', filial: 'Filial - Açailândia', saldoInicial: 0 },
  { id: 2, nome: 'IGARAPÉ-AÇU / 25660-9', empresaNome: 'RA', filial: 'Filial - Igarapé-Açu', saldoInicial: 0 },
  { id: 3, nome: 'TAILÂNDIA / 11111-1', empresaNome: 'IBL NET', filial: 'Filial - Tailândia', saldoInicial: 0 },
  { id: 4, nome: 'CASTANHAL / 32334-9', empresaNome: 'OLIVEIRA', filial: 'Filial - Castanhal', saldoInicial: 0 },
];
const CADASTRADAS = empresasDoCadastro(EMPRESAS, BANCOS);

afterEach(() => { definirFiliaisExtras({}); definirFiliaisRemovidas({}); });

describe('regra única: empresa e filial do cadastro', () => {
  it('empresas pelo nome usado nos lançamentos; apelidos casam e gravam o canônico ("RA TELECOM" → RA, "IBL" → IBL NET)', () => {
    expect(CADASTRADAS).toEqual(expect.arrayContaining(['RA', 'IBL NET', 'LA', 'OLIVEIRA', 'ML NET', 'NET PARA', 'VE', 'H3', 'M2', 'ATALAIA']));
    expect(CADASTRADAS).not.toContain('RA TELECOM');
    expect(empresaDoCadastroApp('RA TELECOM', CADASTRADAS)).toBe('RA');
    expect(empresaDoCadastroApp('IBL', CADASTRADAS)).toBe('IBL NET');
    expect(empresaDoCadastroApp('LA TELECOM', CADASTRADAS)).toBe('LA');
    expect(empresaDoCadastroApp('OLIVEIRA ABREU', CADASTRADAS)).toBe('OLIVEIRA');
    expect(empresaDoCadastroApp('EMPRESA X', CADASTRADAS)).toBeUndefined();
  });

  it('filial: "Tailândia", "FILIAL - TAILANDIA", "Filial - AÇAILÂNDIA", "Igarape-Açu" → nome exato do cadastro', () => {
    expect(filialDoCadastroApp('Tailândia', 'IBL NET', BANCOS).filial).toBe('Filial - Tailândia');
    expect(filialDoCadastroApp('FILIAL - TAILANDIA', 'IBL', BANCOS).filial).toBe('Filial - Tailândia');
    expect(filialDoCadastroApp('Filial - AÇAILÂNDIA', 'RA', BANCOS).filial).toBe('Filial - Açailândia');
    expect(filialDoCadastroApp('Igarape-Açu', 'RA', BANCOS).filial).toBe('Filial - Igarapé-Açu');
    expect(filialDoCadastroApp('  igarape - acu ', 'RA TELECOM', BANCOS).filial).toBe('Filial - Igarapé-Açu');
  });

  it('filial inexistente: "Empresa/filial não cadastrada" (bloqueia; nunca grava o texto)', () => {
    expect(filialDoCadastroApp('Cidade Inexistente', 'RA', BANCOS, CADASTRADAS)).toEqual({});
    const c = conferirEmpresaFilial({ empresa: 'RA TELECOM', filial: 'Cidade Inexistente' }, BANCOS, CADASTRADAS);
    expect(c.bloqueio).toBe(`${MOTIVO_NAO_CADASTRADA}: filial "Cidade Inexistente" em RA`);
    expect(c.filial).toBeUndefined();
    expect(conferirEmpresaFilial({ empresa: 'EMPRESA X', filial: '' }, BANCOS, CADASTRADAS).bloqueio).toBe(`${MOTIVO_NAO_CADASTRADA}: empresa "EMPRESA X"`);
  });

  it('filial de outra empresa (Castanhal da OLIVEIRA num lançamento da RA): grava a do cadastro e avisa, sem bloquear', () => {
    const c = conferirEmpresaFilial({ empresa: 'RA', filial: 'CASTANHAL' }, BANCOS, CADASTRADAS);
    expect(c).toEqual({ empresa: 'RA', filial: 'Filial - Castanhal', aviso: 'Conferir: a filial Filial - Castanhal é da OLIVEIRA, não da RA.' });
  });

  it('filial extra cadastrada pelo administrador (filiais_extras) passa a valer', () => {
    expect(filialDoCadastroApp('Nova Cidade', 'RA', BANCOS).filial).toBeUndefined();
    definirFiliaisExtras({ RA: ['Filial - Nova Cidade'] });
    expect(filialDoCadastroApp('NOVA CIDADE', 'RA', BANCOS).filial).toBe('Filial - Nova Cidade');
  });
});

// ---------- Importação de planilha ----------
const linhaPlanilha = (grupo: string, filial: string, banco = '') => {
  const cab = [...Object.values(CAMPOS), 'Grupo'];
  const valores = ['15/11/2026', 'OUTRAS DESPESAS OPERACIONAIS', 'Energia', `item ${grupo} ${filial}`, 'Boleto', banco, '11/2026', filial, '12,50', '', grupo];
  return { ...Object.fromEntries(cab.map((c, i) => [c, valores[i]])), __LINHA: 2 };
};
const importar = (...linhas: [string, string, string?][]) => converterPlanilha([{ nome: 'DEMAIS', cabecalhos: [...Object.values(CAMPOS), 'Grupo'], linhas: linhas.map(([g, f, b], i) => ({ ...linhaPlanilha(g, f, b), __LINHA: i + 2 })) } as any], {
  lote: 'TESTE', empresas: EMPRESAS, casarBanco: criarCasadorDeBancos(BANCOS),
}).convertidas;

describe('importação de planilha', () => {
  it('"RA TELECOM" + "Filial - AÇAILÂNDIA" → RA / Filial - Açailândia; "IBL" + "Tailândia" → IBL NET / Filial - Tailândia; "Igarape-Açu" → Filial - Igarapé-Açu', () => {
    const [a, b, c] = importar(['RA TELECOM', 'Filial - AÇAILÂNDIA', 'AÇAILÂNDIA / 21754-9'], ['IBL', 'Tailândia'], ['RA', 'Igarape-Açu']);
    expect(a!.movimento).toMatchObject({ empresaNome: 'RA', filial: 'Filial - Açailândia' });
    expect(a!.pendencias).toEqual([]);
    expect(b!.movimento).toMatchObject({ empresaNome: 'IBL NET', filial: 'Filial - Tailândia' });
    expect(c!.movimento).toMatchObject({ empresaNome: 'RA', filial: 'Filial - Igarapé-Açu' });
  });

  it('filial inexistente: linha bloqueada com "Empresa/filial não cadastrada"; escolhida uma filial do cadastro, libera', () => {
    const [l] = importar(['RA TELECOM', 'Cidade Inexistente']);
    expect(l!.pendencias).toEqual(['filial']);
    expect(l!.motivoPendencia).toBe(`${MOTIVO_NAO_CADASTRADA}: filial "Cidade Inexistente" em RA`);
    expect(l!.movimento.filial).toBe('');
    // escolha fora da lista oficial não vale
    expect(aplicarEscolhas([l!], BANCOS, { [l!.movimento.id]: { filial: 'Texto livre' } }, {}, EMPRESAS)[0]!.pendencias).toEqual(['filial']);
    const [ok] = aplicarEscolhas([l!], BANCOS, { [l!.movimento.id]: { filial: 'Filial - Açailândia' } }, {}, EMPRESAS);
    expect(ok!.pendencias).toEqual([]);
    expect(ok!.movimento.filial).toBe('Filial - Açailândia');
  });

  it('admin cadastra a filial (filiais_extras): a mesma linha passa a casar sem escolha', () => {
    definirFiliaisExtras({ RA: ['Filial - Cidade Inexistente'] });
    const [l] = importar(['RA', 'CIDADE INEXISTENTE']);
    expect(l!.pendencias).toEqual([]);
    expect(l!.movimento.filial).toBe('Filial - Cidade Inexistente');
  });

  it('filial de outra empresa: aviso para conferir, sem bloquear', () => {
    const [l] = importar(['RA', 'Castanhal']);
    expect(l!.pendencias).toEqual([]);
    expect(l!.movimento.filial).toBe('Filial - Castanhal');
    expect(l!.avisoFilial).toBe('Conferir: a filial Filial - Castanhal é da OLIVEIRA, não da RA.');
  });
});

// ---------- Importação de extrato ----------
describe('importação de extrato', () => {
  it('grava a empresa canônica e nunca "Importado" como filial', () => {
    const { movimentos } = movimentosDoExtrato([{ DATA: '05/11/2026', LANCAMENTO: 'PIX RECEBIDO', CREDITO: '10,00' }], { conta: 'AÇAILÂNDIA / 21754-9', contaNumero: '21754-9', filial: '', empresa: 'RA TELECOM' });
    expect(movimentos[0]).toMatchObject({ empresaNome: 'RA', filial: '' });
  });
});

// ---------- Recebimentos em dinheiro (IXC) ----------
describe('recebimentos em dinheiro do IXC', () => {
  const entrada = (): EntradaPlano => ({
    acesso: 'ibl', agora: '2026-11-14T10:00:00Z', titulos: [], titulosCompletos: true, errosLeitura: [], fornecedores: new Map(), planosIxc: new Map(), inicioReceitas: { 'IBL NET': '2026-11-01', 'NET PARA': '2026-11-01', 'ML NET': '2026-11-01' },
    empresasApp: ['IBL NET', 'NET PARA'], planosApp: [], existentes: [], candidatosVinculo: [], vinculoConcluido: true, baixasCompletas: true, bancosApp: BANCOS,
    // a conta 5 é caixa no cadastro do IXC: recebimento em dinheiro = conta do tipo caixa
    contasIxc: new Map([['5', { nome: 'CAIXA LOJA', tipo: 'C' }]]),
    baixas: [{ id: 'b1', id_receber: '900', data: '2026-11-05', valor_total_recebido: '30.00', tipo_recebimento: 'D', conta_: '5', filial_id: '1', historico: 'Rec. b1', documento: '' }],
  } as any);
  it('filial do cadastro (Tailândia → "Filial - Tailândia") e empresa IBL NET (recebimento gravável pela gravação manual)', () => {
    const p = planejarSincronizacao(entrada());
    expect(p.simuladas).toEqual([]);
    expect(p.operacoes.map(o => [o.dados.empresaNome, o.dados.filial])).toEqual([['IBL NET', 'Filial - Tailândia']]);
  });
  it('filial fora do cadastro: não cria; fica pendente com "Empresa/filial não cadastrada"', () => {
    definirFiliaisRemovidas({ 'IBL NET': ['Filial - Tailândia'] });
    const p = planejarSincronizacao({ ...entrada(), bancosApp: [] } as any);
    expect(p.operacoes).toEqual([]);
    expect(p.pendencias.map(x => x.motivo)).toEqual([`${MOTIVO_NAO_CADASTRADA}: filial Tailândia em IBL NET (cadastre em Configurações → Filiais)`]);
  });
});

// ---------- Edição ----------
describe('edição de lançamento', () => {
  it('filial com outra escrita grava o nome do cadastro; fora do cadastro bloqueia; de outra empresa avisa', () => {
    expect(conferirFilialDaEdicao({ empresa: 'RA', filial: 'AÇAILÂNDIA' }, BANCOS, EMPRESAS.map(nome => ({ nome })))).toEqual({ empresa: 'RA', filial: 'Filial - Açailândia' });
    expect(conferirFilialDaEdicao({ empresa: 'RA', filial: 'Cidade Inexistente' }, BANCOS, []).bloqueio).toMatch(/^Empresa\/filial não cadastrada/);
    expect(conferirFilialDaEdicao({ empresa: 'RA', filial: 'Castanhal' }, BANCOS, EMPRESAS).aviso).toMatch(/é da OLIVEIRA/);
    expect(conferirFilialDaEdicao({ empresa: 'RA', filial: '' }, BANCOS, [])).toEqual({ empresa: 'RA', filial: '' });
  });
});

// ---------- Planilha de recebimentos (colunas Grupo e Filial) com o catálogo real de empresas ----------
// O catálogo tem "IBL" e "ER DE ABREU", que são do mesmo grupo (IBL NET): antes, o Grupo "IBL NET" casava com os
// dois e a linha ficava como "Empresa/filial não cadastrada".
describe('importação: recebimentos com Grupo e Filial', () => {
  const CATALOGO = ['LA TELECOM', 'ML NET', 'OLIVEIRA ABREU', 'RA TELECOM', 'IBL', 'NET PARA', 'ER DE ABREU', 'H3', 'M2', 'ATALAIA', 'VE'];
  const DINHEIRO: ContaBancaria = { id: 100, nome: 'Dinheiro', empresaNome: 'Todas', filial: '', saldoInicial: 0 };
  const recebimentos = (linhas: [string, string][]) => {
    const cab = [...Object.values(CAMPOS), 'Grupo'];
    return converterPlanilha([{ nome: 'RECEBIMENTOS', cabecalhos: cab, linhas: linhas.map(([grupo, filial], i) => ({
      ...Object.fromEntries(cab.map((c, j) => [c, ['05/11/2026', 'RECEITAS', 'Dinheiro', `recebimento ${grupo} ${filial}`, 'Dinheiro', 'Dinheiro', '11/2026', filial, '100,00', '05/11/2026', grupo][j]])),
      __LINHA: i + 2,
    })) } as any], { lote: 'TESTE', empresas: CATALOGO, casarBanco: criarCasadorDeBancos([DINHEIRO]) }).convertidas;
  };

  it('IBL NET + Tailândia, Quatro bocas, Concórdia, Mãe do Rio, Paragominas (IBL) → empresa "IBL NET" e "Filial - <nome>"', () => {
    const filiais = ['Tailândia', 'Quatro bocas', 'Concórdia', 'Mãe do Rio', 'Paragominas (IBL)'];
    const l = recebimentos(filiais.map(f => ['IBL NET', f]));
    expect(l.map(x => [x.movimento.empresaNome, x.movimento.filial, x.pendencias])).toEqual(filiais.map(f => ['IBL NET', `Filial - ${f}`, []]));
    expect(l.some(x => /não cadastrada/.test(x.motivoPendencia ?? ''))).toBe(false);
  });
  it('NET PARA + Palmares, Ipixuna, Forquilha; ML NET + Ourém, Tracuateua', () => {
    const l = recebimentos([['NET PARA', 'Palmares'], ['NET PARA', 'Ipixuna'], ['NET PARA', 'Forquilha'], ['ML NET', 'Ourém'], ['ML NET', 'Tracuateua']]);
    expect(l.map(x => [x.movimento.empresaNome, x.movimento.filial, x.pendencias])).toEqual([
      ['NET PARA', 'Filial - Palmares', []], ['NET PARA', 'Filial - Ipixuna', []], ['NET PARA', 'Filial - Forquilha', []],
      ['ML NET', 'Filial - Ourém', []], ['ML NET', 'Filial - Tracuateua', []],
    ]);
  });
  it('RA + Castanhal → "Filial - Castanhal" (filial extra da RA), sem aviso de outra empresa', () => {
    definirFiliaisExtras({ RA: ['Filial - Castanhal'] });
    const [l] = recebimentos([['RA', 'Castanhal']]);
    expect([l!.movimento.empresaNome, l!.movimento.filial, l!.pendencias, l!.avisoFilial]).toEqual(['RA', 'Filial - Castanhal', [], undefined]);
  });
  it('apelidos nos dois sentidos: catálogo (IBL, RA TELECOM, LA TELECOM, OLIVEIRA ABREU) × Grupo (IBL NET, RA, LA, OLIVEIRA) e o contrário', () => {
    const grupos = recebimentos([['IBL NET', ''], ['IBL', ''], ['RA', ''], ['RA TELECOM', ''], ['LA', ''], ['LA TELECOM', ''], ['OLIVEIRA', ''], ['OLIVEIRA ABREU', '']]);
    expect(grupos.map(x => x.movimento.empresaNome)).toEqual(['IBL NET', 'IBL NET', 'RA', 'RA', 'LA', 'LA', 'OLIVEIRA', 'OLIVEIRA']);
    for (const [a, b] of [['IBL', 'IBL NET'], ['LA', 'LA TELECOM'], ['OLIVEIRA', 'OLIVEIRA ABREU'], ['RA', 'RA TELECOM']]) {
      expect(mesmaEmpresa(a, b), `${a} ~ ${b}`).toBe(true);
      expect(mesmaEmpresa(b, a), `${b} ~ ${a}`).toBe(true);
    }
    expect(empresaDoCadastro('IBL NET', CATALOGO)).toBe('IBL NET'); // "IBL" e "ER DE ABREU" no catálogo: uma empresa só
  });
});
