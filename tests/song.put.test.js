const request = require('supertest');
const {app,connection} = require('../index');

describe('PUT /songs/:id', () => {
  it('should update a song and its lyrics', async () => {
    const updatedSong = {
      title: 'Updated Test Song',
      album: 'Updated Test Album',
      duration: 200,
      genre: 'Rock',
      release_year: 2023,
      user_id: 12,
      play_count: 5,
      status: 'Approuvé',
      lyrics: 'These are the updated lyrics',
      artist_names: ['Artist 1', 'Artist 2']
    };

    const response = await request(app)
      .put(`/songs/25`)
      .send(updatedSong)
      .set('Accept', 'application/json');

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      song: {
        id: 25,
        ...updatedSong
      },
      lyrics: updatedSong.lyrics
    });

    // Vérifier que la chanson a été mise à jour dans la base de données
    connection.query('SELECT * FROM songs WHERE id = ?', [songId], (error, results) => {
      if (error) throw error;

      expect(results[0]).toMatchObject(updatedSong);
    });

    // Vérifier que les paroles ont été mises à jour dans la base de données
    connection.query('SELECT * FROM lyrics WHERE song_id = ?', [songId], (error, results) => {
      if (error) throw error;

      expect(results[0]).toMatchObject({
        song_id: songId,
        lyrics: updatedSong.lyrics
      });
    });
  });
});
