'use client';

import { useMemo, useState } from 'react';
import { FileSpreadsheet, Upload, CheckCircle, AlertTriangle, X } from 'lucide-react';
import { useStore } from '@/lib/store';
import { encontrarColuna, lerXlsx, textoNormalizado, valorDataExcel, type XlsxSheetData } from '@/lib/xlsx-parser';
import { generateId, grupoCanonico } from '@/lib/utils';
import { classificarMovimento } from '@/lib/classificador';
import type { Movimento } from '@/lib/types';

const aliases = {
  empresa: ['Empresa', 'Grupo', 'Grupo Empresarial', 'Razão Social', 'Razao Social'], filial: ['Filial', 'Cidade', 'Unidade'], vencimento: ['Vencimento', 'Data de Vencimento', 'Data Vencimento', 'Dt. Vencimento', 'Dt Venc'],
  classificacao: ['Classificação', 'Classificacao', 'Categoria'], plano: ['Plano de Contas', 'Plano', 'Plano Contas'], descricao: ['Descrição', 'Descricao', 'Histórico', 'Historico', 'Histórico do Lançamento', 'Historico do Lancamento', 'Fornecedor', 'Favorecido'],
  forma: ['Forma de Pagamento', 'Forma Pagamento', 'Pagamento'], banco: ['Banco', 'Conta', 'Conta Bancária', 'Conta Bancaria', 'Banco/Conta'], custo: ['C. de custo', 'Centro de Custo', 'Centro Custo'], valor: ['Valor', 'Valor Total', 'Valor da Parcela', 'Total'], pagamento: ['Data de Pagamento', 'Data Pagamento', 'Dt. Pagamento', 'Dt Pagamento']
};

const CODIGOS_CLASSIFICACAO: Record<string, string> = {
  'CUSTOS COM VEICULOS': '2.1', 'CUSTOS DOS PRODUTOS E INSU.': '2.2', 'CUSTOS TRABALHISTAS': '2.3',
  'DESPESAS FINANCEIRAS': '2.4', 'DESPESAS TRIBUTÁRIAS': '2.5', 'OUTRAS DESPESAS C/ IMÓVEIS': '2.6',
  'OUTRAS DESPESAS OPERACIONAIS': '2.7', 'RETIRADAS DOS SÓCIOS': '2.8', 'PARCELAMENTOS': '2.9', 'REPASSES ( D )': '2.10',
};

const CLASSIFICACOES_DESPESAS = Object.keys(CODIGOS_CLASSIFICACAO);

function numero(value: unknown): number {
  if (typeof value === 'number') return Math.abs(value);
  const s = String(value ?? '').replace(/R\$|\s/g, '').replace(/\.(?=\d{3}(?:\D|$))/g, '').replace(',', '.');
  const n = Number(s.replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) ? Math.abs(n) : 0;
}

function empresaDaAba(nome: string, empresas: any[]): string {
  const canon = grupoCanonico(nome);
  if (canon) return canon;
  const achada = empresas.find(e => textoNormalizado(nome).includes(textoNormalizado(e.nome)));
  return achada ? (grupoCanonico(achada.nome) ?? achada.nome) : '';
}

export function ImportarContasPagar() {
  const { empresas, planoDespesas, addMovimentos, addAtividade } = useStore();
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [abas, setAbas] = useState<XlsxSheetData[]>([]);
  const [abaAtiva, setAbaAtiva] = useState(0);
  const [empresaManual, setEmpresaManual] = useState('');
  const [erro, setErro] = useState('');
  const [importado, setImportado] = useState(0);
  const [processando, setProcessando] = useState(false);
  const [edicoes, setEdicoes] = useState<Record<string, { vencimento?: string; descricao?: string; valor?: string; classificacao?: string; plano?: string; filial?: string }>>({});

  const empresasOpcoes = useMemo(() => [...new Set((empresas ?? []).map(e => grupoCanonico(e.nome) ?? e.nome))].sort(), [empresas]);
  const linhas = abas.flatMap((aba) => aba.linhas.map((linha, index) => ({ aba: aba.nome, linha, index })));
  const preview = (abas[abaAtiva]?.linhas ?? []).map((linha, index) => ({ aba: abas[abaAtiva]?.nome ?? '', linha, index }));
  const planosDaClassificacao = (classificacao: string) => {
    const codigo = CODIGOS_CLASSIFICACAO[classificacao] ?? '';
    const vistos = new Set<string>();
    return (planoDespesas ?? []).filter(p => {
      const planoCodigo = String(p.codigo ?? '');
      return Boolean(codigo) && (planoCodigo === codigo || planoCodigo.startsWith(`${codigo}.`));
    }).filter(p => {
      const chave = String(p.codigo ?? '').trim();
      if (!chave || vistos.has(chave)) return false;
      vistos.add(chave);
      return true;
    }).sort((a, b) => String(a.codigo).localeCompare(String(b.codigo), undefined, { numeric: true }));
  };

  const chaveLinha = (aba: string, index: number) => `${aba}::${index}`;
  const editarLinha = (aba: string, index: number, campo: 'vencimento' | 'descricao' | 'valor' | 'classificacao' | 'plano' | 'filial', valor: string) => {
    const chave = chaveLinha(aba, index);
    setEdicoes(atual => ({ ...atual, [chave]: { ...atual[chave], [campo]: valor, ...(campo === 'classificacao' ? { plano: '' } : {}) } }));
  };

  const selecionarArquivo = async (file: File | null) => {
    if (!file) return;
    setArquivo(file); setErro(''); setImportado(0); setEdicoes({}); setProcessando(true);
    try {
      const resultado = await lerXlsx(file);
      if (!resultado.length) throw new Error('Nenhuma aba com dados foi encontrada no arquivo.');
      setAbas(resultado); setAbaAtiva(0);
    } catch (e) { setAbas([]); setErro(e instanceof Error ? e.message : 'Não foi possível ler o arquivo XLSX.'); }
    finally { setProcessando(false); }
  };

  const coluna = (linha: Record<string, unknown>, indice: number): unknown => linha[`__COLUNA_${indice}`];
  const textoColuna = (linha: Record<string, unknown>, indice: number): string => String(coluna(linha, indice) ?? '').trim();

  const converter = (aba: string, linha: Record<string, unknown>, index?: number): Movimento | null => {
    const edicao = index === undefined ? undefined : edicoes[chaveLinha(aba, index)];
    const nomeEmpresa = String(encontrarColuna(linha, aliases.empresa) || empresaManual || empresaDaAba(aba, empresas ?? [])).trim();
    const empresa = grupoCanonico(nomeEmpresa) ?? nomeEmpresa;
    const vencimento = edicao?.vencimento ?? valorDataExcel(encontrarColuna(linha, aliases.vencimento));
    const filialPosicional = Object.values(linha).map(v => String(v ?? '').trim()).find(v => /^filial\s*[-:]/i.test(v)) ?? '';
    const filialArquivo = String(encontrarColuna(linha, aliases.filial) || filialPosicional).trim();
    const descricao = edicao?.descricao ?? String(encontrarColuna(linha, aliases.descricao) || [textoColuna(linha, 3), textoColuna(linha, 4)].filter(Boolean).join(' - ')).trim();
    const valorColuna = encontrarColuna(linha, aliases.valor);
    const chaveFilial = Object.keys(linha).find(k => /^__COLUNA_\d+$/.test(k) && /^filial\s*[-:]/i.test(String(linha[k] ?? '').trim()));
    const indiceFilial = chaveFilial ? Number(chaveFilial.replace('__COLUNA_', '')) : -1;
    const valorDepoisDaFilial = indiceFilial >= 0 ? numero(coluna(linha, indiceFilial + 1)) : 0;
    const valor = edicao?.valor !== undefined ? numero(edicao.valor) : (numero(valorColuna) || valorDepoisDaFilial || numero(coluna(linha, 4)));
    if (!vencimento || !descricao || !valor) return null;
    const classificacaoArquivo = edicao?.classificacao ?? String(encontrarColuna(linha, aliases.classificacao) || textoColuna(linha, 1)).trim();
    const planoArquivo = edicao?.plano ?? String(encontrarColuna(linha, aliases.plano) || textoColuna(linha, 2)).trim();
    const normalizadoPlano = textoNormalizado(planoArquivo);
    const planoCatalogo = (planoDespesas ?? []).find(p => textoNormalizado(p.nome) === normalizadoPlano || textoNormalizado(p.codigo) === normalizadoPlano);
    const classificacaoCatalogo = CLASSIFICACOES_DESPESAS.find(c => textoNormalizado(c) === textoNormalizado(classificacaoArquivo));
    const automatico = classificarMovimento(descricao, 'SAÍDA', String(encontrarColuna(linha, aliases.banco) || ''));
    const classificacao = classificacaoCatalogo || planoCatalogo?.categoria || (planoCatalogo ? '' : classificacaoArquivo);
    const plano = planoCatalogo?.nome || (planoCatalogo ? '' : planoArquivo);
    return {
      id: generateId(), dataLancamento: vencimento, dataVencimento: vencimento,
      classificacao: classificacao || automatico.classificacao,
      planoContas: plano || automatico.planoContas, item: descricao,
      formaPagamento: String(encontrarColuna(linha, aliases.forma) || '').trim(), banco: String(encontrarColuna(linha, aliases.banco) || '').trim(),
      centroCusto: String(encontrarColuna(linha, aliases.custo) || '').trim(), filial: edicao?.filial ?? filialArquivo,
      valor, dataPagamento: valorDataExcel(encontrarColuna(linha, aliases.pagamento)), origem: 'manual', empresaNome: empresa || undefined,
      status: 'pendente', lote: `IMPORT-CONTAS-PAGAR-${Date.now()}`,
    };
  };

  const importar = () => {
    const movimentos = linhas.map(({ aba, linha, index }) => converter(aba, linha, index)).filter(Boolean) as Movimento[];
    if (!movimentos.length) { setErro('Nenhum lançamento válido foi encontrado. Verifique vencimento, descrição e valor.'); return; }
    addMovimentos(movimentos);
    addAtividade({ tipo: 'importacao', descricao: `Importação de Contas a Pagar: ${arquivo?.name ?? 'arquivo'}`, data: new Date().toISOString().slice(0, 10), conta: 'Contas a Pagar', quantidade: movimentos.length, status: 'Aguardando validação' });
    setImportado(movimentos.length); setErro('');
  };

  const aba = abas[abaAtiva];
  return <div className="space-y-6">
    <div><h1 className="font-display text-2xl font-bold tracking-tight flex items-center gap-2"><FileSpreadsheet className="w-6 h-6 text-primary" /> Importar Contas a Pagar</h1><p className="text-sm text-muted-foreground mt-1">Importe o XLSX exportado do outro sistema. Empresas podem estar em abas separadas ou em uma única aba com coluna Empresa.</p></div>
    <div className="bg-card rounded-xl border shadow-sm p-5 space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3"><label className="text-sm space-y-1"><span>Empresa padrão, se não estiver na planilha</span><select value={empresaManual} onChange={e => setEmpresaManual(e.target.value)} className="field"><option value="">Detectar pela aba</option>{empresasOpcoes.map(e => <option key={e} value={e}>{e}</option>)}</select></label><label className="text-sm space-y-1"><span>Arquivo XLSX</span><input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={e => selecionarArquivo(e.target.files?.[0] ?? null)} className="field" /></label></div>
      {arquivo && <div className="flex items-center gap-2 bg-muted/50 rounded-lg px-3 py-2 text-sm"><FileSpreadsheet className="w-4 h-4 text-primary" /><span className="flex-1">{arquivo.name}</span><button onClick={() => { setArquivo(null); setAbas([]); }}><X className="w-4 h-4" /></button></div>}
      {processando && <p className="text-sm text-muted-foreground">Lendo abas e cabeçalhos do Excel...</p>}
      {erro && <div className="bg-red-50 border border-red-200 rounded-lg p-3 flex gap-2 text-sm text-red-800"><AlertTriangle className="w-4 h-4 flex-shrink-0" />{erro}</div>}
    </div>
    {abas.length > 0 && <>
      <div className="flex gap-2 overflow-x-auto border-b">{abas.map((item, i) => <button key={item.nome} onClick={() => setAbaAtiva(i)} className={`px-4 py-2 text-sm whitespace-nowrap border-b-2 ${i === abaAtiva ? 'border-primary text-primary font-medium' : 'border-transparent text-muted-foreground'}`}>{item.nome} <span className="text-xs">({item.linhas.length})</span></button>)}</div>
      <div className="bg-card rounded-xl border shadow-sm overflow-hidden"><div className="p-4 border-b"><p className="font-medium">Pré-visualização editável — {aba?.nome}</p><p className="text-xs text-muted-foreground">{linhas.length} lançamentos encontrados em todas as abas. Altere os campos antes de importar.</p></div><div className="overflow-x-auto max-h-[560px]"><table className="w-full text-xs min-w-[1500px]"><thead className="bg-muted/50 sticky top-0"><tr><th className="text-left p-2">Aba</th><th className="text-left p-2">Empresa</th><th className="text-left p-2 min-w-[130px]">Vencimento</th><th className="text-left p-2 min-w-[300px]">Descrição</th><th className="text-left p-2 min-w-[220px]">Classificação</th><th className="text-left p-2 min-w-[260px]">Plano de contas</th><th className="text-left p-2 min-w-[220px]">Filial</th><th className="text-right p-2 min-w-[130px]">Valor</th></tr></thead><tbody>{preview.map(({ aba: nomeAba, linha, index }) => { const m = converter(nomeAba, linha, index); const edicao = edicoes[chaveLinha(nomeAba, index)] ?? {}; const classificacoes = CLASSIFICACOES_DESPESAS; const classificacaoAtual = edicao.classificacao ?? m?.classificacao ?? ''; const planos = planosDaClassificacao(classificacaoAtual); return <tr key={index} className={`border-t ${m ? '' : 'bg-red-50'}`}><td className="p-2">{nomeAba}</td><td className="p-2">{m?.empresaNome || empresaManual || empresaDaAba(nomeAba, empresas ?? []) || 'Não identificada'}</td><td className="p-2"><input type="date" value={edicao.vencimento ?? m?.dataVencimento ?? ''} onChange={e => editarLinha(nomeAba, index, 'vencimento', e.target.value)} className="w-[130px] rounded border border-border bg-white px-1 py-1" /></td><td className="p-2"><input type="text" value={edicao.descricao ?? m?.item ?? ''} onChange={e => editarLinha(nomeAba, index, 'descricao', e.target.value)} className="w-full min-w-[280px] rounded border border-border bg-white px-1 py-1" /></td><td className="p-2"><select value={classificacaoAtual} onChange={e => editarLinha(nomeAba, index, 'classificacao', e.target.value)} className="w-full min-w-[210px] rounded border border-border bg-white px-1 py-1"><option value="">Selecione a classificação</option>{classificacoes.map(c => <option key={c} value={c}>{c}</option>)}</select></td><td className="p-2"><select value={edicao.plano ?? m?.planoContas ?? ''} onChange={e => editarLinha(nomeAba, index, 'plano', e.target.value)} disabled={!classificacaoAtual} className="w-full min-w-[250px] rounded border border-border bg-white px-1 py-1 disabled:bg-muted"><option value="">{classificacaoAtual ? 'Selecione o plano' : 'Escolha a classificação'}</option>{planos.map(p => <option key={p.codigo} value={p.nome}>{p.codigo} - {p.nome}</option>)}</select></td><td className="p-2"><input type="text" value={edicao.filial ?? m?.filial ?? ''} onChange={e => editarLinha(nomeAba, index, 'filial', e.target.value)} placeholder="Filial" className="w-[210px] rounded border border-border bg-white px-1 py-1" /></td><td className="p-2"><input type="text" inputMode="decimal" value={edicao.valor ?? (m ? m.valor.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '')} onChange={e => editarLinha(nomeAba, index, 'valor', e.target.value)} className="w-[120px] rounded border border-border bg-white px-1 py-1 text-right" /></td></tr>; })}</tbody></table></div></div>
      {importado > 0 && <div className="bg-green-50 border border-green-200 rounded-lg p-3 flex gap-2 text-sm text-green-800"><CheckCircle className="w-4 h-4" />{importado} lançamentos importados. Eles estão disponíveis em Contas a Pagar para conferência e classificação.</div>}
      <button onClick={importar} className="bg-primary text-primary-foreground px-6 py-2.5 rounded-lg text-sm font-medium hover:bg-primary/90 flex items-center gap-2"><Upload className="w-4 h-4" /> Importar lançamentos</button>
    </>}
  </div>;
}
