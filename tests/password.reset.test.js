const request = require('supertest');
const {app}  = require('../index');

describe('Test the password reset endpoint', () => {
  test('It should return a 200 status code and a success message', async () => {
    const response = await request(app)
      .post('/password/reset')
      .send({ email: 'testuser2@gmail.com' });
    expect(response.statusCode).toBe(200);
    expect(response.body.message).toBe('Un code de réinitialisation a été envoyé à votre adresse e-mail');
  });

  test('It should return a 404 status code and an error message if the user does not exist', async () => {
    const response = await request(app)
      .post('/password/reset')
      .send({ email: 'unknown@test.com' });
    expect(response.statusCode).toBe(404);
    expect(response.body.message).toBe("L'utilisateur n'existe pas");
  });
});