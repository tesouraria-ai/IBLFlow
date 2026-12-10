import { describe, it, expect, vi } from 'vitest';
import { executarRegistrarAuditoriaEmpresa, registroAuditoriaEmpresaSchema } from '@/lib/empresas-cadastro.functions';

// Regra da função de servidor: só administrador grava a auditoria do cadastro de empresas.
function contexto(admin: boolean) {
  const rpc = vi.fn(async (_nome: string, _args: unknown) => ({ data: admin, error: null }));
  return { context: { supabase: { rpc }, userId: 'quem-chamou' }, rpc };
}
function cliente() {
  const insert = vi.fn(async (_linha: Record<string, unknown>) => ({ error: null }));
  return { cliente: { from: vi.fn((_tabela: string) => ({ insert })) }, insert };
}
const pedido = {
  registroId: '7', apelido: 'RA',
  antes: { razaoSocial: '', cnpj: '' },
  depois: { razaoSocial: 'RA TELECOM LTDA', cnpj: '' },
};

describe('executarRegistrarAuditoriaEmpresa', () => {
  it('não administrador: recusado e nada é gravado na auditoria', async () => {
    const { context, rpc } = contexto(false);
    const { cliente: c, insert } = cliente();
    await expect(executarRegistrarAuditoriaEmpresa(context, pedido, c)).rejects.toThrow(/Apenas o administrador/);
    expect(rpc).toHaveBeenCalledWith('has_role', { _user_id: 'quem-chamou', _role: 'admin' });
    expect(insert).not.toHaveBeenCalled();
  });

  it('erro ao verificar o papel conta como não administrador', async () => {
    const context = { supabase: { rpc: async () => ({ data: null, error: { message: 'falha' } }) }, userId: 'x' };
    const { cliente: c, insert } = cliente();
    await expect(executarRegistrarAuditoriaEmpresa(context, pedido, c)).rejects.toThrow(/Apenas o administrador/);
    expect(insert).not.toHaveBeenCalled();
  });

  it('administrador: grava em auditoria com quem alterou, tabela catalogos e antes/depois corretos', async () => {
    const { context } = contexto(true);
    const { cliente: c, insert } = cliente();
    const r = await executarRegistrarAuditoriaEmpresa(context, pedido, c);
    expect(r).toEqual({ ok: true });
    expect(insert).toHaveBeenCalledWith({
      tabela: 'catalogos',
      registro_id: '7',
      acao: 'UPDATE',
      usuario_id: 'quem-chamou',
      antes: { nome: 'RA', razaoSocial: '', cnpj: '' },
      depois: { nome: 'RA', razaoSocial: 'RA TELECOM LTDA', cnpj: '' },
    });
  });

  it('erro do banco ao inserir na auditoria é propagado', async () => {
    const { context } = contexto(true);
    const c = { from: () => ({ insert: async () => ({ error: { message: 'bloqueado' } }) }) };
    await expect(executarRegistrarAuditoriaEmpresa(context, pedido, c)).rejects.toThrow('bloqueado');
  });
});

describe('registroAuditoriaEmpresaSchema', () => {
  it('aceita só razaoSocial e cnpj nos campos auditados', () => {
    expect(() => registroAuditoriaEmpresaSchema.parse({ ...pedido, antes: { nome: 'X' } })).not.toThrow();
    expect(registroAuditoriaEmpresaSchema.parse({ ...pedido, antes: { nome: 'X' } }).antes).toEqual({});
    expect(() => registroAuditoriaEmpresaSchema.parse({ ...pedido, apelido: '' })).toThrow();
  });
});
