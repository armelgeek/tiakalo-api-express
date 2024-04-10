const request = require('supertest');
const {app}  = require('../index');

describe('POST /password/new', () => {
  it('returns an error if the code has expired', (done) => {
    request(app)
      .post('/password/new')
      .send({
        email: 'testuser2@gmail.com',
        code: 9159,
        new_password: 'password'
      })
      .expect(422)
      .expect((res) => {
        expect(res.body.message).toBe('The code has expired. A new code has been sent to your email.');
      })
      .end(done);
  });

 it('returns an error if the code is invalid', (done) => {
    request(app)
      .post('/password/new')
      .send({
        email: 'test@example.com',
        code: 8100,
        new_password: 'new_password'
      })
      .expect(404)
      .expect((res) => {
        expect(res.body.message).toBe('Invalid code.');
      })
      .end(done);
  });
  it('resets the password if the code is valid', (done) => {
    request(app)
      .post('/password/new')
      .send({
        email: 'testuser2@gmail.com',
        code: 8549,
        new_password: 'password'
      })
      .expect(200)
      .expect((res) => {
        expect(res.body.message).toBe('Your password has been reset.');
      })
      .end(done);
  });
});