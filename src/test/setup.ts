import "@testing-library/jest-dom/vitest";
import { beforeEach } from "vitest";

// Usuário logado guardado por src/lib/usuario-atual.ts: cada caso começa sem ele (os testes trocam o usuário simulado).
beforeEach(() => { (globalThis as any)[Symbol.for("conciliaflow.usuarioAtual")] = null; });

Object.defineProperty(window, "scrollTo", {
  writable: true,
  value: () => {},
});

Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => {},
  }),
});

// Radix (Popover da lista com busca) mede o campo com ResizeObserver, que o jsdom não tem.
(globalThis as any).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
