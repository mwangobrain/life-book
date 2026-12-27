/**
 * Ficheiros na nuvem do sistema (§28): fotografias, áudios e vídeos deixam de viver só
 * num aparelho. Sobe-se o que existe aqui cifrado, desce-se o que falta quando se abre
 * outro dispositivo. O servidor guarda bytes que não sabe ler — a chave é a da
 * sincronização e nunca sai daqui.
 *
 * Só funciona com a conta ligada e a frase-passe de sincronização dada: sem chave não
 * há como cifrar, e guardar ficheiros em claro no servidor não é uma opção.
 */
import { cifrarFicheiro, decifrarFicheiro } from '../core/blob-crypto.js';

const normalizar = (bytes) => (bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));

export function createBlobSync({ repo, sync }) {
  const ouvintes = new Set();
  let estado = { fase: 'inativo', mensagem: '', enviados: 0, descidos: 0 };
  let aCorrer = false;

  const avisar = () => ouvintes.forEach((fn) => fn(estado));
  const mudar = (fase, mensagem = '') => {
    estado = { ...estado, fase, mensagem };
    avisar();
  };

  /** A conta está pronta e há chave de cifra? */
  const pronto = () => {
    const config = sync.config();
    return Boolean(config && config.crypto && config.crypto.key);
  };

  const api = () => {
    const config = sync.config();
    if (!config) throw new Error('Liga a conta em Os meus dados para guardares os ficheiros.');
    return { cliente: sync.api(), chave: config.crypto.key };
  };

  /** Sobe um ficheiro que existe neste dispositivo. */
  async function enviar(id) {
    const { cliente, chave } = api();
    const blob = await repo.blob(id);
    if (!blob) return false;
    const cifrado = await cifrarFicheiro(normalizar(await blob.arrayBuffer()), chave, id);
    await cliente.putBlob(id, cifrado);
    estado = { ...estado, enviados: estado.enviados + 1 };
    return true;
  }

  /** Traz um ficheiro do servidor para este dispositivo (e devolve-o). */
  async function puxar(id) {
    const { cliente, chave } = api();
    const cifrado = normalizar(await (await cliente.getBlob(id)).arrayBuffer());
    const claro = await decifrarFicheiro(cifrado, chave, id);
    const blob = new Blob([claro]);
    await repo.commit({ putBlobs: [{ id, blob }] });
    estado = { ...estado, descidos: estado.descidos + 1 };
    return blob;
  }

  /** O que está aqui e no servidor, para o ecrã de Os meus dados. */
  async function resumo() {
    const local = (await repo.blobRecords()).map((b) => b.id);
    if (!pronto()) {
      return {
        pronto: false,
        local: local.length,
        remoto: 0,
        bytes: 0,
        limite: null,
        faltamEnviar: 0,
        faltamTrazer: 0,
      };
    }
    const { cliente } = api();
    const lista = await cliente.listBlobs();
    const remotas = new Set((lista.blobs || []).map((b) => b.id));
    const locais = new Set(local);
    return {
      pronto: true,
      local: local.length,
      remoto: remotas.size,
      bytes: lista.total || 0,
      limite: lista.limite ?? null,
      faltamEnviar: local.filter((id) => !remotas.has(id)).length,
      faltamTrazer: [...remotas].filter((id) => !locais.has(id)).length,
    };
  }

  /** Sobe tudo o que falta. Devolve quantos subiram. */
  async function enviarFaltam() {
    if (!pronto()) throw new Error('Liga a conta e a sincronização para guardares os ficheiros.');
    if (aCorrer) throw new Error('Já está a decorrer.');
    aCorrer = true;
    mudar('a-enviar', 'A enviar os ficheiros…');
    try {
      const { cliente } = api();
      const lista = await cliente.listBlobs();
      const remotas = new Set((lista.blobs || []).map((b) => b.id));
      const local = (await repo.blobRecords()).map((b) => b.id);
      const faltam = local.filter((id) => !remotas.has(id));
      let feitos = 0;
      for (const id of faltam) {
        mudar('a-enviar', `A enviar ${feitos + 1} de ${faltam.length}…`);
        try {
          if (await enviar(id)) feitos += 1;
        } catch (error) {
          // Um ficheiro que falha (grande, sem rede) não impede os outros.
          mudar('a-enviar', `Falhou um ficheiro: ${error.message}`);
        }
      }
      mudar('inativo', feitos ? `${feitos} ficheiro(s) guardados no servidor.` : '');
      return feitos;
    } finally {
      aCorrer = false;
      avisar();
    }
  }

  /** Traz do servidor tudo o que falta aqui. Devolve quantos desceram. */
  async function trazerFaltam() {
    if (!pronto()) throw new Error('Liga a conta e a sincronização para trazeres os ficheiros.');
    if (aCorrer) throw new Error('Já está a decorrer.');
    aCorrer = true;
    mudar('a-trazer', 'A trazer os ficheiros…');
    try {
      const { cliente } = api();
      const lista = await cliente.listBlobs();
      const locais = new Set((await repo.blobRecords()).map((b) => b.id));
      const faltam = (lista.blobs || []).filter((b) => !locais.has(b.id)).map((b) => b.id);
      let feitos = 0;
      for (const id of faltam) {
        mudar('a-trazer', `A trazer ${feitos + 1} de ${faltam.length}…`);
        try {
          await repo.silenciarBlobs(async () => puxar(id));
          feitos += 1;
        } catch (error) {
          mudar('a-trazer', `Falhou um ficheiro: ${error.message}`);
        }
      }
      mudar('inativo', feitos ? `${feitos} ficheiro(s) trazidos para este dispositivo.` : '');
      return feitos;
    } finally {
      aCorrer = false;
      avisar();
    }
  }

  /** Envio em segundo plano, chamado pelo repositório quando nascem ficheiros. */
  const enviarEmSegundoPlano = (ids = []) => {
    if (!pronto() || !ids.length) return;
    const correr = async () => {
      for (const id of ids) {
        try {
          await repo.silenciarBlobs(async () => enviar(id));
        } catch {
          // tentar-se-á de novo no próximo «Enviar os que faltam»
        }
      }
    };
    setTimeout(correr, 1500);
  };

  return {
    pronto,
    enviar,
    puxar,
    resumo,
    enviarFaltam,
    trazerFaltam,
    enviarEmSegundoPlano,
    estado: () => estado,
    subscribe(fn) {
      ouvintes.add(fn);
      return () => ouvintes.delete(fn);
    },
  };
}
