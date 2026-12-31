// Sem sugestões de preenchimento do navegador nos campos do PEP.
//
// O Safari ignora autocomplete="off" e oferece contatos, endereços e
// valores digitados antes conforme o nome, o id e o rótulo do campo — por
// cima do que se está digitando (busca de paciente, cadastro, prontuário).
// Duas medidas juntas desligam isso nos navegadores: autocomplete="off" e um
// `name` com "search" (o Safari não preenche campos de busca). Vale para
// todo campo de texto, inclusive os que aparecem depois (MutationObserver).
//
// Ficam de fora só o login e a troca de senha (autocomplete username /
// current-password / new-password), para o gerenciador de senhas funcionar,
// e quem pedir com data-autopreencher="sim".
const TIPOS = new Set(['', 'text', 'search', 'email', 'tel', 'number', 'url']);
const SENHA = new Set(['username', 'current-password', 'new-password', 'one-time-code']);
let contador = 0;

export function desligarAutopreenchimento(el) {
  const tag = el.tagName;
  if (tag !== 'INPUT' && tag !== 'TEXTAREA') return;
  if (tag === 'INPUT' && !TIPOS.has((el.getAttribute('type') || '').toLowerCase())) return;
  if (el.dataset.autopreencher === 'sim' || SENHA.has(el.getAttribute('autocomplete') || '')) return;
  if (el.dataset.semAutopreenchimento === 'sim') {
    // O React apaga o `name` (que ele não controla) a cada atualização do
    // campo: recoloca o mesmo.
    if (el.getAttribute('name') !== el.dataset.nomeBusca && el.dataset.nomeBusca) el.setAttribute('name', el.dataset.nomeBusca);
    if (el.getAttribute('autocomplete') !== 'off') el.setAttribute('autocomplete', 'off');
    return;
  }
  el.setAttribute('autocomplete', 'off');
  el.setAttribute('autocorrect', 'off');
  el.setAttribute('data-form-type', 'other'); // gerenciadores de senha (Dashlane etc.)
  el.setAttribute('data-lpignore', 'true'); // LastPass
  el.setAttribute('data-1p-ignore', 'true'); // 1Password
  const nome = el.getAttribute('name') || '';
  const nomeBusca = /search/i.test(nome) ? nome : `search-pep-${nome || 'campo'}-${++contador}`;
  el.dataset.nomeBusca = nomeBusca;
  el.setAttribute('name', nomeBusca);
  if (tag === 'INPUT') el.setAttribute('autocapitalize', 'off');
  el.dataset.semAutopreenchimento = 'sim';
}

function percorrer(no) {
  if (no.nodeType !== 1) return;
  desligarAutopreenchimento(no);
  if (no.tagName === 'FORM') no.setAttribute('autocomplete', 'off');
  no.querySelectorAll?.('input, textarea, form').forEach(el => {
    if (el.tagName === 'FORM') el.setAttribute('autocomplete', 'off');
    else desligarAutopreenchimento(el);
  });
}

export function iniciarSemAutopreenchimento(raiz = document.body) {
  percorrer(raiz);
  const observador = new MutationObserver(mudancas => {
    for (const m of mudancas) {
      if (m.type === 'attributes') desligarAutopreenchimento(m.target);
      else m.addedNodes.forEach(percorrer);
    }
  });
  observador.observe(raiz, { childList: true, subtree: true, attributes: true, attributeFilter: ['name', 'autocomplete'] });
  return () => observador.disconnect();
}
