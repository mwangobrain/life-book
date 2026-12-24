/** Diferenças entre browser, PWA e aplicação de computador (Tauri). */

/** A correr dentro da aplicação de computador? */
export const isDesktopApp = () =>
  '__TAURI_INTERNALS__' in window || '__TAURI__' in window || location.protocol === 'tauri:';

/**
 * Regista o service worker, só no browser. `onUpdate` recebe a função que ativa a nova versão.
 */
export async function registerServiceWorker(onUpdate) {
  if (isDesktopApp() || !('serviceWorker' in navigator)) return;
  try {
    const registration = await navigator.serviceWorker.register('sw.js', {
      updateViaCache: 'none',
    });
    let accepted = false;
    const offer = (worker) => {
      if (!worker || !navigator.serviceWorker.controller) return;
      onUpdate(() => {
        accepted = true;
        worker.postMessage('activate');
      });
    };
    offer(registration.waiting);
    registration.addEventListener('updatefound', () => {
      const worker = registration.installing;
      worker.addEventListener('statechange', () => {
        if (worker.state === 'installed') offer(worker);
      });
    });
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (accepted) location.reload();
    });
  } catch {
    // Sem service worker a aplicação funciona na mesma, só não abre sem servidor.
  }
}

/** Pede ao browser que não apague os dados quando faltar espaço. */
export async function requestPersistence() {
  if (!navigator.storage || !navigator.storage.persist) return false;
  return (await navigator.storage.persisted()) || navigator.storage.persist();
}

/**
 * Guarda um ficheiro no computador.
 * Na aplicação de computador usa os plugins dialog e fs do Tauri, se estiverem ativos.
 * @returns {Promise<boolean>} false se o utilizador cancelou
 */
export async function saveFile(name, content, type = 'application/octet-stream') {
  const blob = content instanceof Blob ? content : new Blob([content], { type });
  const tauri = window.__TAURI__;
  if (tauri && tauri.dialog && tauri.fs) {
    const path = await tauri.dialog.save({ defaultPath: name });
    if (!path) return false;
    await tauri.fs.writeFile(path, new Uint8Array(await blob.arrayBuffer()));
    return true;
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return true;
}
