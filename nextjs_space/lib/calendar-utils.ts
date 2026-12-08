import type { Movimento, DiaCalendario, StatusConciliacao } from './types';
import { movimentoPertenceEmpresa } from './utils';

export function calcularCalendario(
  movimentos: Movimento[],
  ano: number,
  mes: number,
  saldoInicial: number,
  banco?: string,
  filial?: string,
  empresa?: string
): DiaCalendario[] {
  const diasNoMes = new Date(ano, mes, 0).getDate();
  const hoje = new Date();
  const hojeStr = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}-${String(hoje.getDate()).padStart(2, '0')}`;
  
  let filtrados = movimentos?.filter(m => {
    if (!m?.dataLancamento) return false;
    const [y, mo] = m.dataLancamento.split('-');
    if (parseInt(y) !== ano || parseInt(mo) !== mes) return false;
    if (banco && banco !== 'Todos' && m.banco !== banco) return false;
    if (filial && filial !== 'Todas' && m.filial !== filial) return false;
    return movimentoPertenceEmpresa(m, empresa);
  }) ?? [];

  let acumulado = saldoInicial;
  const dias: DiaCalendario[] = [];

  for (let d = 1; d <= diasNoMes; d++) {
    const dataStr = `${ano}-${String(mes).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const movsDia = filtrados.filter(m => m.dataLancamento === dataStr);
    
    const entradas = movsDia
      .filter(m => {
        const cl = m?.classificacao?.toUpperCase() ?? '';
        return cl.includes('RECEITA') || cl.includes('REPASSES ( C )');
      })
      .reduce((s, m) => s + Math.abs(m?.valor ?? 0), 0);
    
    const saidas = movsDia
      .filter(m => {
        const cl = m?.classificacao?.toUpperCase() ?? '';
        return !cl.includes('RECEITA') && !cl.includes('REPASSES ( C )') && cl !== '';
      })
      .reduce((s, m) => s + Math.abs(m?.valor ?? 0), 0);
    
    const saldoDia = entradas - saidas;
    acumulado += saldoDia;

    let status: StatusConciliacao = 'sem_movimento';
    if (dataStr > hojeStr) {
      status = movsDia.length > 0 ? 'futuro' : 'sem_movimento';
    } else if (movsDia.length > 0) {
      const conciliados = movsDia.filter(m => m.status === 'conciliado').length;
      const total = movsDia.length;
      if (conciliados === total) status = 'conciliado';
      else if (conciliados > 0) status = 'parcial';
      else if (movsDia.some(m => m.status === 'divergente')) status = 'divergente';
      else status = 'pendente';
    }

    dias.push({
      dia: d,
      data: dataStr,
      entradas: Math.round(entradas * 100) / 100,
      saidas: Math.round(saidas * 100) / 100,
      saldoDia: Math.round(saldoDia * 100) / 100,
      saldoAcumulado: Math.round(acumulado * 100) / 100,
      saldoBancario: null,
      diferenca: null,
      movimentos: movsDia.length,
      status,
    });
  }
  return dias;
}

export function ultimoDiaConciliado(dias: DiaCalendario[]): number {
  let ultimo = 0;
  for (const d of dias) {
    if (d.status === 'conciliado') ultimo = d.dia;
    else if (d.status !== 'sem_movimento' && d.status !== 'futuro') break;
  }
  return ultimo;
}
