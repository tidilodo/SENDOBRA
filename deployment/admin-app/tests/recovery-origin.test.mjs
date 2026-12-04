import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveRecoveryOrigin} from '../lib/recovery-origin.mjs';

test('recovery origin accepts official custom domain and transition Vercel domain', () => {
  const customReq = new Request('https://app.zapiobra.com.br/api/auth/recovery', {
    method: 'POST',
    headers: {origin: 'https://app.zapiobra.com.br'},
  });
  assert.equal(resolveRecoveryOrigin(customReq), 'https://app.zapiobra.com.br');

  const transitionReq = new Request('https://zapiobra-admin.vercel.app/api/auth/recovery', {
    method: 'POST',
    headers: {origin: 'https://zapiobra-admin.vercel.app'},
  });
  assert.equal(resolveRecoveryOrigin(transitionReq), 'https://zapiobra-admin.vercel.app');
});

test('recovery origin rejects untrusted hosts, HTTP, missing or mismatched Origin header', () => {
  const cases = [
    new Request('https://app.zapiobra.com.br/api/auth/recovery', {
      method: 'POST',
      headers: {origin: 'https://zapiobra-admin.vercel.app'},
    }),
    new Request('https://app.zapiobra.com.br/api/auth/recovery', {method: 'POST'}),
    new Request('http://app.zapiobra.com.br/api/auth/recovery', {
      method: 'POST',
      headers: {origin: 'http://app.zapiobra.com.br'},
    }),
    new Request('https://evil.example/api/auth/recovery', {
      method: 'POST',
      headers: {origin: 'https://evil.example'},
    }),
  ];
  for (const req of cases) {
    assert.equal(resolveRecoveryOrigin(req), null);
  }
});
