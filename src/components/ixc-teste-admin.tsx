'use client';
import { useState } from 'react';
import { useServerFn } from '@tanstack/react-start';
import { Loader2, PlugZap } from 'lucide-react';
import { testarConexaoIxc } from '@/lib/ixc.functions';
import { IP_NAO_OBTIDO, MENSAGEM_IP_RECUSADO, ROTULO_TIPO_CONTA, ROTULO_TIPO_RECEBIMENTO, type Contagem, type ResultadoAcesso } from '@/lib/ixc';
import { formatDate } from '@/lib/utils';

const hojeLocal = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

const qtd = (c?: Contagem) => (c ? `${c.minimo ? 'pelo menos ' : ''}${c.quantidade.toLocaleString('pt-BR')}` : '—');

/** "Testar conexão IXC" (só admin, só leitura): presença dos secrets, filiais, contas a pagar em aberto, baixas do dia
 *  por conta de recebimento e o cadastro de contas (id e nome). */
export function IxcTesteAdmin({ isAdmin }: { isAdmin: boolean }) {
  const testar = useServerFn(testarConexaoIxc);
  const [dia, setDia] = useState(() => hojeLocal());
  const [carregando, setCarregando] = useState(false);
  const [resultado, setResultado] = useState<ResultadoAcesso[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  if (!isAdmin) return null;

  const executar = async () => {
    setCarregando(true); setErro(null); setResultado(null);
    try { setResultado(await testar({ data: { dia } })); }
    catch (e) { setErro(e instanceof Error && /administrador/.test(e.message) ? e.message : 'Não foi possível executar o teste.'); }
    finally { setCarregando(false); }
  };

  return (
    <div className="bg-card rounded-xl border shadow-sm p-5 space-y-4" aria-label="Teste de conexão IXC">
      <p className="text-xs text-muted-foreground">Só leitura: não grava nada no IXC nem no app. Mostra apenas se cada credencial está presente, os nomes das filiais e das contas e quantidades.</p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm space-y-1"><span>Dia das baixas</span><input type="date" value={dia} onChange={e => setDia(e.target.value)} className="field" aria-label="Dia das baixas" /></label>
        <button type="button" onClick={executar} disabled={carregando || !dia} className="px-3 py-2 rounded-lg bg-primary text-primary-foreground text-sm flex items-center gap-1.5 disabled:opacity-50">
          {carregando ? <Loader2 className="w-4 h-4 animate-spin" /> : <PlugZap className="w-4 h-4" />} Testar conexão IXC
        </button>
      </div>
      {erro && <p className="text-sm text-red-700 dark:text-red-400" role="alert">{erro}</p>}
      {resultado?.map(r => (
        <div key={r.acesso} className="border rounded-lg p-3 space-y-2 text-sm" data-acesso-ixc={r.acesso}>
          <h4 className="font-semibold">{r.acesso}</h4>
          <p className="text-xs" data-secrets>URL: {r.secrets.url} · Usuário: {r.secrets.usuario} · Token: {r.secrets.token}</p>
          {r.secretsUsados && <p className="text-xs text-muted-foreground" data-secrets-usados>Secrets lidos: {[r.secretsUsados.url, r.secretsUsados.usuario, r.secretsUsados.token].map(n => n ?? '—').join(', ')}</p>}
          {r.ipSaida && <p className="text-xs" data-ip-saida>IP público de saída do servidor: <span className="font-mono">{r.ipSaida}</span></p>}
          {r.ipRecusado && <p className="text-sm font-medium text-red-700 dark:text-red-400 border border-red-300 dark:border-red-900 rounded-lg p-2" role="alert" data-ip-recusado>{MENSAGEM_IP_RECUSADO}{r.ipSaida && r.ipSaida !== IP_NAO_OBTIDO ? ` IP do servidor: ${r.ipSaida}.` : ''}</p>}
          {r.diagnosticoUrl && (
            <div className="text-xs space-y-0.5" data-diagnostico-url>
              <p>Esquema: {r.diagnosticoUrl.esquema} · Termina com barra: {r.diagnosticoUrl.terminaComBarra ? 'sim' : 'não'} · Já contém /webservice/v1: {r.diagnosticoUrl.contemWebservice ? 'sim' : 'não'} · Caminho no secret: <span className="font-mono">{r.diagnosticoUrl.caminhoNoSecret}</span></p>
              <p>Caminhos chamados: {Object.entries(r.diagnosticoUrl.caminhos).map(([rec, c]) => <span key={rec} className="font-mono mr-2" data-caminho={rec}>{c}</span>)}</p>
            </div>
          )}
          {r.diagnosticoCredencial && (() => {
            const d = r.diagnosticoCredencial; const sn = (b: boolean | null) => (b === null ? '—' : b ? 'sim' : 'não');
            return <p className="text-xs" data-diagnostico-credencial>
              Usuário só número: {sn(d.usuarioSoNumero)} · Token tem ":": {sn(d.tokenTemDoisPontos)} · Número antes do ":" igual ao usuário: {sn(d.numeroAntesDoisPontosIgualUsuario)} ·
              {' '}Espaços/quebras no início ou fim: usuário {sn(d.espacosNoUsuario)}, token {sn(d.espacosNoToken)} (removidos) · Credencial com exatamente um ":": {sn(d.credencialComUmDoisPontos)} · Tamanho da credencial: {d.tamanhoCredencial}
            </p>;
          })()}
          {r.chamadas && r.chamadas.length > 0 && (
            <details className="text-xs" open={r.erros.length > 0}>
              <summary className="cursor-pointer">Chamadas ({r.chamadas.length})</summary>
              <table className="text-xs w-full" aria-label={`Chamadas ao IXC · ${r.acesso}`}>
                <thead><tr className="text-left text-muted-foreground"><th className="pr-2">Recurso</th><th className="pr-2">Caminho</th><th className="pr-2">HTTP</th><th className="pr-2">Content-Type</th><th className="pr-2">Redirecionado</th><th>Início do corpo</th></tr></thead>
                <tbody>{r.chamadas.map((c, i) => (
                  <tr key={i} className="border-t align-top" data-chamada={c.recurso}>
                    <td className="pr-2">{c.metodo} {c.recurso}</td><td className="pr-2 font-mono">{c.caminho}</td><td className="pr-2 font-mono">{c.status}</td>
                    <td className="pr-2 font-mono">{c.contentType || '—'}</td><td className="pr-2">{c.redirecionado ? `sim → ${c.caminhoFinal ?? '?'}` : 'não'}</td>
                    <td className="font-mono break-all">{c.inicioCorpo || '(vazio)'}</td>
                  </tr>))}</tbody>
              </table>
            </details>
          )}
          {r.avisos && r.avisos.length > 0 && <ul className="text-xs text-amber-800 dark:text-amber-300 list-disc pl-5" data-avisos>{r.avisos.map((a, i) => <li key={i}>{a}</li>)}</ul>}
          {r.baixasDiagnostico && (() => {
            const d = r.baixasDiagnostico;
            const t = (x: { resultado: string; quantidade?: number; total?: number; erro?: string; semPermissao?: boolean }) =>
              x.resultado === 'ok' ? `ok (${x.total !== undefined ? `total ${x.total}` : `${x.quantidade ?? 0} registro(s)`})` : `erro${x.semPermissao ? ' (sem permissão)' : ''}: ${x.erro ?? ''}`;
            return (
              <div className="text-xs space-y-0.5" data-baixas-diagnostico>
                <p data-baixas-sem-filtro>Baixas sem filtro de data (rp=1): {t(d.semFiltro)}</p>
                {d.comFiltro.map(c => <p key={c.formato} data-baixas-com-filtro={c.formato}>Baixas com filtro de data ({c.formato}): {c.resultado === 'ok' ? `ok (${c.quantidade ?? 0} baixa(s))` : t(c)}</p>)}
                <p data-baixas-formato>Formato de data que funcionou: {d.formatoQueFuncionou ?? 'nenhum'}</p>
              </div>
            );
          })()}
          {r.erros.length > 0 && <ul className="text-xs text-red-700 dark:text-red-400 list-disc pl-5" data-erros>{r.erros.map((e, i) => <li key={i}>{e}</li>)}</ul>}
          {r.filiais && <p className="text-xs" data-filiais>Filiais ({r.filiais.length}): {r.filiais.map(f => `${f.id} · ${f.nome}${f.ativo ? '' : ' (inativa)'}`).join('; ') || 'nenhuma'}</p>}
          {r.contasPagarEmAberto && <p className="text-xs" data-apagar>Contas a pagar em aberto: {qtd(r.contasPagarEmAberto)}</p>}
          {r.baixasNoDia && (
            <div className="text-xs space-y-1" data-baixas>
              <p>Baixas em {formatDate(dia)}: {qtd(r.baixasNoDia)}{r.baixasNoDia.formatoData ? ` (data no filtro: ${r.baixasNoDia.formatoData})` : ''}{r.baixasNoDia.campoConta ? ` · campo da conta: ${r.baixasNoDia.campoConta}` : ''}</p>
              {r.baixasNoDia.porConta.length > 0 && (
                <table className="text-xs" aria-label={`Baixas por conta · ${r.acesso}`}>
                  <thead><tr><th className="text-left pr-4">Conta (id)</th><th className="text-right">Baixas</th></tr></thead>
                  <tbody>{r.baixasNoDia.porConta.map(c => <tr key={c.conta} data-conta={c.conta}><td className="pr-4 font-mono">{c.conta}</td><td className="text-right font-mono">{c.quantidade}</td></tr>)}</tbody>
                </table>
              )}
              {r.baixasNoDia.porTipo.length > 0 && (
                <table className="text-xs" aria-label={`Baixas por tipo de recebimento · ${r.acesso}`}>
                  <thead><tr><th className="text-left pr-4">Tipo de recebimento</th><th className="text-right">Baixas</th></tr></thead>
                  <tbody>{r.baixasNoDia.porTipo.map(t => <tr key={t.tipo} data-tipo={t.tipo}><td className="pr-4 font-mono">{t.tipo}{ROTULO_TIPO_RECEBIMENTO[t.tipo] ? ` (${ROTULO_TIPO_RECEBIMENTO[t.tipo]})` : ''}</td><td className="text-right font-mono">{t.quantidade}</td></tr>)}</tbody>
                </table>
              )}
              {r.baixasNoDia.porTipoEConta.length > 0 && (
                <table className="text-xs" aria-label={`Baixas por tipo e conta · ${r.acesso}`}>
                  <thead><tr><th className="text-left pr-4">Tipo</th><th className="text-left pr-4">Conta (id)</th><th className="text-right">Baixas</th></tr></thead>
                  <tbody>{r.baixasNoDia.porTipoEConta.map(x => <tr key={`${x.tipo}|${x.conta}`} data-tipo-conta={`${x.tipo}|${x.conta}`}><td className="pr-4 font-mono">{x.tipo}</td><td className="pr-4 font-mono">{x.conta}</td><td className="text-right font-mono">{x.quantidade}</td></tr>)}</tbody>
                </table>
              )}
              {r.baixasNoDia.camposDaBaixa && <p className="text-amber-800 dark:text-amber-300">Campo da conta não encontrado. Campos da baixa: {r.baixasNoDia.camposDaBaixa.join(', ')}</p>}
            </div>
          )}
          {r.contas && <p className="text-xs" data-contas>Contas cadastradas ({r.contas.length}): {r.contas.map(c => `${c.id} · ${c.nome} · ${c.tipo}${ROTULO_TIPO_CONTA[c.tipo] ? ` (${ROTULO_TIPO_CONTA[c.tipo]})` : ''}`).join('; ') || 'nenhuma'}</p>}
        </div>
      ))}
    </div>
  );
}
