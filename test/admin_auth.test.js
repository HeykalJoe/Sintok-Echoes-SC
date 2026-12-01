const assert = require('node:assert/strict');
const test = require('node:test');
const { createAdminAuth } = require('../admin_auth');

function createResponse() {
  return {
    headers: {},
    statusCode: 200,
    body: null,
    setHeader(name, value) {
      this.headers[name] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    }
  };
}

test('admin endpoints fail closed when no password is configured', () => {
  const auth = createAdminAuth();
  const response = createResponse();

  auth.requireAdmin({ headers: {} }, response, () => assert.fail('must not authorize'));

  assert.equal(response.statusCode, 503);
});

test('login rejects an incorrect password', () => {
  const auth = createAdminAuth({ password: 'a-long-test-password' });
  const response = createResponse();

  auth.login({ body: { password: 'wrong-password' } }, response);

  assert.equal(response.statusCode, 401);
  assert.equal(response.headers['Set-Cookie'], undefined);
});

test('successful login issues an HttpOnly session accepted by protected routes', () => {
  const auth = createAdminAuth({ password: 'a-long-test-password', secureCookies: true });
  const loginResponse = createResponse();

  auth.login({ body: { password: 'a-long-test-password' } }, loginResponse);

  assert.equal(loginResponse.body.authenticated, true);
  assert.match(loginResponse.headers['Set-Cookie'], /HttpOnly/);
  assert.match(loginResponse.headers['Set-Cookie'], /Secure/);
  assert.match(loginResponse.headers['Set-Cookie'], /SameSite=Strict/);

  const cookie = loginResponse.headers['Set-Cookie'].split(';')[0];
  const protectedResponse = createResponse();
  let authorized = false;
  auth.requireAdmin({ headers: { cookie } }, protectedResponse, () => {
    authorized = true;
  });

  assert.equal(authorized, true);
});

test('protected routes reject a tampered session cookie', () => {
  const auth = createAdminAuth({ password: 'a-long-test-password' });
  const loginResponse = createResponse();
  auth.login({ body: { password: 'a-long-test-password' } }, loginResponse);

  const cookie = `${loginResponse.headers['Set-Cookie'].split(';')[0]}tampered`;
  const response = createResponse();
  auth.requireAdmin({ headers: { cookie } }, response, () => assert.fail('must not authorize'));

  assert.equal(response.statusCode, 401);
});
