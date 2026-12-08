// Classification engine - ported from conciliador_extratos_Final.py

const mapFiliais: Record<string, [string, string]> = {
  '26809-7': ['Augusto Correa', 'AUGUSTO CORREA / 26809-7'],
  '37238-2': ['Ulianopolis', 'ULIANOPOLIS / 37238-2'],
  '38370-8': ['Bragança', 'BRAGANÇA / 38370-8'],
  '40979-0': ['Itinga', 'ITINGA / 40979-0'],
  '301-8': ['Itinga', 'ITINGA / 301-8'],
  '32334-9': ['Castanhal', 'CASTANHAL / 32334-9'],
  '37212-9': ['Novo Repartimento', 'NOVO REP. / 37212-9'],
  '29270-2': ['Dom Eliseu', 'DOM ELISEU / 29270-2'],
  '29305-9': ['Tucurui', 'TUCURUI / 29305-9'],
  '38827-0': ['Salinopolis', 'ATALAIA / 38827-0'],
  '40983-9': ['Imperatriz', 'IMPERATRIZ / 40983-9'],
  '38356-2': ['Balsas', 'BALSAS / 38356-2'],
  '40382-2': ['Caxias', 'CAXIAS / 40382-2'],
  '21754-9': ['Açailândia', 'AÇAILÂNDIA / 21754-9'],
  '43814-6': ['Açailândia', 'GARANTIA / 43814-6'],
  '28463-7': ['Marabá', 'MARABÁ / 28463-7'],
  '25660-9': ['Igarape-Açu', 'IGARAPE-AÇU / 25660-9'],
  '24865-7': ['Barcarena', 'BARCARENA / 24865-7'],
  '23280-7': ['Santa Ines', 'SANTA INÊS / 23280-7'],
  '28397-5': ['Santa Izabel', 'SANTA IZABEL / 28397-5'],
  '26788-0': ['Marituba', 'MARITUBA / 26788-0'],
  '28675-3': ['Benevides', 'BENEVIDES / 28675-3'],
  '28672-9': ['Santa Maria', 'SANTA MARIA / 28672-9'],
  '24863-0': ['Abaetetuba', 'ABAETETUBA / 24863-0'],
  '28679-6': ['São Miguel', 'SÃO MIGUEL / 28679-6'],
  '32441-8': ['Capanema', 'CAPANEMA / 32441-8'],
  '39375-4': ['Capitão poço', 'CAPITÃO POÇO / 39375-4'],
  '24278-0': ['Rondon', 'RONDON / 24278-0'],
  '14455-0': ['Paragominas (IBL)', 'PARAGOMINAS (IBL) / 14455-0'],
  '5153-5': ['Imperatriz (IBL)', 'IMPERATRIZ / 5153-5'],
  '24703-0': ['Tailândia', 'TAILÂNDIA / 24703-0'],
  '101-5': ['Mãe do Rio', 'MÃE DO RIO / 101-5'],
  '26497-0': ['Paragominas (NET PARA)', 'PARAGOMINAS (NET PARA) / 26497-0'],
  '26517-9': ['Paragominas (ER DE ABREU)', 'PARAGOMINAS (ER DE ABREU) / 26517-9'],
};

const empresasGrupo = ['RA TELECOM', 'RA TELECOMUNICACOES', 'FIBRA X', 'M L NET', 'ML NET', 'M2', 'V E SERVICOS', 'VE SERVICOS', 'LA TELECOM', 'H3', 'ATALAIA', 'IBL', 'NOVA FIBRA', 'OLIVEIRA ABREU', 'NET PARA', 'ER DE ABREU'];

function removeAccents(str: string): string {
  return str.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

export function detectarFilial(contaNum: string): [string, string] {
  return mapFiliais[contaNum] ?? ['Geral', `Conta ${contaNum}`];
}

export function classificarMovimento(historico: string, fluxo: 'ENTRADA' | 'SAÍDA', contaDetectada: string): { classificacao: string; planoContas: string; centroCusto: string } {
  const txt = removeAccents(historico.toUpperCase());
  let classificacao = '';
  let planoContas = '';
  let centroCusto = '';

  // Centro de custo
  const mapCusto: Record<string, string> = {
    'ATALAIA': 'Atalaia', 'FIBRA X': 'Fibra X', 'VOAR': 'FT', 'H3': 'H3', 'IBL': 'IBL',
    'LA TELECOM': 'LA', 'M2': 'M2', 'NOVA FIBRA': 'Nova fibra', 'RA TELECOM': 'RA',
    'V E SERVICOS': 'VE', 'M L NET SERV': 'ML NET', 'NET PARA': 'NET PARA', 'ER DE ABREU': 'ER DE ABREU'
  };
  for (const [k, v] of Object.entries(mapCusto)) {
    if (txt.includes(removeAccents(k.toUpperCase()))) { centroCusto = v; break; }
  }

  // Tarifas (saída)
  if (fluxo === 'SAÍDA') {
    if (['CIELO', 'TARIFA', 'TED INTERNET', 'IOF S/ UTILIZACAO', 'LIQUIDACAO QRCODE PIX'].some(k => txt.includes(k))) {
      return { classificacao: 'DESPESAS FINANCEIRAS', planoContas: 'Tarifas Bancárias', centroCusto };
    }
  }

  // PIX / Depósitos
  if (['PIX REM', 'PIX RECEBIDO', 'DEP CHEQUE', 'DEPOSITO CHEQUE'].some(k => txt.includes(k))) {
    if (fluxo === 'ENTRADA' && empresasGrupo.some(e => txt.includes(e))) {
      return { classificacao: 'REPASSES ( C )', planoContas: 'Transferencias bancarias entre filiais', centroCusto };
    }
    if (fluxo === 'ENTRADA') {
      return { classificacao: 'RECEITAS', planoContas: 'Pix', centroCusto };
    }
  }

  // Cartão / QR Code
  if (['PIX QR CODE', 'LIQ. CIELO', 'VENDA CARTAO', 'MASTER', 'VISA', 'ELO'].some(k => txt.includes(k))) {
    classificacao = 'RECEITAS'; planoContas = 'Cartão';
  } else if (['DEP DINHEIRO', 'DEP.DINHEIRO', 'DEP CORBAN', 'DEPOSITO', 'TED-TRANSF ELET DISPON'].some(k => txt.includes(k))) {
    if (empresasGrupo.some(e => txt.includes(e))) {
      classificacao = 'REPASSES ( C )'; planoContas = 'Transferencias bancarias entre filiais';
    } else {
      classificacao = 'RECEITAS'; planoContas = 'Depósitos';
    }
  } else if (txt.includes('LIQUIDACAO')) {
    classificacao = 'RECEITAS'; planoContas = 'Retorno';
  } else if (txt.includes('RENTAB')) {
    classificacao = 'RECEITAS'; planoContas = 'Outras Receitas';
  }

  return { classificacao, planoContas, centroCusto };
}

export { mapFiliais, empresasGrupo };
