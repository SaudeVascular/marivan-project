import { test, expect } from '@playwright/test';
import { entrar, idPaciente, sql } from '../apoio.mjs';

// A faixa fixa (paciente + dados clínicos) só aparece depois que o paciente
// carrega; o espaço reservado abaixo dela precisa acompanhar a altura real,
// senão ela cobre o começo do atendimento (visto na homologação, 28/11).
test('faixa do paciente não cobre o atendimento, com os dados clínicos abertos ou fechados', async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 768 });
  const b = idPaciente('E2E Paciente B');
  sql(`UPDATE public.pacientes SET alergias = 'Dipirona', cirurgias = 'Apendicectomia', medicamentos_uso = 'Losartana', outras_comorbidades = 'DRC' WHERE id = '${b}'`);
  await entrar(page);
  await page.goto('/prontuario/' + b);
  await expect(page.getByText('Atendimento Atual')).toBeVisible();

  const sobreposicao = () => page.evaluate(() => {
    const faixa = document.querySelector('.prontuario-cabecalhos-fixos').getBoundingClientRect();
    const atendimento = document.querySelector('.prontuario-split').getBoundingClientRect();
    return Math.round(faixa.bottom - atendimento.top);
  });
  await expect.poll(sobreposicao).toBeLessThanOrEqual(0);
  await expect(page.getByPlaceholder(/História clínica/)).toBeInViewport();

  await page.getByRole('button', { name: /Dados clínicos e comorbidades/ }).click(); // fecha
  await expect.poll(sobreposicao).toBeLessThanOrEqual(0);
  await page.getByRole('button', { name: /Dados clínicos e comorbidades/ }).click(); // abre de novo
  await expect.poll(sobreposicao).toBeLessThanOrEqual(0);
});
