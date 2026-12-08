import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

// Respostas simuladas do IXC (nenhuma chamada de rede). Credenciais fictícias.
const sb = vi.hoisted(() => ({ admin: true, resultado: null as any, chamadas: [] as any[] }));
vi.mock('@tanstack/react-start', () => {
  const cadeia = () => { const c: any = { validar: (d: any) => d }; c.middleware = () => c; c.inputValidator = (v: any) => { c.validar = v; return c; }; c.handler = (h: any) => Object.assign((a: any) => h({ ...a, data: c.validar(a.data) }), { handler: h }); return c; };
  return { createServerFn: cadeia, useServerFn: () => async (a: any) => { sb.chamadas.push(a); return sb.resultado; } };
});
vi.mock('@/integrations/supabase/auth-middleware', () => ({ requireSupabaseAuth: {} }));

import {
  agruparBaixasPorConta, agruparBaixasPorTipo, cabecalhoAutorizacao, contaSegura, filialSegura, listar, testarAcessoIxc, testarConexaoIxcCom, urlBase,
  ACESSOS_IXC, POR_PAGINA, TEMPO_LIMITE_MS, diagnosticarUrl, trechoSeguro, caminhoComHost, diagnosticarCredencial, montarCredencial, ipDeSaida, credenciaisDoAcesso, MENSAGEM_IP_RECUSADO, IP_NAO_OBTIDO, TEMPO_LIMITE_IP_MS, URL_IP_SAIDA, textoDeHtml, respostaDeIpRecusado, AVISO_FILIAL_SEM_PERMISSAO, type Buscar, type BuscarIp,
} from '@/lib/ixc';
import { testarConexaoIxc } from '@/lib/ixc.functions';
import { IxcTesteAdmin } from '@/components/ixc-teste-admin';

const URL_FALSA = 'https://ixc.exemplo.invalid';
const TOKEN_FALSO = 'tok-ficticio-abc';
const ENV = { IXC_URL: URL_FALSA, IXC_USER_ID: '12', IXC_TOKEN: TOKEN_FALSO };
const IBL = ACESSOS_IXC[0]!;

type Req = { url: string; init: { method: string; headers: Record<string, string>; body?: string } };
/** IXC simulado: responde por recurso; `porRecurso[recurso](corpo)` devolve o JSON (ou {status} para erro). */
function ixcSimulado(porRecurso: Record<string, (corpo: any) => any>) {
  const reqs: Req[] = [];
  const buscar: Buscar = async (url, init) => {
    reqs.push({ url, init });
    const recurso = url.split('?')[0]!.split('/').pop()!;
    // GET (rota só-leitura de baixas): parâmetros na query; POST: corpo JSON
    const parametros = init.method === 'GET' ? Object.fromEntries(new URL(url).searchParams) : JSON.parse(init.body ?? '{}');
    const r = porRecurso[recurso]?.(parametros) ?? { registros: [] };
    if (r && typeof r.status === 'number') return { ok: false, status: r.status, text: async () => '' };
    return { ok: true, status: 200, text: async () => JSON.stringify(r) };
  };
  return { buscar, reqs };
}
const FILIAL_COMPLETA = (id: string, fantasia: string, ativo = 'S') => ({ id, fantasia, razao: `${fantasia} LTDA`, ativo, cnpj: '00.000.000/0001-00', token: 'segredo-nfse', nfe_email_senha: 'senha-email', nfse_client_secret: 'segredo-cliente' });

beforeEach(() => { sb.admin = true; sb.resultado = null; sb.chamadas = []; });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('IXC · requisição (documentação: Basic id:token, POST, cabeçalho ixcsoft: listar)', () => {
  it('endereço base e autorização', () => {
    expect(urlBase('https://h.invalid/')).toBe('https://h.invalid/webservice/v1');
    expect(urlBase('https://h.invalid/webservice/v1/')).toBe('https://h.invalid/webservice/v1');
    expect(cabecalhoAutorizacao('12', 'abc')).toBe(`Basic ${btoa('12:abc')}`);
    expect(cabecalhoAutorizacao('12', '12:abc')).toBe(`Basic ${btoa('12:abc')}`); // token já com o id: não repete
  });

  it('listagem: POST, cabeçalhos e corpo com qtype/query/oper/page/rp/sortname/sortorder/grid_param', async () => {
    const { buscar, reqs } = ixcSimulado({ fn_apagar: () => ({ total: '3', registros: [{ id: '1' }] }) });
    const r = await listar(buscar, 'https://h.invalid/webservice/v1', 'Basic x', 'fn_apagar', { qtype: 'fn_apagar.status', query: 'A', oper: '=', rp: 1, grid_param: [{ TB: 'fn_apagar.filial_id', OP: '=', P: '1' }] });
    expect(r).toEqual({ total: 3, registros: [{ id: '1' }] });
    expect(reqs[0]!.url).toBe('https://h.invalid/webservice/v1/fn_apagar');
    expect(reqs[0]!.init.method).toBe('POST');
    expect(reqs[0]!.init.headers).toMatchObject({ 'Content-Type': 'application/json', Authorization: 'Basic x', ixcsoft: 'listar' });
    expect(JSON.parse(reqs[0]!.init.body!)).toEqual({ qtype: 'fn_apagar.status', query: 'A', oper: '=', page: '1', rp: '1', sortname: 'fn_apagar.status', sortorder: 'asc', grid_param: '[{"TB":"fn_apagar.filial_id","OP":"=","P":"1"}]' });
  });
});

describe('IXC · teste de um acesso', () => {
  it('secrets ausentes: só presente/ausente, sem nenhuma chamada', async () => {
    const { buscar, reqs } = ixcSimulado({});
    const r = await testarAcessoIxc(IBL, { IXC_URL: URL_FALSA }, buscar, '2026-11-10');
    expect(r).toEqual({ acesso: 'IBL / NET PARA', secrets: { url: 'presente', usuario: 'ausente', token: 'ausente' }, secretsUsados: { url: 'IXC_URL', usuario: null, token: null }, erros: ['secrets ausentes: teste não executado'] });
    expect(reqs).toHaveLength(0);
  });

  it('filiais só com id, nome e ativo; contas a pagar pelo total; baixas do dia por conta; contas com id e nome', async () => {
    const { buscar, reqs } = ixcSimulado({
      filial: () => ({ total: '3', registros: [FILIAL_COMPLETA('1', 'IBL Centro'), FILIAL_COMPLETA('7', 'NET PARA Matriz'), FILIAL_COMPLETA('9', 'NET PARA Sul', 'N')] }),
      fn_apagar: c => ({ total: c.query === 'A' ? '42' : '0', registros: [{ id: '1' }] }),
      fn_areceber_baixas: () => ({ total: '4', registros: [
        { id: '1', data: '2026-11-10', conta_: '5', tipo_recebimento: 'D', valor_total_recebido: '10', historico: 'Recebido de Cliente Ficticio', id_receber: '77' },
        { id: '2', data: '2026-11-10', conta_: '5', tipo_recebimento: 'D' }, { id: '3', data: '2026-11-10', conta_: '2', tipo_recebimento: 'B' }, { id: '4', data: '2026-11-10', conta_: '', tipo_recebimento: 'd' }] }),
      contas: () => ({ registros: [{ id: '2', conta: 'Banco do Brasil', tipo_conta: 'B', saldo_abertura: '1000' }, { id: '5', conta: 'Caixa da loja', tipo_conta: 'C' }] }),
    });
    const r = await testarAcessoIxc(IBL, ENV, buscar, '2026-11-10');
    expect(r.erros).toEqual([]);
    expect(r.secrets).toEqual({ url: 'presente', usuario: 'presente', token: 'presente' });
    expect(r.filiais).toEqual([{ id: '1', nome: 'IBL Centro', ativo: true }, { id: '7', nome: 'NET PARA Matriz', ativo: true }, { id: '9', nome: 'NET PARA Sul', ativo: false }]);
    expect(r.contasPagarEmAberto).toEqual({ quantidade: 42 });
    expect(r.baixasNoDia).toEqual({
      quantidade: 4, campoConta: 'conta_', formatoData: 'fn_movim_finan.id desc, rp=50 (filtro do dia no app)',
      porConta: [{ conta: '5', quantidade: 2 }, { conta: '(sem conta)', quantidade: 1 }, { conta: '2', quantidade: 1 }],
      porTipo: [{ tipo: 'D', quantidade: 3 }, { tipo: 'B', quantidade: 1 }],
      porTipoEConta: [{ tipo: 'D', conta: '5', quantidade: 2 }, { tipo: 'B', conta: '2', quantidade: 1 }, { tipo: 'D', conta: '(sem conta)', quantidade: 1 }],
    });
    expect(r.contas).toEqual([{ id: '2', nome: 'Banco do Brasil', tipo: 'B' }, { id: '5', nome: 'Caixa da loja', tipo: 'C' }]);
    // filtros enviados
    const parametros = (q: Req) => (q.init.method === 'GET' ? Object.fromEntries(new URL(q.url).searchParams) : JSON.parse(q.init.body ?? '{}'));
    const corpo = (rec: string) => reqs.filter(q => q.url.split('?')[0]!.endsWith(`/${rec}`)).map(parametros);
    expect(corpo('fn_apagar')[0]).toMatchObject({ qtype: 'fn_apagar.status', query: 'A', oper: '=', rp: '1' });
    // baixas: uma leitura só (GET, tabela fn_movim_finan, página mais recente); o dia é conferido no app
    expect(corpo('fn_areceber_baixas')).toHaveLength(1);
    expect(corpo('fn_areceber_baixas')[0]).toMatchObject({ qtype: 'fn_movim_finan.id', query: '0', oper: '>', rp: '50', sortname: 'fn_movim_finan.id', sortorder: 'desc' });
    // nada sensível no resultado: nem dados extras da filial/conta, nem URL ou token
    const json = JSON.stringify(r);
    // da baixa: nem valor, nem cliente/título, nem histórico
    for (const proibido of ['segredo-nfse', 'senha-email', 'segredo-cliente', 'cnpj', 'LTDA', 'saldo_abertura', 'tipo_conta', '1000', URL_FALSA, TOKEN_FALSO, 'valor_total_recebido', 'Cliente Ficticio', 'historico', 'id_receber', '"77"']) expect(json).not.toContain(proibido);
  });

  it('sem "total" na resposta: conta paginando; as baixas do dia são filtradas no app pela data', async () => {
    const pagina = (n: number) => Array.from({ length: n }, (_, i) => ({ id: String(i) }));
    const { buscar } = ixcSimulado({
      fn_apagar: c => ({ registros: c.rp === '1' ? pagina(1) : c.page === '1' ? pagina(POR_PAGINA) : pagina(7) }),
      fn_areceber_baixas: () => ({ registros: [{ id: '1', data: '2026-11-10', conta_: '3' }, { id: '2', data: '2026-11-09', conta_: '3' }] }),
    });
    const r = await testarAcessoIxc(IBL, ENV, buscar, '2026-11-10');
    expect(r.contasPagarEmAberto).toEqual({ quantidade: POR_PAGINA + 7 });
    expect(r.baixasNoDia).toMatchObject({ quantidade: 1, formatoData: 'fn_movim_finan.id desc, rp=50 (filtro do dia no app)', porConta: [{ conta: '3', quantidade: 1 }] });
  });

  it('campo da conta não encontrado: devolve só os NOMES dos campos da baixa', async () => {
    const { buscar } = ixcSimulado({ fn_areceber_baixas: () => ({ registros: [{ id: '1', data: '10/11/2026', historico: 'x', valor: '9' }] }) });
    const r = await testarAcessoIxc(IBL, ENV, buscar, '2026-11-10');
    expect(r.baixasNoDia).toMatchObject({ campoConta: null, porConta: [{ conta: '(sem conta)', quantidade: 1 }], porTipo: [{ tipo: '(sem tipo)', quantidade: 1 }], porTipoEConta: [{ tipo: '(sem tipo)', conta: '(sem conta)', quantidade: 1 }], camposDaBaixa: ['data', 'historico', 'id', 'valor'] });
    expect(JSON.stringify(r.baixasNoDia)).not.toContain('"9"');
  });

  it('erros sem detalhes sensíveis: HTTP 401, falha de rede com a URL na mensagem, resposta não JSON', async () => {
    const buscar: Buscar = async url => {
      if (url.endsWith('/filial')) return { ok: false, status: 401, text: async () => '' };
      if (url.endsWith('/fn_apagar')) throw new TypeError(`fetch failed ${URL_FALSA} ${TOKEN_FALSO}`);
      return { ok: true, status: 200, text: async () => '<html>404</html>' };
    };
    const r = await testarAcessoIxc(IBL, ENV, buscar, '2026-11-10');
    expect(r.erros).toEqual(['filial: HTTP 401 (token alterado ou usuário sem acesso ao webservice)', 'falha de conexão (rede ou certificado)', 'fn_areceber_baixas: resposta não é JSON: 404', 'contas: resposta não é JSON: 404']);
    expect(JSON.stringify(r)).not.toContain(URL_FALSA);
    expect(JSON.stringify(r)).not.toContain(TOKEN_FALSO);
  });

  it('tempo limite de 15 s por chamada', async () => {
    vi.useFakeTimers();
    const buscar: Buscar = (_u, init) => new Promise((_, rejeitar) => init.signal.addEventListener('abort', () => rejeitar(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
    const p = listar(buscar, 'https://h.invalid/webservice/v1', 'Basic x', 'filial', { qtype: 'filial.id', query: '0', oper: '>' });
    const verificacao = expect(p).rejects.toMatchObject({ name: 'AbortError' });
    await vi.advanceTimersByTimeAsync(TEMPO_LIMITE_MS);
    await verificacao;
    expect(TEMPO_LIMITE_MS).toBe(15_000);
  });

  it('os dois acessos usam os próprios secrets (ML NET com IXC_ML_NET_*)', async () => {
    const { buscar, reqs } = ixcSimulado({});
    const r = await testarConexaoIxcCom({ ...ENV, IXC_ML_NET_URL: 'https://ml.invalid', IXC_ML_NET_USER_ID: '3', IXC_ML_NET_TOKEN: 'outro' }, buscar, '2026-11-10');
    expect(r.map(x => x.acesso)).toEqual(['IBL / NET PARA', 'ML NET']);
    expect(reqs.some(q => q.url.startsWith('https://ml.invalid/webservice/v1/') && q.init.headers['Authorization'] === `Basic ${btoa('3:outro')}`)).toBe(true);
  });

  it('agrupamento e cadastros seguros (unidades)', () => {
    expect(agruparBaixasPorConta([])).toEqual({ porConta: [], campoConta: null });
    expect(agruparBaixasPorTipo([], null)).toEqual({ porTipo: [], porTipoEConta: [] });
    expect(agruparBaixasPorTipo([{ tipo_recebimento: 'P', conta_: '9', valor: '5' }, { tipo_recebimento: 'P', conta_: '9' }, { tipo_recebimento: 'DP', conta_: '2' }], 'conta_'))
      .toEqual({ porTipo: [{ tipo: 'P', quantidade: 2 }, { tipo: 'DP', quantidade: 1 }], porTipoEConta: [{ tipo: 'P', conta: '9', quantidade: 2 }, { tipo: 'DP', conta: '2', quantidade: 1 }] });
    expect(filialSegura({ id: 4, razao: 'Só razão', ativo: 'N', token: 'x' })).toEqual({ id: '4', nome: 'Só razão', ativo: false });
    expect(contaSegura({ id: 9, conta: 'Caixa', tipo_conta: 'c', saldo_abertura: '50' })).toEqual({ id: '9', nome: 'Caixa', tipo: 'C' });
    expect(contaSegura({ id: 3, conta: 'Sem tipo' })).toEqual({ id: '3', nome: 'Sem tipo', tipo: '(sem tipo)' });
  });
});

describe('IXC · diagnóstico da URL e das chamadas (sem host, usuário ou token)', () => {
  it('URL base: só esquema, domínio e porta do secret; caminho, consulta e âncora descartados', () => {
    expect(urlBase('https://h.invalid')).toBe('https://h.invalid/webservice/v1');
    expect(urlBase('https://h.invalid///')).toBe('https://h.invalid/webservice/v1');
    expect(urlBase('https://h.invalid/app/login')).toBe('https://h.invalid/webservice/v1');
    expect(urlBase('https://h.invalid/app/')).toBe('https://h.invalid/webservice/v1');
    expect(urlBase('https://h.invalid/webservice/v1/')).toBe('https://h.invalid/webservice/v1');
    expect(urlBase('https://h.invalid/WebService/v1/filial')).toBe('https://h.invalid/webservice/v1');
    expect(urlBase('https://h.invalid/app/webservice/v1?x=1#y')).toBe('https://h.invalid/webservice/v1');
    expect(urlBase('https://h.invalid?x=1#y')).toBe('https://h.invalid/webservice/v1');
    expect(urlBase('  https://h.invalid/  ')).toBe('https://h.invalid/webservice/v1');
    expect(urlBase('http://h.invalid:8080/adm.php')).toBe('http://h.invalid:8080/webservice/v1'); // porta mantida
    expect(urlBase('https://u:s@h.invalid/x')).toBe('https://h.invalid/webservice/v1'); // usuário:senha descartados
    expect(urlBase('h.invalid/app')).toBe('https://h.invalid/webservice/v1'); // sem esquema: https
  });

  it('diagnóstico do secret: esquema, barra no fim, /webservice/v1, caminho e caminhos chamados com HOST', () => {
    expect(diagnosticarUrl('https://ixc.exemplo.invalid/app/', ['filial', 'contas'])).toEqual({
      esquema: 'https', terminaComBarra: true, contemWebservice: false, caminhoNoSecret: 'HOST/app/',
      caminhos: { filial: 'HOST/webservice/v1/filial', contas: 'HOST/webservice/v1/contas' },
    });
    // caminho a mais no secret: continua visível no diagnóstico, mas as chamadas vão para a raiz do domínio
    expect(diagnosticarUrl('https://ixc.exemplo.invalid/app/login', ['filial'])).toEqual({
      esquema: 'https', terminaComBarra: false, contemWebservice: false, caminhoNoSecret: 'HOST/app/login', caminhos: { filial: 'HOST/webservice/v1/filial' },
    });
    expect(diagnosticarUrl('http://ixc.exemplo.invalid:8080/webservice/v1', ['filial'])).toEqual({
      esquema: 'http', terminaComBarra: false, contemWebservice: true, caminhoNoSecret: 'HOST/webservice/v1', caminhos: { filial: 'HOST/webservice/v1/filial' },
    });
    expect(diagnosticarUrl('ixc.exemplo.invalid', ['filial'])).toMatchObject({ esquema: '(sem esquema)', caminhoNoSecret: 'HOST', caminhos: { filial: 'HOST/webservice/v1/filial' } });
    expect(caminhoComHost('https://outro.invalid/login', 'ixc.exemplo.invalid')).toBe('HOST(outro)/login');
  });

  it('trecho do corpo: até 120 caracteres, host → HOST, URLs → HOST, sequências longas → ***', () => {
    const t = trechoSeguro(`<html>Erro em ixc.exemplo.invalid veja https://outro.invalid/x token ${'a1'.repeat(20)} fim ${'x'.repeat(300)}`, 'ixc.exemplo.invalid');
    expect(t).toMatch(/^<html>Erro em HOST veja HOST\/x token \*\*\* fim \*\*\*$/);
    expect(t.length).toBeLessThanOrEqual(120);
    expect(trechoSeguro('id=abc segredo-curto', 'h', ['segredo-curto'])).toBe('id=abc ***');
  });

  it('cada chamada: status, content-type, redirecionamento (com HOST) e início do corpo, sem vazar host, usuário ou token', async () => {
    const env = { IXC_URL: 'https://ixc.exemplo.invalid/', IXC_USER_ID: 'usuario-api-77', IXC_TOKEN: 'tokensecreto0123456789abcdef' };
    const cab = (ct: string) => ({ get: (n: string) => (n.toLowerCase() === 'content-type' ? ct : null) });
    const buscar: Buscar = async url => {
      const rec = url.split('/').pop()!;
      if (rec === 'filial' || rec === 'contas') return { ok: false, status: 404, headers: cab('text/html; charset=UTF-8'), text: async () => `<h1>Not Found</h1> The requested URL /webservice/v1/${rec} was not found on ixc.exemplo.invalid. usuario-api-77 tokensecreto0123456789abcdef` };
      if (rec === 'fn_apagar') return { ok: true, status: 200, redirected: true, url: 'https://ixc.exemplo.invalid/adm.php?login=1', headers: cab('text/html'), text: async () => '<!DOCTYPE html><title>Login IXC</title><form action="https://ixc.exemplo.invalid/login">' };
      return { ok: true, status: 200, headers: cab('application/json'), text: async () => JSON.stringify({ total: '1', registros: [{ id: '1', historico: 'Cliente Sigiloso', valor_total_recebido: '99.00' }] }) };
    };
    const r = await testarAcessoIxc(IBL, env, buscar, '2026-11-10');
    expect(r.diagnosticoUrl).toEqual({ esquema: 'https', terminaComBarra: true, contemWebservice: false, caminhoNoSecret: 'HOST/', caminhos: {
      filial: 'HOST/webservice/v1/filial', fn_apagar: 'HOST/webservice/v1/fn_apagar', fn_areceber_baixas: 'HOST/webservice/v1/fn_areceber_baixas', contas: 'HOST/webservice/v1/contas' } });
    const ch = (rec: string) => r.chamadas!.find(c => c.recurso === rec)!;
    expect(ch('filial')).toEqual({ recurso: 'filial', metodo: 'POST', caminho: 'HOST/webservice/v1/filial', status: 404, contentType: 'text/html; charset=UTF-8', redirecionado: false,
      inicioCorpo: 'Not Found The requested URL /webservice/v1/filial was not found on HOST. *** ***' });
    expect(ch('fn_apagar')).toMatchObject({ status: 200, contentType: 'text/html', redirecionado: true, caminhoFinal: 'HOST/adm.php', inicioCorpo: 'Login IXC' });
    // resposta JSON com registros: só o resumo (sem nomes, valores, históricos)
    expect(ch('fn_areceber_baixas').inicioCorpo).toBe('JSON: total=1, registros=1 (conteúdo omitido)');
    expect(r.erros).toEqual([
      'filial: HTTP 404: Not Found The requested URL /webservice/v1/filial was not found on HOST. *** ***',
      'fn_apagar: resposta não é JSON: Login IXC',
      'contas: HTTP 404: Not Found The requested URL /webservice/v1/contas was not found on HOST. *** ***',
    ]);
    const json = JSON.stringify(r);
    for (const proibido of ['ixc.exemplo.invalid', 'usuario-api-77', 'tokensecreto0123456789abcdef', btoa('usuario-api-77:tokensecreto0123456789abcdef'), 'Cliente Sigiloso', '99.00']) expect(json).not.toContain(proibido);
  });

  it('secret "https://HOST/app/login": as chamadas vão para https://HOST/webservice/v1/<recurso>', async () => {
    const urls: string[] = [];
    const buscar: Buscar = async url => { urls.push(url); return { ok: true, status: 200, text: async () => '{"total":"0","registros":[]}' }; };
    const r = await testarAcessoIxc(IBL, { ...ENV, IXC_URL: 'https://ixc.exemplo.invalid/app/login' }, buscar, '2026-11-10');
    expect([...new Set(urls.map(u => u.split('?')[0]!))]).toEqual(['filial', 'fn_apagar', 'fn_areceber_baixas', 'contas'].map(x => `https://ixc.exemplo.invalid/webservice/v1/${x}`));
    expect(r.diagnosticoUrl!.caminhoNoSecret).toBe('HOST/app/login');
    expect(r.chamadas!.map(c => c.caminho)).toContain('HOST/webservice/v1/filial');
    expect(JSON.stringify(r)).not.toContain('ixc.exemplo.invalid');
  });

  it('credencial igual à que funciona fora do app: token "59:código" vai inteiro no Basic; espaços e quebras removidos', async () => {
    expect(montarCredencial('59', '59:codigoabc')).toBe('59:codigoabc');
    expect(montarCredencial(' 59\n', '\t59:codigoabc\r\n')).toBe('59:codigoabc');
    expect(montarCredencial('59', 'codigoabc')).toBe('59:codigoabc');
    expect(cabecalhoAutorizacao(' 59 ', ' 59:codigoabc\n')).toBe(`Basic ${btoa('59:codigoabc')}`);
    let enviado = '';
    const buscar: Buscar = async (_u, init) => { enviado = init.headers['Authorization']!; return { ok: true, status: 200, text: async () => '{"total":"0","registros":[]}' }; };
    await testarAcessoIxc(IBL, { IXC_URL: 'https://ixc.exemplo.invalid', IXC_USER_ID: '59\n', IXC_TOKEN: ' 59:codigoabc ' }, buscar, '2026-11-10');
    expect(enviado).toBe(`Basic ${btoa('59:codigoabc')}`);
  });

  it('diagnóstico da credencial: só sim/não e quantidades, nenhum valor', async () => {
    expect(diagnosticarCredencial('59', '59:codigoabc')).toEqual({ usuarioSoNumero: true, tokenTemDoisPontos: true, numeroAntesDoisPontosIgualUsuario: true, espacosNoUsuario: false, espacosNoToken: false, credencialComUmDoisPontos: true, tamanhoCredencial: 12 });
    expect(diagnosticarCredencial(' 59\n', '59:codigoabc\r\n')).toMatchObject({ espacosNoUsuario: true, espacosNoToken: true, numeroAntesDoisPontosIgualUsuario: true, tamanhoCredencial: 12 });
    expect(diagnosticarCredencial('59', '60:codigoabc')).toMatchObject({ numeroAntesDoisPontosIgualUsuario: false, credencialComUmDoisPontos: true });
    expect(diagnosticarCredencial('59', 'codigoabc')).toMatchObject({ tokenTemDoisPontos: false, numeroAntesDoisPontosIgualUsuario: null, credencialComUmDoisPontos: true, tamanhoCredencial: 12 });
    expect(diagnosticarCredencial('59', '59:cod:igo')).toMatchObject({ credencialComUmDoisPontos: false });
    expect(diagnosticarCredencial('usuario59', 'abc')).toMatchObject({ usuarioSoNumero: false });
    const r = await testarAcessoIxc(IBL, { IXC_URL: 'https://ixc.exemplo.invalid', IXC_USER_ID: '59', IXC_TOKEN: '59:codigosecreto123' }, async () => ({ ok: true, status: 200, text: async () => '{"total":"0","registros":[]}' }), '2026-11-10');
    expect(r.diagnosticoCredencial).toEqual({ usuarioSoNumero: true, tokenTemDoisPontos: true, numeroAntesDoisPontosIgualUsuario: true, espacosNoUsuario: false, espacosNoToken: false, credencialComUmDoisPontos: true, tamanhoCredencial: 19 });
    expect(JSON.stringify(r.diagnosticoCredencial)).not.toMatch(/59|codigosecreto/);
  });

  it('cabeçalho ixcsoft: listar em todos os recursos; sempre POST com corpo JSON e sem query string (inclusive baixas)', async () => {
    const vistos: { rec: string; method: string; ixcsoft?: string; temCorpo: boolean; url: string }[] = [];
    const buscar: Buscar = async (url, init) => { vistos.push({ rec: url.split('/').pop()!, method: init.method, ixcsoft: init.headers['ixcsoft'], temCorpo: init.body !== undefined, url }); return { ok: true, status: 200, text: async () => '{"total":"0","registros":[]}' }; };
    await testarAcessoIxc(IBL, ENV, buscar, '2026-11-10');
    expect([...new Set(vistos.map(v => v.rec))]).toEqual(['filial', 'fn_apagar', 'fn_areceber_baixas', 'contas']);
    expect(vistos.every(v => v.ixcsoft === 'listar' && v.method === 'POST' && v.temCorpo)).toBe(true);
    expect(vistos.some(v => v.url.includes('?'))).toBe(false);
  });
});

describe('IXC · nomes dos secrets, IP de saída e IP recusado', () => {
  const ok = async () => ({ ok: true, status: 200, text: async () => '{"total":"0","registros":[]}' });
  it('IBL lê primeiro IXC_IBL_NET_* e, se não existirem, os antigos; ML NET continua IXC_ML_NET_*', async () => {
    const urls: string[] = [];
    const buscar: Buscar = async url => { urls.push(url); return ok(); };
    const novos = { IXC_IBL_NET_URL: 'https://novo.invalid', IXC_IBL_NET_USER_ID: '59', IXC_IBL_NET_TOKEN: '59:codigonovo', IXC_URL: 'https://antigo.invalid', IXC_USER_ID: '1', IXC_TOKEN: 'velho' };
    const r = await testarAcessoIxc(IBL, novos, buscar, '2026-11-10');
    expect(r.secretsUsados).toEqual({ url: 'IXC_IBL_NET_URL', usuario: 'IXC_IBL_NET_USER_ID', token: 'IXC_IBL_NET_TOKEN' });
    expect(urls.every(u => u.startsWith('https://novo.invalid/webservice/v1/'))).toBe(true);
    // só os antigos (secrets novos ausentes ou vazios)
    const so = await testarAcessoIxc(IBL, { IXC_IBL_NET_URL: '  ', IXC_URL: 'https://antigo.invalid', IXC_USER_ID: '1', IXC_TOKEN: 'velho' }, buscar, '2026-11-10');
    expect(so.secretsUsados).toEqual({ url: 'IXC_URL', usuario: 'IXC_USER_ID', token: 'IXC_TOKEN' });
    // a sincronização usa a mesma leitura
    expect(credenciaisDoAcesso(IBL, novos)).toEqual({ base: 'https://novo.invalid/webservice/v1', autorizacao: `Basic ${btoa('59:codigonovo')}` });
    expect(credenciaisDoAcesso(ACESSOS_IXC[1]!, { IXC_ML_NET_URL: 'https://ml.invalid', IXC_ML_NET_USER_ID: '8', IXC_ML_NET_TOKEN: 'x' })).toEqual({ base: 'https://ml.invalid/webservice/v1', autorizacao: `Basic ${btoa('8:x')}` });
    expect(JSON.stringify(r)).not.toMatch(/novo\.invalid|codigonovo/);
  });

  it('IP público de saída: api.ipify.org com 5 s; falha → "não foi possível obter"', async () => {
    const chamadas: string[] = [];
    const ip = (resp: any): BuscarIp => async url => { chamadas.push(url); return resp; };
    expect(await ipDeSaida(ip({ ok: true, text: async () => '{"ip":"203.0.113.7"}' }))).toBe('203.0.113.7');
    expect(chamadas).toEqual([URL_IP_SAIDA]);
    expect(URL_IP_SAIDA).toBe('https://api.ipify.org?format=json');
    expect(await ipDeSaida(ip({ ok: true, text: async () => '{"ip":"2001:db8::1"}' }))).toBe('2001:db8::1');
    expect(await ipDeSaida(ip({ ok: false, text: async () => '' }))).toBe(IP_NAO_OBTIDO);
    expect(await ipDeSaida(ip({ ok: true, text: async () => '<html>' }))).toBe(IP_NAO_OBTIDO);
    expect(await ipDeSaida(ip({ ok: true, text: async () => '{"ip":"<script>"}' }))).toBe(IP_NAO_OBTIDO);
    expect(await ipDeSaida(async () => { throw new TypeError('rede'); })).toBe(IP_NAO_OBTIDO);
    vi.useFakeTimers();
    const lento: BuscarIp = (_u, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(Object.assign(new Error('a'), { name: 'AbortError' }))));
    const p = ipDeSaida(lento);
    await vi.advanceTimersByTimeAsync(TEMPO_LIMITE_IP_MS);
    expect(await p).toBe(IP_NAO_OBTIDO);
    expect(TEMPO_LIMITE_IP_MS).toBe(5_000);
  });

  it('resposta "Seu IP não está liberado para efetuar login!": mensagem clara, por acesso, com o IP de saída', async () => {
    const recusa: Buscar = async () => ({ ok: true, status: 200, text: async () => '{"type":"error","message":"Seu IP não está liberado para efetuar login!"}' });
    const r = await testarConexaoIxcCom({ IXC_ML_NET_URL: 'https://ml.invalid', IXC_ML_NET_USER_ID: '8', IXC_ML_NET_TOKEN: 'x' }, recusa, '2026-11-10', async () => ({ ok: true, text: async () => '{"ip":"203.0.113.7"}' }));
    const ml = r.find(x => x.acesso === 'ML NET')!;
    expect(ml.ipRecusado).toBe(true);
    expect(ml.ipSaida).toBe('203.0.113.7');
    // texto padrão + texto original do IXC (mascarado) + IP de saída no momento daquela leitura
    expect(ml.erros[0]).toBe(`filial: ${MENSAGEM_IP_RECUSADO} Resposta do IXC: "Seu IP não está liberado para efetuar login!" IP de saída nesta leitura: 203.0.113.7.`);
    expect(MENSAGEM_IP_RECUSADO).toBe('O IXC recusou o IP do servidor do app. É preciso liberar este IP no IXC ou usar um usuário de API sem restrição de IP.');
    // também em HTML com erro HTTP
    const html: Buscar = async () => ({ ok: false, status: 403, text: async () => '<p>Seu IP não está liberado para efetuar login!</p>' });
    const h = await testarAcessoIxc(IBL, ENV, html, '2026-11-10');
    expect(h.erros.every(e => e.includes(MENSAGEM_IP_RECUSADO) && e.endsWith('Resposta do IXC: "Seu IP não está liberado para efetuar login!"'))).toBe(true); // sem buscarIp: sem o IP
    // IBL sem secrets (só ML NET configurada): sem IP recusado, mas com o IP de saída
    const ibl = r.find(x => x.acesso === 'IBL / NET PARA')!;
    expect(ibl).toMatchObject({ ipSaida: '203.0.113.7', erros: ['secrets ausentes: teste não executado'] });
    expect(ibl.ipRecusado).toBeUndefined();
  });
});

describe('IXC · mensagens HTML, baixas (uma leitura, GET) e filial sem permissão', () => {
  const json = (o: unknown) => async () => ({ ok: true, status: 200, text: async () => JSON.stringify(o) });
  /** IXC simulado: a rota de baixas responde com `baixas` (uma leitura só); as demais, `filial` ou vazio. */
  const ixc = (p: { filial?: any; baixas: any }): Buscar => async url => {
    const rec = url.split('?')[0]!.split('/').pop()!;
    const resp = (r: any) => (typeof r === 'function' ? r() : json(r)());
    if (rec === 'fn_areceber_baixas') return resp(p.baixas);
    if (rec === 'filial' && p.filial) return resp(p.filial);
    return json({ total: '0', registros: [] })();
  };

  it('HTML: texto da mensagem sem tags e estilos, espaços juntados, até 300 caracteres e mascarado', async () => {
    expect(textoDeHtml('<html><head><style>body{color:red}</style><script>var x=1;</script></head><body><h1>Erro&nbsp;interno</h1>\n\n<p>Tente  &amp; volte</p><!-- c --></body></html>')).toBe('Erro interno Tente & volte');
    const longo = `<html><style>.a{}</style><body><p>Falha no servidor ixc.exemplo.invalid com token tokensecreto0123456789abcdef.</p><p>${'detalhe '.repeat(80)}</p></body></html>`;
    const r = await testarAcessoIxc(IBL, { IXC_URL: 'https://ixc.exemplo.invalid', IXC_USER_ID: '59', IXC_TOKEN: '59:tokensecreto0123456789abcdef' },
      async () => ({ ok: false, status: 500, headers: { get: () => 'text/html' }, text: async () => longo }), '2026-11-10');
    const c = r.chamadas!.find(x => x.recurso === 'filial')!;
    expect(c.inicioCorpo.startsWith('Falha no servidor HOST com token ***. detalhe detalhe')).toBe(true);
    expect(c.inicioCorpo.length).toBe(300);
    expect(c.inicioCorpo).not.toMatch(/<|style|ixc\.exemplo|tokensecreto/);
    expect(r.erros[0]!.startsWith('filial: HTTP 500: Falha no servidor HOST')).toBe(true);
  });

  it('baixas: uma leitura (GET, fn_movim_finan); as do dia são contadas no app pela data da baixa', async () => {
    const r = await testarAcessoIxc(IBL, ENV, ixc({ baixas: {
      total: '5321', registros: [{ id: '1', data: '2026-11-10', conta_: '5', tipo_recebimento: 'D' }, { id: '2', data: '2026-11-10', conta_: '5', tipo_recebimento: 'D' }, { id: '3', data: '2026-11-09', conta_: '5' }],
    } }), '2026-11-10');
    expect(r.baixasDiagnostico).toEqual({
      semFiltro: { resultado: 'ok', quantidade: 3, total: 5321 },
      comFiltro: [],
      formatoQueFuncionou: 'fn_movim_finan.id desc, rp=50 (filtro do dia no app)',
    });
    expect(r.baixasNoDia).toMatchObject({ quantidade: 2, formatoData: 'fn_movim_finan.id desc, rp=50 (filtro do dia no app)', porConta: [{ conta: '5', quantidade: 2 }] });
    expect(r.erros).toEqual([]);
  });

  it('baixas sem permissão: a leitura falha e o erro é mostrado uma vez; sem contagem do dia', async () => {
    const semPerm = { type: 'error', message: 'Você não tem permissão para acessar Recebimentos' };
    const r = await testarAcessoIxc(IBL, ENV, ixc({ baixas: semPerm }), '2026-11-10');
    const msg = 'fn_areceber_baixas: o IXC recusou a consulta: Você não tem permissão para acessar Recebimentos';
    expect(r.baixasDiagnostico!.semFiltro).toEqual({ resultado: 'erro', erro: msg, semPermissao: true });
    expect(r.baixasDiagnostico!.comFiltro).toEqual([]);
    expect(r.baixasDiagnostico!.formatoQueFuncionou).toBeNull();
    expect(r.baixasNoDia).toBeUndefined();
    expect(r.erros).toEqual([msg]);
  });

  it('baixas: sem nenhuma do dia → quantidade 0; a leitura respondeu, então não há erro', async () => {
    const r = await testarAcessoIxc(IBL, ENV, ixc({ baixas: { total: '3', registros: [{ id: '1', data: '2026-11-09', conta_: '5' }] } }), '2026-11-10');
    expect(r.baixasNoDia).toMatchObject({ quantidade: 0 });
    expect(r.erros).toEqual([]);
  });

  it('filial sem permissão: aviso (não erro), dizendo que a sincronização não depende da lista; outros erros de filial continuam erro', async () => {
    const ok = { total: '0', registros: [] };
    const sem = await testarAcessoIxc(IBL, ENV, ixc({ filial: { type: 'error', message: 'Usuário não tem permissão para Filial' }, baixas: ok }), '2026-11-10');
    expect(sem.avisos).toEqual([AVISO_FILIAL_SEM_PERMISSAO]);
    expect(AVISO_FILIAL_SEM_PERMISSAO).toMatch(/não tem permissão para listar as filiais.*A sincronização não depende dessa lista/);
    expect(sem.erros).toEqual([]);
    expect(sem.filiais).toBeUndefined();
    const html = await testarAcessoIxc(IBL, ENV, ixc({ filial: async () => ({ ok: false, status: 403, headers: { get: () => 'text/html' }, text: async () => '<h2>Sem permissão</h2>' }), baixas: { semFiltro: ok, br: ok, iso: ok } }), '2026-11-10');
    expect(html.avisos).toEqual([AVISO_FILIAL_SEM_PERMISSAO]);
    const outro = await testarAcessoIxc(IBL, ENV, ixc({ filial: async () => ({ ok: false, status: 500, text: async () => 'falhou' }), baixas: { semFiltro: ok, br: ok, iso: ok } }), '2026-11-10');
    expect(outro.avisos).toBeUndefined();
    expect(outro.erros).toEqual(['filial: HTTP 500: falhou']);
  });
});

describe('IXC · função do servidor e botão', () => {
  const contexto = () => ({ userId: 'u1', supabase: { rpc: async (_f: string, a: any) => ({ data: sb.admin && a._role === 'admin', error: null }) } });

  it('só admin: não admin é recusado antes de qualquer chamada', async () => {
    sb.admin = false;
    const fetchFalso = vi.fn();
    vi.stubGlobal('fetch', fetchFalso);
    await expect((testarConexaoIxc as any).handler({ context: contexto(), data: { dia: '2026-11-10' } })).rejects.toThrow(/administrador/);
    expect(fetchFalso).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('admin: executa com os secrets do servidor (aqui ausentes → só presente/ausente)', async () => {
    // sem rede: o fetch simulado responde só o IP de saída (os secrets estão ausentes, então o IXC não é chamado)
    const fetchFalso = vi.fn(async (url: string) => ({ ok: true, text: async () => (String(url).includes('ipify') ? '{"ip":"198.51.100.4"}' : '{}') }));
    vi.stubGlobal('fetch', fetchFalso);
    const r = await (testarConexaoIxc as any).handler({ context: contexto(), data: { dia: '2026-11-10' } });
    vi.unstubAllGlobals();
    expect(fetchFalso.mock.calls.map(c => c[0])).toEqual(['https://api.ipify.org?format=json']);
    expect(r.map((a: any) => a.ipSaida)).toEqual(['198.51.100.4', '198.51.100.4']);
    expect(r).toHaveLength(2);
    for (const a of r) expect(Object.values(a.secrets).every(v => v === 'presente' || v === 'ausente')).toBe(true);
  });

  it('dia inválido é recusado pela validação', () => {
    expect(() => (testarConexaoIxc as any)({ context: contexto(), data: { dia: '10/11/2026' } })).toThrow();
  });

  it('botão "Testar conexão IXC" só para admin; mostra presença, filiais, quantidades e baixas por conta', async () => {
    const { container } = render(<IxcTesteAdmin isAdmin={false} />);
    expect(container.innerHTML).toBe('');
    cleanup();
    sb.resultado = [{
      acesso: 'IBL / NET PARA', secrets: { url: 'presente', usuario: 'presente', token: 'presente' }, erros: [],
      filiais: [{ id: '1', nome: 'IBL Centro', ativo: true }, { id: '9', nome: 'NET PARA Sul', ativo: false }],
      contasPagarEmAberto: { quantidade: 42 },
      baixasNoDia: { quantidade: 3, porConta: [{ conta: '5', quantidade: 2 }, { conta: '2', quantidade: 1 }], porTipo: [{ tipo: 'D', quantidade: 2 }, { tipo: 'B', quantidade: 1 }], porTipoEConta: [{ tipo: 'D', conta: '5', quantidade: 2 }, { tipo: 'B', conta: '2', quantidade: 1 }], campoConta: 'conta_', formatoData: 'DD/MM/AAAA' },
      contas: [{ id: '5', nome: 'Caixa da loja', tipo: 'C' }, { id: '2', nome: 'Banco do Brasil', tipo: 'B' }],
      diagnosticoUrl: { esquema: 'https', terminaComBarra: false, contemWebservice: false, caminhoNoSecret: 'HOST', caminhos: { filial: 'HOST/webservice/v1/filial' } },
      secretsUsados: { url: 'IXC_IBL_NET_URL', usuario: 'IXC_IBL_NET_USER_ID', token: 'IXC_IBL_NET_TOKEN' }, ipSaida: '203.0.113.7', ipRecusado: true,
      avisos: ['Aviso de teste'],
      baixasDiagnostico: { semFiltro: { resultado: 'ok', quantidade: 1, total: 99 }, comFiltro: [{ formato: 'DD/MM/AAAA', resultado: 'erro', erro: 'filtro ruim' }, { formato: 'AAAA-MM-DD', resultado: 'ok', quantidade: 3 }], formatoQueFuncionou: 'AAAA-MM-DD' },
      diagnosticoCredencial: { usuarioSoNumero: true, tokenTemDoisPontos: true, numeroAntesDoisPontosIgualUsuario: false, espacosNoUsuario: false, espacosNoToken: true, credencialComUmDoisPontos: true, tamanhoCredencial: 67 },
      chamadas: [{ recurso: 'filial', metodo: 'POST', caminho: 'HOST/webservice/v1/filial', status: 404, contentType: 'text/html', redirecionado: true, caminhoFinal: 'HOST/x', inicioCorpo: 'Not Found' }],
    }, { acesso: 'ML NET', secrets: { url: 'ausente', usuario: 'ausente', token: 'ausente' }, erros: ['secrets ausentes: teste não executado'] }];
    render(<IxcTesteAdmin isAdmin />);
    fireEvent.change(screen.getByLabelText('Dia das baixas'), { target: { value: '2026-11-10' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Testar conexão IXC/ })); });
    expect(sb.chamadas).toEqual([{ data: { dia: '2026-11-10' } }]);
    const ibl = document.querySelector('[data-acesso-ixc="IBL / NET PARA"]')!;
    expect(ibl.querySelector('[data-secrets]')!.textContent).toBe('URL: presente · Usuário: presente · Token: presente');
    expect(ibl.querySelector('[data-diagnostico-url]')!.textContent).toMatch(/Esquema: https · Termina com barra: não · Já contém \/webservice\/v1: não · Caminho no secret: HOST/);
    expect(ibl.querySelector('[data-caminho="filial"]')!.textContent).toBe('HOST/webservice/v1/filial');
    expect(ibl.querySelector('[data-avisos]')!.textContent).toBe('Aviso de teste');
    expect(ibl.querySelector('[data-baixas-sem-filtro]')!.textContent).toBe('Baixas sem filtro de data (rp=1): ok (total 99)');
    expect(ibl.querySelector('[data-baixas-com-filtro="DD/MM/AAAA"]')!.textContent).toBe('Baixas com filtro de data (DD/MM/AAAA): erro: filtro ruim');
    expect(ibl.querySelector('[data-baixas-com-filtro="AAAA-MM-DD"]')!.textContent).toBe('Baixas com filtro de data (AAAA-MM-DD): ok (3 baixa(s))');
    expect(ibl.querySelector('[data-baixas-formato]')!.textContent).toBe('Formato de data que funcionou: AAAA-MM-DD');
    expect(ibl.querySelector('[data-secrets-usados]')!.textContent).toBe('Secrets lidos: IXC_IBL_NET_URL, IXC_IBL_NET_USER_ID, IXC_IBL_NET_TOKEN');
    expect(ibl.querySelector('[data-ip-saida]')!.textContent).toBe('IP público de saída do servidor: 203.0.113.7');
    expect(ibl.querySelector('[data-ip-recusado]')!.textContent).toBe(`${MENSAGEM_IP_RECUSADO} IP do servidor: 203.0.113.7.`);
    expect(ibl.querySelector('[data-diagnostico-credencial]')!.textContent!.replace(/\s+/g, ' ').trim()).toBe('Usuário só número: sim · Token tem ":": sim · Número antes do ":" igual ao usuário: não · Espaços/quebras no início ou fim: usuário não, token sim (removidos) · Credencial com exatamente um ":": sim · Tamanho da credencial: 67');
    expect([...ibl.querySelectorAll('[data-chamada="filial"] td')].map(td => td.textContent)).toEqual(['POST filial', 'HOST/webservice/v1/filial', '404', 'text/html', 'sim → HOST/x', 'Not Found']);
    expect(ibl.querySelector('[data-filiais]')!.textContent).toBe('Filiais (2): 1 · IBL Centro; 9 · NET PARA Sul (inativa)');
    expect(ibl.querySelector('[data-apagar]')!.textContent).toBe('Contas a pagar em aberto: 42');
    expect([...ibl.querySelectorAll('[data-conta]')].map(tr => tr.textContent)).toEqual(['52', '21']);
    expect([...ibl.querySelectorAll('[data-tipo]')].map(tr => tr.textContent)).toEqual(['D (Dinheiro)2', 'B (Boleto)1']);
    expect([...ibl.querySelectorAll('[data-tipo-conta]')].map(tr => tr.getAttribute('data-tipo-conta') + '=' + tr.lastElementChild!.textContent)).toEqual(['D|5=2', 'B|2=1']);
    expect(ibl.querySelector('[data-contas]')!.textContent).toBe('Contas cadastradas (2): 5 · Caixa da loja · C (Caixa); 2 · Banco do Brasil · B (Banco)');
    expect(document.querySelector('[data-acesso-ixc="ML NET"] [data-erros]')!.textContent).toBe('secrets ausentes: teste não executado');
  });
});

describe('IXC · bloqueio de IP só com a frase do IXC e sem registros', () => {
  it('JSON de contas a pagar com "tipo_pix" e "liberado":"S" é sucesso, não bloqueio de IP', async () => {
    const corpo = JSON.stringify({ page: '1', total: '3823', registros: [{ id: '1', tipo_pagamento: 'Pix', tipo_pix: 'cpf', chave_pix: 'x', liberado: 'S', obs: 'Pagamento liberado pelo IP do escritório' }] });
    const buscar: Buscar = async () => ({ ok: true, status: 200, headers: { get: () => 'application/json' }, text: async () => corpo });
    const r = await listar(buscar, 'https://h.invalid/webservice/v1', 'Basic x', 'fn_apagar', { qtype: 'fn_apagar.status', query: 'A', oper: '=', rp: 1 });
    expect(r).toMatchObject({ total: 3823 });
    const t = await testarAcessoIxc(IBL, ENV, buscar, '2026-11-10');
    expect(t.erros.filter(e => e.includes(MENSAGEM_IP_RECUSADO))).toEqual([]);
    expect(t.contasPagarEmAberto).toEqual({ quantidade: 3823 });
  });

  it('frase "IP não está liberado" (com acento, sem acento ou escapada \\u00e3) sem registros = bloqueio; "liberado" sozinho não é', () => {
    expect(respostaDeIpRecusado('{"type":"error","message":"Seu IP n\\u00e3o est\\u00e1 liberado para efetuar login!"}')).toBe(true);
    expect(respostaDeIpRecusado('Seu IP não está liberado para efetuar login!')).toBe(true);
    expect(respostaDeIpRecusado('<p>Seu IP nao esta liberado</p>')).toBe(true);
    expect(respostaDeIpRecusado('{"tipo_pix":"cpf","liberado":"S"}')).toBe(false);
    expect(respostaDeIpRecusado('{"type":"error","message":"Registro não liberado"}')).toBe(false);
  });

  it('JSON de erro escapado vira bloqueio de IP; mesma frase dentro de uma lista com registros, não', async () => {
    const erro = '{"type":"error","message":"Seu IP n\\u00e3o est\\u00e1 liberado para efetuar login!"}';
    const b1: Buscar = async () => ({ ok: true, status: 200, text: async () => erro });
    await expect(listar(b1, 'https://h.invalid/webservice/v1', 'Basic x', 'filial', { qtype: 'filial.id', query: '0', oper: '>' })).rejects.toMatchObject({ ipRecusado: true });
    const lista = JSON.stringify({ total: '1', registros: [{ id: '1', obs: 'Seu IP não está liberado (texto de um registro)' }] });
    const b2: Buscar = async () => ({ ok: true, status: 200, text: async () => lista });
    await expect(listar(b2, 'https://h.invalid/webservice/v1', 'Basic x', 'filial', { qtype: 'filial.id', query: '0', oper: '>' })).resolves.toMatchObject({ total: 1 });
  });
});
