import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { lerXlsx, resolverCaminho } from '@/lib/xlsx-parser';
import { lerPlanilhaPlanos, abasPlanosIxc } from '@/lib/ixc-planos-planilha';
import { abasContasIxc, lerPlanilhaContas } from '@/lib/ixc-contas-planilha';
import { gerarXlsxFormatadoAbas } from '@/lib/xlsx-writer';

// Leitor de .xlsx padrão: planilha salva por outro programa (no estilo do Excel e do openpyxl) é lida pelo nome da aba,
// pelo relacionamento (Target relativo ou absoluto), com textos em sharedStrings e inlineStr, e números como texto.
const arquivo = (nome: string) => {
  const buf = readFileSync(resolve(__dirname, 'fixtures/xlsx', nome));
  const ab = new Uint8Array(buf).buffer as ArrayBuffer;
  return Object.assign(new File([ab], nome), { arrayBuffer: async () => ab });
};

describe('leitor de .xlsx padrão', () => {
  it('resolve Target relativo e absoluto a partir da pasta do workbook', () => {
    expect(resolverCaminho('xl/', 'worksheets/sheet1.xml')).toBe('xl/worksheets/sheet1.xml');
    expect(resolverCaminho('xl/', '/xl/worksheets/sheet2.xml')).toBe('xl/worksheets/sheet2.xml');
    expect(resolverCaminho('xl/', '../xl/sharedStrings.xml')).toBe('xl/sharedStrings.xml');
    expect(resolverCaminho('', 'xl/workbook.xml')).toBe('xl/workbook.xml');
  });

  it('planilha salva pelo openpyxl: acha a aba "Planos IXC" (a segunda) e lê a planilha de planos', async () => {
    const abas = await lerXlsx(arquivo('planos-openpyxl.xlsx'), { numerosComoTexto: true });
    expect(abas.map(a => a.nome)).toEqual(['Resumo', 'Planos IXC']);
    const lidas = lerPlanilhaPlanos(abas);
    expect(lidas.erro).toBeUndefined();
    expect(lidas.linhas).toEqual([
      expect.objectContaining({ acesso: 'ibl', planoIxc: '10', classificacao: 'DESPESAS C/ IMÓVEIS', planoContas: 'Energia' }),
      expect.objectContaining({ acesso: 'ibl', planoIxc: '43808', classificacao: '(classificar pela descrição)', planoContas: '' }),
    ]);
  });

  it('planilha no estilo do Excel (ZIP com dados depois do arquivo, prefixos de namespace, Target absoluto, inlineStr e sharedStrings)', async () => {
    const abas = await lerXlsx(arquivo('planos-estilo-excel.xlsx'), { numerosComoTexto: true });
    expect(abas.map(a => a.nome)).toEqual(['Resumo', 'Planos IXC']);
    const aba = abas[1]!;
    expect(aba.cabecalhos).toEqual(expect.arrayContaining(['Acesso', 'Plano IXC (id)', 'Classificação app', 'Plano app']));
    expect(aba.linhas[0]).toMatchObject({ Acesso: 'IBL / NET PARA', 'Plano IXC (id)': '10', 'Nome no IXC': 'ENERGIA', __LINHA: 2, 'Exemplo 1': 'Equatorial ' });
    const lidas = lerPlanilhaPlanos(abas);
    expect(lidas.erro).toBeUndefined();
    expect(lidas.linhas).toEqual([
      expect.objectContaining({ acesso: 'ibl', planoIxc: '10', classificacao: 'DESPESAS C/ IMÓVEIS', planoContas: 'Energia' }),
      expect.objectContaining({ acesso: 'ibl', planoIxc: '43808', classificacao: '(classificar pela descrição)' }),
    ]);
  });

  it('números continuam numéricos por padrão (outros importadores dependem disso) e viram texto só com a opção', async () => {
    const padrao = await lerXlsx(arquivo('planos-estilo-excel.xlsx'));
    expect(padrao[1]!.linhas[0]!['Plano IXC (id)']).toBe(10);
    const texto = await lerXlsx(arquivo('planos-estilo-excel.xlsx'), { numerosComoTexto: true });
    expect(texto[1]!.linhas[0]!['Plano IXC (id)']).toBe('10');
  });

  it('arquivo sem a aba de planos continua com o erro claro', async () => {
    const abas = await lerXlsx(arquivo('planos-openpyxl.xlsx'));
    const sem = lerPlanilhaPlanos(abas.filter(a => a.nome === 'Resumo'));
    expect(sem.erro).toMatch(/Planilha sem a aba "Planos IXC"/);
  });

  // Planilha exportada pelo app com exemplos que trazem BANCO/FILIAL/PLANO/VALOR/DESCRIÇÃO em muitas linhas: a pontuação
  // de palavras escolhia uma linha de dados como cabeçalho. Com a opção cabecalho, a linha 1 é o cabeçalho.
  const arquivoDe = (bytes: Uint8Array) => Object.assign(new File([bytes.buffer as ArrayBuffer], 'exportado.xlsx'), { arrayBuffer: async () => bytes.buffer as ArrayBuffer });
  const exemplo = { fornecedor: 'BANCO DO BRASIL', descricao: 'PLANO VALOR DESCRICAO FILIAL', valor: 10, vencimento: '2026-11-10', filial: '1' };
  const CATALOGO = [{ nome: 'Energia', categoria: 'DESPESAS C/ IMÓVEIS' }];

  it('de-para de planos exportado pelo app com 150 linhas de exemplo: cabeçalho na linha 1 quando a opção cabecalho é usada', async () => {
    const linhas = Array.from({ length: 150 }, (_, i) => ({ id: String(i + 1), nomeIxc: '', quantidade: 3, exemplo: '', dePara: null, sugestao: null, exemplos: [exemplo, exemplo, exemplo] }));
    const bytes = gerarXlsxFormatadoAbas(abasPlanosIxc([{ acesso: 'ibl', linhas }], CATALOGO));
    const lidas = lerPlanilhaPlanos(await lerXlsx(arquivoDe(bytes), { numerosComoTexto: true, cabecalho: ['Plano IXC (id)', 'Acesso'] }));
    expect(lidas.erro).toBeUndefined();
    expect(lidas.linhas).toHaveLength(150);
    expect(lidas.linhas[0]).toMatchObject({ linha: 2, acesso: 'ibl', planoIxc: '1' });
    expect(lidas.linhas[149]).toMatchObject({ linha: 151, planoIxc: '150' });
  });
  it('o bug: sem a opção cabecalho, a pontuação escolhe uma linha de exemplo e a aba "Planos IXC" não é achada', async () => {
    const linhas = Array.from({ length: 150 }, (_, i) => ({ id: String(i + 1), nomeIxc: '', quantidade: 3, exemplo: '', dePara: null, sugestao: null, exemplos: [exemplo, exemplo, exemplo] }));
    const bytes = gerarXlsxFormatadoAbas(abasPlanosIxc([{ acesso: 'ibl', linhas }], CATALOGO));
    expect(lerPlanilhaPlanos(await lerXlsx(arquivoDe(bytes))).erro).toMatch(/Planilha sem a aba "Planos IXC"/);
  });
  it('de-para de contas exportado pelo app com nomes que trazem BANCO/FILIAL/VALOR: cabeçalho na linha 1 com a opção', async () => {
    const contas = Array.from({ length: 150 }, (_, i) => ({ contaIxc: String(i + 1), nomeIxc: 'BANCO FILIAL VALOR DESCRICAO', tipoIxc: 'B', titulosPagos: 2, empresas: ['IBL NET'], sugestao: 'PARAGOMINAS (ER DE ABREU) / 26517-9', deParaAtual: '' }));
    const bytes = gerarXlsxFormatadoAbas(abasContasIxc([{ acesso: 'ibl', contas }], ['Dinheiro', 'PARAGOMINAS (ER DE ABREU) / 26517-9']));
    const lidas = lerPlanilhaContas(await lerXlsx(arquivoDe(bytes), { numerosComoTexto: true, cabecalho: ['Conta IXC (id)', 'Acesso'] }));
    expect(lidas.erro).toBeUndefined();
    expect(lidas.linhas).toHaveLength(150);
    expect(lidas.linhas[0]).toMatchObject({ linha: 2, acesso: 'ibl', contaIxc: '1', contaApp: 'PARAGOMINAS (ER DE ABREU) / 26517-9' });
  });
  it('cabecalho pedido e inexistente: a aba não é lida (sem chutar uma linha de dados)', async () => {
    const abas = await lerXlsx(arquivo('planos-openpyxl.xlsx'), { cabecalho: ['Coluna que não existe'] });
    expect(abas.find(a => a.nome === 'Planos IXC')).toBeUndefined();
  });
});
