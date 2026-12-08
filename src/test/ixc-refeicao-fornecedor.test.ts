import { describe, it, expect } from 'vitest';
import { classificarTituloIxc, regraDaDescricao, descricaoEhRefeicao, TIPO_ESCOLHA_FORNECEDOR } from '@/lib/ixc-sincronizacao';
import { salvarEscolhaFornecedor } from '@/lib/ixc-sincronizacao.functions';

const CAT = 'DESPESAS OPERACIONAIS';
const CAT_VIAGEM = 'OUTRAS DESPESAS OPERACIONAIS';
const PLANOS = [
  { nome: 'Uso e Consumo', categoria: CAT },
  { nome: 'Outras Despesas', categoria: CAT },
  { nome: 'Lanches e Refeições', categoria: CAT },
  { nome: 'Despesas com Sistemas', categoria: CAT },
  { nome: 'Despesas com Viagem', categoria: CAT_VIAGEM },
  { nome: 'Estornos', categoria: 'DESPESAS FINANCEIRAS' },
  { nome: 'Combustiveis e Lubrificantes', categoria: CAT },
];
const fixo = (planoContas: string) => ({ classificacao: CAT, planoContas });
const indice = () => [];
const base = (over: Record<string, unknown>) => ({ favorecido: '10', fornecedor: 'FORNECEDOR X', descricao: 'COMPRA DE MATERIAL', dp: fixo('Uso e Consumo'), indice, planosApp: PLANOS, ...over });

describe('regras pela descrição: estorno, viagem, refeição, combustível', () => {
  it('estorno: devolução, reembolso, estorno, pagamento referente ao crédito → Estornos (DESPESAS FINANCEIRAS)', () => {
    for (const d of ['DEVOLUÇÃO DE DINHEIRO PARA O CLIENTE CONTRATO NAO INSTALADO', 'REEMBOLSO AO CLIENTE', 'ESTORNO DE TARIFA', 'PAGAMENTO REFERENTE AO CRÉDITO']) {
      expect(regraDaDescricao(d, PLANOS), d).toMatchObject({ plano: { nome: 'Estornos', categoria: 'DESPESAS FINANCEIRAS' }, regra: 'estorno' });
    }
  });
  it('viagem: pedágio, passagem, hospedagem, hotel, diária, deslocamento, viagem → Despesas com Viagem', () => {
    for (const d of ['PEDÁGIO ROTA', 'PASSAGEM AÉREA', 'HOSPEDAGEM EM SÃO LUÍS', 'HOTEL CENTRAL', 'DIÁRIAS DA EQUIPE', 'DESLOCAMENTO DO TÉCNICO', 'VIAGEM A MARABÁ']) {
      expect(regraDaDescricao(d, PLANOS), d).toMatchObject({ plano: { nome: 'Despesas com Viagem', categoria: CAT_VIAGEM }, regra: 'viagem' });
    }
  });
  it('refeição com sinal de deslocamento vira viagem; sem sinal, Lanches e Refeições', () => {
    expect(regraDaDescricao('JANTAR TECNICO WENDERLEY PRESTANDO DEMANDAS EM ABAETETUBA, NO RETORNO', PLANOS)).toMatchObject({ plano: { nome: 'Despesas com Viagem' }, regra: 'viagem' });
    expect(regraDaDescricao('REFEIÇAO E PEDAGIO TECNICO LUCAS', PLANOS)).toMatchObject({ plano: { nome: 'Despesas com Viagem' }, regra: 'viagem' });
    expect(regraDaDescricao('CUSTO DA JANTA DA EQUIPE FLUTUANTE', PLANOS)).toMatchObject({ plano: { nome: 'Lanches e Refeições' }, regra: 'refeicao' });
    expect(regraDaDescricao('TRONBAS - CONSUMO DO WENDERLEY DA JANTA.', PLANOS)).toMatchObject({ plano: { nome: 'Lanches e Refeições' } });
    expect(regraDaDescricao('CUSTO DE CONSUMO DA JANTAS', PLANOS)).toMatchObject({ plano: { nome: 'Lanches e Refeições' } });
    expect(regraDaDescricao('CAFÉ DA MANHÃ, LANCHE E MARMITA', PLANOS)).toMatchObject({ plano: { nome: 'Lanches e Refeições' } });
  });
  it('combustível: combustível, gasolina, diesel, etanol, abastecimento → Combustíveis e Lubrificantes', () => {
    for (const d of ['COMPRA DE DIESEL', 'GASOLINA DO CARRO', 'ETANOL', 'ABASTECIMENTO DA FROTA', 'COMBUSTÍVEL']) {
      expect(regraDaDescricao(d, PLANOS), d).toMatchObject({ plano: { nome: 'Combustiveis e Lubrificantes' }, regra: 'combustivel' });
    }
  });
  it('sem palavra de regra: nenhuma regra', () => {
    expect(regraDaDescricao('COMPRAS MENSAL LOJA', PLANOS)).toBeNull();
    expect(regraDaDescricao('MENSALIDADE CDL/SPC', PLANOS)).toBeNull();
  });
  it('sem o plano da regra no catálogo, a regra não se aplica', () => {
    const sem = PLANOS.filter(p => p.nome !== 'Estornos');
    expect(regraDaDescricao('REEMBOLSO AO CLIENTE', sem)).toBeNull();
  });
  it('palavra de refeição é reconhecida sem acento, caixa ou pontuação', () => {
    expect(descricaoEhRefeicao('janta.')).toBe(true);
    expect(descricaoEhRefeicao('REFEIÇÕES')).toBe(true);
    expect(descricaoEhRefeicao('MENSALIDADE')).toBe(false);
  });
});

describe('ordem: escolha do fornecedor → regras pela descrição → de-para do plano IXC', () => {
  it('a janta do 46687 (plano genérico) vira Lanches e Refeições pela regra, antes do de-para', () => {
    const r = classificarTituloIxc(base({ dp: fixo('Outras Despesas'), descricao: 'CUSTO DA JANTA DA EQUIPE FLUTUANTE' }));
    expect(r).toMatchObject({ plano: { nome: 'Lanches e Refeições' }, fonte: 'descricao_regra' });
  });
  it('estorno no plano Uso e Consumo (4762): a regra vence o de-para', () => {
    expect(classificarTituloIxc(base({ descricao: 'DEVOLUÇÃO DE DINHEIRO PARA O CLIENTE' }))).toMatchObject({ plano: { nome: 'Estornos' }, fonte: 'descricao_regra' });
  });
  it('compra de uso e consumo sem palavra de regra: de-para → Uso e Consumo', () => {
    expect(classificarTituloIxc(base({ dp: fixo('Outras Despesas'), descricao: 'COMPRAS MENSAL LOJA' }))).toMatchObject({ plano: { nome: 'Outras Despesas' }, fonte: 'de_para' });
    expect(classificarTituloIxc(base({ descricao: 'COMPRAS MENSAL LOJA' }))).toMatchObject({ plano: { nome: 'Uso e Consumo' }, fonte: 'de_para' });
  });
  it('escolha salva do fornecedor vence a regra e o de-para', () => {
    const r = classificarTituloIxc(base({ favorecido: '77', descricao: 'CUSTO DA JANTA', escolhaFornecedor: fixo('Despesas com Sistemas') }));
    expect(r).toMatchObject({ plano: { nome: 'Despesas com Sistemas' }, fonte: 'escolha_fornecedor' });
  });
});

describe('corrigir um fornecedor não muda o de-para do plano', () => {
  function fakeDb(linhas: any[]) {
    const cat = [...linhas];
    let seq = 0;
    const from = () => {
      let modo: 'select' | 'insert' | 'delete' = 'select';
      let payload: any;
      const fs: ((r: any) => boolean)[] = [];
      const campo = (r: any, p: string) => (p === 'id' ? r.id : p.startsWith('dados->>') ? r.dados?.[p.slice(8)] : r[p]);
      const q: any = {};
      q.select = () => q;
      q.eq = (c: string, v: unknown) => { fs.push((r: any) => String(campo(r, c) ?? '') === String(v)); return q; };
      q.in = (c: string, vs: unknown[]) => { fs.push((r: any) => vs.includes(campo(r, c))); return q; };
      q.insert = (row: any) => { modo = 'insert'; payload = row; return q; };
      q.delete = () => { modo = 'delete'; return q; };
      q.then = (ok: any, ko: any) => {
        const casam = cat.filter(r => fs.every(f => f(r)));
        if (modo === 'insert') { cat.push({ id: `n${++seq}`, ...payload }); return Promise.resolve({ error: null }).then(ok, ko); }
        if (modo === 'delete') { for (const r of casam) cat.splice(cat.indexOf(r), 1); return Promise.resolve({ error: null }).then(ok, ko); }
        return Promise.resolve({ data: casam.map(r => ({ id: r.id, dados: r.dados })), error: null }).then(ok, ko);
      };
      return q;
    };
    return { db: { from }, cat };
  }
  const DE_PARA_4762 = { id: 'dp1', tipo: 'de_para_plano_ixc', dados: { acesso: 'mlnet', planoIxc: '4762', classificacao: CAT, planoContas: 'Uso e Consumo' } };
  const PLANOS_CAT = PLANOS.map((p, i) => ({ id: `p${i}`, tipo: 'plano_despesas', dados: p }));

  it('o CDL corrigido para Despesas com Sistemas vira escolha do fornecedor; o de-para do 4762 fica igual', async () => {
    const f = fakeDb([DE_PARA_4762, ...PLANOS_CAT]);
    await salvarEscolhaFornecedor(f.db as any, 'mlnet', '555', fixo('Despesas com Sistemas'));
    const escolha = f.cat.find(r => r.tipo === TIPO_ESCOLHA_FORNECEDOR);
    expect(escolha?.dados).toMatchObject({ acesso: 'mlnet', favorecido: '555', planoContas: 'Despesas com Sistemas' });
    expect(f.cat.find(r => r.id === 'dp1')!.dados.planoContas).toBe('Uso e Consumo');
  });

  it('o próximo lançamento do 4762 de outro fornecedor, sem palavra de refeição, segue Uso e Consumo', async () => {
    const f = fakeDb([DE_PARA_4762, ...PLANOS_CAT]);
    await salvarEscolhaFornecedor(f.db as any, 'mlnet', '555', fixo('Despesas com Sistemas'));
    const escolhaDo555 = { classificacao: CAT, planoContas: 'Despesas com Sistemas' };
    expect(classificarTituloIxc({ favorecido: '999', fornecedor: 'OUTRO', descricao: 'COMPRA DE MATERIAL', dp: fixo('Uso e Consumo'), escolhaFornecedor: undefined, indice, planosApp: PLANOS }))
      .toMatchObject({ plano: { nome: 'Uso e Consumo' }, fonte: 'de_para' });
    // e a escolha do 555 continua valendo para o próprio fornecedor
    expect(classificarTituloIxc({ favorecido: '555', fornecedor: 'CDL', descricao: 'MENSALIDADE', dp: fixo('Uso e Consumo'), escolhaFornecedor: escolhaDo555, indice, planosApp: PLANOS }))
      .toMatchObject({ plano: { nome: 'Despesas com Sistemas' }, fonte: 'escolha_fornecedor' });
  });

  it('limpar a escolha (valor null) remove a linha e não toca no de-para', async () => {
    const f = fakeDb([DE_PARA_4762, ...PLANOS_CAT]);
    await salvarEscolhaFornecedor(f.db as any, 'mlnet', '555', fixo('Despesas com Sistemas'));
    await salvarEscolhaFornecedor(f.db as any, 'mlnet', '555', null);
    expect(f.cat.some(r => r.tipo === TIPO_ESCOLHA_FORNECEDOR)).toBe(false);
    expect(f.cat.find(r => r.id === 'dp1')!.dados.planoContas).toBe('Uso e Consumo');
  });
});
