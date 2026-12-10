'use client';
// Exportação para o Google Sheets (Configurações, só administrador): configuração, "Atualizar agora", "Reprocessar mês…"
// e o histórico de execuções. Nunca mostra a credencial: só diz se ela está configurada.
import { useEffect, useState } from 'react';
import { useServerFn } from '@tanstack/react-start';
import { toast } from 'sonner';
import { Loader2, RefreshCw, Save } from 'lucide-react';
import { rodarProgramacaoSisgpAgora, salvarModoProgramacaoSisgpAgora, lerExportacaoSheets, lerHistoricoExportacaoSheets, salvarExportacaoSheets, iniciarExportacaoSheets, exportarAbaSheets, importarReceitasSisgpAgora, importarDespesasSisgpAgora, salvarUsuariosBloqueadosDespesas, trocarPlanoDespesaSisgpAgora } from '@/lib/exportacao-sheets.functions';
import { TAMANHO_PAGINA_MAIS, TAMANHO_PRIMEIRA_PAGINA, type TipoHistorico } from '@/lib/historico-paginas';
import type { ResultadoProgramacaoSisgp } from '@/lib/programacao-sisgp-run';
import type { ResultadoDespesasSisgp } from '@/lib/despesas-sisgp-run';
import { ROTULO_IGNORADA, ROTULO_PENDENCIA_DESPESA, ROTULO_JA_NO_APP } from '@/lib/despesas-sisgp';
import type { ResultadoReceitasSisgp } from '@/lib/receitas-sisgp-run';
import { ROTULO_PENDENCIA, contarPendencias } from '@/lib/receitas-sisgp-sync';
import { competenciaDoMes, nomePlanilha, NOMES_MESES, type MesRef } from '@/lib/exportacao-sheets';
import type { ModoProgramacaoSisgp } from '@/lib/programacao-sisgp-run';
import { EMPRESAS_SISGP_PADRAO, textoQuemLancou } from '@/lib/sisgp';
import { textoMudancaSisgp } from '@/lib/sisgp-alteracoes';
import { formatarDataHoraBrasilia, type CamposPlanilhaSisgp } from '@/lib/planilha-sisgp-parada';
/** Rótulos das ações da Programação SISGP no histórico. */
const ROTULO_ACAO_PROGRAMACAO: Record<string, string> = { criar: 'criar', atualizar: 'atualizar', cancelar: 'cancelar', vincular: 'vincular (Dinheiro)', pagar: 'pagar (tesouraria)', corrigir_baixa: 'corrigir baixa (sincronização)', desfazer_pagamento: 'desfazer pagamento', restaurar: 'restaurar', duplicado: 'possível duplicado', atualizar_descricao: 'descrição do SISGP' };
import type { ResultadoExportacao } from '@/lib/exportacao-sheets-run';

type Estado = Awaited<ReturnType<typeof lerExportacaoSheets>>;

/** Mensagem quando a resposta não chega ou vem vazia (a exportação pode ter terminado; o histórico mostra). */
export const TEXTO_DEMORA_EXPORTACAO = 'A exportação demorou mais que o esperado; confira o histórico em instantes.';
const ROTULO_STATUS: Record<string, string> = { em_andamento: 'em andamento', interrompida: 'interrompida', ja_em_andamento: 'já em andamento' };
/** Erro de rede, de tempo ou de resposta: a tela pede para conferir o histórico, sem mostrar erro de JavaScript. */
const ehFalhaDeRede = (e: unknown) => !(e instanceof Error) || e instanceof TypeError || /fetch|network|failed|timeout|abort|demor|tempo/i.test(e.message);

export function ExportacaoSheetsAdmin({ isAdmin }: { isAdmin: boolean }) {
  const ler = useServerFn(lerExportacaoSheets);
  const salvar = useServerFn(salvarExportacaoSheets);
  const iniciarExportacao = useServerFn(iniciarExportacaoSheets);
  const exportarAba = useServerFn(exportarAbaSheets);
  const importarReceitas = useServerFn(importarReceitasSisgpAgora);
  const importarDespesas = useServerFn(importarDespesasSisgpAgora);
  const salvarBloqueados = useServerFn(salvarUsuariosBloqueadosDespesas);
  const trocarPlanoDespesa = useServerFn(trocarPlanoDespesaSisgpAgora);
  const salvarModoProg = useServerFn(salvarModoProgramacaoSisgpAgora);
  const rodarProg = useServerFn(rodarProgramacaoSisgpAgora);
  const lerHistorico = useServerFn(lerHistoricoExportacaoSheets);
  const buscarMais = (tipo: TipoHistorico, offset: number, limite: number) => lerHistorico({ data: { tipo, offset, limite } }) as Promise<{ itens: any[]; temMais: boolean }>;
  const [modoProg, setModoProg] = useState<ModoProgramacaoSisgp>('simulacao');
  const [bloquearProg, setBloquearProg] = useState(false);
  const [bloqueadosTexto, setBloqueadosTexto] = useState('');
  const [estado, setEstado] = useState<Estado | null>(null);
  const [form, setForm] = useState<Estado['config'] | null>(null);
  const [emailsTexto, setEmailsTexto] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [escopoRodada, setEscopoRodada] = useState<'diario' | 'completa'>('diario');
  // Exportação em curso (a requisição aguarda até o fim): a tela mostra o aviso e segura os botões.
  const [exportando, setExportando] = useState(false);
  // Progresso da exportação em etapas (uma aba por chamada): a aba em curso e quantas já foram.
  const [progresso, setProgresso] = useState<{ aba: string; n: number; total: number } | null>(null);
  const [ano, setAno] = useState(String(new Date().getFullYear()));
  const [mes, setMes] = useState(String(new Date().getMonth() + 1));
  const [ultimo, setUltimo] = useState<ResultadoExportacao | null>(null);
  // Receitas SISGP: mês escolhido (AAAA-MM), começando no mês atual, e o resultado da última importação.
  const [mesReceitas, setMesReceitas] = useState(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; });
  const [mesDespesas, setMesDespesas] = useState(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; });
  const [resultadoSimulacao, setResultadoSimulacao] = useState<ResultadoDespesasSisgp | null>(null);
  const [resultadoReceitas, setResultadoReceitas] = useState<ResultadoReceitasSisgp | null>(null);

  const carregar = async () => {
    try {
      const r = await ler({});
      setEstado(r); setForm(r.config); setEmailsTexto(r.config.emails.join(', ')); setBloqueadosTexto(r.usuariosBloqueados.join(', ')); setModoProg(r.modoProgramacao); setBloquearProg(r.configProgramacao?.bloquearManualAnalistas ?? false);
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível carregar a exportação.'); }
  };
  useEffect(() => { if (isAdmin) void carregar(); }, [isAdmin]); // eslint-disable-line react-hooks/exhaustive-deps


  if (!isAdmin) return null;
  if (!estado || !form) return <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="w-4 h-4 animate-spin" /> Carregando…</div>;

  const mesAtual: MesRef = { ano: Number(ano), mes: Number(mes) };
  const emails = emailsTexto.split(/[,;\s]+/).map(e => e.trim()).filter(Boolean);

  const salvarForm = async () => {
    setOcupado(true);
    try {
      await salvar({ data: { ...form, emails } });
      toast.success('Configuração salva.');
      await carregar();
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível salvar.'); }
    finally { setOcupado(false); }
  };

  const executar = async (mesPedido?: MesRef) => {
    setOcupado(true);
    setExportando(true);
    try {
      // Etapa 1: registra o início e recebe a lista de abas. Etapa 2: uma aba por chamada, com o progresso na tela.
      const inicio = await iniciarExportacao({ data: mesPedido ? { ano: mesPedido.ano, mes: mesPedido.mes } : {} });
      if (!inicio || typeof inicio !== 'object') { toast.info(TEXTO_DEMORA_EXPORTACAO); await carregar(); return; }
      if (!inicio.ok) {
        if (inicio.resultado.status === 'ja_em_andamento') toast.info(inicio.resultado.erro ?? 'Já há uma exportação em andamento para esta planilha.');
        else toast.error(inicio.resultado.erro ?? 'Não foi possível iniciar a exportação.');
        await carregar();
        return;
      }
      let final: ResultadoExportacao | null = null;
      for (let i = 0; i < inicio.abas.length; i++) {
        const aba = inicio.abas[i]!;
        setProgresso({ aba, n: i + 1, total: inicio.abas.length });
        const x = await exportarAba({ data: { execucaoId: inicio.execucaoId, ano: inicio.ano, mes: inicio.mes, aba } });
        final = x.resultado;
        setUltimo(x.resultado);
        if (x.concluida) break;
      }
      if (final?.status === 'ok') toast.success(`Planilha ${final.planilha} atualizada.`);
      else toast.error(final?.erro ?? `Atualização ${final?.status ?? 'sem resultado'}: veja o histórico.`);
      await carregar();
    } catch (e) {
      if (ehFalhaDeRede(e)) toast.info(TEXTO_DEMORA_EXPORTACAO);
      else toast.error((e as Error).message);
      await carregar();
    }
    finally { setOcupado(false); setExportando(false); setProgresso(null); }
  };

  return (
    <div className="space-y-5 text-sm" data-exportacao-sheets>
      <p className="text-muted-foreground">
        Credencial do Google: {estado.credencialConfigurada ? 'configurada' : <strong className="text-red-700">não configurada (segredo GOOGLE_SERVICE_ACCOUNT_JSON)</strong>}.
        {' '}Planilha do mês atual: <strong>{nomePlanilha(form.nomeBase, mesAtual, form.sufixo)}</strong> (a ser conferida pelo nome).
      </p>
      <div className="grid gap-3 md:grid-cols-2">
        <label className="flex items-center gap-2"><input type="checkbox" checked={form.ativo} onChange={e => setForm({ ...form, ativo: e.target.checked })} data-exportacao-ativo /> Exportação automática ligada</label>
        <label className="space-y-1"><span className="block">Nome base da planilha</span>
          <input className="field w-full" value={form.nomeBase} onChange={e => setForm({ ...form, nomeBase: e.target.value })} aria-label="Nome base da planilha" /></label>
        <label className="space-y-1"><span className="block">Sufixo (para rodar em paralelo)</span>
          <input className="field w-full" value={form.sufixo} onChange={e => setForm({ ...form, sufixo: e.target.value })} aria-label="Sufixo" /></label>
        <label className="space-y-1"><span className="block">Id da planilha (opcional, sem procurar pelo nome)</span>
          <input className="field w-full" value={form.planilhaId} onChange={e => setForm({ ...form, planilhaId: e.target.value })} aria-label="Id da planilha" /></label>
        <label className="space-y-1 md:col-span-2"><span className="block">E-mails para compartilhar (editor), separados por vírgula</span>
          <input className="field w-full" value={emailsTexto} onChange={e => setEmailsTexto(e.target.value)} aria-label="E-mails" /></label>
        <label className="space-y-1"><span className="block">Início da janela (São Paulo)</span>
          <input type="time" className="field" value={form.janela.inicio} onChange={e => setForm({ ...form, janela: { ...form.janela, inicio: e.target.value } })} aria-label="Início da janela" /></label>
        <label className="space-y-1"><span className="block">Fim da janela (de hora em hora)</span>
          <input type="time" className="field" value={form.janela.fim} onChange={e => setForm({ ...form, janela: { ...form.janela, fim: e.target.value } })} aria-label="Fim da janela" /></label>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <button type="button" onClick={() => void salvarForm()} disabled={ocupado} className="px-3 py-2 rounded-lg border flex items-center gap-2 disabled:opacity-50"><Save className="w-4 h-4" /> Salvar configuração</button>
        <button type="button" onClick={() => void executar()} disabled={ocupado || !estado.credencialConfigurada} className="px-3 py-2 rounded-lg bg-primary text-primary-foreground flex items-center gap-2 disabled:opacity-50" data-atualizar-agora>
          {ocupado ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />} Atualizar agora
        </button>
        <div className="flex items-end gap-2" data-reprocessar-mes>
          <label className="space-y-1"><span className="block text-xs">Ano</span><input type="number" className="field w-24" value={ano} onChange={e => setAno(e.target.value)} aria-label="Ano" /></label>
          <label className="space-y-1"><span className="block text-xs">Mês</span>
            <select className="field" value={mes} onChange={e => setMes(e.target.value)} aria-label="Mês">
              {NOMES_MESES.map((n, i) => <option key={n} value={i + 1}>{n}</option>)}
            </select></label>
          <button type="button" onClick={() => void executar(mesAtual)} disabled={ocupado || !estado.credencialConfigurada} className="px-3 py-2 rounded-lg border disabled:opacity-50">Reprocessar mês…</button>
        </div>
      </div>
      {exportando && <p role="status" className="text-sm text-muted-foreground" data-exportando>{progresso ? `Exportando ${progresso.aba} (${progresso.n} de ${progresso.total})…` : 'Iniciando a exportação…'}</p>}
      <p className="text-xs text-muted-foreground">Reprocessar atualiza só as abas de dados (ANALITICO, Em aberto, RETIRADAS e Receitas IXC) de uma planilha que já existe. Não cria planilha nem mexe em histórico ou comparativo.</p>

      {ultimo && (
        <div className="border rounded-lg p-3 space-y-1" data-ultimo-resultado>
          <strong>{ultimo.planilha}</strong> — {competenciaDoMes({ ano: Number(ano), mes: Number(mes) })} — {ultimo.status}
          {ultimo.erro && <p className="text-red-700">{ultimo.erro}</p>}
        </div>
      )}

      <div className="space-y-2 border-t pt-4" data-receitas-sisgp>
        <h3 className="font-medium">Receitas SISGP (aba "Receitas Sisgp" da planilha do mês)</h3>
        <p className="text-xs text-muted-foreground">Importa só dinheiro e depósito (sem sangria, sem X/E). Nada é removido: o que sumiu da aba ou virou X/E fica como pendência, para o analista decidir.</p>
        <div className="flex flex-wrap items-end gap-2">
          <label className="space-y-1"><span className="block text-xs">Mês</span>
            <input type="month" className="field" value={mesReceitas} onChange={e => setMesReceitas(e.target.value)} aria-label="Mês das receitas SISGP" data-mes-receitas />
          </label>
          <button type="button" disabled={ocupado || !estado.credencialConfigurada || !/^\d{4}-\d{2}$/.test(mesReceitas)} className="px-3 py-2 rounded-lg border disabled:opacity-50" data-importar-receitas-agora
            onClick={async () => {
              const [ano, mesNum] = mesReceitas.split('-').map(Number);
              setOcupado(true);
              setResultadoReceitas(null);
              try {
                const r = await importarReceitas({ data: { ano, mes: mesNum } }) as ResultadoReceitasSisgp;
                setResultadoReceitas(r);
                if (r.status === 'erro' || r.status === 'aviso') toast.error(r.erro ?? r.aviso ?? 'Nada foi importado.');
                else toast.success(`Receitas SISGP de ${r.mes}: ${r.criadas} criada(s), ${r.jaExistentes} já existiam, ${r.totalPendencias} pendência(s).`);
                await carregar();
              } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível importar as receitas.'); }
              finally { setOcupado(false); }
            }}>Importar receitas SISGP do mês</button>
        </div>
        {resultadoReceitas && (
          <div className="border rounded-lg p-3 space-y-1 text-xs" data-resultado-receitas>
            <strong>{resultadoReceitas.planilha}</strong> — {resultadoReceitas.mes} — {resultadoReceitas.status}
            <p>Criadas: {resultadoReceitas.criadas} · Já existiam: {resultadoReceitas.jaExistentes} · Pendências: {resultadoReceitas.totalPendencias}</p>
            {resultadoReceitas.aviso && <p className="text-amber-800">{resultadoReceitas.aviso}</p>}
            {resultadoReceitas.erro && <p className="text-red-700">{resultadoReceitas.erro}</p>}
          </div>
        )}
        <SecaoHistorico id="receitas" titulo="Histórico de importações" tipo="receitas" atributo="data-receitas-execucao"
          itens={estado.receitasHistorico as ResultadoReceitasSisgp[]} temMais={(estado.historicoMais?.receitas ?? false)} buscarMais={buscarMais}
          resumo={resumoReceitas} detalhe={detalheReceitas} />
      </div>

      <div className="space-y-2 border-t pt-4" data-programacao-sisgp>
        <h3 className="font-medium">Programação SISGP automática (Contas a Pagar, aba "Programação Sisgp")</h3>
        <p className="text-xs text-muted-foreground">Roda no seu próprio endpoint agendado (não junto das receitas e das despesas), uma empresa por chamada. Em simulação nada é gravado: o histórico mostra o que faria.</p>
        <div className="flex flex-wrap items-end gap-2">
          <label className="space-y-1"><span className="block text-xs">Rodada</span>
            <select className="field" value={escopoRodada} onChange={e => setEscopoRodada(e.target.value as 'diario' | 'completa')} aria-label="Escopo da rodada da programação" data-escopo-programacao>
              <option value="diario">Diária (vence até o fim do mês seguinte)</option><option value="completa">Completa (a aba inteira)</option>
            </select></label>
        <button type="button" disabled={ocupado} className="px-3 py-2 rounded-lg border disabled:opacity-50" data-rodar-programacao onClick={async () => {
          setOcupado(true);
          try {
            for (const emp of EMPRESAS_SISGP_PADRAO) {
              const r = await rodarProg({ data: { empresa: emp, escopo: escopoRodada } }) as { status: string };
              toast.info(`${emp} (${escopoRodada === 'completa' ? 'completa' : 'diária'}): ${r.status}`);
              if (r.status === 'desligada') break;
            }
            toast.success('Programação rodada por empresa. Confira o histórico.');
            await carregar();
          } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível rodar a programação.'); }
          finally { setOcupado(false); }
        }}>Rodar agora</button>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="space-y-1"><span className="block text-xs">Modo</span>
            <select className="field" value={modoProg} onChange={e => setModoProg(e.target.value as ModoProgramacaoSisgp)} aria-label="Programação SISGP automática" data-modo-programacao>
              <option value="desligada">Desligada</option><option value="simulacao">Simulação</option><option value="ligada">Ligada</option>
            </select></label>
          <button type="button" disabled={ocupado} className="px-3 py-2 rounded-lg border disabled:opacity-50" data-salvar-modo-programacao onClick={async () => {
            setOcupado(true);
            try { await salvarModoProg({ data: { modo: modoProg, bloquearManualAnalistas: bloquearProg } }); toast.success('Configuração da programação salva.'); await carregar(); }
            catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível salvar o modo.'); }
            finally { setOcupado(false); }
          }}>Salvar modo</button>
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={bloquearProg} onChange={e => setBloquearProg(e.target.checked)} data-bloquear-programacao />
          Bloquear importação manual da Programação SISGP para analistas (só o administrador vê o modo em Importar Contas a Pagar)</label>
        <SecaoHistorico id="programacao" titulo="Histórico da programação" tipo="programacao" atributo="data-programacao-execucao"
          itens={estado.programacaoHistorico as ResultadoProgramacaoSisgp[]} temMais={(estado.historicoMais?.programacao ?? false)} buscarMais={buscarMais}
          resumo={resumoProgramacao} detalhe={detalheProgramacao} />
      </div>
      <div className="space-y-2 border-t pt-4" data-despesas-sisgp>
        <h3 className="font-medium">Despesas SISGP (aba "Despesas Sisgp" da planilha do mês)</h3>
        <p className="text-xs text-muted-foreground">Importa só saídas em dinheiro com "Abatimento título". Títulos da programação em aberto viram pagos (plano mantido); saídas já no caixa não são duplicadas. Nada é removido.</p>
        <div className="flex flex-wrap items-end gap-3">
          <label className="space-y-1 flex-1 min-w-[16rem]"><span className="block text-xs">Usuários bloqueados (não importados), separados por vírgula</span>
            <input className="field w-full" value={bloqueadosTexto} onChange={e => setBloqueadosTexto(e.target.value)} aria-label="Usuários bloqueados" data-usuarios-bloqueados /></label>
          <label className="space-y-1"><span className="block text-xs">Mês das despesas SISGP</span>
            <input type="month" className="field" value={mesDespesas} onChange={e => setMesDespesas(e.target.value)} aria-label="Mês das despesas SISGP" data-mes-despesas />
          </label>
          <button type="button" disabled={ocupado} className="px-3 py-2 rounded-lg border disabled:opacity-50" data-salvar-bloqueados
            onClick={async () => {
              setOcupado(true);
              try {
                await salvarBloqueados({ data: { usuarios: bloqueadosTexto.split(/[,;\s]+/).filter(Boolean) } });
                toast.success('Usuários bloqueados salvos.');
                await carregar();
              } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível salvar.'); }
              finally { setOcupado(false); }
            }}>Salvar bloqueados</button>
          <button type="button" disabled={ocupado || !estado.credencialConfigurada || !/^\d{4}-\d{2}$/.test(mesDespesas)} className="px-3 py-2 rounded-lg border disabled:opacity-50" data-simular-despesas
            onClick={async () => {
              const [ano, mesNum] = mesDespesas.split('-').map(Number);
              setOcupado(true);
              setResultadoSimulacao(null);
              try {
                const r = await importarDespesas({ data: { ano, mes: mesNum, simular: true } }) as ResultadoDespesasSisgp;
                setResultadoSimulacao(r);
                if (r.status === 'erro' || r.status === 'aviso') toast.error(r.erro ?? r.aviso ?? 'Nada foi simulado.');
                else toast.success(`Simulação de ${r.mes}: nada foi gravado.`);
              } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível simular as despesas.'); }
              finally { setOcupado(false); }
            }}>Simular despesas do mês (não grava)</button>
          <button type="button" disabled={ocupado || !estado.credencialConfigurada || !/^\d{4}-\d{2}$/.test(mesDespesas)} className="px-3 py-2 rounded-lg border disabled:opacity-50" data-importar-despesas-agora
            onClick={async () => {
              const [ano, mesNum] = mesDespesas.split('-').map(Number);
              setOcupado(true);
              try {
                const r = await importarDespesas({ data: { ano, mes: mesNum } }) as ResultadoDespesasSisgp;
                if (r.status === 'erro' || r.status === 'aviso') toast.error(r.erro ?? r.aviso ?? 'Nada foi importado.');
                else toast.success(`Despesas SISGP de ${r.mes}: ${r.criadas} criada(s), ${r.pagas} paga(s), ${r.jaExistentes} já existiam, ${r.totalARevisar} a revisar.`);
                await carregar();
              } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível importar as despesas.'); }
              finally { setOcupado(false); }
            }}>Importar despesas SISGP agora</button>
        </div>
        {resultadoSimulacao && (
          <div className="border rounded-lg p-3 space-y-2 text-xs" data-resultado-simulacao-despesas>
            <strong>Simulação (nada gravado)</strong> — {resultadoSimulacao.planilha} — {resultadoSimulacao.mes} — {resultadoSimulacao.status}
            {resultadoSimulacao.erro && <p className="text-red-700">{resultadoSimulacao.erro}</p>}
            {resultadoSimulacao.aviso && <p className="text-amber-800">{resultadoSimulacao.aviso}</p>}
            {resultadoSimulacao.porEmpresa && (
              <table className="w-full text-left" data-simulacao-por-empresa>
                <thead><tr><th>Empresa</th><th>Na planilha</th><th>Valor na planilha</th><th>Criaria</th><th>Valor a criar</th><th>Pagaria</th><th>Já no app</th><th>Possível duplicado</th><th>A mais pela regra do título</th></tr></thead>
                <tbody>{resultadoSimulacao.porEmpresa.map(e => (
                  <tr key={e.empresa} data-empresa-simulada={e.empresa}><td>{e.empresa}</td><td>{e.naPlanilha}</td><td>{e.valorPlanilha.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</td><td>{e.criar}</td><td>{e.valorCriar.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</td><td>{e.pagar}</td>
                    <td data-ja-no-app-simulado>{e.jaNoApp}
                      {(e.listaJaNoApp?.length ?? 0) > 0 && (
                        <details className="mt-1"><summary className="cursor-pointer">ver lista</summary>
                          <ul className="list-disc pl-4">{e.listaJaNoApp!.map(j => (
                            <li key={j.linhaId}>id {j.linhaId}{j.titulo ? ` · título ${j.titulo}` : ''} · {j.valor?.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) ?? '—'} · {j.data} → {j.idEncontrado} ({ROTULO_JA_NO_APP[j.motivo]}{j.detalhe ? `: ${j.detalhe}` : ''})</li>
                          ))}</ul>
                        </details>
                      )}
                    </td>
                    <td data-duplicados-simulados>{e.duplicados} · {e.valorDuplicados.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                      {e.duplicados > 0 && (
                        <details className="mt-1"><summary className="cursor-pointer">ver lista</summary>
                          <ul className="list-disc pl-4">{e.listaDuplicados.map(d => (
                            <li key={d.linhaId}>título {d.titulo ?? d.linhaId} · {d.valor?.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) ?? '—'} · {d.data} → lançamento {d.idEncontrado}{d.motivo ? ` (${d.motivo})` : ''}</li>
                          ))}</ul>
                        </details>
                      )}
                    </td>
                    <td data-recuperadas-simuladas>{e.recuperadas ?? 0} · {(e.valorRecuperadas ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                      {(e.listaRecuperadas?.length ?? 0) > 0 && (
                        <details className="mt-1"><summary className="cursor-pointer">ver lista</summary>
                          <ul className="list-disc pl-4">{e.listaRecuperadas!.map(r => (
                            <li key={r.linhaId}>id {r.linhaId} · título {r.titulo} · {r.valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} · {r.data}{r.natureza ? ` · ${r.natureza}` : ''} → cria {r.idCriar} (antes: {ROTULO_JA_NO_APP[r.motivoAntigo]} {r.idAntigo})</li>
                          ))}</ul>
                        </details>
                      )}
                    </td></tr>
                ))}</tbody>
              </table>
            )}
          </div>
        )}
        <SecaoHistorico id="despesas" titulo="Histórico de importações" tipo="despesas" atributo="data-despesas-execucao"
          itens={estado.despesasHistorico as ResultadoDespesasSisgp[]} temMais={(estado.historicoMais?.despesas ?? false)} buscarMais={buscarMais}
          resumo={resumoDespesas} detalhe={(h: ResultadoDespesasSisgp) => <DetalheDespesas h={h} planos={estado.planosDespesas} aoTrocarPlano={async (a, plano) => {
            setOcupado(true);
            try {
              const r = await trocarPlanoDespesa({ data: { id: a.id, versao: a.versao, plano } }) as { status: string };
              if (r.status === 'ok') toast.success(`Plano trocado. A escolha vale para os próximos títulos deste fornecedor.`);
              else toast.error(r.status === 'alterado' ? 'Este lançamento mudou no meio. Atualize e tente de novo.' : 'Lançamento não encontrado.');
              await carregar();
            } catch (err) { toast.error(err instanceof Error ? err.message : 'Não foi possível trocar o plano.'); }
            finally { setOcupado(false); }
          }} />} />
      </div>

      <div className="space-y-2">
        <h3 className="font-medium">Histórico</h3>
        <SecaoHistorico id="execucoes" titulo="Exportações ao Google Sheets" tipo="execucoes" atributo="data-execucao"
          itens={estado.execucoes as ResultadoExportacao[]} temMais={(estado.historicoMais?.execucoes ?? false)} buscarMais={buscarMais}
          resumo={resumoExecucao} detalhe={detalheExecucao} />
      </div>
    </div>
  );
}

/** Pendências do relatório: contagem por motivo; a lista detalhada abre ao expandir (até as 200 primeiras). */
/** Receitas canceladas pelo SISGP (X/E) nesta importação: contagem e lista expansível (id, empresa, filial, valor, data, estorno). */
function CanceladasReceitas({ h }: { h: ResultadoReceitasSisgp }) {
  const n = h.canceladasSisgp ?? 0;
  const restauradas = h.restauradas ?? 0;
  if (!n && !restauradas) return null;
  const lista = h.canceladas ?? [];
  const valor = (v: number | null) => (v === null ? '—' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
  return (
    <div className="space-y-1 mt-1">
      {n > 0 && (
        <details>
          <summary className="cursor-pointer">canceladas pelo SISGP: {n}</summary>
          <ul className="mt-1 space-y-0.5" data-canceladas-sisgp>
            {lista.map(c => (
              <li key={c.id}>{c.id} — {c.empresa || '—'} — {c.filial || '—'} — {valor(c.valor)} — {c.data || '—'} — estorno: {c.dataEstorno || '—'}</li>
            ))}
          </ul>
          {n > lista.length && <p className="text-muted-foreground">Mostrando as {lista.length} primeiras de {n}.</p>}
        </details>
      )}
      {restauradas > 0 && <p>voltaram para N (cancelamento desfeito): {restauradas}</p>}
    </div>
  );
}

function PendenciasReceitas({ h }: { h: ResultadoReceitasSisgp }) {
  const contagem = (h.pendenciasPorMotivo ?? contarPendencias(h.pendencias)) as Partial<Record<keyof typeof ROTULO_PENDENCIA, number>>;
  const motivos = Object.entries(contagem).filter(([, n]) => (n ?? 0) > 0) as [keyof typeof ROTULO_PENDENCIA, number][];
  if (h.erro) return <span className="text-red-700">{h.erro}</span>;
  if (!h.aviso && motivos.length === 0) return <span className="text-muted-foreground">—</span>;
  return (
    <div className="space-y-1">
      {h.aviso && <p className="text-amber-700">{h.aviso}</p>}
      {motivos.length > 0 && (
        <details>
          <summary className="cursor-pointer">{motivos.map(([m, n]) => `${ROTULO_PENDENCIA[m]}: ${n}`).join(' · ')}</summary>
          <ul className="mt-1 space-y-0.5">
            {(h.pendencias ?? []).map((p, i) => (
              <li key={i}>{ROTULO_PENDENCIA[p.tipo]} — {p.id} — {p.empresa || '—'} — {p.valor ?? '—'} — {p.data || '—'}</li>
            ))}
          </ul>
          {(h.totalPendencias ?? 0) > (h.pendencias ?? []).length && <p className="text-muted-foreground">Mostrando as {(h.pendencias ?? []).length} primeiras de {h.totalPendencias}.</p>}
        </details>
      )}
    </div>
  );
}

type ItemHistorico = { em?: string; status?: string; erro?: string | null; aviso?: string | null };

const CHAVE_SECAO = (id: string) => `cf-exportacao-secao-${id}`;
/** Lembra se a seção estava aberta (só o navegador; sem acesso ao armazenamento, abre recolhida). */
function lerSecaoAberta(id: string): boolean {
  try { return typeof window !== 'undefined' && window.localStorage.getItem(CHAVE_SECAO(id)) === '1'; } catch { return false; }
}
function gravarSecaoAberta(id: string, aberta: boolean) {
  try { window.localStorage.setItem(CHAVE_SECAO(id), aberta ? '1' : '0'); } catch { /* sem armazenamento: só não lembra */ }
}
const dataHora = (em?: string) => (em ? new Date(em).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '—');
const corStatus = (s?: string) =>
  s === 'ok' ? 'text-green-700' : s === 'erro' ? 'text-red-700' : (s === 'interrompida' || s === 'aviso' || s === 'parcial') ? 'text-amber-700' : s === 'em_andamento' ? 'text-blue-700' : '';
/** Execução que merece atenção: vem aberta quando é a mais recente. */
const ehAnormal = (h: ItemHistorico) => !!h.erro || h.status === 'erro' || h.status === 'interrompida' || h.status === 'aviso' || h.status === 'parcial';

/** Uma seção de histórico: resumo da última execução no cabeçalho; ao expandir, as 3 mais recentes (cada uma recolhida
 *  numa linha, expansível); "Ver mais" acrescenta 10 (lidas do servidor por created_at); "Ver menos" volta a 3. */
function SecaoHistorico<T extends ItemHistorico>({ id, titulo, tipo, atributo, itens, temMais, buscarMais, resumo, detalhe }: {
  id: string; titulo: string; tipo: TipoHistorico; atributo: string; itens: T[]; temMais: boolean;
  buscarMais: (tipo: TipoHistorico, offset: number, limite: number) => Promise<{ itens: any[]; temMais: boolean }>;
  resumo: (h: T) => React.ReactNode; detalhe: (h: T) => React.ReactNode;
}) {
  const [aberta, setAberta] = useState(() => lerSecaoAberta(id));
  const [extras, setExtras] = useState<T[]>([]);
  const [maisNoServidor, setMaisNoServidor] = useState(temMais);
  const [visiveis, setVisiveis] = useState(TAMANHO_PRIMEIRA_PAGINA);
  const [carregandoMais, setCarregandoMais] = useState(false);
  // Recarregou a tela: volta ao começo (3 primeiras, sem as páginas extras).
  useEffect(() => { setExtras([]); setMaisNoServidor(temMais); setVisiveis(TAMANHO_PRIMEIRA_PAGINA); }, [itens, temMais]);

  const todos = [...itens, ...extras];
  const mostrados = todos.slice(0, visiveis);
  const primeiro = todos[0];
  const alternar = () => { const proximo = !aberta; setAberta(proximo); gravarSecaoAberta(id, proximo); };
  const verMais = async () => {
    if (visiveis < todos.length) { setVisiveis(visiveis + TAMANHO_PAGINA_MAIS); return; }
    setCarregandoMais(true);
    try {
      const r = await buscarMais(tipo, todos.length, TAMANHO_PAGINA_MAIS);
      setExtras(e => [...e, ...(r.itens as T[])]);
      setMaisNoServidor(r.temMais);
      setVisiveis(v => v + TAMANHO_PAGINA_MAIS);
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível carregar mais execuções.'); }
    finally { setCarregandoMais(false); }
  };
  const podeVerMais = visiveis < todos.length || maisNoServidor;

  return (
    <section className="border rounded-lg" data-secao-historico={id}>
      <button type="button" aria-expanded={aberta} onClick={alternar} data-alternar-historico className="w-full p-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-left text-xs">
        <span className="font-medium">{titulo}</span>
        {primeiro ? (
          <>
            <span>última: {dataHora(primeiro.em)}</span>
            <span className={`font-medium ${corStatus(primeiro.status)}`}>{ROTULO_STATUS[primeiro.status ?? ''] ?? primeiro.status ?? '—'}</span>
            {resumo(primeiro)}
          </>
        ) : <span className="text-muted-foreground">Nenhuma execução ainda.</span>}
        <span className="ml-auto text-muted-foreground">{aberta ? 'recolher ▲' : 'expandir ▼'}</span>
      </button>
      {aberta && (
        <div className="border-t p-2 space-y-2">
          {todos.length === 0 ? <p className="text-muted-foreground text-xs">Nenhuma execução ainda.</p> : (
            <ul className="divide-y" aria-label={titulo}>
              {mostrados.map((h, i) => (
                <li key={i}>
                  <details open={i === 0 && ehAnormal(h)} {...{ [atributo]: '' }} className="py-1">
                    <summary className="cursor-pointer list-none flex flex-wrap gap-x-3 gap-y-1 text-xs p-1">
                      <span>{dataHora(h.em)}</span>
                      <span className={`font-medium ${corStatus(h.status)}`}>{ROTULO_STATUS[h.status ?? ''] ?? h.status ?? '—'}</span>
                      {resumo(h)}
                    </summary>
                    <div className="p-2 text-xs space-y-2">{detalhe(h)}</div>
                  </details>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap gap-3 text-xs">
            {podeVerMais && (
              <button type="button" onClick={() => void verMais()} disabled={carregandoMais} className="px-2 py-1 rounded border disabled:opacity-50" data-ver-mais>
                {carregandoMais ? 'Carregando…' : 'Ver mais'}
              </button>
            )}
            {visiveis > TAMANHO_PRIMEIRA_PAGINA && (
              <button type="button" onClick={() => setVisiveis(TAMANHO_PRIMEIRA_PAGINA)} className="px-2 py-1 rounded border" data-ver-menos>Ver menos</button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

/** Coluna "Última mudança na planilha" (e o aviso de planilha parada) das importações SISGP. Registro antigo: "—". */
function UltimaMudancaPlanilha({ h }: { h: CamposPlanilhaSisgp }) {
  return (
    <>
      <span data-ultima-mudanca-planilha>Última mudança na planilha: {formatarDataHoraBrasilia(h.ultimaMudancaPlanilha) || '—'}</span>
      {h.avisoPlanilha && <span className="text-amber-700 font-medium" data-aviso-planilha>{h.avisoPlanilha}</span>}
    </>
  );
}
/** Data do arquivo no Drive (só no detalhe: a exportação do app também muda o arquivo). */
function ModificadaNoDrive({ h }: { h: CamposPlanilhaSisgp }) {
  return h.planilhaModificadaEm ? <p className="text-muted-foreground" data-planilha-modificada-drive>Arquivo modificado no Google Drive em {formatarDataHoraBrasilia(h.planilhaModificadaEm)} (inclui as abas da exportação do app).</p> : null;
}

function resumoReceitas(h: ResultadoReceitasSisgp) {
  return <><span>lidas {h.lidas}</span><span>criadas {h.criadas}</span><span>já existiam {h.jaExistentes}</span><UltimaMudancaPlanilha h={h} /></>;
}
function detalheReceitas(h: ResultadoReceitasSisgp) {
  return (
    <div className="space-y-1">
      <p>Sumiram da aba (pendência): {h.sumiram ?? '—'} · Mudaram na aba (pendência): {h.mudaram ?? '—'}</p>
      <ModificadaNoDrive h={h} />
      <p>Ignoradas: {Object.entries(h.ignoradas).filter(([, n]) => n > 0).map(([m, n]) => `${m}: ${n}`).join(' · ') || '—'}</p>
      <PendenciasReceitas h={h} />
      <CanceladasReceitas h={h} />
    </div>
  );
}

function resumoProgramacao(h: ResultadoProgramacaoSisgp) {
  return (
    <>
      <span>{h.modo}</span>
      <span>lidas {h.lidas}</span><span>criar {h.criar}</span><span>atualizar {h.atualizar}</span><span>cancelar {h.cancelar}</span><span>vincular {h.vincular}</span>
      <span>pendências {h.totalPendencias}</span>
      <span data-escopo-execucao>{h.escopo === 'completa' ? 'completa' : h.escopo === 'diario' ? 'diária' : 'completa (anterior)'}</span>
      {!!h.gravacoes && <span>gravações {h.gravacoes}</span>}
      {!!h.adiadas && <span className="text-amber-700" data-adiadas>{h.adiadas} adiadas</span>}
      <UltimaMudancaPlanilha h={h} />
    </>
  );
}
function detalheProgramacao(h: ResultadoProgramacaoSisgp) {
  return (
    <div className="space-y-2">
      {h.aviso && <p className="text-amber-700">{h.aviso}</p>}
      {h.erro && <p className="text-red-700">{h.erro}</p>}
      <ModificadaNoDrive h={h} />
      {(h.acoes ?? []).length > 0 && (
        <ul className="space-y-0.5" data-programacao-acoes>
          {h.acoes.map((a, j) => (
            <li key={j}>{ROTULO_ACAO_PROGRAMACAO[a.acao] ?? a.acao} — {a.id} — {a.empresa || '—'} — {a.numeroTitulo || '—'} — {a.fornecedor || '—'} — {a.valor === null ? '—' : Number(a.valor).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} — {a.vencimento || '—'}{textoQuemLancou(a) ? <span className="text-muted-foreground"> — {textoQuemLancou(a)}</span> : null}{a.aposValidacao ? <span className="text-amber-700"> — alterado após validação ({a.aposValidacao.situacao}): {textoMudancaSisgp(a.aposValidacao.campos)}</span> : null}</li>
          ))}
        </ul>
      )}
      {(h.totalAcoes ?? 0) > (h.acoes ?? []).length && <p className="text-muted-foreground">Mostrando as {(h.acoes ?? []).length} primeiras de {h.totalAcoes}.</p>}
      {(h.pendencias ?? []).length > 0 && (
        <ul className="space-y-0.5">
          {(h.pendencias ?? []).map((p, j) => <li key={j}>{p.motivo} — {p.numeroTitulo || '—'} — {p.empresa || '—'} — {p.descricao || '—'}</li>)}
        </ul>
      )}
    </div>
  );
}

function resumoDespesas(h: ResultadoDespesasSisgp) {
  return (
    <>
      <span>lidas {h.lidas}</span><span>criadas {h.criadas}</span><span>pagas (programação) {h.pagas}</span>
      <span>pendências {h.totalPendencias}</span><span>a revisar {h.totalARevisar ?? 0}</span>
      <UltimaMudancaPlanilha h={h} />
    </>
  );
}
function DetalheDespesas({ h, planos, aoTrocarPlano }: {
  h: ResultadoDespesasSisgp; planos: { nome: string }[]; aoTrocarPlano: (a: any, plano: string) => Promise<void>;
}) {
  return (
    <div className="space-y-2">
      {h.aviso && <p className="text-amber-700">{h.aviso}</p>}
      {h.erro && <p className="text-red-700">{h.erro}</p>}
      <ModificadaNoDrive h={h} />
      <p>Descrição atualizada: {h.atualizadas ?? 0} · já existiam: {h.jaExistentes} · usuário bloqueado: {h.ignoradas?.usuario_bloqueado ?? 0}</p>
      {Object.entries(h.pendenciasPorMotivo ?? {}).filter(([, n]) => (n ?? 0) > 0).length > 0 && (
        <p>Pendências: {Object.entries(h.pendenciasPorMotivo ?? {}).filter(([, n]) => (n ?? 0) > 0).map(([t, n]) => `${ROTULO_PENDENCIA_DESPESA[t as keyof typeof ROTULO_PENDENCIA_DESPESA]}: ${n}`).join(' · ')}</p>
      )}
      {h.pendencias?.length > 0 && (
        <ul className="space-y-0.5">
          {h.pendencias.map((p, j) => <li key={j}>{ROTULO_PENDENCIA_DESPESA[p.tipo]} — {p.id} — {p.empresa || '—'} — {p.valor ?? '—'} — {p.data || '—'}{p.detalhe ? ` — ${p.detalhe}` : ''}</li>)}
        </ul>
      )}
      {Object.entries(h.ignoradas ?? {}).filter(([, n]) => n > 0).length > 0 && (
        <p className="text-muted-foreground">Ignoradas: {Object.entries(h.ignoradas ?? {}).filter(([, n]) => n > 0).map(([m, n]) => `${ROTULO_IGNORADA[m as keyof typeof ROTULO_IGNORADA] ?? m}: ${n}`).join(' · ')}</p>
      )}
      {(h.aRevisar?.length ?? 0) > 0 && (
        <div className="space-y-1">
          <p className="font-medium">A revisar (plano de confiança baixa ou só por palavra da descrição). Trocar o plano grava a escolha salva do fornecedor (pelo código, ou pelo nome quando não há código único).</p>
          <table className="w-full" aria-label="Despesas a revisar">
            <thead className="bg-muted/50"><tr><th className="text-left p-1">Descrição</th><th className="text-left p-1">Fornecedor</th><th className="text-left p-1">Natureza SISGP</th><th className="text-left p-1">Plano</th><th className="text-right p-1">Valor</th></tr></thead>
            <tbody>{h.aRevisar.map((a, j) => (
              <tr key={j} className="border-t">
                <td className="p-1">{a.descricao}</td><td className="p-1">{a.fornecedor}</td><td className="p-1">{a.natureza || '—'}</td>
                <td className="p-1">
                  <select className="field" defaultValue={a.plano} aria-label={`Plano de ${a.fornecedor}`} data-trocar-plano
                    onChange={async e => { const plano = e.target.value; if (plano !== a.plano) await aoTrocarPlano(a, plano); }}>
                    {!planos.some(p => p.nome === a.plano) && <option value={a.plano}>{a.plano}</option>}
                    {planos.map(p => <option key={p.nome} value={p.nome}>{p.nome}</option>)}
                  </select>
                </td>
                <td className="p-1 text-right">{a.valor}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function resumoExecucao(e: ResultadoExportacao) {
  return <><span>mês {e.mes}</span><span>{e.planilha}</span></>;
}
function detalheExecucao(e: ResultadoExportacao) {
  return (
    <p>
      {e.erro ?? e.abas.map(a => `${a.aba}: ${a.status === 'ok' ? a.quantidade : `erro (${a.erro})`}${a.duracaoMs !== undefined ? ` · ${(a.duracaoMs / 1000).toFixed(1)} s` : ''}`).join(' · ')}
      {e.duracaoMs !== undefined ? ` · total ${(e.duracaoMs / 1000).toFixed(1)} s` : ''}
    </p>
  );
}
