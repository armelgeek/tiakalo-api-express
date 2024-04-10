const request = require('supertest');
const {app}  = require('../index');

describe.each([
  ['testuser1','testuser1@gmail.com', 'testpassword1'],
  ['testuser2','testuser2@gmail.com', 'testpassword2'],
])('Test the /register endpoint with username %s and password %s', (username,email, password) => {
  it('should register a new user', async () => {
    const response = await request(app)
      .post('/register')
      .send({username,email, password });
    expect(response.statusCode).toBe(200);
    expect(response.body.user.username).toBe(username);
  });

  it('should return an error if the user already exists', async () => {
    const response = await request(app)
      .post('/register')
      .send({username,email, password });
    expect(response.statusCode).toBe(409);
    expect(response.body.error).toBe('Username already exists');
  });
});
