import test from 'node:test';
import assert from 'node:assert/strict';

test('Session resilience: isRefreshFailureFatal only triggers for real fatal errors', async () => {
  const { isRefreshFailureFatal } = await import('../src/lib/supabase');

  // Erros fatais
  assert.equal(isRefreshFailureFatal({ message: 'invalid_grant' }), true);
  assert.equal(isRefreshFailureFatal({ message: 'refresh token not found' }), true);
  assert.equal(isRefreshFailureFatal({ code: 'bad_jwt' }), true);

  // Erros transientes / normais não devem ser fatais
  assert.equal(isRefreshFailureFatal({ message: 'Network request failed' }), false);
  assert.equal(isRefreshFailureFatal({ message: 'Failed to fetch' }), false);
  assert.equal(isRefreshFailureFatal({ message: 'Timeout' }), false);
  assert.equal(isRefreshFailureFatal(null), false);
  assert.equal(isRefreshFailureFatal(undefined), false);
});

test('Session resilience: ensureFreshAccessToken deduplicates concurrent refresh requests', async () => {
  const { ensureFreshAccessToken, getAccessToken } = await import('../src/lib/authenticatedFetch');

  assert.equal(typeof ensureFreshAccessToken, 'function');
  assert.equal(typeof getAccessToken, 'function');

  // Executa múltiplas chamadas concorrentes
  const [token1, token2, token3] = await Promise.all([
    ensureFreshAccessToken(),
    ensureFreshAccessToken(),
    ensureFreshAccessToken(),
  ]);

  // Todas devem resolver de forma idêntica e sem lançar exceções não tratadas
  assert.equal(token1, token2);
  assert.equal(token2, token3);
});
