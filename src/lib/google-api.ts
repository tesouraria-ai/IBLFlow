// Google Sheets e Drive (REST, com fetch e token já obtido). Erros dizem a operação e o HTTP; o corpo da resposta não
// entra na mensagem (pode trazer detalhes da conta).
export const URL_SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
export const URL_DRIVE = 'https://www.googleapis.com/drive/v3/files';
/** Linhas por chamada de gravação: pequeno o bastante para o limite de tempo do servidor (Worker) em meses grandes. */
export const TAMANHO_BLOCO_LINHAS = 500;
const MIME_PLANILHA = 'application/vnd.google-apps.spreadsheet';

export class ErroGoogleApi extends Error {}

/** Letra(s) da coluna a partir do número (1 = A, 27 = AA). */
/** Nome da aba em notação A1: entre aspas simples (obrigatório com espaços, ex.: 'Em aberto'). */
export const abaA1 = (aba: string) => `'${aba.replace(/'/g, "''")}'`;

export function colunaLetra(n: number): string {
  let s = '';
  for (let k = n; k > 0; k = Math.floor((k - 1) / 26)) s = String.fromCharCode(65 + ((k - 1) % 26)) + s;
  return s;
}

export type ValorCelula = string | number | boolean;

/** Formatação do cabeçalho (primeira linha em negrito e fixa), em um único pedido por aba. */
export function formatacaoCabecalho(sheetId: number, largura: number) {
  return [
    { updateSheetProperties: { properties: { sheetId, gridProperties: { frozenRowCount: 1 } }, fields: 'gridProperties.frozenRowCount' } },
    { repeatCell: { range: { sheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: largura }, cell: { userEnteredFormat: { textFormat: { bold: true } } }, fields: 'userEnteredFormat.textFormat.bold' } },
  ];
}

export function criarClienteGoogle(token: string, fetchFn: typeof fetch = fetch) {
  const cabecalhos = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  async function chamar<T>(operacao: string, url: string, init: RequestInit = {}): Promise<T> {
    const r = await fetchFn(url, { ...init, headers: { ...cabecalhos, ...(init.headers ?? {}) } });
    if (!r.ok) throw new ErroGoogleApi(`Google ${operacao} respondeu HTTP ${r.status}.`);
    return (r.status === 204 ? {} : await r.json()) as T;
  }

  const api = {
    /** Id da planilha pelo nome exato (entre as não lixeira). Null se não existe. Mais de uma: erro (não escolhe sozinho). */
    async acharPlanilha(nome: string): Promise<string | null> {
      const q = `name = '${nome.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}' and mimeType = '${MIME_PLANILHA}' and trashed = false`;
      const j = await chamar<{ files?: { id: string }[] }>('Drive (procurar planilha)', `${URL_DRIVE}?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=10`);
      const achados = j.files ?? [];
      if (achados.length > 1) throw new ErroGoogleApi(`Há ${achados.length} planilhas com este nome no Drive: deixe só uma, ou informe o id.`);
      return achados[0]?.id ?? null;
    },

    /** Data de modificação do arquivo no Drive (ISO), com o mesmo escopo do Drive já usado para procurar a planilha. */
    async modificadaEm(planilhaId: string): Promise<string | null> {
      const j = await chamar<{ modifiedTime?: string }>('Drive (data de modificação)', `${URL_DRIVE}/${encodeURIComponent(planilhaId)}?fields=modifiedTime&supportsAllDrives=true`);
      return typeof j.modifiedTime === 'string' && j.modifiedTime ? j.modifiedTime : null;
    },

    /** Títulos das abas da planilha. */
    async abas(planilhaId: string): Promise<string[]> {
      const j = await chamar<{ sheets?: { properties?: { title?: string } }[] }>('Sheets (abas)', `${URL_SHEETS}/${planilhaId}?fields=sheets.properties.title`);
      return (j.sheets ?? []).map(s => String(s.properties?.title ?? '')).filter(Boolean);
    },

    /** Valores de uma aba inteira (texto como o Sheets mostra). Aba sem dados: lista vazia. */
    /** Valores crus: número continua número e data vem como número de série (não o texto do formato da célula). */
    async lerAba(planilhaId: string, aba: string): Promise<unknown[][]> {
      const url = `${URL_SHEETS}/${planilhaId}/values/${encodeURIComponent(`${abaA1(aba)}!A:AZ`)}?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER`;
      const j = await chamar<{ values?: unknown[][] }>('Sheets (ler aba)', url);
      return j.values ?? [];
    },

    /** Cria uma aba com o título dado (só quando ela não existe). */
    async criarAba(planilhaId: string, titulo: string): Promise<void> {
      await chamar('Sheets (criar aba)', `${URL_SHEETS}/${planilhaId}:batchUpdate`, {
        method: 'POST', body: JSON.stringify({ requests: [{ addSheet: { properties: { title: titulo } } }] }),
      });
    },

    /** Quantidade de linhas com conteúdo na coluna A (para saber o excedente a limpar). */
    async linhasPreenchidas(planilhaId: string, aba: string): Promise<number> {
      const j = await chamar<{ values?: unknown[][] }>('Sheets (ler linhas)', `${URL_SHEETS}/${planilhaId}/values/${encodeURIComponent(`${abaA1(aba)}!A:A`)}`);
      return (j.values ?? []).length;
    },

    /** Id numérico da aba (necessário para a formatação). Aba que não existe: erro. */
    async idDaAba(planilhaId: string, aba: string): Promise<number> {
      const j = await chamar<{ sheets?: { properties?: { sheetId?: number; title?: string } }[] }>('Sheets (id da aba)', `${URL_SHEETS}/${planilhaId}?fields=sheets.properties(sheetId,title)`);
      const achada = (j.sheets ?? []).find(s => s.properties?.title === aba);
      if (typeof achada?.properties?.sheetId !== 'number') throw new ErroGoogleApi(`Aba ${aba} não encontrada para formatar.`);
      return achada.properties.sheetId;
    },

    /**
     * Escreve o bloco (cabeçalho + linhas) a partir de A1: (1) limpa o intervalo que existia, de uma vez; (2) grava em partes
     * de TAMANHO_BLOCO_LINHAS, em USER_ENTERED; (3) uma única atualização de formatação no fim (cabeçalho em negrito e fixo).
     * Se uma gravação falhar no meio, a aba fica parcial até o próximo reprocessamento (a execução marca a aba com erro).
     */
    async escreverAba(planilhaId: string, aba: string, bloco: ValorCelula[][], largura: number): Promise<void> {
      // Só as colunas da aba (A até a largura). Uma linha maior que isso seria escrita nas fórmulas à direita: recusada.
      if (!Number.isInteger(largura) || largura < 1) throw new ErroGoogleApi('Largura da aba inválida.');
      if (bloco.some(l => l.length > largura)) throw new ErroGoogleApi(`Bloco da aba ${aba} com mais colunas que as ${largura} da aba.`);
      const linhas = bloco.map(l => [...l, ...Array(largura - l.length).fill('')] as ValorCelula[]);
      const ultimaColuna = colunaLetra(largura);
      const existentes = await api.linhasPreenchidas(planilhaId, aba);
      if (existentes > 0) {
        const limpar = `${abaA1(aba)}!A1:${ultimaColuna}${existentes}`;
        await chamar('Sheets (limpar aba)', `${URL_SHEETS}/${planilhaId}/values/${encodeURIComponent(limpar)}:clear`, { method: 'POST', body: '{}' });
      }
      for (let inicio = 0; inicio < linhas.length; inicio += TAMANHO_BLOCO_LINHAS) {
        const parte = linhas.slice(inicio, inicio + TAMANHO_BLOCO_LINHAS);
        const linhaInicial = inicio + 1;
        const faixa = `${abaA1(aba)}!A${linhaInicial}:${ultimaColuna}${linhaInicial + parte.length - 1}`;
        await chamar('Sheets (gravar bloco)', `${URL_SHEETS}/${planilhaId}/values/${encodeURIComponent(faixa)}?valueInputOption=USER_ENTERED`, {
          method: 'PUT', body: JSON.stringify({ range: faixa, majorDimension: 'ROWS', values: parte }),
        });
      }
      const sheetId = await api.idDaAba(planilhaId, aba);
      await chamar('Sheets (formatar aba)', `${URL_SHEETS}/${planilhaId}:batchUpdate`, {
        method: 'POST', body: JSON.stringify({ requests: formatacaoCabecalho(sheetId, largura) }),
      });
    },
  };
  return api;
}

export type ClienteGoogle = ReturnType<typeof criarClienteGoogle>;
