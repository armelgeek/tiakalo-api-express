const request = require('supertest');
const {app} = require('../index');

describe('DELETE /songs/:id', () => {
  test('should delete a song', async () => {
    const deleteRes = await request(app).delete(`/songs/25`);
    expect(deleteRes.statusCode).toEqual(200);
    expect(deleteRes.body.message).toEqual(`La chanson avec l'ID 25 a été supprimée.`);
  });

  test('should return 404 if song not found', async () => {
    const res = await request(app).delete('/songs/999');

    expect(res.statusCode).toEqual(404);
    expect(res.body.message).toEqual('Chanson non trouvée');
  });
});





