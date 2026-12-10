'use client';
import { SelectBusca } from '@/components/select-busca';
import { ROTULO_NAO_DEFINIDO, ROTULO_TIPO_DESPESA, TIPOS_DESPESA, tipoValido } from '@/lib/tipo-despesa';
import { useStore } from '@/lib/store';
import { Settings, Database, Trash2, Download, Plus, Monitor, Sun, Moon, X, Loader2, Pencil, Users } from 'lucide-react';
import { useTema, type Tema } from '@/lib/tema';
import { MenuRecolhivel } from '@/components/menu-recolhivel';
import { useIsAdmin, useUserEmail } from '@/hooks/use-is-admin';
import { useEffect, useMemo, useState } from 'react';
import { useServerFn } from '@tanstack/react-start';
import { saldoConciliadoDaConta } from '@/lib/periodo';
import { contaDoLancamento, grupoCanonico, mesmaEmpresa, obterFiliaisExtras, formatCurrency, formatDate, formatNumber, ordenarContasBancarias } from '@/lib/utils';
import type { PlanoContas } from '@/lib/types';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { excluirFilial } from '@/lib/admin.functions';
import { chaveDeFilial, filiaisOficiais } from '@/lib/cadastro-empresa-filial';
import { UsuariosAdmin } from '@/components/usuarios-admin';
import { AcessosAdmin } from '@/components/acessos-admin';
import { MenuLateralAdmin } from '@/components/menu-lateral-admin';
import { TiposReceitaAdmin } from '@/components/tipos-receita-admin';
import { FechamentoHistoricoAdmin } from '@/components/fechamento-historico-admin';
import { IxcTesteAdmin } from '@/components/ixc-teste-admin';
import { IxcSincronizacaoAdmin } from '@/components/ixc-sincronizacao-admin';
import { ExportacaoSheetsAdmin } from '@/components/exportacao-sheets-admin';
import { AlertaPlanilhaSisgp } from '@/components/alerta-planilha-sisgp';
import { CobrancaCadastroAdmin } from '@/components/cobranca-cadastro-admin';
import { FichaCabecalhoAdmin } from '@/components/ficha-cabecalho-admin';
import { EmpresasAdmin } from '@/components/empresas-admin';
import { MigracaoDadosSecao } from '@/components/migracao-dados-admin';
import { CampoReais } from '@/components/campo-reais';
import { MSG_VALOR_INVALIDO, validarValor } from '@/lib/valor-reais';

/** Total de lançamentos no banco por contagem (não baixa a tabela). */
function useTotalMovimentos() {
  const [total, setTotal] = useState<number | null>(null);
  useEffect(() => {
    let ativo = true;
    (supabase.from('movimentos') as any).select('id', { count: 'exact', head: true }).then(({ count, error }: { count: number | null; error: unknown }) => {
      if (ativo && !error) setTotal(count ?? 0);
    });
    return () => { ativo = false; };
  }, []);
  return total;
}

export function Configuracoes() {
  const { loadSeedData, clearData } = useStore();
  const isAdmin = useIsAdmin();
  const email = useUserEmail();
  const totalMovimentos = useTotalMovimentos();
  const { tema, escuro, definir: definirTema } = useTema();
  const [confirmClear, setConfirmClear] = useState(false);

  const handleLoadDemo = async () => { clearData(); await loadSeedData(); toast.success('Dados recarregados do banco.'); };
  const handleClear = () => { if (!confirmClear) { setConfirmClear(true); return; } clearData(); setConfirmClear(false); toast.success('Tela limpa. Os dados continuam salvos no banco.'); window.location.reload(); };

  return <div className="space-y-6">
    <AlertaPlanilhaSisgp />
    <div><h1 className="font-display text-2xl font-bold tracking-tight flex items-center gap-2"><Settings className="w-6 h-6 text-primary" /> Configurações</h1><p className="text-sm text-muted-foreground mt-1">Gerencie contas, saldos, filiais e planos de contas.</p></div>
    <div className="bg-card rounded-xl border shadow-sm p-5 space-y-3"><h3 className="font-display font-semibold">Aparência</h3><p className="text-xs text-muted-foreground">Por padrão segue o tema do sistema operacional{tema === 'sistema' ? ` (agora: ${escuro ? 'escuro' : 'claro'})` : ''}. A escolha fica salva neste navegador.</p><div className="flex border border-border rounded-lg overflow-hidden w-fit text-sm" role="group" aria-label="Tema">{([['sistema', 'Sistema', Monitor], ['claro', 'Claro', Sun], ['escuro', 'Escuro', Moon]] as [Tema, string, typeof Sun][]).map(([valor, rotulo, Icone]) => <button key={valor} type="button" onClick={() => definirTema(valor)} aria-pressed={tema === valor} className={`flex items-center gap-1.5 px-3 py-1.5 ${tema === valor ? 'bg-primary text-primary-foreground' : 'bg-card hover:bg-muted'}`}><Icone className="w-4 h-4" /> {rotulo}</button>)}</div></div>
    <div className="bg-card rounded-xl border shadow-sm p-5 space-y-4"><h3 className="font-display font-semibold flex items-center gap-2"><Database className="w-5 h-5 text-primary" /> Dados</h3><p className="text-sm text-muted-foreground">Total de {totalMovimentos === null ? <Loader2 className="inline w-3.5 h-3.5 animate-spin" /> : formatNumber(totalMovimentos)} movimentos no banco. As alterações ficam salvas no banco.</p><div className="flex gap-3 flex-wrap"><button onClick={handleLoadDemo} className="flex items-center gap-2 bg-primary text-primary-foreground px-4 py-2 rounded-lg text-sm font-medium"><Download className="w-4 h-4" /> Recarregar dados</button><button onClick={handleClear} className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium ${confirmClear ? 'bg-red-600 text-white' : 'border border-red-300 text-red-700'}`}><Trash2 className="w-4 h-4" /> {confirmClear ? 'Confirmar limpeza' : 'Limpar tela'}</button></div></div>
    <MenuRecolhivel titulo="Cadastros: contas bancárias, filiais e plano de contas" descricao="Saldos iniciais e filiais das contas; filiais por grupo; cadastro e revisão dos planos de contas." chave={`cf-config-cadastros-aberto:${email ?? 'anonimo'}`}>
      {/* Só existe (e só calcula) enquanto o menu está aberto. */}
      <SecoesCadastro isAdmin={isAdmin} />
    </MenuRecolhivel>
    <MenuRecolhivel titulo="Empresas" descricao="Razão social (nome completo) e CNPJ de cada empresa. O apelido, usado pelo sistema, não muda aqui." chave={`cf-config-empresas-aberto:${email ?? 'anonimo'}`}>
      <EmpresasAdmin isAdmin={isAdmin} />
    </MenuRecolhivel>
    <MenuRecolhivel titulo="Tipos de receita" descricao="Tipos do Resumo por tipo (Receitas): nome, ordem e regra de identificação." chave={`cf-config-tipos-receita-aberto:${email ?? 'anonimo'}`}>
      <TiposReceitaAdmin isAdmin={isAdmin} />
    </MenuRecolhivel>
    {isAdmin && <MenuRecolhivel titulo="Fechamento: totais históricos" descricao="Receita e despesa de meses anteriores ao início dos dados no app, para o comparativo mensal do Fechamento." chave={`cf-config-fech-hist-aberto:${email ?? 'anonimo'}`}>
      <FechamentoHistoricoAdmin isAdmin={isAdmin} />
    </MenuRecolhivel>}
    {isAdmin && <MenuRecolhivel titulo="Usuários" icone={<Users className="w-5 h-5 text-primary" />} descricao="Criar usuários, redefinir senhas e telefones, alterar o papel e o cargo de cada um." chave="cf-config-usuarios" memoria>
      <UsuariosAdmin semCabecalho />
    </MenuRecolhivel>}
    {isAdmin && <MenuRecolhivel titulo="Menu lateral" descricao="Ordem dos itens e o grupo de cada um; vale para todos os usuários." chave={`cf-config-menu-aberto:${email ?? 'anonimo'}`}>
      <MenuLateralAdmin isAdmin={isAdmin} />
    </MenuRecolhivel>}
    {isAdmin && <MenuRecolhivel titulo="Acessos: grupos de empresas" descricao="Analista 1, 2, 3 e Todas: empresas de cada grupo, grupos de cada usuário e prazos." chave={`cf-config-acessos-aberto:${email ?? 'anonimo'}`}>
      <AcessosAdmin isAdmin={isAdmin} />
    </MenuRecolhivel>}
    {isAdmin && <MenuRecolhivel titulo="Integração IXC: teste de conexão" descricao="Só leitura: credenciais presentes, filiais, contas a pagar em aberto e baixas do dia por conta (IBL / NET PARA e ML NET)." chave={`cf-config-ixc-aberto:${email ?? 'anonimo'}`}>
      <IxcTesteAdmin isAdmin={isAdmin} />
    </MenuRecolhivel>}
    {isAdmin && <MenuRecolhivel titulo="Integração IXC: sincronização (modo de teste)" descricao="Simulação das contas a pagar e recebimentos em dinheiro do IXC (a partir de 01/11/2026). Modo de teste: nada é gravado." chave={`cf-config-ixc-sinc-aberto:${email ?? 'anonimo'}`}>
      <IxcSincronizacaoAdmin isAdmin={isAdmin} />
    </MenuRecolhivel>}
    {isAdmin && <MenuRecolhivel titulo="Exportação para o Google Sheets" descricao="Atualiza as abas de dados da planilha do mês (ANALITICO, Em aberto, RETIRADAS e Receitas IXC). Agenda de hora em hora, das 07h às 19h (São Paulo), quando ligada." chave="exportacao-sheets">
      <ExportacaoSheetsAdmin isAdmin={isAdmin} />
    </MenuRecolhivel>}
    {isAdmin && <MenuRecolhivel titulo="Cobrança de baixas: analistas, atribuições e feriados" descricao="Quem cobra cada empresa/filial, os nomes de conciliação de cada analista e os feriados (dia útil)." chave={`cf-config-cobranca-aberto:${email ?? 'anonimo'}`}>
      <CobrancaCadastroAdmin />
    </MenuRecolhivel>}
    {isAdmin && <MenuRecolhivel titulo="Ficha impressa: cabeçalho" descricao="Nome do grupo, endereço e logo da ficha dos sócios (impressão e Excel)." chave={`cf-config-ficha-cab-aberto:${email ?? 'anonimo'}`}>
      <FichaCabecalhoAdmin isAdmin={isAdmin} />
    </MenuRecolhivel>}
    {isAdmin && <MigracaoDadosSecao chave={`cf-config-migracao-aberto:${email ?? 'anonimo'}`} />}
  </div>;
}

/** Contas bancárias, filiais e planos de contas. Renderizado só com o menu aberto. */
function SecoesCadastro({ isAdmin }: { isAdmin: boolean }) {
  const { agregados, bancos, empresas, updateBanco, planoDespesas, planoReceitas, adicionarPlano, adicionarFilial, editarPlano, removerFilialLocal } = useStore();
  const excluirFilialServidor = useServerFn(excluirFilial);
  const [empresa, setEmpresa] = useState('Todas');
  const [grupoFiliais, setGrupoFiliais] = useState('');
  const [novaFilial, setNovaFilial] = useState('');
  const [versaoFiliais, setVersaoFiliais] = useState(0);
  const [excluindo, setExcluindo] = useState<string | null>(null);
  const [planos, setPlanos] = useState<PlanoContas[]>(() => [...(planoDespesas ?? []), ...(planoReceitas ?? [])]);
  const [novoPlano, setNovoPlano] = useState({ codigo: '', nome: '', categoria: '', codigoCategoria: '' });
  const empresasOpcoes = useMemo(() => [...new Set((empresas ?? []).map(e => grupoCanonico(e.nome) ?? e.nome))].sort(), [empresas]);
  const contas = useMemo(() => ordenarContasBancarias((bancos ?? []).filter((b: any) => !empresa || empresa === 'Todas' || mesmaEmpresa(b.empresaNome, empresa))), [bancos, empresa]);
  const grupo = grupoFiliais ? (grupoCanonico(grupoFiliais) ?? grupoFiliais) : '';
  // Lista oficial da empresa (a mesma usada na importação e na edição): filiais das contas bancárias + filiais extras
  // (cadastradas pelo administrador) + lista do app. Cada uma com a origem.
  const filiais = useMemo(() => filiaisOficiais(bancos as any, grupo || null).sort((a, b) => a.localeCompare(b, 'pt-BR', { sensitivity: 'base' })), [grupo, bancos, versaoFiliais]); // eslint-disable-line react-hooks/exhaustive-deps
  const origemDaFilial = (f: string): 'conta' | 'extra' | 'app' => {
    if ((bancos ?? []).some((b: any) => b.ativa !== false && mesmaEmpresa(b.empresaNome, grupo) && String(b.filial ?? '').trim() === f)) return 'conta';
    return (obterFiliaisExtras()[grupo] ?? []).includes(f) ? 'extra' : 'app';
  };
  const jaCadastrada = (nome: string) => filiais.find(f => chaveDeFilial(f) === chaveDeFilial(nome));
  const addFilial = async () => {
    if (!isAdmin || !grupo || !novaFilial.trim()) return;
    const igual = jaCadastrada(novaFilial);
    if (igual) { toast.error(`Já cadastrada em ${grupo} como "${igual}".`); return; }
    try { await adicionarFilial(grupo, novaFilial.trim()); setVersaoFiliais(v => v + 1); setNovaFilial(''); toast.success('Filial cadastrada.'); } catch { toast.error('Não foi possível cadastrar a filial.'); }
  };
  // Renomear uma filial extra: só se nenhum lançamento a usar (exclui a antiga e cadastra o novo nome).
  const renomearFilial = async (filial: string) => {
    if (!isAdmin || !grupo) return;
    const novo = window.prompt(`Novo nome para a filial "${filial}" (${grupo}):`, filial)?.trim();
    if (!novo || novo === filial) return;
    const igual = jaCadastrada(novo);
    if (igual && igual !== filial) { toast.error(`Já cadastrada em ${grupo} como "${igual}".`); return; }
    setExcluindo(filial);
    try {
      const r = await excluirFilialServidor({ data: { grupo, filial } });
      if (!r.excluida) { toast.error(`A filial "${filial}" é usada em ${formatNumber(r.lancamentos)} lançamento(s) e não foi renomeada.`); return; }
      removerFilialLocal(grupo, filial);
      await adicionarFilial(grupo, novo);
      setVersaoFiliais(v => v + 1);
      toast.success('Filial renomeada.');
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível renomear a filial.'); }
    finally { setExcluindo(null); }
  };
  const delFilial = async (filial: string) => {
    if (!isAdmin || !grupo) return;
    if (!window.confirm(`Excluir a filial "${filial}" do grupo ${grupo}? Só é possível se nenhum lançamento a usar.`)) return;
    setExcluindo(filial);
    try {
      const r = await excluirFilialServidor({ data: { grupo, filial } });
      if (!r.excluida) { toast.error(`A filial "${filial}" é usada em ${formatNumber(r.lancamentos)} lançamento(s) e não foi excluída.`); return; }
      removerFilialLocal(grupo, filial);
      setVersaoFiliais(v => v + 1);
      toast.success('Filial excluída.');
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível excluir a filial.'); }
    finally { setExcluindo(null); }
  };
  const addPlano = async () => { if (!isAdmin || !novoPlano.codigo || !novoPlano.nome || !novoPlano.categoria) return; try { await adicionarPlano(novoPlano); setPlanos([...planos, novoPlano]); setNovoPlano({ codigo: '', nome: '', categoria: '', codigoCategoria: '' }); toast.success('Plano de contas cadastrado.'); } catch { toast.error('Não foi possível cadastrar o plano.'); } };
  // Tipo de despesa padrão: só planos de despesa. Vale para lançamento novo sem lembrança do fornecedor + plano.
  const ehPlanoDespesa = (p: PlanoContas) => (planoDespesas ?? []).some(d => d.codigo === p.codigo && d.nome === p.nome);
  const salvarPlano = (i: number, updates: Partial<PlanoContas>) => { if (!isAdmin) return; const atual = planos.map((x, j) => j === i ? { ...x, ...updates } : x); setPlanos(atual); editarPlano(planos[i].codigo, updates).catch(() => toast.error('Não foi possível salvar o plano.')); };

  return <>
    <div className="bg-card rounded-xl border shadow-sm p-5 space-y-4"><h3 className="font-display font-semibold">Contas bancárias e saldos iniciais</h3><p className="text-xs text-muted-foreground">O saldo atual é calculado pelo saldo inicial mais entradas e menos saídas até a última data conciliada. Ele não é digitado manualmente. Para cadastrar, inativar ou excluir contas, use a tela Contas Bancárias{isAdmin ? '' : ' (somente administradores podem alterar)'}.</p><label className="text-sm space-y-1 block max-w-sm"><span>Filtrar por empresa</span><SelectBusca value={empresa} onChange={e => setEmpresa(e.target.value)} className="field"><option>Todas</option>{empresasOpcoes.map(e => <option key={e}>{e}</option>)}</SelectBusca></label><div className="overflow-x-auto"><table className="w-full text-sm"><thead className="bg-muted/50"><tr><th className="text-left p-2">Conta</th><th className="text-left p-2">Empresa</th><th className="text-left p-2">Filial</th><th className="text-right p-2">Saldo inicial</th><th className="text-right p-2">Saldo atual conciliado</th><th className="text-left p-2">Data-base</th></tr></thead><tbody>{contas.map((b: any) => { const unificada = b.ativa === false && contaDoLancamento({ banco: b.nome, empresaNome: b.empresaNome }, bancos as any[])?.id !== b.id; const calculado = unificada ? { saldo: 0, dataConciliada: undefined } : saldoConciliadoDaConta(b, agregados); return <tr key={b.id} className="border-t"><td className="p-2">{b.nome}</td><td className="p-2 text-xs">{b.empresaNome ?? (b.tipo === 'caixa' ? 'Todas as empresas' : '-')}</td><td className="p-2"><input className="field min-w-[180px]" defaultValue={b.filial ?? ''} readOnly={!isAdmin} onBlur={e => isAdmin && updateBanco(b.id, { filial: e.target.value })} /></td><td className="p-2"><CampoReais negativo className="field text-right min-w-[130px]" value={b.saldoInicial ?? 0} readOnly={!isAdmin} aria-label={`Saldo inicial de ${b.nome}`} onBlur={e => { if (!isAdmin) return; const { valor, erro } = validarValor(e.currentTarget.value, { zero: true, negativo: true }); if (erro || valor === null) { toast.error(MSG_VALOR_INVALIDO); return; } if (Math.abs(valor - Number(b.saldoInicial ?? 0)) >= 0.005) updateBanco(b.id, { saldoInicial: valor }); }} /></td><td className="p-2 text-right font-mono font-medium">{unificada ? <span className="text-xs text-muted-foreground font-sans">Inativa: lançamentos na conta ativa {b.nome}</span> : agregados ? formatCurrency(calculado.saldo) : <Loader2 className="inline w-3.5 h-3.5 animate-spin" />}</td><td className="p-2 text-xs text-muted-foreground">{unificada ? '—' : calculado.dataConciliada ? formatDate(calculado.dataConciliada) : 'Ainda não conciliada'}</td></tr>; })}</tbody></table></div></div>
    <div className="bg-card rounded-xl border shadow-sm p-5 space-y-4">
      <h3 className="font-display font-semibold">Filiais</h3>
      <div className="flex gap-2 flex-wrap">
        <SelectBusca value={grupoFiliais} onChange={e => setGrupoFiliais(e.target.value)} className="field max-w-xs" aria-label="Grupo das filiais"><option value="">Selecione o grupo</option>{empresasOpcoes.map(e => <option key={e}>{e}</option>)}</SelectBusca>
        <input value={novaFilial} onChange={e => setNovaFilial(e.target.value)} placeholder="Nome da nova filial" className="field max-w-sm" />
        <button onClick={addFilial} disabled={!isAdmin || !grupo} title={isAdmin ? undefined : 'Somente o administrador pode cadastrar'} className="px-3 py-2 rounded-lg bg-primary text-primary-foreground text-sm disabled:opacity-50"><Plus className="w-4 h-4 inline mr-1" />Cadastrar filial</button>
      </div>
      <p className="text-xs text-muted-foreground">Lista oficial usada na importação de planilha e de extrato, nos recebimentos em dinheiro e na criação/edição de lançamentos: filiais das contas bancárias + filiais extras (cadastradas aqui) + lista do app. O texto que não casar com esta lista fica bloqueado como "Empresa/filial não cadastrada".</p>
      {grupo && <p className="text-xs text-muted-foreground">{filiais.length} filial(is) em {grupo}.{isAdmin ? ' Filiais das contas mudam no cadastro da conta; as demais podem ser renomeadas ou excluídas só se nenhum lançamento as usar.' : ''}</p>}
      {grupo && <div className="overflow-x-auto"><table className="w-full text-sm" aria-label={`Filiais de ${grupo}`}>
        <thead className="bg-muted/50"><tr><th className="text-left p-2">Filial</th><th className="text-left p-2">Origem</th><th className="p-2" /></tr></thead>
        <tbody>{filiais.map(f => { const origem = origemDaFilial(f); return <tr key={f} className="border-t" data-filial-config={f} data-origem={origem}>
          <td className="p-2">{f}</td>
          <td className="p-2 text-xs text-muted-foreground">{origem === 'conta' ? 'Conta bancária' : origem === 'extra' ? 'Filial extra (administrador)' : 'Lista do app'}</td>
          <td className="p-2 text-right whitespace-nowrap">{isAdmin && origem !== 'conta' && <>
            {origem === 'extra' && <button onClick={() => void renomearFilial(f)} disabled={excluindo !== null} className="p-1 rounded hover:bg-muted" aria-label={`Renomear filial ${f}`} title="Renomear filial"><Pencil className="w-3.5 h-3.5" /></button>}
            <button onClick={() => delFilial(f)} disabled={excluindo !== null} className="p-1 rounded hover:bg-red-100 hover:text-red-700 disabled:opacity-50" aria-label={`Excluir filial ${f}`} title="Excluir filial">{excluindo === f ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <X className="w-3.5 h-3.5" />}</button>
          </>}</td>
        </tr>; })}</tbody>
      </table></div>}
    </div>
    <div className="bg-card rounded-xl border shadow-sm p-5 space-y-4"><h3 className="font-display font-semibold">Planos de contas</h3><div className="grid grid-cols-1 md:grid-cols-4 gap-2"><input placeholder="Código" value={novoPlano.codigo} onChange={e => setNovoPlano({ ...novoPlano, codigo: e.target.value })} className="field" /><input placeholder="Nome do plano" value={novoPlano.nome} onChange={e => setNovoPlano({ ...novoPlano, nome: e.target.value })} className="field" /><input placeholder="Classificação" value={novoPlano.categoria} onChange={e => setNovoPlano({ ...novoPlano, categoria: e.target.value })} className="field" /><button onClick={addPlano} disabled={!isAdmin} title={isAdmin ? undefined : "Somente o administrador pode cadastrar"} className="px-3 py-2 rounded-lg bg-primary text-primary-foreground text-sm"><Plus className="w-4 h-4 inline mr-1" />Cadastrar plano</button></div><p className="text-xs text-muted-foreground">Os planos cadastrados ficam salvos no banco e só o administrador pode alterá-los. Planos existentes podem ser revisados no catálogo abaixo. <strong>Tipo de despesa padrão</strong> (planos de despesa): preenche só o lançamento novo que não tem tipo lembrado para o mesmo fornecedor; planos que misturam fixas e variáveis ficam em Não definido.</p><div className="max-h-64 overflow-y-auto border rounded-lg"><table className="w-full text-sm"><tbody>{planos.slice(0, 200).map((p, i) => <tr key={`${p.codigo}-${i}`} className="border-t"><td className="p-2 font-mono text-xs">{p.codigo}</td><td className="p-2"><input className="field min-w-[220px]" defaultValue={p.nome} readOnly={!isAdmin} onBlur={e => salvarPlano(i, { nome: e.target.value })} /></td><td className="p-2"><input className="field min-w-[180px]" defaultValue={p.categoria} readOnly={!isAdmin} onBlur={e => salvarPlano(i, { categoria: e.target.value })} /></td><td className="p-2">{ehPlanoDespesa(p) && <SelectBusca aria-label={`Tipo de despesa padrão do plano ${p.nome}`} data-tipo-padrao-plano={p.codigo} className="field min-w-[150px]" disabled={!isAdmin} value={tipoValido((p as any).tipoDespesaPadrao) ?? ''} onChange={e => salvarPlano(i, { tipoDespesaPadrao: e.target.value } as Partial<PlanoContas>)}>
  <option value="">{ROTULO_NAO_DEFINIDO}</option>{TIPOS_DESPESA.map(t => <option key={t} value={t}>{ROTULO_TIPO_DESPESA[t]}</option>)}
</SelectBusca>}</td></tr>)}</tbody></table></div></div>
  </>;
}
