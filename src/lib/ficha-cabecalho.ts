// Cabeçalho da ficha impressa (nome do grupo, endereço e logo), numa linha de id fixo em catalogos.
// Leitura: quem tem acesso (RLS de catalogos). Gravação: só admin (RLS "Admin insere/altera catálogos").
import { useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { CABECALHO_PADRAO, type CabecalhoFicha } from './ficha-impressao';

export const ID_CABECALHO_FICHA = 'ficha-cabecalho';
/** Limite do logo embutido (data URL): ~300 KB de imagem. */
export const LIMITE_LOGO_BYTES = 300 * 1024;

export function normalizarCabecalho(d: any): CabecalhoFicha {
  const nome = typeof d?.nome === 'string' && d.nome.trim() ? d.nome.trim() : CABECALHO_PADRAO.nome;
  const endereco = typeof d?.endereco === 'string' && d.endereco.trim() ? d.endereco.trim() : CABECALHO_PADRAO.endereco;
  const logo = typeof d?.logo === 'string' && d.logo.startsWith('data:image/') ? d.logo : null;
  return { nome, endereco, logo };
}

export async function carregarCabecalhoFicha(): Promise<CabecalhoFicha> {
  const { data, error } = await supabase.from('catalogos').select('dados').eq('id', ID_CABECALHO_FICHA).maybeSingle();
  if (error || !data) return { ...CABECALHO_PADRAO };
  return normalizarCabecalho(data.dados);
}

export async function salvarCabecalhoFicha(c: CabecalhoFicha): Promise<void> {
  const dados = normalizarCabecalho(c) as any;
  const { data: existe, error: e1 } = await supabase.from('catalogos').select('id').eq('id', ID_CABECALHO_FICHA).maybeSingle();
  if (e1) throw new Error(e1.message);
  const { error } = existe
    ? await supabase.from('catalogos').update({ dados }).eq('id', ID_CABECALHO_FICHA)
    : await supabase.from('catalogos').insert({ id: ID_CABECALHO_FICHA, tipo: 'ficha_cabecalho', posicao: 0, dados });
  if (error) throw new Error(error.message);
}

export function useCabecalhoFicha(versao = 0) {
  const [cab, setCab] = useState<CabecalhoFicha>({ ...CABECALHO_PADRAO });
  const [carregando, setCarregando] = useState(true);
  useEffect(() => {
    let ativo = true;
    setCarregando(true);
    carregarCabecalhoFicha().then(c => { if (ativo) setCab(c); }).catch(() => {}).finally(() => { if (ativo) setCarregando(false); });
    return () => { ativo = false; };
  }, [versao]);
  return { cab, carregando };
}

/** Lê um arquivo de imagem como data URL, recusando o que não for imagem ou passar do limite. */
export function lerLogo(arquivo: File): Promise<string> {
  return new Promise((ok, falha) => {
    if (!/^image\/(png|jpe?g|gif|webp|svg\+xml)$/.test(arquivo.type)) return falha(new Error('Escolha uma imagem PNG, JPG, GIF, WEBP ou SVG.'));
    if (arquivo.size > LIMITE_LOGO_BYTES) return falha(new Error('Imagem grande demais (máximo 300 KB).'));
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => falha(new Error('Não foi possível ler a imagem.'));
    r.readAsDataURL(arquivo);
  });
}
