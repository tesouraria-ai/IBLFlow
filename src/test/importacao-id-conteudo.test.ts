import { describe, it, expect } from 'vitest';
import type { ContaBancaria, Movimento } from '@/lib/types';
import type { XlsxSheetData } from '@/lib/xlsx-parser';
import {
  avisoNomeRepetido, CAMPOS, chaveDoArquivo, converterPlanilha, criarCasadorDeBancos, hashConteudoLinha, idSemHash,
  linhasJaImportadas, linhasQueNaoEntram, padraoIdsDoArquivo,
} from '@/lib/importacao-planilha';

const ACAI = 'AÇAILÂNDIA / 21754-9';
const MARABA = 'MARABÁ / 28463-7';
const BANCOS: ContaBancaria[] = [
  { id: 13, nome: ACAI, empresaNome: 'RA', saldoInicial: 0 },
  { id: 15, nome: MARABA, empresaNome: 'RA', saldoInicial: 0 },
];
const CAB = Object.values(CAMPOS);
const aba = (linhas: (string | number)[][], nome = 'RA'): XlsxSheetData =>
  ({ nome, cabecalhos: CAB, linhas: linhas.map((l, i) => ({ ...Object.fromEntries(CAB.map((c, j) => [c, l[j] ?? ''])), __LINHA: i + 2 })) });
const L = (item: string, banco: string, valor: number, pag: string) =>
  [pag, 'OUTRAS DESPESAS OPERACIONAIS', 'Energia', item, 'PIX', banco, '09/2026', 'Filial - Açailândia', valor, pag];
const converter = (abas: XlsxSheetData[], arquivo = 'programacao.xlsx', lote = 'IMPORT-PLANILHA-1') =>
  converterPlanilha(abas, { lote, chave: chaveDoArquivo(arquivo), casarBanco: criarCasadorDeBancos(BANCOS) });
/** O que ficou gravado de uma importação (o banco devolve os mesmos campos). */
const gravado = (r: ReturnType<typeof converter>): Partial<Movimento>[] => r.convertidas.map(l => ({ ...l.movimento }));

describe('id da linha: arquivo + aba + linha + hash do conteúdo', () => {
  it('formato PLAN-<arquivo>-<aba>-L<linha>-<hash6>; mesma linha → mesmo id; outro conteúdo → outro id', () => {
    const a = converter([aba([L('energia', ACAI, 50, '10/09/2026')])]);
    const b = converter([aba([L('energia', ACAI, 50, '10/09/2026')])], 'programacao.xlsx', 'IMPORT-PLANILHA-2');
    const c = converter([aba([L('agua', ACAI, 50, '10/09/2026')])]);
    const id = a.convertidas[0].movimento.id;
    expect(id).toMatch(/^PLAN-programacao-RA-L2-[0-9a-z]{6}$/);
    expect(b.convertidas[0].movimento.id).toBe(id);
    expect(c.convertidas[0].movimento.id).not.toBe(id);
    expect(idSemHash(id)).toBe('PLAN-programacao-RA-L2');
    expect(idSemHash(c.convertidas[0].movimento.id)).toBe('PLAN-programacao-RA-L2');
  });

  it('o hash ignora acento, maiúsculas e espaços da descrição e da conta', () => {
    expect(hashConteudoLinha({ banco: ACAI, data: '2026-09-10', valor: 50, item: 'Energia  Elétrica' }))
      .toBe(hashConteudoLinha({ banco: 'acailandia / 21754-9', data: '2026-09-10', valor: 50.001, item: 'ENERGIA ELETRICA' }));
    expect(hashConteudoLinha({ banco: ACAI, data: '2026-09-10', valor: 50, item: 'x' })).not.toBe(hashConteudoLinha({ banco: ACAI, data: '2026-09-11', valor: 50, item: 'x' }));
  });
});

describe('já importada: pelo id ou pela conta + data + valor + descrição', () => {
  it('dois arquivos com o mesmo nome e linhas diferentes importam as duas', () => {
    const primeiro = converter([aba([L('energia setembro', ACAI, 50, '10/09/2026')])]);
    const segundo = converter([aba([L('internet setembro', MARABA, 80, '12/09/2026')])], 'programacao.xlsx', 'IMPORT-PLANILHA-2');
    expect(segundo.convertidas[0].movimento.id).not.toBe(primeiro.convertidas[0].movimento.id);
    const ja = linhasJaImportadas(segundo.convertidas, gravado(primeiro));
    expect(ja.size).toBe(0);
    const naoEntram = linhasQueNaoEntram({ descartadas: [], resolvidas: segundo.convertidas, selecionadas: segundo.convertidas, jaImportadas: ja });
    expect(naoEntram).toEqual([]);
  });

  it('a mesma linha no mesmo arquivo continua marcada "já importada", com a conta e a data do existente', () => {
    const primeiro = converter([aba([L('energia', ACAI, 50, '10/09/2026'), L('agua', ACAI, 30, '11/09/2026')])]);
    const de_novo = converter([aba([L('energia', ACAI, 50, '10/09/2026'), L('agua', ACAI, 30, '11/09/2026')])], 'programacao.xlsx', 'IMPORT-PLANILHA-2');
    const ja = linhasJaImportadas(de_novo.convertidas, gravado(primeiro));
    expect([...ja.values()].map(j => [j.como, j.conta, j.data])).toEqual([['id', ACAI, '2026-09-10'], ['id', ACAI, '2026-09-11']]);
    const naoEntram = linhasQueNaoEntram({ descartadas: [], resolvidas: de_novo.convertidas, selecionadas: de_novo.convertidas, jaImportadas: ja });
    expect(naoEntram.map(n => [n.linha, n.motivo, n.detalhe])).toEqual([
      [2, 'já importada', `Já importada: lançamento existente na conta ${ACAI} em 10/09/2026; não é gravada de novo`],
      [3, 'já importada', `Já importada: lançamento existente na conta ${ACAI} em 11/09/2026; não é gravada de novo`],
    ]);
  });

  it('mesmo conteúdo em outra posição ou outro arquivo é "já importada" pela chave de conteúdo', () => {
    const existente: Partial<Movimento> = { id: 'IMPORT-CONTAS-PAGAR-9-4', banco: ACAI, dataPagamento: '2026-09-10', valor: 50, item: 'ENERGIA', origem: 'manual' };
    const r = converter([aba([L('agua', ACAI, 30, '11/09/2026'), L('Energia', ACAI, 50, '10/09/2026')])], 'outra.xlsx');
    const ja = linhasJaImportadas(r.convertidas, [existente]);
    expect([...ja.entries()].map(([id, j]) => [id === r.convertidas[1].movimento.id, j.como, j.idExistente])).toEqual([[true, 'conteúdo', 'IMPORT-CONTAS-PAGAR-9-4']]);
  });

  it('outra conta, linha do extrato ou linhas repetidas além das existentes não são "já importada"', () => {
    const r = converter([aba([L('energia', ACAI, 50, '10/09/2026'), L('energia', ACAI, 50, '10/09/2026')])], 'nova.xlsx');
    const base = { dataPagamento: '2026-09-10', valor: 50, item: 'energia' };
    expect(linhasJaImportadas(r.convertidas, [{ id: 'a', banco: MARABA, ...base }]).size).toBe(0);
    expect(linhasJaImportadas(r.convertidas, [{ id: 'b', banco: ACAI, origem: 'extrato', ...base }]).size).toBe(0);
    // rateio: duas linhas iguais na planilha e uma no banco → só uma é "já importada"
    expect(linhasJaImportadas(r.convertidas, [{ id: 'c', banco: ACAI, ...base }]).size).toBe(1);
  });

  it('ids antigos (sem hash) não mudam: a mesma linha é "já importada"; outro conteúdo na mesma posição, não', () => {
    const r = converter([aba([L('energia', ACAI, 50, '10/09/2026')])]);
    const antigo: Partial<Movimento> = { id: 'PLAN-programacao-RA-L2', banco: ACAI, dataPagamento: '2026-09-10', valor: 50, item: 'energia' };
    expect(linhasJaImportadas(r.convertidas, [antigo]).get(r.convertidas[0].movimento.id)).toMatchObject({ como: 'id', idExistente: 'PLAN-programacao-RA-L2' });
    const outroConteudo = { ...antigo, item: 'aluguel', valor: 900 };
    expect(linhasJaImportadas(r.convertidas, [outroConteudo]).size).toBe(0);
  });
});

describe('aviso de nome de arquivo repetido', () => {
  it('aparece quando o nome já foi importado com outro conteúdo (linhas e conta)', () => {
    const chave = chaveDoArquivo('programacao.xlsx');
    const primeiro = gravado(converter([aba([L('energia', ACAI, 50, '10/09/2026'), L('agua', ACAI, 30, '11/09/2026')])]));
    const segundo = converter([aba([L('internet', MARABA, 80, '12/09/2026')])], 'programacao.xlsx', 'IMPORT-PLANILHA-2');
    const aviso = avisoNomeRepetido(chave, primeiro, linhasJaImportadas(segundo.convertidas, primeiro));
    expect(aviso?.texto).toBe(`Já existe um arquivo com este nome importado em 2 linhas (conta ${ACAI}). Renomeie ou confirme que é outra planilha.`);
  });

  it('não aparece ao reimportar o mesmo arquivo nem para um nome novo', () => {
    const chave = chaveDoArquivo('programacao.xlsx');
    const primeiro = gravado(converter([aba([L('energia', ACAI, 50, '10/09/2026')])]));
    const de_novo = converter([aba([L('energia', ACAI, 50, '10/09/2026')])], 'programacao.xlsx', 'IMPORT-PLANILHA-2');
    expect(avisoNomeRepetido(chave, primeiro, linhasJaImportadas(de_novo.convertidas, primeiro))).toBeNull();
    expect(avisoNomeRepetido(chave, [], new Map())).toBeNull();
    // ids de outro arquivo cujo nome só começa igual ("programacao_2") não contam
    expect(avisoNomeRepetido(chave, [{ id: 'PLAN-programacao_2-RA-L2', banco: ACAI }], new Map())).toBeNull();
  });

  it('padrão de busca no banco trata "_" do nome como literal', () => {
    expect(padraoIdsDoArquivo('PLAN-programacao_set')).toBe('PLAN-programacao\\_set-%');
  });
});
