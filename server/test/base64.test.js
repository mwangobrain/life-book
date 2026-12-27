// A validação de base64 não pode depender de um regex: 15 MB numa expressão
// como `{8,}` rebenta a pilha e a rota responde 500 em vez de 422.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ehBase64 } from '../src/base64.js';

test('ehBase64 aceita base64 válido e recusa o resto', () => {
  assert.equal(ehBase64('QUJD'), true);
  assert.equal(ehBase64('QUJDRA=='), true);
  assert.equal(ehBase64(''), false, 'vazio não é base64 utilizável');
  assert.equal(ehBase64('QU JD'), false, 'espaços não passam');
  assert.equal(ehBase64('QUJ-'), false);
  assert.equal(ehBase64('ção'), false);
  assert.equal(ehBase64(null), false);
  assert.equal(ehBase64('QUJD', { min: 10 }), false);
  assert.equal(ehBase64('QUJD', { max: 2 }), false);
});

test('ehBase64 aguenta um ficheiro grande sem rebentar', () => {
  const grande = 'A'.repeat(15 * 1000 * 1000);
  assert.equal(ehBase64(grande, { max: 16 * 1000 * 1000 }), true);
  assert.equal(ehBase64(`${grande}-`, { max: 16 * 1000 * 1000 }), false);
});
