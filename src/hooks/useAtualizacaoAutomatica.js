import React from 'react';

// Relê a tela sozinha: a cada `intervaloMs` enquanto a aba está visível, e
// na hora quando a janela volta a ficar em foco. Agenda e Recepção mudam
// por fora — assinar a consulta conclui o agendamento no banco (migrações
// 49/53) —, e sem isso o status antigo ficava na tela até recarregar.
export function useAtualizacaoAutomatica(atualizar, { intervaloMs = 30000 } = {}) {
  const ultima = React.useRef(atualizar);
  React.useEffect(() => { ultima.current = atualizar; }, [atualizar]);

  React.useEffect(() => {
    const rodar = () => { if (document.visibilityState === 'visible') ultima.current(); };
    const timer = setInterval(rodar, intervaloMs);
    window.addEventListener('focus', rodar);
    document.addEventListener('visibilitychange', rodar);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', rodar);
      document.removeEventListener('visibilitychange', rodar);
    };
  }, [intervaloMs]);
}
