const request = require('supertest');
const {app,connection } = require('../index');

describe('POST /songs/:songId/lyrics/corrections', () => {
  it('should return 201 and add a lyric correction', () => {
    const res = request(app)
      .post('/songs/7/lyrics/corrections')
      .send({ lyrics: 'Some corrected lyrics', user_id: 1 })
      .expect(201);

    expect(res.text).toBe('Lyrics correction added with id 1');
  });

  it('should return 404 if song does not exist', () => {
    const res = request(app)
      .post('/songs/2/lyrics/corrections')
      .send({ lyrics: 'Some corrected lyrics', user_id: 1 })
      .expect(404);

    expect(res.text).toBe('Song with id 2 not found');
  });

  it('should return 500 on error', () => {
    jest.spyOn(connection, 'query').mockImplementation(() => {
      throw new Error();
    });

    const res = request(app)
      .post('/songs/1/lyrics/corrections')
      .send({ lyrics: 'Some corrected lyrics', user_id: 1 })
      .expect(500);

    expect(res.text).toBe('Error adding lyrics correction');
  });
});
