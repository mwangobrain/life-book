/** Os meus dados: perfil, cópias de segurança, versões guardadas e sincronização. */
import { h, live } from '../ui/dom.js';
import { pageHead, honesty } from '../ui/components.js';
import { field, form, button, checkbox } from '../ui/forms.js';
import { confirmAction, dialog, toast } from '../ui/feedback.js';
import { profileFields, readProfile } from './auth.js';
import { createBackup, readBackup, isEncryptedBackup } from '../core/backup.js';
import { restoreSnapshot } from '../core/merge.js';
import { WrongPasswordError } from '../core/crypto.js';
import { formatDateTime, today } from '../core/dates.js';
import { saveFile, requestPersistence } from '../services/platform.js';
import { saveSession } from '../storage/prefs.js';
import { uid } from '../core/text.js';

const JSON_TYPE = 'application/json';

/** Texto de estado da sincronização, também usado no índice. */
export function syncLabel(sync, pending) {
  const waiting = pending ? `${pending} por sincronizar` : '';
  return {
    off: 'Só neste dispositivo',
    idle: waiting || 'Sincronizado',
    syncing: 'A sincronizar…',
    offline: waiting ? `Offline, ${waiting}` : 'Offline',
    'signed-out': 'Sessão terminada',
    'needs-passphrase': 'Frase-passe em falta',
    error: 'Sincronização parada',
  }[sync.state().status];
}

const askPassword = () =>
  dialog('Esta cópia está protegida', (close) => [
    form(
      (v) => close(v.password),
      {
        submit: 'Continuar',
        secondary: [h('button.btn', { type: 'button', onclick: () => close(null) }, 'Cancelar')],
      },
      field('Palavra-passe da cópia', {
        name: 'password',
        type: 'password',
        required: true,
        autocomplete: 'off',
        autofocus: true,
      }),
    ),
  ]);

async function restore(ctx, file) {
  const text = await file.text();
  let password = '';
  if (isEncryptedBackup(text)) {
    password = await askPassword();
    if (password === null) return;
  }
  let content;
  try {
    content = await readBackup(text, password);
  } catch (e) {
    if (e instanceof WrongPasswordError) throw new Error('A palavra-passe não abre esta cópia.');
    throw e;
  }
  const { memories, people, bens } = content.snapshot;
  const plan = restorePlan(await ctx.repo.accounts(), content.snapshot, ctx.profileId);
  const ok = await confirmAction(
    plan.mode === 'novo' ? 'Abrir esta cópia noutro perfil?' : 'Restaurar esta cópia?',
    plan.mode === 'novo'
      ? `Esta cópia é do livro de ${plan.name}. Traz ${memories.length} memórias, ` +
          `${people.length} pessoas e ${bens.length} bens, e abre num perfil novo — ` +
          `o perfil que está aberto agora fica como está.`
      : `Traz ${memories.length} memórias, ${people.length} pessoas e ${bens.length} bens. ` +
          'Junta-se ao que já tens: nada do que existe é apagado.',
    plan.mode === 'novo' ? 'Abrir noutro perfil' : 'Restaurar',
  );
  if (!ok) return;
  if (plan.mode === 'novo') {
    const current = (await ctx.repo.accounts()).find((a) => a.id === ctx.profileId) || {};
    const conta = {
      id: uid('pf'),
      name: plan.name,
      passwordAlgo: current.passwordAlgo,
      passwordIterations: current.passwordIterations,
      passwordSalt: current.passwordSalt,
      passwordHash: current.passwordHash,
    };
    await ctx.repo.createAccount(conta, content.snapshot, { blobs: content.blobs });
    if (content.legacyWill) {
      await ctx.repo.setDevice(`legacyWill:${conta.id}`, content.legacyWill);
    }
    saveSession(conta.id);
    toast(`Cópia aberta no perfil de ${plan.name}.`);
    location.hash = '';
    location.reload();
    return;
  }
  await ctx.repo.mergeWith((local) => restoreSnapshot(local, content.snapshot), {
    blobs: content.blobs,
    origin: 'local',
  });
  if (content.legacyWill) {
    await ctx.repo.setDevice(`legacyWill:${ctx.profileId}`, content.legacyWill);
  }
  toast('Cópia restaurada.');
}

/**
 * O que fazer com uma cópia: se o perfil da cópia já existe neste dispositivo,
 * junta-se a ele; se não existe, abre-se num perfil novo (o erro antigo era
 * deitar os registos no perfil aberto).
 * @param {Array<{id: string}>} accounts
 * @param {object} snapshot
 */
export function restorePlan(accounts, snapshot, profileId) {
  const doPerfil = snapshot?.profile?.[0];
  if (!doPerfil) return { mode: 'juntar', name: '' };
  const existe = accounts.some((a) => a.id === doPerfil.id);
  const mesmoAberto = doPerfil.id === profileId;
  if (existe || mesmoAberto) return { mode: 'juntar', name: doPerfil.fullName };
  return { mode: 'novo', name: doPerfil.fullName || 'sem nome' };
}

function backupSection(ctx, v1Backup) {
  const input = h('input', {
    type: 'file',
    accept: '.json,application/json',
    hidden: true,
    onchange: async () => {
      const [file] = input.files;
      input.value = '';
      if (!file) return;
      try {
        await restore(ctx, file);
      } catch (e) {
        toast(e.message, 'error');
      }
    },
  });
  return h(
    'section.sheet',
    {},
    h('h2', {}, 'Cópia de segurança'),
    h(
      'p',
      {},
      'Um ficheiro com tudo: textos, fotografias, gravações e envelopes. Guarda-o fora deste computador.',
    ),
    form(
      async (values, node) => {
        const text = await createBackup(
          ctx.repo.snapshot(),
          await ctx.repo.blobRecords(),
          values.password,
        );
        const saved = await saveFile(`O Livro Vivo ${today()}.livrovivo.json`, text, JSON_TYPE);
        if (!saved) return;
        await ctx.repo.setDevice(`lastBackup:${ctx.profileId}`, new Date().toISOString());
        node.reset();
        toast('Cópia criada.');
      },
      {
        submit: 'Exportar cópia',
        secondary: [button('Restaurar de um ficheiro', () => input.click()), input],
      },
      field('Proteger com palavra-passe', {
        name: 'password',
        type: 'password',
        autocomplete: 'new-password',
        hint: 'Sem ela, quem tiver o ficheiro lê as memórias. Se a perderes, a cópia não abre.',
      }),
    ),
    v1Backup &&
      h(
        'p',
        {},
        'Guardei o original da versão anterior antes de o converter. ',
        button(
          'Descarregar original',
          () => saveFile('Livro Vivo v1 original.json', JSON.stringify(v1Backup.state), JSON_TYPE),
          { kind: 'small' },
        ),
      ),
  );
}

/** Versões preteridas em fusões: o utilizador escolhe qual fica. */
function conflictSection(ctx) {
  return live(ctx, () => {
    const conflicts = ctx.repo.all('conflicts');
    if (!conflicts.length) return null;
    return h(
      'section.sheet',
      {},
      h('h2', {}, 'Versões guardadas'),
      h(
        'p',
        {},
        'O mesmo registo foi alterado em dois sítios. Ficou a versão mais recente; a outra está aqui.',
      ),
      h(
        'ul.records',
        {},
        conflicts.map((c) => {
          const r = c.record;
          const name = r.title || r.name || r.label || r.fullName || r.recipient || 'Registo';
          return h(
            'li',
            {},
            h('h3', {}, name),
            h('p.prewrap', {}, r.narrative || r.notes || r.description || r.text || ''),
            h('p.meta', {}, `alterado a ${formatDateTime(c.updatedAt)}`),
            h(
              'div.actions',
              {},
              button('Usar esta versão', () =>
                ctx.repo.commit({ put: [[c.collection, r]], remove: [['conflicts', c.id]] }),
              ),
              button('Descartar', () => ctx.repo.commit({ remove: [['conflicts', c.id]] })),
            ),
          );
        }),
      ),
    );
  });
}

function connectForm(ctx, config, done) {
  // Já sincronizou aqui: a chave de cifra fica guardada, por isso só se pede a conta.
  const jaCifrado = Boolean(config && config.crypto);
  return form(
    async (values) => {
      await ctx.sync.connect({
        ...values,
        passphrase: values.passphrase || '',
        create: Boolean(values.create),
        displayName: ctx.repo.profile().fullName.slice(0, 80),
      });
      toast('Conta ligada.');
      done();
    },
    { submit: 'Ligar conta' },
    h(
      'div.columns',
      {},
      field('Endereço do servidor', {
        name: 'server',
        type: 'url',
        required: true,
        value: config ? config.baseUrl : '',
        hint: 'https://…',
      }),
      field('Email', {
        name: 'email',
        type: 'email',
        required: true,
        autocomplete: 'email',
        value: config ? config.email : '',
      }),
      field('Palavra-passe da conta', {
        name: 'password',
        type: 'password',
        required: true,
        minlength: 8,
        autocomplete: 'current-password',
      }),
      !jaCifrado &&
        field('Frase-passe de sincronização', {
          name: 'passphrase',
          type: 'password',
          required: true,
          minlength: 10,
          autocomplete: 'off',
          hint: 'Cifra os dados antes de saírem daqui. Usa a mesma em todos os dispositivos.',
        }),
    ),
    checkbox('Ainda não tenho conta: criar uma', { name: 'create' }),
  );
}

function syncSection(ctx) {
  const area = h('div', { 'aria-live': 'polite' });
  const draw = () => {
    const config = ctx.sync.config();
    const { status, message } = ctx.sync.state();
    const needsLogin = !config || ['signed-out', 'needs-passphrase'].includes(status);
    // Não apagar o formulário enquanto o utilizador escreve nele.
    if (needsLogin && area.querySelector('form')) return;
    const nodes = [];
    if (config) {
      nodes.push(
        h('p', {}, `${syncLabel(ctx.sync, ctx.repo.pendingCount())}. Conta ${config.email}.`),
      );
      if (message) nodes.push(h('p.warning', {}, message));
      if (config.lastSyncAt) {
        nodes.push(h('p.meta', {}, `Última sincronização: ${formatDateTime(config.lastSyncAt)}`));
      }
    }
    if (needsLogin) {
      if (config) nodes.push(h('p', {}, 'Entra de novo para continuares a sincronizar.'));
      nodes.push(connectForm(ctx, config, redraw));
    }
    if (config) {
      const ligado = Boolean(config.tokens);
      nodes.push(
        ...(ligado
          ? [
              form(
                async (values) => {
                  await ctx.sync.api().changePassword({
                    currentPassword: values.currentPassword,
                    newPassword: values.newPassword,
                  });
                  toast('Palavra-passe da conta mudada.');
                },
                { class: 'sheet', submit: 'Mudar palavra-passe' },
                h('h3', {}, 'Palavra-passe da conta'),
                field('Palavra-passe atual', {
                  name: 'currentPassword',
                  type: 'password',
                  required: true,
                  autocomplete: 'current-password',
                }),
                field('Palavra-passe nova', {
                  name: 'newPassword',
                  type: 'password',
                  required: true,
                  minlength: 8,
                  autocomplete: 'new-password',
                  hint: 'Se entraste com uma palavra-passe temporária, é aqui que a trocas.',
                }),
              ),
            ]
          : []),
        h(
          'div.actions',
          {},
          !needsLogin && button('Sincronizar agora', () => ctx.sync.now()),
          button('Desligar conta', async () => {
            const text =
              'Os dados ficam neste dispositivo e no servidor. Só param de se atualizar.';
            if (!(await confirmAction('Desligar a conta?', text, 'Desligar'))) return;
            await ctx.sync.disconnect();
            redraw();
          }),
        ),
      );
    }
    area.replaceChildren(...nodes);
  };
  const redraw = () => {
    area.replaceChildren();
    draw();
  };
  draw();
  ctx.onLeave(ctx.sync.subscribe(draw));
  ctx.onLeave(ctx.repo.subscribe(draw));
  return h(
    'section.sheet',
    {},
    h('h2', {}, 'Sincronização'),
    h(
      'p',
      {},
      'Opcional. Mantém os textos iguais em vários dispositivos, através do teu servidor.',
    ),
    area,
    honesty(
      'Os dados seguem cifrados e o servidor não os consegue ler. Fotografias e gravações não são sincronizadas: usa a cópia de segurança.',
    ),
  );
}

/**
 * A pergunta da semana (§23): um email por semana com uma pergunta, para não perder o fio.
 * Só aparece com a conta ligada — é o servidor que envia.
 */
function digestSection(ctx) {
  const area = h('div', { 'aria-live': 'polite' });
  let estado = null; // { enabled, email, nextAt, lastSentAt, enviados } | 'erro' | 'sem-conta'
  let carregando = true;

  const desenhar = () => {
    if (carregando) {
      area.replaceChildren(h('p.meta', {}, 'A ver…'));
      return;
    }
    if (estado === 'sem-conta') {
      area.replaceChildren(
        h('p.hint', {}, 'Liga a conta em Sincronização para receberes a pergunta por email.'),
      );
      return;
    }
    if (estado === 'erro') {
      area.replaceChildren(
        h('p.warning', {}, 'Não consegui falar com o servidor agora. Tenta mais tarde.'),
        h(
          'div.actions',
          {},
          button('Tentar de novo', () => {
            carregando = true;
            desenhar();
            carregar();
          }),
        ),
      );
      return;
    }
    const partes = [];
    if (estado.enabled) {
      partes.push(
        h(
          'p',
          {},
          `Segue para ${estado.email}. A próxima chega a ${formatDateTime(estado.nextAt)}.`,
        ),
      );
      if (estado.lastSentAt) {
        partes.push(
          h(
            'p.meta',
            {},
            `Já enviei ${estado.enviados} ${estado.enviados === 1 ? 'pergunta' : 'perguntas'}; a última a ${formatDateTime(estado.lastSentAt)}.`,
          ),
        );
      }
    } else {
      partes.push(h('p.hint', {}, 'Desligada. Só recebes o que pedires.'));
    }
    partes.push(
      form(
        async (values) => {
          const guardado = await ctx.sync.api().setDigest({
            enabled: !estado.enabled,
            email: values.email || undefined,
          });
          estado = guardado;
          toast(guardado.enabled ? 'Pergunta da semana ligada.' : 'Pergunta da semana desligada.');
          desenhar();
        },
        { submit: estado.enabled ? 'Desligar' : 'Quero receber' },
        field('Email para a pergunta', {
          name: 'email',
          type: 'email',
          autocomplete: 'email',
          value: estado.email || '',
          hint: 'Podes usar outro email, de alguém que te ajude a lembrar.',
        }),
      ),
    );
    area.replaceChildren(...partes);
  };

  const carregar = async () => {
    const api = ctx.sync.config() && ctx.sync.api();
    if (!api) {
      estado = 'sem-conta';
      carregando = false;
      desenhar();
      return;
    }
    try {
      estado = await api.getDigest();
    } catch {
      estado = 'erro';
    }
    carregando = false;
    desenhar();
  };

  carregar();
  ctx.onLeave(ctx.sync.subscribe(() => carregar()));
  return h(
    'section.sheet',
    {},
    h('h2', {}, 'Uma pergunta por semana'),
    h(
      'p',
      {},
      'Se quiseres, envio-te uma pergunta por email, à segunda-feira. Respondes por escrito ou falas, e a memória fica no livro.',
    ),
    area,
  );
}

/**
 * Ficheiros na nuvem do sistema (§28): as fotografias, os áudios e os vídeos deixam de
 * viver só neste aparelho. Sobe-se o que aqui existe cifrado e desce-se o que falta.
 */
function ficheirosSection(ctx) {
  const area = h('div', { 'aria-live': 'polite' });
  let resumo = null;
  let erro = '';
  let aCarregar = true;

  const tamanho = (bytes) => {
    if (!bytes) return '0 MB';
    const mb = bytes / (1024 * 1024);
    return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${mb.toFixed(mb < 10 ? 1 : 0)} MB`;
  };

  const desenhar = () => {
    if (aCarregar) {
      area.replaceChildren(h('p.meta', {}, 'A ver os ficheiros…'));
      return;
    }
    if (!ctx.blobsSync) {
      area.replaceChildren(h('p.hint', {}, 'Os ficheiros só sobem com a conta ligada.'));
      return;
    }
    if (erro) {
      area.replaceChildren(
        h('p.warning', {}, erro),
        h(
          'div.actions',
          {},
          button('Tentar de novo', () => carregar(), { kind: 'quiet' }),
        ),
      );
      return;
    }
    if (!resumo || !resumo.pronto) {
      area.replaceChildren(
        h(
          'p.hint',
          {},
          'Liga a conta em Sincronização para guardares as fotografias, os áudios e os vídeos no servidor. Sem a chave de sincronização não é possível cifrá-los.',
        ),
      );
      return;
    }
    const estado = ctx.blobsSync.estado();
    area.replaceChildren(
      h(
        'p',
        {},
        `${resumo.local} ficheiro(s) neste dispositivo, ${resumo.remoto} no servidor. ` +
          `${tamanho(resumo.bytes)}${resumo.limite ? ` de ${tamanho(resumo.limite)}` : ''}.`,
      ),
      h(
        'p.meta',
        {},
        resumo.faltamEnviar ? `${resumo.faltamEnviar} por enviar` : 'Nada por enviar',
        ' · ',
        resumo.faltamTrazer
          ? `${resumo.faltamTrazer} por trazer para este dispositivo`
          : 'nada por trazer',
      ),
      estado.mensagem && h('p.meta', { role: 'status' }, estado.mensagem),
      h(
        'div.actions',
        {},
        button(
          'Enviar os que faltam',
          async () => {
            try {
              await ctx.blobsSync.enviarFaltam();
            } catch (error) {
              toast(error.message || 'Não consegui enviar os ficheiros.', 'error');
            }
            await carregar();
          },
          { kind: 'primary', disabled: !resumo.faltamEnviar },
        ),
        button(
          'Trazer os que faltam',
          async () => {
            try {
              await ctx.blobsSync.trazerFaltam();
            } catch (error) {
              toast(error.message || 'Não consegui trazer os ficheiros.', 'error');
            }
            await carregar();
          },
          { kind: 'quiet', disabled: !resumo.faltamTrazer },
        ),
      ),
      h(
        'p.hint',
        {},
        'Os ficheiros sobem cifrados neste dispositivo: o servidor guarda os bytes e a chave, mas não os consegue abrir. Ao abrires o livro noutro aparelho, o que faltar vem para aqui.',
      ),
    );
  };

  const carregar = async () => {
    aCarregar = true;
    erro = '';
    desenhar();
    try {
      resumo = await ctx.blobsSync.resumo();
    } catch (error) {
      erro = error.message || 'Não consegui ver os ficheiros no servidor.';
    }
    aCarregar = false;
    desenhar();
  };

  if (ctx.blobsSync) ctx.onLeave(ctx.blobsSync.subscribe(() => desenhar()));
  carregar();
  return h(
    'section.sheet',
    {},
    h('h2', {}, 'Ficheiros'),
    h(
      'p',
      {},
      'As fotografias, os áudios e os vídeos passam a ter uma cópia cifrada no servidor — para não se perderem quando um aparelho avaria.',
    ),
    area,
  );
}

export async function render(ctx) {
  const [v1Backup, lastBackup, persisted] = await Promise.all([
    ctx.repo.device('backup-v1'),
    ctx.repo.device(`lastBackup:${ctx.profileId}`),
    requestPersistence(),
  ]);
  return h(
    'div',
    {},
    pageHead(
      'Os meus dados',
      'Tudo o que escreves está neste dispositivo. Aqui decides onde mais pode estar.',
    ),
    h(
      'p.meta',
      {},
      h(
        'span',
        {},
        lastBackup
          ? `Última cópia: ${formatDateTime(lastBackup)}`
          : 'Ainda não fizeste nenhuma cópia',
      ),
      h(
        'span',
        {},
        persisted
          ? 'O browser não apaga estes dados por falta de espaço'
          : 'O browser pode apagar estes dados se faltar espaço: faz cópias',
      ),
    ),
    conflictSection(ctx),
    backupSection(ctx, v1Backup),
    syncSection(ctx),
    digestSection(ctx),
    ficheirosSection(ctx),
    form(
      async (values) => {
        const profile = readProfile(values, ctx.repo.profile());
        await ctx.repo.commit({ put: [['profile', profile]] });
        const account = (await ctx.repo.accounts()).find((a) => a.id === ctx.profileId);
        await ctx.repo.saveAccount({ ...account, name: profile.fullName });
        toast('Perfil atualizado.');
      },
      { class: 'sheet', submit: 'Guardar perfil' },
      h('h2', {}, 'Perfil'),
      profileFields(ctx.repo.profile()),
    ),
    honesty(
      'A palavra-passe de entrada impede que alguém abra a aplicação, mas não cifra os dados no disco. ' +
        'Só os envelopes ficam cifrados. Num computador partilhado, usa uma conta de utilizador própria.',
    ),
  );
}
