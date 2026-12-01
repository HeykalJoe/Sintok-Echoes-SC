const assert = require('node:assert/strict');
const test = require('node:test');
const { createGmailApiSender } = require('../gmail_api_sender');

test('sends a composed message through Gmail API and reuses the access token', async () => {
  const calls = [];
  const sender = createGmailApiSender({
    clientId: 'client-id',
    clientSecret: 'client-secret',
    refreshToken: 'refresh-token',
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      if (url === 'https://oauth2.googleapis.com/token') {
        return { ok: true, json: async () => ({ access_token: 'access-token', expires_in: 3600 }) };
      }
      return { ok: true, json: async () => ({ id: 'gmail-message-id' }) };
    }
  });

  const firstResult = await sender.sendMail({
    from: 'Sintok Echoes <sender@example.com>',
    to: 'recipient@example.com',
    subject: 'Your confession copy',
    text: 'A sample message body.'
  });
  await sender.sendMail({
    from: 'Sintok Echoes <sender@example.com>',
    to: 'recipient@example.com',
    subject: 'Another copy',
    text: 'Another sample body.'
  });

  assert.equal(firstResult.messageId, 'gmail-message-id');
  assert.equal(calls.filter(call => call.url === 'https://oauth2.googleapis.com/token').length, 1);
  assert.equal(calls.filter(call => call.url === 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send').length, 2);

  const sendCall = calls.find(call => call.url === 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send');
  assert.equal(sendCall.options.headers.Authorization, 'Bearer access-token');
  const rawMessage = Buffer.from(JSON.parse(sendCall.options.body).raw, 'base64url').toString('utf8');
  assert.match(rawMessage, /To: recipient@example\.com/i);
  assert.match(rawMessage, /Subject: Your confession copy/i);
  assert.match(rawMessage, /A sample message body\./);
});

test('reports missing Gmail API OAuth configuration explicitly', async () => {
  const sender = createGmailApiSender({ fetchImpl: async () => assert.fail('must not request a token') });

  await assert.rejects(sender.sendMail({
    from: 'sender@example.com',
    to: 'recipient@example.com',
    subject: 'Test',
    text: 'Test'
  }), { code: 'GMAIL_API_NOT_CONFIGURED' });
});

test('reports an OAuth HTTP error without exposing response content', async () => {
  const sender = createGmailApiSender({
    clientId: 'client-id',
    clientSecret: 'client-secret',
    refreshToken: 'refresh-token',
    fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({ error: 'invalid_grant' }) })
  });

  await assert.rejects(sender.sendMail({
    from: 'sender@example.com',
    to: 'recipient@example.com',
    subject: 'Test',
    text: 'Test'
  }), { code: 'GOOGLE_OAUTH_401', statusCode: 401 });
});
