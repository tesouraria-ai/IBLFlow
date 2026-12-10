import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';

// Catálogo simulado: `catalogos` e `auditoria` em memória, com os filtros usados pela gravação de razão social.
const estado = vi.hoisted(() => ({
  catalogos: [] as { id: number; tipo: string; dados: Record<string, unknown> }[],
  auditoria: [] as Record<string, unknown>[],
  usuario: { id: 'adm-1' } as { id: string } | null,
  falhaAuditoria: false,
  gravacoes: [] as unknown[],
}));

vi.mock('@/integrations/supabase/client', () => {
  const tabela = (nome: string) => {
    const filtros: [string, string][] = [];
    const linhas = () => (nome === 'catalogos' ? estado.catalogos : [])
      .filter(l => filtros.every(([c, v]) => c === 'tipo' ? l.tipo === v : c === 'dados->>nome' ? String(l.dados.nome) === v : true));
    const q: any = {
      select: () => q,
      eq: (c: string, v: string) => { filtros.push([c, v]); return q; },
      update: (valores: { dados: Record<string, unknown> }) => ({
        eq: async (_c: string, id: number) => {
          estado.gravacoes.push({ id, dados: valores.dados });
          const alvo = estado.catalogos.find(l => l.id === id);
          if (alvo) alvo.dados = structuredClone(valores.dados);
          return { error: null };
        },
      }),
      insert: async (linha: Record<string, unknown>) => {
        if (nome === 'auditoria') {
          if (estado.falhaAuditoria) return { error: { message: 'auditoria indisponível' } };
          estado.auditoria.push(linha);
        }
        return { error: null };
      },
      then: (ok: (r: unknown) => void, erro?: (e: unknown) => void) => Promise.resolve({
        data: linhas().map(l => ({ id: l.id, dados: structuredClone(l.dados) })), error: null,
      }).then(ok, erro),
    };
    return q;
  };
  return { supabase: { auth: { getUser: async () => ({ data: { user: estado.usuario } }) }, from: (t: string) => tabela(t) } };
});
const registrarMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/empresas-cadastro.functions', () => ({
  registrarAuditoriaEmpresa: (args: { data: unknown }) => registrarMock(args),
}));
vi.mock('@/hooks/use-is-admin', () => ({ useIsAdmin: () => true, useUserEmail: () => 'x@x.com' }));

import { razaoSocialDaEmpresa, salvarCadastroEmpresa, definirCadastroEmpresas, cnpjValido, ehLinhaSemEmpresa } from '@/lib/empresas-cadastro';
import { useStore } from '@/lib/store';
import { EmpresasAdmin } from '@/components/empresas-admin';

const RA_ORIGINAL = { nome: 'RA', cnpj: '', razaoSocial: '', cor: 'azul', ordem: 3, extra: { a: 1 } };
const TODAS = { nome: 'TODAS', cnpj: '' };

function cadastrar() {
  estado.catalogos = [
    { id: 1, tipo: 'empresas', dados: structuredClone(RA_ORIGINAL) },
    { id: 2, tipo: 'empresas', dados: { nome: 'ML NET', cnpj: '12.345.678/0001-90', razaoSocial: 'ML NET LTDA', ativa: true } },
    { id: 3, tipo: 'empresas', dados: structuredClone(TODAS) },
    { id: 4, tipo: 'plano_despesas', dados: { nome: 'RA', codigo: '9' } },
  ];
}

beforeEach(() => {
  cleanup();
  cadastrar();
  estado.auditoria = []; estado.gravacoes = []; estado.usuario = { id: 'adm-1' }; estado.falhaAuditoria = false;
  registrarMock.mockReset();
  registrarMock.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
    if (estado.falhaAuditoria) throw new Error('auditoria indisponível');
    estado.auditoria.push(data);
    return { ok: true };
  });
  definirCadastroEmpresas([]);
  useStore.setState({ empresas: [RA_ORIGINAL, { nome: 'ML NET', cnpj: '12.345.678/0001-90', razaoSocial: 'ML NET LTDA' }, TODAS] as any });
});

describe('razaoSocialDaEmpresa', () => {
  it('devolve a razão social quando cadastrada', () => {
    expect(razaoSocialDaEmpresa('ML NET', [{ nome: 'ML NET', razaoSocial: '  ML NET LTDA ' }])).toBe('ML NET LTDA');
  });

  it('cai no apelido quando a razão social está vazia, ausente ou só com espaços, ou a empresa não existe', () => {
    const lista = [{ nome: 'RA', razaoSocial: '' }, { nome: 'LA', razaoSocial: '   ' }, { nome: 'VE' }];
    expect(razaoSocialDaEmpresa('RA', lista)).toBe('RA');
    expect(razaoSocialDaEmpresa('LA', lista)).toBe('LA');
    expect(razaoSocialDaEmpresa('VE', lista)).toBe('VE');
    expect(razaoSocialDaEmpresa('H3', lista)).toBe('H3');
  });

  it('usa o cache carregado pela carga inicial quando não recebe lista', () => {
    definirCadastroEmpresas([{ nome: 'M2', razaoSocial: 'M2 SERVIÇOS LTDA' }]);
    expect(razaoSocialDaEmpresa('M2')).toBe('M2 SERVIÇOS LTDA');
    expect(razaoSocialDaEmpresa('ATALAIA')).toBe('ATALAIA');
  });
});

describe('salvarCadastroEmpresa (gravação)', () => {
  it('grava só razaoSocial e cnpj: preserva os outros campos de dados e não altera nome', async () => {
    const r = await salvarCadastroEmpresa('RA', { razaoSocial: '  RA TELECOM LTDA ', cnpj: '11.222.333/0001-44' });
    expect(r).toMatchObject({ alterado: true, auditoriaOk: true, razaoSocial: 'RA TELECOM LTDA', cnpj: '11.222.333/0001-44' });
    expect(estado.catalogos.find(l => l.id === 1)!.dados).toEqual({
      ...RA_ORIGINAL, razaoSocial: 'RA TELECOM LTDA', cnpj: '11.222.333/0001-44',
    });
    expect(estado.catalogos.find(l => l.id === 1)!.dados.nome).toBe('RA');
  });

  it('pede ao servidor o registro de auditoria: valor antigo e novo só dos campos que mudaram', async () => {
    await salvarCadastroEmpresa('RA', { razaoSocial: 'RA TELECOM LTDA', cnpj: '' });
    expect(registrarMock).toHaveBeenCalledTimes(1);
    expect(estado.auditoria[0]).toEqual({
      registroId: '1', apelido: 'RA',
      antes: { razaoSocial: '' },
      depois: { razaoSocial: 'RA TELECOM LTDA' },
    });
  });

  it('sem mudança nenhuma: não grava e não registra auditoria', async () => {
    const r = await salvarCadastroEmpresa('ML NET', { razaoSocial: 'ML NET LTDA', cnpj: '12.345.678/0001-90' });
    expect(r.alterado).toBe(false);
    expect(estado.gravacoes).toHaveLength(0);
    expect(estado.auditoria).toHaveLength(0);
  });

  it('CNPJ com menos de 14 dígitos é recusado sem gravar; vazio é aceito', async () => {
    await expect(salvarCadastroEmpresa('RA', { razaoSocial: 'RA', cnpj: '123' })).rejects.toThrow(/CNPJ inválido/);
    expect(estado.gravacoes).toHaveLength(0);
    expect(cnpjValido('')).toBe(true);
    expect(cnpjValido('11.222.333/0001-44')).toBe(true);
    expect(cnpjValido('11222333000144')).toBe(true);
  });

  it('linha "TODAS" (não é empresa) não pode ser gravada', async () => {
    expect(ehLinhaSemEmpresa('TODAS')).toBe(true);
    await expect(salvarCadastroEmpresa('TODAS', { razaoSocial: 'X', cnpj: '' })).rejects.toThrow(/não pode ser editada/);
    expect(estado.gravacoes).toHaveLength(0);
  });

  it('empresa que não existe no catálogo não é gravada', async () => {
    await expect(salvarCadastroEmpresa('NAO EXISTE', { razaoSocial: 'X', cnpj: '' })).rejects.toThrow(/não encontrada/);
    expect(estado.gravacoes).toHaveLength(0);
  });

  it('sem sessão: não grava', async () => {
    estado.usuario = null;
    await expect(salvarCadastroEmpresa('RA', { razaoSocial: 'RA TELECOM', cnpj: '' })).rejects.toThrow(/Sessão expirada/);
    expect(estado.gravacoes).toHaveLength(0);
  });

  it('se a auditoria falhar, a alteração fica gravada e o resultado avisa', async () => {
    estado.falhaAuditoria = true;
    const aviso = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const r = await salvarCadastroEmpresa('RA', { razaoSocial: 'RA TELECOM LTDA', cnpj: '' });
    expect(r).toMatchObject({ alterado: true, auditoriaOk: false });
    expect(estado.catalogos.find(l => l.id === 1)!.dados.razaoSocial).toBe('RA TELECOM LTDA');
    aviso.mockRestore();
  });
});

describe('tela Empresas', () => {
  it('administrador edita razão social e CNPJ, grava e atualiza a lista; apelido continua o mesmo', async () => {
    render(<EmpresasAdmin isAdmin />);
    const linhaRa = screen.getByText('RA').closest('tr') as HTMLElement;
    const razao = within(linhaRa).getByLabelText('Razão social de RA') as HTMLInputElement;
    expect(razao.readOnly).toBe(false);
    fireEvent.change(razao, { target: { value: 'RA TELECOM LTDA' } });
    fireEvent.click(within(linhaRa).getByRole('button', { name: 'Salvar RA' }));
    await waitFor(() => expect(estado.gravacoes).toHaveLength(1));
    expect(useStore.getState().empresas.find(e => e.nome === 'RA')).toMatchObject({ nome: 'RA', razaoSocial: 'RA TELECOM LTDA' });
    expect(razaoSocialDaEmpresa('RA')).toBe('RA TELECOM LTDA');
  });

  it('não administrador vê a tabela sem editar: campos somente leitura e sem botão salvar', () => {
    render(<EmpresasAdmin isAdmin={false} />);
    expect(screen.getByText('usado pelo sistema, não editável')).toBeTruthy();
    const razao = screen.getByLabelText('Razão social de RA') as HTMLInputElement;
    const cnpj = screen.getByLabelText('CNPJ de ML NET') as HTMLInputElement;
    expect(razao.readOnly).toBe(true);
    expect(cnpj.readOnly).toBe(true);
    expect(cnpj.value).toBe('12.345.678/0001-90');
    expect(screen.queryByRole('button', { name: /Salvar/ })).toBeNull();
  });

  it('linha TODAS aparece sem campos editáveis', () => {
    render(<EmpresasAdmin isAdmin />);
    const linha = screen.getByText('TODAS').closest('tr') as HTMLElement;
    expect(linha.getAttribute('data-sem-edicao')).toBe('sim');
    expect(within(linha).queryByRole('textbox')).toBeNull();
    expect(within(linha).queryByRole('button')).toBeNull();
    expect(within(linha).getByText(/Não é empresa/)).toBeTruthy();
  });

  it('botão Salvar só fica ativo quando algo mudou', () => {
    render(<EmpresasAdmin isAdmin />);
    const linha = screen.getByText('ML NET').closest('tr') as HTMLElement;
    expect((within(linha).getByRole('button', { name: 'Salvar ML NET' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(linha).getByLabelText('CNPJ de ML NET'), { target: { value: '' } });
    expect((within(linha).getByRole('button', { name: 'Salvar ML NET' }) as HTMLButtonElement).disabled).toBe(false);
  });
});
