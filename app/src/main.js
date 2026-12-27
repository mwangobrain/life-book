/** Arranque: abre a base, migra a v1 se existir e decide o primeiro ecrã. */
import { openDb } from './storage/db.js';
import { createRepository } from './storage/repository.js';
import { importV1 } from './storage/import-v1.js';
import { loadLastRoute, sessionProfile, saveSession, clearSession } from './storage/prefs.js';
import { createSync } from './services/sync.js';
import { createBlobSync } from './services/blob-sync.js';
import { recheckLicence } from './services/licence.js';
import { registerServiceWorker, requestPersistence } from './services/platform.js';
import { isKnownRoute, hashFor } from './core/router.js';
import { uid } from './core/text.js';
import { h } from './ui/dom.js';
import { mountShell, offerUpdate, toast } from './ui/shell.js';
import { renderOnboarding, renderLogin } from './features/auth.js';
import { render as inicio } from './features/inicio.js';
import { render as linhaDoTempo } from './features/linha-do-tempo.js';
import { render as pergunta } from './features/pergunta.js';
import { render as mapa } from './features/mapa.js';
import { render as conversa } from './features/conversa.js';
import { render as livro } from './features/livro.js';
import { render as biblioteca } from './features/biblioteca.js';
import { render as busca } from './features/busca.js';
import { render as ethicalWill } from './features/ethical-will.js';
import { render as colaboracao } from './features/colaboracao.js';
import { render as audio } from './features/audio.js';
import { render as vidaDigital } from './features/vida-digital.js';
import { render as videos } from './features/videos.js';
import { render as importar } from './features/importar.js';
import { render as estudio } from './features/estudio.js';
import { render as licenca } from './features/licenca.js';
import { render as pessoas } from './features/pessoas.js';
import { render as bens } from './features/bens.js';
import { render as dados } from './features/dados.js';
import { render as admin } from './features/admin.js';

const views = {
  inicio,
  'linha-do-tempo': linhaDoTempo,
  pergunta,
  mapa,
  conversa,
  livro,
  biblioteca,
  busca,
  'ethical-will': ethicalWill,
  colaboracao,
  audio,
  'vida-digital': vidaDigital,
  videos,
  importar,
  estudio,
  licenca,
  pessoas,
  bens,
  dados,
  admin,
};

async function start(root) {
  const repo = createRepository(await openDb());
  const migration = await importV1(repo);
  if (!(await repo.device('machineId'))) await repo.setDevice('machineId', uid('dev'));

  let shell = null;
  let sync = null;

  function logout() {
    sync.stop();
    shell.destroy();
    repo.close();
    clearSession();
    history.replaceState(null, '', location.pathname);
    gate();
  }

  async function enter(profileId) {
    await repo.open(profileId);
    saveSession(profileId);
    const last = loadLastRoute();
    if (!location.hash && isKnownRoute(last)) history.replaceState(null, '', hashFor(last));
    sync = createSync(repo, profileId);
    // Ficheiros na nuvem (§28): o repositório avisa quando nascem blobs e o blob()
    // procura no servidor quando o ficheiro não está neste dispositivo.
    const blobsSync = createBlobSync({ repo, sync });
    repo.onBlobs = (ids) => blobsSync.enviarEmSegundoPlano(ids);
    const lerBlobLocal = repo.blob.bind(repo);
    repo.blob = async (id) =>
      (await lerBlobLocal(id)) || (await blobsSync.puxar(id).catch(() => null));
    shell = mountShell(root, { repo, sync, blobsSync, profileId, views, logout });
    sync.start();
    requestPersistence();
  }

  async function gate() {
    const accounts = await repo.accounts();
    const saved = accounts.find((a) => a.id === sessionProfile());
    if (saved) {
      await enter(saved.id);
      return;
    }
    const screen = accounts.length
      ? renderLogin({ repo, enter, accounts })
      : renderOnboarding({ repo, enter });
    document.title = 'O Livro Vivo';
    root.replaceChildren(screen);
    screen.querySelector('h1').focus();
  }

  await gate();
  if (migration.migrated) {
    toast(
      migration.skipped
        ? `Dados da versão anterior recuperados. ${migration.skipped} registos ilegíveis ficaram na cópia original.`
        : 'Os dados da versão anterior foram recuperados.',
    );
  }
  registerServiceWorker(offerUpdate);
  recheckLicence(repo);
  addEventListener('online', () => recheckLicence(repo));
}

// `/admin` na app: a aplicação navega por hash, por isso o caminho passa a `#admin`.
if (/\/admin\/?$/.test(location.pathname)) {
  history.replaceState(null, '', `${location.pathname.replace(/\/admin\/?$/, '/')}#admin`);
}

const root = document.getElementById('app');
start(root).catch((error) => {
  root.replaceChildren(
    h(
      'main.gate',
      {},
      h('h1', {}, 'O Livro Vivo não conseguiu abrir'),
      h('p', {}, error.message),
      h(
        'p',
        {},
        'Confirma que o browser permite guardar dados e que não estás numa janela privada.',
      ),
      h(
        'button.btn.primary',
        { type: 'button', onclick: () => location.reload() },
        'Tentar de novo',
      ),
    ),
  );
});
