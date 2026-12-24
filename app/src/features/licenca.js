/** Licença: estado, demonstração e verificação no servidor. */
import { h } from '../ui/dom.js';
import { pageHead, honesty } from '../ui/components.js';
import { field, form, button } from '../ui/forms.js';
import { confirmAction, toast } from '../ui/feedback.js';
import { licenceState } from '../core/licence.js';
import { activateDemo, verifyLicence } from '../services/licence.js';
import { formatDate } from '../core/dates.js';

const STATES = {
  pendente: [
    'Sem licença',
    'Podes usar tudo o que é local. A licença serve para os serviços online.',
  ],
  demo: ['Demonstração', 'Código criado neste dispositivo, sem valor comercial.'],
  verified: ['Licença verificada', ''],
  stale: [
    'Por confirmar',
    'Passaram mais de 30 dias desde a última confirmação. Volta a verificar com rede.',
  ],
  signed: [
    'Código autêntico, por ativar',
    'A assinatura está certa. Volta a verificar quando houver rede.',
  ],
  expired: [
    'Licença terminada',
    'O prazo desta licença acabou. Os teus dados continuam todos acessíveis.',
  ],
  invalid: [
    'Código não aceite',
    'O servidor recusou este código, ou ele pertence a outro dispositivo.',
  ],
};

export async function render(ctx) {
  const machineId = await ctx.repo.device('machineId');
  const status = h('section.licence', { 'aria-live': 'polite' });
  const draw = async () => {
    const licence = await ctx.repo.device('licence');
    const state = licenceState(licence, machineId);
    const [title, text] = STATES[state];
    status.replaceChildren(
      h('h2', {}, title),
      h('p', {}, (state === 'invalid' && licence.reason) || text),
      ...(state === 'verified'
        ? [
            h('p', {}, `Última validação a ${formatDate(licence.verifiedAt)}.`),
            h(
              'p',
              {},
              licence.expiresAt
                ? `Válida até ${formatDate(licence.expiresAt)}.`
                : 'Sem data de fim.',
            ),
          ]
        : []),
      ...(licence ? [h('p.code', {}, licence.code)] : []),
      h(
        'div.actions',
        {},
        !licence &&
          button('Usar um código de demonstração', async () => {
            await activateDemo(ctx.repo);
            await draw();
          }),
        licence &&
          button('Remover licença', async () => {
            const text2 = 'Os teus dados não são afetados.';
            if (!(await confirmAction('Remover a licença deste dispositivo?', text2, 'Remover')))
              return;
            await ctx.repo.setDevice('licence', null);
            await draw();
          }),
      ),
    );
  };
  await draw();
  const licence = await ctx.repo.device('licence');
  const config = ctx.sync.config();
  return h(
    'div',
    {},
    pageHead(
      'Licença',
      'As tuas memórias, o livro e os envelopes funcionam sempre, com ou sem licença.',
    ),
    status,
    form(
      async (values) => {
        try {
          const { status: result } = await verifyLicence(ctx.repo, values);
          toast(
            result === 'signed'
              ? 'Código autêntico. Falta ativá-lo com rede.'
              : 'Licença verificada.',
          );
        } finally {
          await draw();
        }
      },
      { class: 'sheet', submit: 'Verificar código' },
      field('Código de licença', {
        name: 'code',
        required: true,
        maxlength: 1100,
        autocomplete: 'off',
        spellcheck: 'false',
        hint: 'Começa por LV2. e é comprido: cola-o inteiro.',
      }),
      field('Endereço do servidor', {
        name: 'server',
        type: 'url',
        required: true,
        value: (licence && licence.server) || (config && config.baseUrl) || '',
        hint: 'Quem te vendeu a licença indica este endereço.',
      }),
    ),
    h('p.meta', {}, `Identificador deste dispositivo: ${machineId}`),
    honesty(
      'Só o servidor pode confirmar uma licença. Esta aplicação nunca se dá por verificada sozinha.',
    ),
  );
}
