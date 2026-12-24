/**
 * Construção de DOM. O texto entra sempre como nó de texto, nunca como HTML:
 * é isto que impede que uma memória com `<img onerror=…>` execute código.
 */
const SVG_NS = 'http://www.w3.org/2000/svg';

function append(node, children) {
  children.flat(Infinity).forEach((child) => {
    if (child === null || child === undefined || child === false) return;
    node.append(child instanceof Node ? child : String(child));
  });
  return node;
}

/**
 * Cria um elemento.
 * `on*` regista eventos; `value`, `checked`, etc. são propriedades; o resto são atributos.
 * @param {string} tag aceita classes: 'p.muted'
 */
export function h(tag, props = {}, ...children) {
  const [name, ...classes] = tag.split('.');
  const node = document.createElement(name);
  if (classes.length) node.className = classes.join(' ');
  Object.entries(props || {}).forEach(([key, value]) => {
    if (value === null || value === undefined || value === false) return;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'style')
      Object.entries(value).forEach(([k, v]) => node.style.setProperty(k, v));
    else if (['value', 'checked', 'selected', 'disabled', 'required', 'hidden'].includes(key)) {
      node[key] = value;
    } else node.setAttribute(key, value === true ? '' : value);
  });
  return append(node, children);
}

/** Cria um elemento SVG. */
export function svg(tag, attrs = {}, ...children) {
  const node = document.createElementNS(SVG_NS, tag);
  Object.entries(attrs).forEach(([k, v]) => {
    if (v !== null && v !== undefined && v !== false) node.setAttribute(k, v);
  });
  return append(node, children);
}

/** Texto com parágrafos: cada quebra de linha do autor começa um novo. */
export const paragraphs = (text) =>
  String(text || '')
    .split(/\n+/)
    .filter((t) => t.trim())
    .map((t) => h('p', {}, t));

/**
 * Zona que se volta a desenhar quando os dados mudam. Os formulários ficam fora dela,
 * para uma sincronização não apagar o que se está a escrever.
 */
export function live(ctx, draw, tag = 'div') {
  const region = h(tag, { tabindex: '-1' });
  const paint = () => {
    const active = document.activeElement;
    const hadFocus = region.contains(active) && active !== region;
    const key = hadFocus && active.getAttribute('data-key');
    region.replaceChildren(...[draw()].flat(Infinity).filter(Boolean));
    if (!hadFocus) return;
    const same =
      key && [...region.querySelectorAll('[data-key]')].find((n) => n.dataset.key === key);
    (same || region).focus();
  };
  paint();
  ctx.onLeave(ctx.repo.subscribe(paint));
  region.refresh = paint;
  return region;
}
