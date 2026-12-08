'use client';
import { useState, useCallback, useMemo } from 'react';
import { useStore } from '@/lib/store';
import { classificarMovimento } from '@/lib/classificador';
import { generateId } from '@/lib/utils';
import { parseCsvText, parsePdfFile, normalizarDataExtrato, valorExtrato, lerTextoDeArquivo } from '@/lib/extrato-parser';
import { Upload, FileText, CheckCircle, AlertTriangle, ArrowRight, X } from 'lucide-react';
import type { Movimento } from '@/lib/types';

type Step = 'upload' | 'conferir' | 'classificar' | 'validacao';

export function ImportarExtratos() {
  const [step, setStep] = useState<Step>('upload');
  const [file, setFile] = useState<File | null>(null);
  const [parsedRows, setParsedRows] = useState<any[]>([]);
  const [classified, setClassified] = useState<Movimento[]>([]);
  const [empresa, setEmpresa] = useState('');
  const [filial, setFilial] = useState('');
  const [conta, setConta] = useState('');
  const [contaNumero, setContaNumero] = useState('');
  const [erro, setErro] = useState('');
  const [ignoradosZerados, setIgnoradosZerados] = useState(0);
  const { empresas, bancos, planoDespesas, planoReceitas, addMovimentos, addAtividade } = useStore();

  const classificacoes = useMemo(() => [...new Set([
    'RECEITAS', 'REPASSES ( C )', 'REPASSES ( D )',
    ...(planoDespesas ?? []).map((p: any) => p.categoria),
    ...(planoReceitas ?? []).map((p: any) => p.categoria),
    ...classified.map(m => m.classificacao),
  ].filter(Boolean).filter(c => String(c).toUpperCase() !== 'RATEIOS (RECEITAS)'))].sort((a, b) => String(a).localeCompare(String(b), 'pt-BR')), [planoDespesas, planoReceitas, classified]);

  const planosDaClassificacao = (classificacao: string) => {
    const cl = String(classificacao ?? '').toUpperCase();
    if (!cl) return [] as any[];
    const codigoPorClassificacao: Record<string, string> = {
      'RECEITAS': '1.1',
      'REPASSES ( C )': '1.3',
      'CUSTOS COM VEICULOS': '2.1',
      'CUSTOS DOS PRODUTOS E INSU.': '2.2',
      'CUSTOS TRABALHISTAS': '2.3',
      'DESPESAS FINANCEIRAS': '2.4',
      'DESPESAS TRIBUTÁRIAS': '2.5',
      'OUTRAS DESPESAS C/ IMÓVEIS': '2.6',
      'OUTRAS DESPESAS OPERACIONAIS': '2.7',
      'RETIRADAS DOS SÓCIOS': '2.8',
      'PARCELAMENTOS': '2.9',
      'REPASSES ( D )': '2.10',
    };
    const codigo = codigoPorClassificacao[cl];
    const catalogo = codigo?.startsWith('1.') ? (planoReceitas ?? []) : (planoDespesas ?? []);
    const vistos = new Set<string>();
    return catalogo
      .filter((p: any) => {
        const pCodigo = String(p.codigo ?? '');
        return codigo ? (pCodigo === codigo || pCodigo.startsWith(`${codigo}.`)) : String(p.categoria ?? '').toUpperCase() === cl;
      })
      .filter((p: any) => {
        const chave = p.codigo ? String(p.codigo).trim() : `nome::${String(p.nome ?? '').trim().toUpperCase()}`;
        if (vistos.has(chave)) return false;
        vistos.add(chave);
        return true;
      })
      .sort((a: any, b: any) => String(a.codigo ?? '').localeCompare(String(b.codigo ?? ''), undefined, { numeric: true }));
  };

  const planoExibicao = (movimento: Movimento) => {
    const plano = planosDaClassificacao(movimento.classificacao).find((p: any) => p.nome === movimento.planoContas);
    return plano ? `${plano.codigo} - ${plano.nome}` : (movimento.planoContas || '');
  };

  const planoSelecionado = (classificacao: string, valor: string) => {
    const plano = planosDaClassificacao(classificacao).find((p: any) => `${p.codigo} - ${p.nome}` === valor || p.nome === valor);
    return plano?.nome ?? valor;
  };

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    const f = e.dataTransfer?.files?.[0];
    if (f) { setFile(f); setErro(''); }
  }, []);

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target?.files?.[0];
    if (f) { setFile(f); setErro(''); }
  };

  const processFile = async () => {
    if (!file) return;
    setErro('');
    try {
      const extensao = file.name.toLowerCase().split('.').pop();
      if (extensao !== 'pdf' && extensao !== 'csv') throw new Error('Formato não suportado nesta versão. Utilize um extrato PDF ou CSV.');
      const result = extensao === 'pdf' ? await parsePdfFile(file) : parseCsvText(await lerTextoDeArquivo(file));
      if (!result.rows.length) throw new Error('Nenhuma operação encontrada antes de Lançamentos Futuros ou TOTAL.');
      if (result.empresa) setEmpresa(result.empresa);
      if (result.filial) setFilial(result.filial);
      if (result.conta) setConta(result.conta);
      if (result.contaNumero) setContaNumero(result.contaNumero);
      setParsedRows(result.rows);
      setStep('conferir');
    } catch (err) {
      console.error('Error parsing file:', err);
      setErro(err instanceof Error ? err.message : 'Não foi possível ler o extrato. Verifique o arquivo e tente novamente.');
    }
  };

  const classificar = () => {
    const movsBrutos: Movimento[] = parsedRows.map((row, i) => {
      const get = (...keys: string[]) => keys.map(key => row[key]).find(value => value !== undefined && value !== '') ?? '';
      const historico = get('item', 'LANCAMENTO', 'HISTORICO', 'DESCRICAO', 'lançamento');
      const credito = get('CREDITO', 'CRÉDITO');
      const debito = get('DEBITO', 'DÉBITO');
      const valorStr = get('valor', 'VALOR') || credito || debito;
      const valor = valorExtrato(valorStr);
      const fluxo = get('fluxo', 'FLUXO') === 'SAÍDA' || (debito && !credito) ? 'SAÍDA' : valor >= 0 ? 'ENTRADA' : 'SAÍDA';
      const result = classificarMovimento(historico, fluxo as any, contaNumero || conta);
      const data = normalizarDataExtrato(get('dataLancamento', 'DATA', 'Data', 'Data De Vencimento') || new Date().toISOString().split('T')[0]);
      return {
        id: generateId() + i,
        dataLancamento: data,
        dataVencimento: data,
        classificacao: result.classificacao,
        planoContas: result.planoContas,
        item: historico ? `${historico} - ${result.planoContas || fluxo}` : (result.planoContas || fluxo),
        formaPagamento: fluxo,
        banco: conta || 'Importado',
        centroCusto: result.centroCusto,
        filial: filial || 'Importado',
        valor: Math.abs(valor),
        dataPagamento: data,
        origem: 'extrato' as const,
        empresaNome: empresa || undefined,
        status: 'pendente' as const,
        lote: `LOTE-${Date.now()}`,
      };
    });
    const validos = movsBrutos.filter(m => Number.isFinite(m.valor) && Math.abs(m.valor) > 0);
    setIgnoradosZerados(movsBrutos.length - validos.length);
    setClassified(validos);
    setStep('classificar');
  };

  const atualizarClassificado = (id: string, campo: 'classificacao' | 'planoContas', valor: string) => {
    setClassified(atual => atual.map(m => {
      if (m.id !== id) return m;
      if (campo !== 'classificacao') return { ...m, planoContas: valor };
      const planosValidos = planosDaClassificacao(valor);
      const planoAtualContinuaValido = planosValidos.some((p: any) => p.nome === m.planoContas);
      return { ...m, classificacao: valor, planoContas: planoAtualContinuaValido ? m.planoContas : '' };
    }));
  };

  const enviarValidacao = () => {
    addMovimentos(classified);
    addAtividade({
      tipo: 'importacao',
      descricao: `Importação: ${file?.name ?? 'arquivo'}`,
      data: new Date().toISOString().split('T')[0],
      conta: conta || 'Importado',
      quantidade: classified.length,
      status: 'Aguardando validação',
    });
    setStep('validacao');
  };

  const reset = () => {
    setFile(null); setParsedRows([]); setClassified([]); setContaNumero(''); setIgnoradosZerados(0); setErro(''); setStep('upload');
  };

  const steps = [
    { id: 'upload', label: 'Selecionar arquivo' },
    { id: 'conferir', label: 'Conferir leitura' },
    { id: 'classificar', label: 'Classificar' },
    { id: 'validacao', label: 'Enviar para validação' },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight flex items-center gap-2">
          <Upload className="w-6 h-6 text-primary" /> Importar Extratos
        </h1>
        <p className="text-sm text-muted-foreground mt-1">Importe extratos bancários em CSV ou PDF. A empresa, filial e conta são identificadas automaticamente quando o arquivo contém o número da conta.</p>
      </div>

      {/* Stepper */}
      <div className="flex items-center gap-2 overflow-x-auto pb-2">
        {steps.map((s, i) => (
          <div key={s.id} className="flex items-center gap-2">
            <div className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium whitespace-nowrap
              ${step === s.id ? 'bg-primary text-primary-foreground' : steps.indexOf(steps.find(x => x.id === step)!) > i ? 'bg-green-100 text-green-700' : 'bg-muted text-muted-foreground'}`}>
              <span>{i + 1}</span>
              <span>{s.label}</span>
            </div>
            {i < steps.length - 1 && <ArrowRight className="w-4 h-4 text-muted-foreground flex-shrink-0" />}
          </div>
        ))}
      </div>

      {/* Step: Upload */}
      {step === 'upload' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <select value={empresa} onChange={e => setEmpresa(e.target.value)} className="text-sm border border-border rounded-lg px-3 py-2 bg-white">
              <option value="">Selecione a empresa</option>
              {(empresas ?? []).map((e: any) => <option key={e.id} value={e.nome}>{e.nome}</option>)}
            </select>
            <input type="text" placeholder="Filial" value={filial} onChange={e => setFilial(e.target.value)} className="text-sm border border-border rounded-lg px-3 py-2 bg-white" />
            <select value={conta} onChange={e => setConta(e.target.value)} className="text-sm border border-border rounded-lg px-3 py-2 bg-white">
              <option value="">Selecione a conta</option>
              {(bancos ?? []).map((b: any) => <option key={b.id} value={b.nome}>{b.nome}</option>)}
            </select>
          </div>

          <div
            onDragOver={e => e.preventDefault()} onDrop={handleDrop}
            className="border-2 border-dashed border-border rounded-xl p-12 text-center hover:border-primary/50 transition cursor-pointer"
            onClick={() => document.getElementById('file-input')?.click()}
          >
            <Upload className="w-10 h-10 text-muted-foreground mx-auto mb-3" />
            <p className="text-sm font-medium">Arraste o arquivo aqui ou clique para selecionar</p>
            <p className="text-xs text-muted-foreground mt-1">CSV ou PDF</p>
            <input id="file-input" type="file" accept=".csv,.pdf,application/pdf" className="hidden" onChange={handleFileSelect} />
          </div>

          {file && (
            <div className="flex items-center gap-3 bg-muted/50 rounded-lg p-3">
              <FileText className="w-5 h-5 text-primary" />
              <div className="flex-1">
                <p className="text-sm font-medium">{file.name}</p>
                <p className="text-xs text-muted-foreground">{(file.size / 1024).toFixed(1)} KB</p>
              </div>
              <button onClick={() => setFile(null)} className="p-1 hover:bg-muted rounded"><X className="w-4 h-4" /></button>
            </div>
          )}

          {erro && <div className="bg-red-50 border border-red-200 rounded-lg p-3 flex items-start gap-2 text-sm text-red-800"><AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0" /><span>{erro}</span></div>}

          <button onClick={processFile} disabled={!file} className="bg-primary text-primary-foreground px-6 py-2.5 rounded-lg text-sm font-medium disabled:opacity-50 hover:bg-primary/90 transition">
            Processar Arquivo
          </button>
        </div>
      )}

      {/* Step: Conferir */}
      {step === 'conferir' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="bg-card rounded-lg p-3 border shadow-sm"><p className="text-xs text-muted-foreground">Linhas lidas</p><p className="text-lg font-bold">{parsedRows.length}</p></div>
            <div className="bg-card rounded-lg p-3 border shadow-sm"><p className="text-xs text-muted-foreground">Arquivo</p><p className="text-sm font-medium truncate">{file?.name}</p></div>
          </div>
          <div className="bg-card rounded-xl border overflow-hidden">
            <div className="overflow-x-auto max-h-[400px]">
              <table className="w-full text-xs">
                <thead className="bg-muted/50 sticky top-0">
                  <tr>{Object.keys(parsedRows?.[0] ?? {}).map(h => <th key={h} className="text-left py-2 px-2 font-medium whitespace-nowrap">{h}</th>)}</tr>
                </thead>
                <tbody>
                  {parsedRows.map((r, i) => (
                    <tr key={i} className="border-t border-border/50 hover:bg-muted/30">
                      {Object.entries(r).map(([key, v]: [string, any], j) => (
                        <td key={j} className="py-1.5 px-2" title={String(v ?? '')}>
                          <div className={key === 'LANCAMENTO' || key === 'HISTORICO' || key === 'DESCRICAO' ? 'max-w-[400px]' : 'max-w-[120px]'}>
                            <span className={key === 'LANCAMENTO' || key === 'HISTORICO' || key === 'DESCRICAO' ? '' : 'line-clamp-1'}>{String(v ?? '')}</span>
                          </div>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <div className="flex gap-3">
            <button onClick={reset} className="px-4 py-2 rounded-lg text-sm border border-border hover:bg-muted transition">Voltar</button>
            <button onClick={classificar} className="bg-primary text-primary-foreground px-6 py-2 rounded-lg text-sm font-medium hover:bg-primary/90 transition">Classificar</button>
          </div>
        </div>
      )}

      {/* Step: Classificar */}
      {step === 'classificar' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="bg-card rounded-lg p-3 border shadow-sm"><p className="text-xs text-muted-foreground">Movimentos</p><p className="text-lg font-bold">{classified.length}</p></div>
            <div className="bg-green-50 rounded-lg p-3 border border-green-200 shadow-sm">
              <p className="text-xs text-green-700">Classificados</p>
              <p className="text-lg font-bold text-green-700">{classified.filter(m => m.classificacao).length}</p>
            </div>
            <div className="bg-amber-50 rounded-lg p-3 border border-amber-200 shadow-sm">
              <p className="text-xs text-amber-700">Sem classificação</p>
              <p className="text-lg font-bold text-amber-700">{classified.filter(m => !m.classificacao).length}</p>
            </div>
            {ignoradosZerados > 0 && <div className="bg-slate-50 rounded-lg p-3 border border-slate-200 shadow-sm"><p className="text-xs text-slate-600">Zerados ignorados</p><p className="text-lg font-bold text-slate-700">{ignoradosZerados}</p></div>}
          </div>
          <div className="bg-card rounded-xl border overflow-hidden">
            <div className="overflow-x-auto max-h-[400px]">
              <table className="w-full text-xs">
                <thead className="bg-muted/50 sticky top-0">
                  <tr>
                    <th className="text-left py-2 px-2 font-medium whitespace-nowrap">Vencimento</th>
                    <th className="text-left py-2 px-2 font-medium whitespace-nowrap">Classificação</th>
                    <th className="text-left py-2 px-2 font-medium whitespace-nowrap">Plano de contas</th>
                    <th className="text-left py-2 px-2 font-medium whitespace-nowrap">Descrição</th>
                    <th className="text-left py-2 px-2 font-medium whitespace-nowrap">Forma de pagamento</th>
                    <th className="text-left py-2 px-2 font-medium whitespace-nowrap">Banco</th>
                    <th className="text-left py-2 px-2 font-medium whitespace-nowrap">C. de custo</th>
                    <th className="text-left py-2 px-2 font-medium whitespace-nowrap">Filial</th>
                    <th className="text-right py-2 px-2 font-medium whitespace-nowrap">Valor</th>
                    <th className="text-left py-2 px-2 font-medium whitespace-nowrap">Data de pagamento</th>
                  </tr>
                </thead>
                <tbody>
                  {classified.map((m, i) => (
                    <tr key={i} className={`border-t border-border/50 transition ${!m.classificacao || !m.planoContas ? 'bg-red-50/70 hover:bg-red-100' : 'hover:bg-muted/30'}`}>
                      <td className="py-1.5 px-2 font-mono whitespace-nowrap">{m.dataVencimento}</td>
                      <td className="py-1.5 px-2"><input list="classificacoes-extrato" value={m.classificacao || ''} onChange={e => atualizarClassificado(m.id, 'classificacao', e.target.value)} placeholder="Digite ou selecione" className="w-52 rounded border border-border bg-white px-1.5 py-1 text-xs" /></td>
                      <td className="py-1.5 px-2"><input list={`planos-extrato-${m.id}`} value={planoExibicao(m)} onChange={e => atualizarClassificado(m.id, 'planoContas', planoSelecionado(m.classificacao, e.target.value))} disabled={!m.classificacao} placeholder={m.classificacao ? 'Digite ou selecione' : 'Escolha a classificação'} className="w-56 rounded border border-border bg-white px-1.5 py-1 text-xs disabled:bg-muted" /></td>
                      <td className="py-1.5 px-2" title={m.item}>
                        <div className="max-w-[350px]">{m.item}</div>
                      </td>
                      <td className="py-1.5 px-2 whitespace-nowrap">{m.formaPagamento}</td>
                      <td className="py-1.5 px-2">{m.banco}</td>
                      <td className="py-1.5 px-2">{m.centroCusto || '—'}</td>
                      <td className="py-1.5 px-2">{m.filial}</td>
                      <td className="py-1.5 px-2 text-right font-mono whitespace-nowrap">{m.valor?.toFixed(2)}</td>
                      <td className="py-1.5 px-2 font-mono whitespace-nowrap">{m.dataPagamento}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <datalist id="classificacoes-extrato">{classificacoes.map(classificacao => <option key={classificacao} value={classificacao} />)}</datalist>
              {classified.map(m => <datalist key={`lista-plano-${m.id}`} id={`planos-extrato-${m.id}`}>{planosDaClassificacao(m.classificacao).map((plano: any) => <option key={`${plano.codigo}-${plano.nome}`} value={`${plano.codigo} - ${plano.nome}`} />)}</datalist>)}
            </div>
          </div>
          <div className="space-y-2">
            {classified.filter(m => !m.classificacao).length > 0 && (
              <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 flex items-start gap-2">
                <svg className="w-4 h-4 text-blue-600 mt-0.5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                <div className="text-sm text-blue-800">
                  <p className="font-medium mb-1">Classificação opcional</p>
                  <p>Você pode classificar agora nas colunas editáveis ou deixar em branco e enviar para validação. Depois será possível classificar na tela <strong>Contas a Pagar</strong> ou <strong>Receitas</strong>.</p>
                </div>
              </div>
            )}
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 mt-0.5 flex-shrink-0" />
              <p className="text-sm text-amber-800">Os movimentos serão enviados para <strong>validação</strong>. Nenhum lançamento será publicado automaticamente.</p>
            </div>
          </div>
          <div className="flex gap-3">
            <button onClick={() => setStep('conferir')} className="px-4 py-2 rounded-lg text-sm border border-border hover:bg-muted transition">Voltar</button>
            <button onClick={enviarValidacao} className="bg-primary text-primary-foreground px-6 py-2 rounded-lg text-sm font-medium hover:bg-primary/90 transition">Enviar para Validação</button>
          </div>
        </div>
      )}

      {/* Step: Validação */}
      {step === 'validacao' && (
        <div className="text-center py-12 space-y-4">
          <CheckCircle className="w-16 h-16 text-green-600 mx-auto" />
          <h2 className="text-xl font-bold">Lote enviado para validação!</h2>
          <p className="text-muted-foreground">{classified.length} movimentos aguardam aprovação na tela de Conciliação.</p>
          <button onClick={reset} className="bg-primary text-primary-foreground px-6 py-2.5 rounded-lg text-sm font-medium hover:bg-primary/90 transition mt-4">Importar outro arquivo</button>
        </div>
      )}
    </div>
  );
}
