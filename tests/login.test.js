const request = require('supertest');
const {app} = require('../index');

describe('Test the login endpoint', () => {
  test('It should return a JWT token when provided with correct email and password', async () => {
    const response = await request(app)
      .post('/login')
      .send({ email: 'testuser1@gmail.com', password: 'testpassword1' });
    expect(response.statusCode).toBe(200);
    expect(response.body.token).toBeDefined();
  });

  test('It should return a 401 unauthorized status code when provided with incorrect email or password', async () => {
    const response = await request(app)
      .post('/login')
      .send({ email: 'testuser2@gmail.com', password: 'wrongpassword' });

    expect(response.statusCode).toBe(401);
    expect(response.body.message).toBe('L\'email ou le mot de passe est incorrect.');
  });
});
