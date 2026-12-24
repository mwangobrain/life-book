/** Primeira utilização e entrada. */
import { h } from '../ui/dom.js';
import { field, form, checkbox } from '../ui/forms.js';
import { MARITAL } from '../core/constants.js';
import { emptySnapshot, cleanRecord } from '../core/schema.js';
import { createPasswordRecord, verifyPassword } from '../core/crypto.js';
import { ageAt, today, zodiacFor } from '../core/dates.js';
import { normalize, uid } from '../core/text.js';

const MIN_PASSWORD = 4;

const shell = (title, lead, ...content) =>
  h(
    'main.gate',
    { id: 'main' },
    h('p.wordmark', {}, 'O Livro Vivo'),
    h('h1', { tabindex: '-1' }, title),
    h('p.lead', {}, lead),
    ...content,
  );

/** Campos do perfil, usados também em "Os meus dados". */
export function profileFields(profile = {}) {
  const sign = h('p.hint', { 'aria-live': 'polite' });
  const birth = field('Data de nascimento', {
    name: 'birthDate',
    type: 'date',
    required: true,
    min: '1900-01-01',
    max: today(),
    value: profile.birthDate,
    onchange: (e) => showSign(e.target.value),
  });
  const showSign = (day) => {
    const zodiac = zodiacFor(day);
    sign.textContent = zodiac ? `O teu signo é ${zodiac.name}.` : '';
  };
  showSign(profile.birthDate);
  return [
    field('Nome completo', {
      name: 'fullName',
      required: true,
      maxlength: 120,
      autocomplete: 'name',
      value: profile.fullName,
    }),
    birth,
    field('Estado civil', {
      name: 'maritalStatus',
      as: 'select',
      required: true,
      options: MARITAL.map((m) => [m, m]),
      value: profile.maritalStatus || MARITAL[0],
    }),
    h(
      'div.field',
      {},
      checkbox('Mostrar o meu signo no Início', {
        name: 'zodiacEnabled',
        checked: profile.zodiacEnabled,
      }),
      sign,
    ),
  ];
}

/** Valida e normaliza os campos do perfil. */
export function readProfile(values, previous = {}) {
  if (!values.fullName.trim()) throw new Error('Escreve o teu nome.');
  if (ageAt(values.birthDate) === null) throw new Error('Confirma a data de nascimento.');
  return cleanRecord('profile', {
    createdAt: new Date().toISOString(),
    ...previous,
    id: 'profile',
    fullName: values.fullName.trim(),
    birthDate: values.birthDate,
    maritalStatus: values.maritalStatus,
    zodiacEnabled: Boolean(values.zodiacEnabled),
  });
}

/** @param {{repo: object, enter: (id: string) => Promise<void>}} ctx */
export function renderOnboarding({ repo, enter }) {
  return shell(
    'A tua vida, contada por ti.',
    'Começa por te apresentares. Tudo o que escreveres fica guardado neste dispositivo.',
    form(
      async (values) => {
        if (values.password.length < MIN_PASSWORD) {
          throw new Error(`A palavra-passe precisa de pelo menos ${MIN_PASSWORD} caracteres.`);
        }
        if (values.password !== values.password2) {
          throw new Error('As duas palavras-passe não são iguais.');
        }
        const now = new Date().toISOString();
        const profile = { ...readProfile(values), updatedAt: now };
        const account = {
          id: uid('pf'),
          name: profile.fullName,
          ...(await createPasswordRecord(values.password)),
        };
        await repo.createAccount(account, { ...emptySnapshot(), profile: [profile] });
        await enter(account.id);
      },
      { submit: 'Começar o meu livro' },
      ...profileFields(),
      field('Palavra-passe', {
        name: 'password',
        type: 'password',
        required: true,
        minlength: MIN_PASSWORD,
        autocomplete: 'new-password',
        hint: 'Protege a entrada neste dispositivo. Não há forma de a recuperar: guarda-a bem.',
      }),
      field('Repete a palavra-passe', {
        name: 'password2',
        type: 'password',
        required: true,
        autocomplete: 'new-password',
      }),
    ),
  );
}

/** Confirma nome e palavra-passe, atualizando registos antigos para PBKDF2. */
async function signIn(repo, accounts, values) {
  const matching = accounts.filter((a) => normalize(a.name) === normalize(values.name));
  for (const account of matching) {
    if (!account.passwordHash) {
      if (values.password.length < MIN_PASSWORD) {
        throw new Error(`A palavra-passe precisa de pelo menos ${MIN_PASSWORD} caracteres.`);
      }
      await repo.saveAccount({ ...account, ...(await createPasswordRecord(values.password)) });
      return account.id;
    }
    const { ok, needsUpgrade } = await verifyPassword(values.password, account);
    if (ok) {
      if (needsUpgrade) {
        await repo.saveAccount({ ...account, ...(await createPasswordRecord(values.password)) });
      }
      return account.id;
    }
  }
  throw new Error('O nome ou a palavra-passe não estão certos.');
}

export function renderLogin({ repo, enter, accounts }) {
  const setup = accounts.length === 1 && !accounts[0].passwordHash;
  return shell(
    'Bem-vindo de volta.',
    setup
      ? 'Este livro ainda não tem palavra-passe. A que escreveres agora passa a protegê-lo.'
      : 'Entra para continuares o teu livro.',
    form(
      async (values) => enter(await signIn(repo, accounts, values)),
      { submit: setup ? 'Definir palavra-passe e entrar' : 'Entrar' },
      field('Nome', {
        name: 'name',
        required: true,
        autocomplete: 'username',
        value: accounts.length === 1 ? accounts[0].name : '',
      }),
      field('Palavra-passe', {
        name: 'password',
        type: 'password',
        required: true,
        autocomplete: setup ? 'new-password' : 'current-password',
      }),
    ),
  );
}
