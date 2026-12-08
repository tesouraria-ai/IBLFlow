'use client';
import { useEffect, useState } from 'react';
import { Loader2, Upload, X } from 'lucide-react';
import { toast } from 'sonner';
import { lerLogo, salvarCabecalhoFicha, useCabecalhoFicha } from '@/lib/ficha-cabecalho';

/** Configurações (só admin): nome do grupo, endereço e logo do cabeçalho da ficha impressa. */
export function FichaCabecalhoAdmin({ isAdmin }: { isAdmin: boolean }) {
  const [versao, setVersao] = useState(0);
  const { cab, carregando } = useCabecalhoFicha(versao);
  const [nome, setNome] = useState(cab.nome);
  const [endereco, setEndereco] = useState(cab.endereco);
  const [logo, setLogo] = useState<string | null>(cab.logo ?? null);
  const [salvando, setSalvando] = useState(false);
  useEffect(() => { setNome(cab.nome); setEndereco(cab.endereco); setLogo(cab.logo ?? null); }, [cab]);
  if (!isAdmin) return null;
  const escolher = async (f?: File) => {
    if (!f) return;
    try { setLogo(await lerLogo(f)); } catch (e: any) { toast.error(e?.message ?? 'Imagem inválida.'); }
  };
  const salvar = async () => {
    setSalvando(true);
    try { await salvarCabecalhoFicha({ nome, endereco, logo }); toast.success('Cabeçalho da ficha salvo.'); setVersao(v => v + 1); }
    catch (e: any) { toast.error(`Não foi possível salvar: ${e?.message ?? 'erro'}`); }
    finally { setSalvando(false); }
  };
  return (
    <div className="bg-card rounded-xl border shadow-sm p-5 space-y-3" data-testid="ficha-cabecalho-admin">
      <p className="text-xs text-muted-foreground">Usado no cabeçalho da ficha impressa e do Excel (o logo só aparece na impressão). Sem logo, o cabeçalho sai só com texto.</p>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <label className="text-sm space-y-1 block"><span>Nome do grupo</span><input className="field" value={nome} onChange={e => setNome(e.target.value)} disabled={carregando} /></label>
        <label className="text-sm space-y-1 block"><span>Endereço</span><input className="field" value={endereco} onChange={e => setEndereco(e.target.value)} disabled={carregando} /></label>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {logo ? <img src={logo} alt="Logo atual" className="max-h-14 max-w-[140px] border rounded bg-white p-1" /> : <span className="text-xs text-muted-foreground">Sem logo.</span>}
        <label className="px-3 py-2 rounded-lg border text-sm cursor-pointer inline-flex items-center gap-1"><Upload className="w-4 h-4" />Enviar logo
          <input type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml" className="sr-only" aria-label="Arquivo do logo" onChange={e => { void escolher(e.target.files?.[0]); e.target.value = ''; }} />
        </label>
        {logo && <button type="button" onClick={() => setLogo(null)} className="px-3 py-2 rounded-lg border text-sm inline-flex items-center gap-1"><X className="w-4 h-4" />Remover logo</button>}
        <button type="button" onClick={salvar} disabled={salvando || carregando} className="px-3 py-2 rounded-lg bg-primary text-primary-foreground text-sm disabled:opacity-50">{salvando ? <Loader2 className="w-4 h-4 inline animate-spin" /> : 'Salvar cabeçalho'}</button>
      </div>
    </div>
  );
}
