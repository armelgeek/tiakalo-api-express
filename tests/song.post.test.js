const request = require('supertest');
const {app} = require('../index');

describe('POST /songs', () => {
  it('should create a new song', async () => {
    const song = {
      title: 'Song Title',
      album: 'Album Title',
      duration: 300,
      genre: 'Pop',
      release_year: 2022,
      user_id: 12,
      play_count: 0,
      status: 'Vérifier',
      lyrics: 'These are the lyrics',
      artist_names: ['Artist 1', 'Artist 2']
    };

    const res = await request(app)
      .post('/songs')
      .send(song);

    expect(res.statusCode).toEqual(200);
    expect(res.body).toHaveProperty('song');
    expect(res.body.song.title).toEqual(song.title);
    expect(res.body.song.album).toEqual(song.album);
    expect(res.body.song.duration).toEqual(song.duration);
    expect(res.body.song.genre).toEqual(song.genre);
    expect(res.body.song.release_year).toEqual(song.release_year);
    expect(res.body.song.user_id).toEqual(song.user_id);
    expect(res.body.song.play_count).toEqual(song.play_count);
  //  expect(res.body.song.status).toEqual(song.status);
    expect(res.body).toHaveProperty('lyrics');
    expect(res.body.lyrics).toEqual(song.lyrics);
  });
});
