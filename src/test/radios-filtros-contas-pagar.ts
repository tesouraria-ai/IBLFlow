// Ajudantes dos filtros Vencimento e Situação de Contas a Pagar, que agora são listas de opções (role="radio")
// dentro de um painel. Clicar numa opção aplica o filtro (e fecha o painel, exceto em "Personalizado").
import { fireEvent, screen, within } from '@testing-library/react';
import { ROTULO_PERIODO } from '@/lib/filtro-pagamento';
import { FILTROS_SITUACAO } from '@/lib/situacao-pagamento';

const ROTULO_VENC = ROTULO_PERIODO as Record<string, string>;
const CHAVE_VENC = Object.fromEntries(Object.entries(ROTULO_VENC).map(([k, r]) => [r, k]));
const ROTULO_SIT = Object.fromEntries(FILTROS_SITUACAO.map(o => [o.valor, o.rotulo]));
const CHAVE_SIT = Object.fromEntries(FILTROS_SITUACAO.map(o => [o.rotulo, o.valor]));

const abrir = (nome: RegExp) => {
  const gatilho = screen.getByRole('button', { name: nome });
  if (gatilho.getAttribute('aria-expanded') !== 'true') fireEvent.click(gatilho);
};
const grupo = (nome: string) => screen.getByRole('radiogroup', { name: nome, hidden: true });

/** Opção (botão role="radio") do Vencimento pela chave (hoje, mes, tudo, personalizado…). */
export const radioVenc = (chave: string) => within(grupo('Período de vencimento')).getByRole('radio', { name: ROTULO_VENC[chave], hidden: true }) as HTMLButtonElement;
/** Chave do Vencimento marcada agora (sem abrir o painel). */
export const valorVenc = () => CHAVE_VENC[grupo('Período de vencimento').querySelector('[aria-checked="true"]')!.textContent!.trim()] ?? '';
/** Escolhe a opção do Vencimento com um clique (abre o painel se estiver fechado). */
export const escolherVenc = (chave: string) => { abrir(/^Vencimento/); fireEvent.click(radioVenc(chave)); };

/** Opção (botão role="radio") da Situação pela chave (todas, cancelada…). */
export const radioSit = (chave: string) => within(grupo('Situação')).getByRole('radio', { name: ROTULO_SIT[chave], hidden: true }) as HTMLButtonElement;
/** Chave da Situação marcada agora. */
export const valorSit = () => CHAVE_SIT[grupo('Situação').querySelector('[aria-checked="true"]')!.textContent!.trim()] ?? '';
/** Escolhe a Situação com um clique (abre o painel se estiver fechado). */
export const escolherSit = (chave: string) => { abrir(/^Situação/); fireEvent.click(radioSit(chave)); };
