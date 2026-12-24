/** Campos de formulário com etiqueta, ajuda e erros acessíveis. */
import { h } from './dom.js';
import { toast } from './feedback.js';

let counter = 0;

/**
 * Campo com etiqueta.
 * @param {string} label
 * @param {object} props atributos do controlo; `as`: 'input' | 'textarea' | 'select'
 *   `hint`: texto de ajuda; `options`: [valor, texto][] para select
 */
export function field(label, { as = 'input', hint, options = [], value, ...props }) {
  counter += 1;
  const id = `f${counter}`;
  const control = h(
    as,
    { id, 'aria-describedby': hint ? `${id}h` : null, ...props },
    options.map(([v, text]) => h('option', { value: v }, text)),
  );
  if (value !== undefined && value !== null) control.value = value;
  return h(
    'div.field',
    {},
    h('label', { for: id }, label, props.required ? null : h('span.optional', {}, ' (opcional)')),
    control,
    hint && h('p.hint', { id: `${id}h` }, hint),
  );
}

/** Caixa de seleção com texto. */
export function checkbox(label, props = {}) {
  return h('label.check', {}, h('input', { type: 'checkbox', ...props }), h('span', {}, label));
}

/** Grupo de opções (radio ou checkbox) apresentado como etiquetas. */
export function choices(legend, { name, type = 'radio', options, selected = [], onchange }) {
  return h(
    'fieldset.choices',
    { onchange },
    h('legend', {}, legend),
    h(
      'div.chips',
      {},
      options.map(([value, text]) =>
        h(
          'label.chip',
          {},
          h('input', { type, name, value, checked: selected.includes(value) }),
          h('span', {}, text),
        ),
      ),
    ),
  );
}

/** Valores de um formulário; nomes repetidos e grupos `multi` dão listas. */
export function readForm(form, multi = []) {
  const data = new FormData(form);
  const out = {};
  new Set(data.keys()).forEach((k) => {
    out[k] = multi.includes(k) ? data.getAll(k) : data.get(k);
  });
  multi.forEach((k) => {
    out[k] = out[k] || [];
  });
  return out;
}

/**
 * Formulário com envio assíncrono: bloqueia envios repetidos e mostra o erro junto ao botão.
 * @param {(values: object, form: HTMLFormElement) => Promise<void>|void} onSubmit
 */
export function form(onSubmit, { submit, multi = [], secondary = [], ...props }, ...children) {
  const error = h('p.form-error', { role: 'alert' });
  const button = h('button.btn.primary', { type: 'submit' }, submit);
  const node = h(
    'form',
    {
      ...props,
      onsubmit: async (event) => {
        event.preventDefault();
        if (button.disabled) return;
        error.textContent = '';
        button.disabled = true;
        node.setAttribute('aria-busy', 'true');
        try {
          await onSubmit(readForm(node, multi), node);
        } catch (e) {
          error.textContent = e.message || 'Não foi possível concluir.';
        } finally {
          button.disabled = false;
          node.removeAttribute('aria-busy');
        }
      },
    },
    children,
    error,
    h('div.actions', {}, button, secondary),
  );
  return node;
}

/** Botão cuja ação pode falhar; o erro aparece num aviso. */
export function button(label, action, { kind = '', ...props } = {}) {
  const node = h(
    `button.btn${kind ? `.${kind}` : ''}`,
    {
      type: 'button',
      ...props,
      onclick: async () => {
        if (node.disabled) return;
        try {
          await action();
        } catch (e) {
          toast(e.message || 'Não foi possível concluir.', 'error');
        }
      },
    },
    label,
  );
  return node;
}
