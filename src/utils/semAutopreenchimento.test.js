import { desligarAutopreenchimento, iniciarSemAutopreenchimento } from './semAutopreenchimento';

test('campos de texto ganham autocomplete=off e name de busca; login, senha e caixas de marcar ficam como estão', async () => {
  document.body.innerHTML = `
    <form><input id="nome" placeholder="Nome do paciente"><input type="tel" name="telefone"><textarea></textarea>
    <input type="email" autocomplete="username"><input type="password" autocomplete="current-password">
    <input type="radio" name="modo"><input type="checkbox"><input type="date"></form>`;
  const parar = iniciarSemAutopreenchimento();
  const [nome, tel, email, senha, radio] = document.querySelectorAll('input');
  const area = document.querySelector('textarea');
  for (const el of [nome, tel, area]) {
    expect(el).toHaveAttribute('autocomplete', 'off');
    expect(el).toHaveAttribute('name', expect.stringMatching(/^search-pep-/));
  }
  expect(document.querySelector('form')).toHaveAttribute('autocomplete', 'off');
  expect(email).toHaveAttribute('autocomplete', 'username');
  expect(senha).toHaveAttribute('autocomplete', 'current-password');
  expect(radio).toHaveAttribute('name', 'modo');

  // O React apaga o name a cada atualização: volta o mesmo.
  const nomeAntes = nome.getAttribute('name');
  nome.removeAttribute('name');
  await Promise.resolve();
  expect(nome).toHaveAttribute('name', nomeAntes);
  // Campo que aparece depois também é tratado.
  const novo = document.createElement('input');
  document.querySelector('form').appendChild(novo);
  await Promise.resolve();
  expect(novo).toHaveAttribute('autocomplete', 'off');
  parar();
});

test('quem pede data-autopreencher="sim" fica como está', () => {
  const el = document.createElement('input');
  el.dataset.autopreencher = 'sim';
  desligarAutopreenchimento(el);
  expect(el).not.toHaveAttribute('autocomplete');
});
