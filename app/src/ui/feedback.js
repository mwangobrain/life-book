/** Avisos breves e diálogos. */
import { h } from './dom.js';

/** Aviso no fundo do ecrã, anunciado por leitores de ecrã. */
export function toast(message, kind = 'info') {
  const area = document.getElementById('toasts');
  const node = h(`p.toast.${kind}`, {}, message);
  area.append(node);
  setTimeout(() => node.remove(), kind === 'error' ? 9000 : 5000);
}

/** Aviso com ação, que fica até ser usado ou dispensado. */
export function notice(message, label, action) {
  const node = h(
    'div.toast.info',
    {},
    h('span', {}, message),
    h('button.btn.small', { type: 'button', onclick: action }, label),
    h('button.btn.small', { type: 'button', onclick: () => node.remove() }, 'Mais tarde'),
  );
  document.getElementById('toasts').append(node);
}

/**
 * Abre um diálogo modal. Escape e "Cancelar" devolvem null.
 * @param {(close: (value: any) => void) => Node[]} build
 */
export function dialog(title, build) {
  return new Promise((resolve) => {
    let result = null;
    const node = h('dialog', { 'aria-labelledby': 'dialog-title' });
    const close = (value) => {
      result = value;
      node.close();
    };
    node.append(h('h2', { id: 'dialog-title' }, title), ...build(close));
    node.addEventListener('close', () => {
      node.remove();
      resolve(result);
    });
    document.body.append(node);
    node.showModal();
  });
}

/** Pede confirmação antes de uma ação que não se desfaz. @returns {Promise<boolean>} */
export async function confirmAction(title, text, label) {
  const answer = await dialog(title, (close) => [
    h('p', {}, text),
    h(
      'div.actions',
      {},
      h('button.btn.danger', { type: 'button', onclick: () => close(true) }, label),
      h('button.btn', { type: 'button', autofocus: true, onclick: () => close(false) }, 'Cancelar'),
    ),
  ]);
  return answer === true;
}
