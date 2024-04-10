const request = require('supertest');
const jwt = require('jsonwebtoken');
const {app}  = require('../index');

describe('PUT /users/profilePicture', () => {
  /**it('returns a 401 status code if user is not authenticated', async () => {
    const response = await request(app).put('/users/profilePicture');
    expect(response.statusCode).toBe(401);
  });**/

    it('returns a 400 status code if no photo is uploaded', async () => {
      const user = { id: 10, email: 'testuser1@gmail.com' };
      const token = jwt.sign({ user_id: user.id, email: user.email }, process.env.JWT_SECRET, { expiresIn: '1h' });
      const response = await request(app)
        .put('/users/profilePicture')
        .set('Authorization', `Bearer ${token}`)
        .attach('photo', '');
      expect(response.statusCode).toBe(400);
    });
/**
  it('returns a 200 status code if profile picture is successfully updated', async () => {
    const response = await request(app)
      .put('/users/profilePicture')
      .set('Authorization', `Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpZCI6MTAsImVtYWlsIjoidGVzdHVzZXIxQGdtYWlsLmNvbSIsImlhdCI6MTY3ODIwNjczOCwiZXhwIjoxNjc4MjEwMzM4fQ.hCSy0Sn6rYmnHOOwE38QELbZ6daP5-LBPXjKKGDD-9k`)
      .attach('photo', 'tests/fixtures/img.jpg');
    expect(response.statusCode).toBe(200);
    expect(response.body.message).toBe('La photo de profil a été mise à jour avec succès.');
  });

  it('returns a 500 status code if an error occurs while updating the profile picture', async () => {
    const response = await request(app)
      .put('/users/profilePicture')
      .set('Authorization', `Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpZCI6MTAsImVtYWlsIjoidGVzdHVzZXIxQGdtYWlsLmNvbSIsImlhdCI6MTY3ODIwNjczOCwiZXhwIjoxNjc4MjEwMzM4fQ.hCSy0Sn6rYmnHOOwE38QELbZ6daP5-LBPXjKKGDD-9k`)
      .attach('photo', 'tests/fixtures/img.jpg');
    expect(response.statusCode).toBe(500);
    expect(response.body.message).toBe('Une erreur est survenue lors de la mise à jour de la photo de profil.');
  });**/
});