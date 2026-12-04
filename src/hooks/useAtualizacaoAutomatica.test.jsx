import { renderHook, act } from '@testing-library/react';
import { useAtualizacaoAutomatica } from './useAtualizacaoAutomatica';

beforeEach(() => { jest.useFakeTimers(); });
afterEach(() => { jest.useRealTimers(); });

test('relê a cada intervalo e quando a janela volta ao foco; para ao sair da tela', () => {
  const atualizar = jest.fn();
  const { unmount } = renderHook(() => useAtualizacaoAutomatica(atualizar, { intervaloMs: 30000 }));
  expect(atualizar).not.toHaveBeenCalled();
  act(() => { jest.advanceTimersByTime(30000); });
  expect(atualizar).toHaveBeenCalledTimes(1);
  act(() => { window.dispatchEvent(new Event('focus')); });
  expect(atualizar).toHaveBeenCalledTimes(2);
  unmount();
  act(() => { jest.advanceTimersByTime(60000); window.dispatchEvent(new Event('focus')); });
  expect(atualizar).toHaveBeenCalledTimes(2);
});
