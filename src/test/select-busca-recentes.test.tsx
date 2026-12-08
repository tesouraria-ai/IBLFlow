import { describe, it, expect, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { lerRecentes, limparRecentesSalvos, registrarRecente, semRotulosRepetidos } from '@/lib/busca-opcoes';
import { SelectBusca, TelaDosRecentes } from '@/components/select-busca';

// Recentes sem duplicar e opções com o mesmo texto visível uma vez só. Dados sintéticos.
function Campo({ opcoes, inicial = '', rotulo = 'Empresa', recentes }: { opcoes: [string, string][]; inicial?: string; rotulo?: string; recentes?: string }) {
  const [v, setV] = useState(inicial);
  return (
    <div>
      <SelectBusca aria-label={rotulo} recentes={recentes} value={v} onChange={e => setV(e.target.value)} className="field">
        {opcoes.map(([valor, texto]) => <option key={valor} value={valor}>{texto}</option>)}
      </SelectBusca>
      <input aria-label={`Depois de ${rotulo}`} />
      <output data-valor={rotulo}>{v}</output>
    </div>
  );
}
const valor = (rotulo = 'Empresa') => document.querySelector(`[data-valor="${rotulo}"]`)!.textContent;
const opcoes = () => within(screen.getByRole('listbox')).queryAllByRole('option').map(o => o.textContent);
const grupos = () => [...screen.getByRole('listbox').querySelectorAll('p')].map(p => p.textContent);
const abrir = (rotulo = 'Empresa') => fireEvent.mouseDown(screen.getByLabelText(rotulo), { button: 0 });
const busca = () => screen.getByRole('combobox', { name: /^Buscar em / });
const fechou = () => waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());

// Lista com repetidos: mesmo texto, valores diferentes.
const REPETIDAS: [string, string][] = [['', 'Todas as empresas'], ['Todas', 'Todas as empresas'], ['la-1', 'LA TELECOM'], ['ra', 'RA'], ['la-2', 'LA TELECOM'], ['ve', 'VE']];
// Lista longa (mostra Recentes).
const LONGA: [string, string][] = Array.from({ length: 15 }, (_, i) => [`c${i}`, `Conta ${String(i).padStart(2, '0')}`]);

beforeEach(() => { cleanup(); localStorage.clear(); });

describe('opções com o mesmo texto', () => {
  it('aparecem uma vez (a primeira); a busca e as setas não passam por repetidos', async () => {
    render(<Campo opcoes={REPETIDAS} />);
    abrir();
    expect(opcoes()).toEqual(['Todas as empresas', 'LA TELECOM', 'RA', 'VE']);
    fireEvent.change(busca(), { target: { value: 'la tel' } });
    expect(opcoes()).toEqual(['LA TELECOM']);
    fireEvent.change(busca(), { target: { value: '' } });
    // setas: Todas → LA TELECOM → RA (sem a segunda LA TELECOM)
    fireEvent.keyDown(busca(), { key: 'ArrowDown' });
    fireEvent.keyDown(busca(), { key: 'ArrowDown' });
    fireEvent.keyDown(busca(), { key: 'Enter' });
    await fechou();
    expect(valor()).toBe('ra');
    expect(semRotulosRepetidos(REPETIDAS.map(([value, label]) => ({ value, label }))).map(o => o.value)).toEqual(['', 'la-1', 'ra', 've']);
  });

  it('valor gravado na opção removida: o destaque inicial é a mantida com o mesmo texto, e Enter não troca o valor', async () => {
    render(<Campo opcoes={REPETIDAS} inicial="la-2" />);
    expect((screen.getByLabelText('Empresa') as HTMLSelectElement).value).toBe('la-2');   // o <select> continua com todas
    abrir();
    expect(within(screen.getByRole('listbox')).getByRole('option', { selected: true }).textContent).toBe('LA TELECOM');
    fireEvent.keyDown(busca(), { key: 'Enter' });
    await fechou();
    expect(valor()).toBe('la-2');
  });
});

describe('Recentes', () => {
  it('o recente aparece só uma vez (sai da lista completa); Enter e Tab escolhem o item certo', async () => {
    render(<><Campo opcoes={LONGA} /></>);
    abrir();
    fireEvent.change(busca(), { target: { value: 'conta 12' } });
    fireEvent.keyDown(busca(), { key: 'Enter' });
    await fechou();
    expect(valor()).toBe('c12');
    abrir();
    fireEvent.change(busca(), { target: { value: 'conta 03' } });
    fireEvent.keyDown(busca(), { key: 'Tab' });
    await fechou();
    expect(valor()).toBe('c3');
    expect(document.activeElement).toBe(screen.getByLabelText('Depois de Empresa'));
    abrir();
    expect(grupos()).toEqual(['Recentes']);
    expect(opcoes().slice(0, 2)).toEqual(['Conta 03', 'Conta 12']);
    expect(opcoes().filter(o => o === 'Conta 12')).toHaveLength(1);
    expect(opcoes().filter(o => o === 'Conta 03')).toHaveLength(1);
    expect(opcoes()).toHaveLength(15);
    // o valor atual (Conta 03) está em Recentes e é o destacado; ↓ vai para Conta 12 (recente); Enter escolhe
    expect(within(screen.getByRole('listbox')).getByRole('option', { selected: true }).textContent).toBe('Conta 03');
    fireEvent.keyDown(busca(), { key: 'ArrowDown' });
    fireEvent.keyDown(busca(), { key: 'Enter' });
    await fechou();
    expect(valor()).toBe('c12');
    // Tab sem digitar escolhe o destacado (o valor atual, em Recentes)
    abrir();
    fireEvent.keyDown(busca(), { key: 'Tab' });
    await fechou();
    expect(valor()).toBe('c12');
  });

  it('com texto digitado, nenhum bloco Recentes (e o recente aparece uma vez entre os que casam)', async () => {
    render(<Campo opcoes={LONGA} />);
    registrarRecente('Empresa', 'c12');
    abrir();
    expect(grupos()).toEqual(['Recentes']);
    fireEvent.change(busca(), { target: { value: 'conta 1' } });
    expect(grupos()).toEqual([]);
    expect(opcoes()).toEqual(['Conta 10', 'Conta 11', 'Conta 12', 'Conta 13', 'Conta 14', 'Conta 01']);   // começa por → antes
  });

  it('recentes repetidos ou com o mesmo texto: um só; valor que saiu da lista não aparece', async () => {
    const lista: [string, string][] = [...LONGA, ['c12-b', 'Conta 12']];
    localStorage.setItem('cf-recentes:empresa', JSON.stringify(['c12-b', 'c12', 'c12', 'sumiu', 'c5']));
    render(<Campo opcoes={lista} />);
    abrir();
    expect(opcoes().slice(0, 2)).toEqual(['Conta 12', 'Conta 05']);
    expect(opcoes().filter(o => o === 'Conta 12')).toHaveLength(1);
    expect(opcoes()).toHaveLength(15);
  });
});

describe('lerRecentes / registrarRecente / limpeza', () => {
  const OPCOES = [{ value: 'a', label: 'LA TELECOM' }, { value: 'b', label: 'LA TELECOM' }, { value: 'c', label: 'RA' }];
  it('lerRecentes: valores distintos; com a lista, só os que existem e um por texto', () => {
    localStorage.setItem('cf-recentes:x', JSON.stringify(['b', 'b', 'a', 'z', 'c']));
    expect(lerRecentes('x')).toEqual(['b', 'a', 'z', 'c']);
    expect(lerRecentes('x', OPCOES)).toEqual(['b', 'c']);
  });
  it('registrarRecente grava pelo value e descarta recentes com o mesmo texto', () => {
    localStorage.setItem('cf-recentes:x', JSON.stringify(['c', 'b']));
    registrarRecente('x', 'a', OPCOES);
    expect(JSON.parse(localStorage.getItem('cf-recentes:x')!)).toEqual(['a', 'c']);
  });
  it('primeiro carregamento: listas salvas com repetidos são regravadas; inválidas, apagadas; outras chaves ficam', () => {
    localStorage.setItem('cf-recentes:a', JSON.stringify(['1', '1', '2', '2', '3']));
    localStorage.setItem('cf-recentes:b', '{quebrado');
    localStorage.setItem('cf-recentes:c', JSON.stringify({ x: 1 }));
    localStorage.setItem('outra', JSON.stringify(['1', '1']));
    limparRecentesSalvos(true);
    expect(JSON.parse(localStorage.getItem('cf-recentes:a')!)).toEqual(['1', '2', '3']);
    expect(localStorage.getItem('cf-recentes:b')).toBeNull();
    expect(localStorage.getItem('cf-recentes:c')).toBeNull();
    expect(localStorage.getItem('outra')).toBe('["1","1"]');
  });
});

describe('chave dos recentes por campo', () => {
  it('"Empresa" de telas diferentes não divide os recentes; a prop recentes é usada como está', async () => {
    render(<>
      <TelaDosRecentes.Provider value="contas-pagar"><Campo opcoes={LONGA} rotulo="Empresa" /></TelaDosRecentes.Provider>
      <TelaDosRecentes.Provider value="receitas"><Campo opcoes={LONGA} rotulo="Empresa" /></TelaDosRecentes.Provider>
      <TelaDosRecentes.Provider value="receitas"><Campo opcoes={LONGA} rotulo="Topo" recentes="topo-empresa" /></TelaDosRecentes.Provider>
    </>);
    const [pagar, receitas] = screen.getAllByLabelText('Empresa');
    fireEvent.mouseDown(pagar!, { button: 0 });
    fireEvent.change(busca(), { target: { value: 'conta 07' } });
    fireEvent.keyDown(busca(), { key: 'Enter' });
    await fechou();
    expect(lerRecentes('contas-pagar:Empresa')).toEqual(['c7']);
    expect(lerRecentes('receitas:Empresa')).toEqual([]);
    fireEvent.mouseDown(receitas!, { button: 0 });
    expect(grupos()).toEqual([]);                                   // a outra tela não mostra o recente de Contas a Pagar
    fireEvent.keyDown(busca(), { key: 'Escape' });
    await fechou();
    abrir('Topo');
    expect(grupos()).toEqual([]);
    fireEvent.change(busca(), { target: { value: 'conta 02' } });
    fireEvent.keyDown(busca(), { key: 'Enter' });
    await fechou();
    expect(lerRecentes('topo-empresa')).toEqual(['c2']);
    expect(valor('Topo')).toBe('c2');
  });
});
