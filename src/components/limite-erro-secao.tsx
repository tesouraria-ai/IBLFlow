// Limite de erro por seção: se uma seção da tela de Configurações falhar ao desenhar, só ela mostra o aviso (com
// "Tentar de novo"); as outras seções seguem funcionando. A mensagem técnica não aparece na tela (vai para o console).
import { Component, type ErrorInfo, type ReactNode } from 'react';

export class LimiteErroSecao extends Component<{ titulo: string; children: ReactNode }, { erro: Error | null }> {
  override state: { erro: Error | null } = { erro: null };
  static getDerivedStateFromError(erro: Error) { return { erro }; }
  override componentDidCatch(erro: Error, info: ErrorInfo) {
    console.error(`[seção "${this.props.titulo}"] erro ao exibir:`, erro.name, info.componentStack?.split('\n')[1]?.trim() ?? '');
  }
  override render() {
    if (!this.state.erro) return this.props.children;
    return (
      <div role="alert" className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800 space-y-2">
        <p>Esta seção não pôde ser exibida. As outras seções continuam funcionando.</p>
        <button type="button" className="px-3 py-1 rounded border border-red-300 hover:bg-red-100" onClick={() => this.setState({ erro: null })}>Tentar de novo</button>
      </div>
    );
  }
}
