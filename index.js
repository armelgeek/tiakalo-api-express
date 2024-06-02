const express = require("express");
const bodyParser = require("body-parser");
const mysql = require("mysql2");
const bcrypt = require("bcrypt");
const ytdl = require("ytdl-core");
const ytsr = require("@distube/ytsr");
const jwt = require("jsonwebtoken");
const fs = require('fs');
const path = require('path');
const request = require('request');
const app = express();
const http = require("http");
var load = require('audio-loader')
const Ymp3 = require('./libs/streams/index');
const server = http.createServer(app);
const io = require("socket.io")(server, {
  cors: {
    origin: "*",
  },
});
const util = require('util');
const nodemailer = require("nodemailer");
const cors = require("cors");
const multer = require("multer");
require("dotenv").config();
const crypto = require("crypto");
const puppeteer = require("puppeteer");
const { randomUUID } = require("crypto");
const exec = util.promisify(require('child_process').exec);
const dest = path.join(__dirname, 'audios/chunks');
const MAX_FAILED_LOGIN_ATTEMPTS = 5;
const BLOCKED_DURATION_SECONDS = 30;

const notificationTypes = {
  COMMENT_MY_POST: 1,
  REPLY_MY_COMMENT: 2
};
const seenTypes = {
  NOTSEEN: 0,
  SEEN: 1,
};

io.on("connection", (socket) => {
  const userId = parseInt(socket.handshake.query.userId);
  // console.log('userId', userId);
  socket.join(userId); // rejoindre la salle correspondant à l'ID utilisateur
  socket.on("disconnect", () => {
    socket.leave(userId); // quitter la salle correspondant à l'ID utilisateur
  });
});
app.use(
  cors({
    origin: "*",
  })
);
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));
// Configuration de l'upload de fichier avec Multer
app.use("/uploads", express.static("uploads"));
app.use("/audios", express.static("audios"));
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, "./uploads/");
  },
  filename: function (req, file, cb) {
    crypto.randomBytes(16, (err, hash) => {
      if (err) return cb(err);
      const fileName = `${hash.toString("hex")}-${file.originalname}`;
      cb(null, fileName);
    });
  },
});
const upload = multer({ storage: storage });
const connection = mysql.createPool({
  connectionLimit: 10,
  user: process.env.USER_NAME,
  password: process.env.USER_PASSWORD,
  database: process.env.DATABASE,
  port: 3306
});

const transporter = nodemailer.createTransport({
  service: process.env.SMTP_SERVICE,
  host: process.env.SMTP_HOST,
  port: process.env.SMTP_PORT,
  secure: false,
  auth: {
    user: process.env.SMTP_AUTH_USER,
    pass: process.env.SMTP_AUTH_PASSWORD,
  }
});
function string_to_slug(str) {
  str = str.replace(/^\s+|\s+$/g, ""); // trim
  str = str.toLowerCase();

  // remove accents, swap ñ for n, etc
  var from = "àáäâèéëêìíïîòóöôùúüûñç·/_,:;";
  var to = "aaaaeeeeiiiioooouuuunc------";
  for (var i = 0, l = from.length; i < l; i++) {
    str = str.replace(new RegExp(from.charAt(i), "g"), to.charAt(i));
  }

  str = str
    .replace(/[^a-z0-9 -]/g, "") // remove invalid chars
    .replace(/\s+/g, "-") // collapse whitespace and replace by -
    .replace(/-+/g, "-"); // collapse dashes

  return str;
}

const permit = (...permittedRoles) => {
  // return a middleware
  return (request, response, next) => {
    const { user } = request

    if (user && permittedRoles.includes(user.role)) {
      next(); // role is allowed, so continue on the next middleware
    } else {
      response.status(403).json({ message: "Accès interdit" }); // user is forbidden
    }
  }
}
// Middleware pour vérifier si l'utilisateur est suspendu
const checkIfSuspended = (req, res, next) => {
  const userId = req.user.id;

  connection.execute(
    "SELECT suspended_until FROM users WHERE id = ?",
    [userId],
    (error, results, fields) => {
      if (error) {
        console.error(error);
        res.status(500).json({ error: error.message });
      } else if (results.length === 0) {
        res.status(401).json({ error: "Aucun utilisateur trouvé" });
      } else {
        const suspendedUntil = results[0].suspended_until;
        if (suspendedUntil && new Date(suspendedUntil) > new Date()) {
          res.status(403).json({ error: "Utilisateur suspendu" });
        } else {
          next();
        }
      }
    }
  );
};

async function crawlYoutubeToMp3(videoUrl) {
  console.log("Crawl https://www.youtubetomp3.guru ....", videoUrl);
  const browser = await puppeteer.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
  });
  const page = await browser.newPage();
  //await page.setViewport({ width: 1280, height: 800 });
  await page.goto("https://www.youtubetomp3.guru/");
  await page.waitForSelector("input[name=url]");
  await page.$eval(
    "input[name=url]",
    (el, value) => {
      el.value = value;
    },
    videoUrl
  );
  const button = await page.$("#downloadBtn");
  await Promise.all([
    button.click(),
    page.waitForNavigation({ waitUntil: "domcontentloaded" }),
  ]);
  await page.waitForFunction(() => {
    const anchor = document.querySelector("#result");
    return anchor && anchor.childElementCount > 0;
  });
  const firstLink = await page.$eval(".btn-danger", (el) => el.href);
  await browser.close();
  return firstLink;
}

function generateRandomCode() {
  // Générer un nombre aléatoire entre 0 et 9999
  const code = Math.floor(Math.random() * 10000);

  // Ajouter des zéros au début du code pour avoir toujours 4 chiffres
  return code.toString().padStart(4, "0");
}


const authenticateUser = (req, res, next) => {
  const authHeader = req.headers.authorization;
  const token = authHeader && authHeader.split(" ")[1];

  if (token == null)
    return res.status(401).json({ message: "Authorization header missing" });
  // Vérifier que le token est valide

  jwt.verify(token, process.env.JWT_SECRET, (err, user) => {
    if (err) return res.status(403).json({ message: "Token invalide", token: token });
    req.user = user;
    next();
  });
};

// Définition de l'endpoint pour la requête GET/artists?q=${input}
/**app.get("/artists", (req, res) => {
  try {
    const input = req.query.q;
    const page = req.query.page ? parseInt(req.query.page) : 1;
    const limit = req.query.limit ? parseInt(req.query.limit) : 10;
    const offset = (page - 1) * limit;
    const countQuery =
      "SELECT COUNT(*) AS count FROM artists" +
      (input ? " WHERE name LIKE ?" : "");
    const dataQuery =
      "SELECT * FROM artists" +
      (input ? " WHERE name LIKE ?" : "") +
      " LIMIT ? OFFSET ?";

    connection.query(
      countQuery,
      input ? [`%${input}%`] : [],
      (error, countResult, fields) => {
        if (error) {
          console.error(error);
          res
            .status(500)
            .send("Une erreur est survenue lors de la récupération des tags.");
          return;
        }

        const total = countResult[0].count;

        connection.query(
          dataQuery,
          input ? [`%${input}%`, limit, offset] : [limit, offset],
          (error, dataResult, fields) => {
            if (error) {
              console.error(error);
              res
                .status(500)
                .send(
                  "Une erreur est survenue lors de la récupération des tags."
                );
              return;
            }

            const dt = dataResult.map((row) => ({
              id: row.id,
              name: row.name,
            }));

            res.json({
              page: page,
              limit: limit,
              total: total,
              data: dt,
            });
          }
        );
      }
    );
  } catch (error) {
    console.error(error);
    res
      .status(500)
      .send("Une erreur est survenue lors de la récupération des tags.");
  }
});**/
app.get("/artists", (req, res) => {
  try {
    const input = req.query.q;
    const tags = req.query.tags;
    const page = req.query.page ? parseInt(req.query.page) : 1;
    const pageSize = req.query.pageSize ? parseInt(req.query.pageSize) : 10;
    const direction = req.query.direction || "desc";
    const sortType = req.query.sortType ? parseInt(req.query.sortType) : 1;
    const showAll = req.query.showAll === "false" ? false : true;
    const offset = (page - 1) * pageSize;
    const dateFilter = req.query.dateFilter
      ? parseInt(req.query.dateFilter)
      : 4;

    let data = [];
    let total = 0;
    let totalPages = 0;
    let query = `
    SELECT artists.*, 
    IFNULL(total_play_count, 0) AS total_play_count, 
    COUNT(DISTINCT songs.id) AS song_count, 
    GROUP_CONCAT(DISTINCT CONCAT(tags.id, ':', tags.name)) AS tags
    FROM artists 
    LEFT JOIN artist_tag ON artists.id = artist_tag.artist_id
    LEFT JOIN tags ON artist_tag.tag_id = tags.id 
    LEFT JOIN (
      SELECT artist_id, SUM(songs.popularite) AS total_play_count
      FROM song_artist
      LEFT JOIN songs ON song_artist.song_id = songs.id
      GROUP BY artist_id
    ) play_counts ON artists.id = play_counts.artist_id
    LEFT JOIN song_artist ON artists.id = song_artist.artist_id
    LEFT JOIN songs ON song_artist.song_id = songs.id`;
    const whereClauses = [];
    let params = [];

    /**if (dateFilter) {
      if (dateFilter == 1) {
        whereClauses.push(
          `artists.created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)`
        );
      } else if (dateFilter == 2) {
        whereClauses.push(`WEEK(artists.created_at) = WEEK(CURDATE())`);
      } else if (dateFilter == 3) {
        whereClauses.push(`MONTH(artists.created_at) = MONTH(CURDATE())`);
      } else if (dateFilter == 5) {
        whereClauses.push(
          `DATE(artists.created_at) = DATE(DATE_SUB(NOW(), INTERVAL 1 DAY))`
        );
      } else {
        whereClauses.push(`YEAR(artists.created_at) = YEAR(CURDATE())`);
      }
    }**/
    if (input) {
      whereClauses.push(`(artists.name LIKE ? )`);
      params.push(`%${input}%`);
    }
    if (!showAll) {
      whereClauses.push(`songs.id IS NOT NULL`);
    }

    if (tags) {
      // console.log("tags", tags);
      let tagList = tags.split(",");
      //console.log("tagsList", tagList);
      if (tagList.includes("Tous") || tagList.includes("tous")) {
        tagList = ["tout"];
      }
      const tagPlaceholders = tagList.map(() => "?").join(", ");
      whereClauses.push(`tags.name IN (${tagPlaceholders})`);
      params.push(...tagList);
    }
    if (whereClauses.length > 0) {
      query += ` WHERE ${whereClauses.join(" AND ")}`;
    }

    query += ` GROUP BY artists.id`;
    if (direction && sortType) {
      //console.log("dir", sortType);
      if (sortType == 1) {
        query += ` ORDER BY  artists.created_at ${direction}`;
      } else if (sortType == 2) {
        query += ` ORDER BY  artists.name ${direction}`;
      } else if (sortType == 3) {
        query += ` ORDER BY  total_play_count ${direction}`;
      } else {
        query += ` ORDER BY  artists.created_at desc`;
      }
    }

    connection.query(
      `SELECT COUNT(*) as total FROM (${query}) as q`,
      params,
      function (err, rows) {
        if (err) {
          console.log(err);
          res.status(500).send(err.message);
        } else {
          total = rows[0].total;
          totalPages = Math.ceil(total / pageSize);
          query += ` LIMIT ? OFFSET ?`;
          params.push(parseInt(pageSize), parseInt(offset));

          connection.query(query, params, function (err, result) {
            if (err) {
              // console.log("eror", err);
              res.status(500).send(err.message);
            } else {
              res.status(200).json({
                data: result,
                totalPages,
                total,
                page,
                limit: pageSize,
              });
            }
          });
        }
      }
    );
  } catch (error) {
    console.error(error);
    res
      .status(500)
      .send(error.message);
  }
});
app.post("/songs", authenticateUser, async (req, res) => {
  const userId = req.user.id;
  const connect = await connection.getConnection();
  const song = {
    title: req.body.title,
    img: req.body.img,
    songmid: req.body.songmid,
    youtube: req.body.youtube,
    duration: req.body.duration,
    styles: req.body.styles,
    background: req.body.background,
    bgtype: req.body.bgtype,
    user_id: userId,
    particule: req.body.particule,
    status: req.body.status,
  };
  console.log('song selected', song);
  const lyrics = req.body.lyrics;
  const remaining = req.body.remaining;
  const artistNames = req.body.artist_names;
  const tagNames = req.body.tag_names;
  let artistIds = [];
  connect.beginTransaction((err) => {
    if (err) throw err;

    connect.query(
      "INSERT INTO songs SET ?",
      song,
      (error, results, fields) => {
        if (error) {
          return connect.rollback(() => {
            throw error;
          });
        }

        const songId = results.insertId;
        const songLyric = {
          song_id: songId,
          lyrics: lyrics,
          remaining: remaining,
        };

        connect.query(
          "INSERT INTO lyrics SET ?",
          songLyric,
          (error, results, fields) => {
            if (error) {
              return connect.rollback(() => {
                throw error;
              });
            }

            const lyricId = results.insertId;

            // Boucle pour insérer chaque artiste collaborateur dans la table song_artist
            for (let i = 0; i < artistNames.length; i++) {
              const artistName = artistNames[i];

              connect.query(
                "SELECT * FROM artists WHERE name = ?",
                [artistName],
                (error, results, fields) => {
                  if (error) {
                    return connect.rollback(() => {
                      throw error;
                    });
                  }

                  if (results.length === 0) {
                    // si l'artiste n'existe pas, l'ajouter à la base de données
                    const artist = {
                      name: artistName,
                    };

                    connect.query(
                      "INSERT INTO artists SET ?",
                      artist,
                      (error, results, fields) => {
                        if (error) {
                          return connect.rollback(() => {
                            throw error;
                          });
                        }
                        const artistId = results.insertId;
                        artistIds.push(artistId);
                        const songArtist = {
                          song_id: songId,
                          artist_id: artistId,
                        };
                        connect.query(
                          "INSERT INTO song_artist SET ?",
                          songArtist,
                          (error, results, fields) => {
                            if (error) {
                              return connect.rollback(() => {
                                throw error;
                              });
                            }
                          }
                        );

                        connect.query(
                          "SELECT id FROM tags WHERE name = ?",
                          ["tout"],
                          (error, results, fields) => {
                            if (error) {
                              return connect.rollback(() => {
                                throw error;
                              });
                            }

                            const toutTagId = results[0].id;
                            connect.query(
                              "SELECT * FROM artist_tag WHERE artist_id = ? AND tag_id = ?",
                              [artistId, toutTagId],
                              (error, results, fields) => {
                                if (error) {
                                  return connect.rollback(() => {
                                    throw error;
                                  });
                                }
                                if (results.length === 0) {
                                  connect.query(
                                    "INSERT INTO artist_tag SET ?",
                                    {
                                      artist_id: artistId,
                                      tag_id: toutTagId,
                                    },
                                    (error, results, fields) => {
                                      if (error) {
                                        return connect.rollback(() => {
                                          throw error;
                                        });
                                      }
                                      /**console.log(
                                         'Link between artist and "tout" tag created successfully'
                                       );
                                        */
                                    }
                                  );
                                }
                              }
                            );
                          }
                        );
                      }
                    );
                  } else {
                    const artistId = results[0].id;
                    artistIds.push(artistId);
                    const songArtist = {
                      song_id: songId,
                      artist_id: artistId,
                    };

                    connect.query(
                      "INSERT INTO song_artist SET ?",
                      songArtist,
                      (error, results, fields) => {
                        if (error) {
                          return connect.rollback(() => {
                            throw error;
                          });
                        }
                      }
                    );

                    // tags

                    connect.query(
                      "SELECT id FROM tags WHERE name = ?",
                      ["tout"],
                      (error, results, fields) => {
                        if (error) {
                          return connect.rollback(() => {
                            throw error;
                          });
                        }

                        const toutTagId = results[0].id;

                        connect.query(
                          "SELECT * FROM artist_tag WHERE artist_id = ? AND tag_id = ?",
                          [artistId, toutTagId],
                          (error, results, fields) => {
                            if (error) {
                              return connect.rollback(() => {
                                throw error;
                              });
                            }
                            if (results.length === 0) {
                              connect.query(
                                "INSERT INTO artist_tag SET ?",
                                {
                                  artist_id: artistId,
                                  tag_id: toutTagId,
                                },
                                (error, results, fields) => {
                                  if (error) {
                                    return connect.rollback(() => {
                                      throw error;
                                    });
                                  }
                                  /**console.log(
                                    'Link between artist and "tout" tag created successfully'
                                  );
                                  **/
                                }
                              );
                            }
                          }
                        );
                      }
                    );
                  }
                }
              );
            }
            /**connect.query(
              "SELECT * FROM tags WHERE name = ?",
              ["tout"],
              (error, results, fields) => {
                if (error) {
                  return connect.rollback(() => {
                    throw error;
                  });
                }

                if (results.length === 0) {
                  // si le tag n'existe pas, l'ajouter à la base de données
                  const tag = {
                    name: "tout",
                  };
                  connect.query(
                    "INSERT INTO tags SET ?",
                    tag,
                    (error, results, fields) => {
                      if (error) {
                        return connect.rollback(() => {
                          throw error;
                        });
                      }
                      console.log('Tag "tout" created successfully');
                    }
                  );
                }
              }
            );**/
            connect.query(
              "SELECT id FROM tags WHERE name = ?",
              ["tout"],
              (error, results, fields) => {
                if (error) {
                  return connect.rollback(() => {
                    throw error;
                  });
                }

                const toutTagId = results[0].id;

                const songTag = {
                  song_id: songId,
                  tag_id: toutTagId,
                };

                connect.query(
                  "INSERT INTO song_tag SET ?",
                  songTag,
                  (error, results, fields) => {
                    if (error) {
                      return connect.rollback(() => {
                        throw error;
                      });
                    }
                    /**console.log(
                      'Link between song and "tout" tag created successfully'
                    );**/
                  }
                );
              }
            );

            // Boucle pour insérer chaque tag dans la table song_tag
            for (let i = 0; i < tagNames.length; i++) {
              const tagName = tagNames[i];

              connect.query(
                "SELECT * FROM tags WHERE name = ?",
                [tagName],
                (error, results, fields) => {
                  if (error) {
                    return connect.rollback(() => {
                      throw error;
                    });
                  }

                  if (results.length === 0) {
                    // si le tag n'existe pas, l'ajouter à la base de données
                    const tag = {
                      name: tagName,
                    };
                    connect.query(
                      "INSERT INTO tags SET ?",
                      tag,
                      (error, results, fields) => {
                        if (error) {
                          return connect.rollback(() => {
                            throw error;
                          });
                        }

                        const tagId = results.insertId; // récupérer l'ID du tag inséré

                        const songTag = {
                          song_id: songId,
                          tag_id: tagId,
                        };

                        connect.query(
                          "INSERT INTO song_tag SET ?",
                          songTag,
                          (error, results, fields) => {
                            if (error) {
                              return connect.rollback(() => {
                                throw error;
                              });
                            }
                          }
                        );
                        for (let a = 0; a < artistIds.length; a++) {
                          connect.query(
                            "SELECT * FROM artist_tag WHERE artist_id = ? AND tag_id = ?",
                            [artistIds[a], tagId],
                            (error, results, fields) => {
                              if (error) {
                                return connect.rollback(() => {
                                  throw error;
                                });
                              }
                              if (results.length === 0) {
                                connect.query(
                                  "INSERT INTO artist_tag SET ?",
                                  {
                                    artist_id: artistIds[a],
                                    tag_id: tagId,
                                  },
                                  (error, results, fields) => {
                                    if (error) {
                                      return connect.rollback(() => {
                                        throw error;
                                      });
                                    }
                                  }
                                );
                              }
                            }
                          );
                        }
                      }
                    );
                  } else {
                    // si le tag existe, ajouter le lien avec le morceau
                    const tagId = results[0].id;

                    const songTag = {
                      song_id: songId,
                      tag_id: tagId,
                    };

                    connect.query(
                      "INSERT INTO song_tag SET ?",
                      songTag,
                      (error, results, fields) => {
                        if (error) {
                          return connect.rollback(() => {
                            throw error;
                          });
                        }
                      }
                    );
                    for (let a = 0; a < artistIds.length; a++) {
                      connect.query(
                        "SELECT * FROM artist_tag WHERE artist_id = ? AND tag_id = ?",
                        [artistIds[a], tagId],
                        (error, results, fields) => {
                          if (error) {
                            return connect.rollback(() => {
                              throw error;
                            });
                          }
                          if (results.length === 0) {
                            connect.query(
                              "INSERT INTO artist_tag SET ?",
                              {
                                artist_id: artistIds[a],
                                tag_id: tagId,
                              },
                              (error, results, fields) => {
                                if (error) {
                                  return connect.rollback(() => {
                                    throw error;
                                  });
                                }
                              }
                            );
                          }
                        }
                      );
                    }
                  }
                }
              );
            }

            connect.commit((err) => {
              if (err) {
                return connect.rollback(() => {
                  throw err;
                });
              }

              //console.log("Song created successfully");
              res.status(201).json({
                message: "Chanson créée avec succès",
              });
            });
          }
        );
      }
    );
  });
});

app.put("/songs/:id", authenticateUser, (req, res, next) => {
  const songId = req.params.id;
  const userId = req.user.id;
  const song = {
    title: req.body.title,
    img: req.body.img,
    songmid: req.body.songmid,
    youtube: req.body.youtube,
    duration: req.body.duration,
    styles: req.body.styles,
    background: req.body.background,
    bgtype: req.body.bgtype,
    user_id: userId,
    particule: req.body.particule,
    status: req.body.status,
  };
  console.log('song selected', song);
  const lyrics = req.body.lyrics;
  const remaining = req.body.remaining;
  const artistNames = req.body.artist_names;
  const tagNames = req.body.tag_names;
  let artistIds = [];
  connection.beginTransaction((err) => {
    if (err) return next(err);

    connection.query(
      "UPDATE songs SET ? WHERE id = ?",
      [song, songId],
      (error, results, fields) => {
        if (error) return connection.rollback(() => next(error));

        connection.query(
          "UPDATE lyrics SET ? WHERE song_id = ?",
          [{ lyrics, remaining }, songId],
          (error, results, fields) => {
            if (error) return connection.rollback(() => next(error));

            connection.query(
              "DELETE FROM song_artist WHERE song_id = ?",
              songId,
              (error, results, fields) => {
                if (error) return connection.rollback(() => next(error));

                // Boucle pour insérer chaque artiste collaborateur dans la table song_artist
                const insertArtistPromises = artistNames.map((artistName) => {
                  return new Promise((resolve, reject) => {
                    connection.query(
                      "SELECT id FROM artists WHERE name = ?",
                      artistName,
                      (error, results, fields) => {
                        if (error) {
                          reject(error);
                        } else {
                          let artistId;
                          if (results.length === 0) {
                            // L'artiste n'existe pas dans la table, donc l'insérer
                            connection.query(
                              "INSERT INTO artists SET ?",
                              { name: artistName },
                              (error, results, fields) => {
                                if (error) {
                                  reject(error);
                                } else {
                                  artistId = results.insertId;
                                  resolve();
                                }
                              }
                            );
                          } else {
                            // L'artiste existe déjà dans la table
                            artistId = results[0].id;
                            resolve();
                          }

                          // Si l'artiste a été inséré ou existe déjà, l'ajouter à la table song_artist
                          if (artistId !== undefined) {
                            connection.query(
                              "INSERT INTO song_artist SET ?",
                              { song_id: songId, artist_id: artistId },
                              (error, results, fields) => {
                                if (error) {
                                  reject(error);
                                } else {
                                  resolve();
                                }
                              }
                            );
                          }
                          artistIds.push(artistId);
                        }
                      }
                    );
                  });
                });

                Promise.all(insertArtistPromises)
                  .then(() => {
                    connection.query(
                      "SELECT id FROM tags WHERE name = ?",
                      "tout",
                      (error, results, fields) => {
                        if (error) {
                          return connection.rollback(() => next(error));
                        }

                        let toutTagId;
                        if (results.length === 0) {
                          connection.query(
                            "INSERT INTO tags SET ?",
                            { name: "tout" },
                            (error, results, fields) => {
                              if (error) {
                                return connection.rollback(() => next(error));
                              }
                              toutTagId = results.insertId;

                              // Insérer le tag "tout" dans la table song_tag pour cette musique
                              connection.query(
                                "INSERT INTO song_tag SET ?",
                                { song_id: songId, tag_id: toutTagId },
                                (error, results, fields) => {
                                  if (error) {
                                    return connection.rollback(() =>
                                      next(error)
                                    );
                                  }
                                }
                              );
                              for (let a = 0; a < artistIds.length; a++) {
                                connection.query(
                                  "SELECT * FROM artist_tag WHERE artist_id = ? AND tag_id = ?",
                                  [artistIds[a], toutTagId],
                                  (error, results, fields) => {
                                    if (error) {
                                      return connection.rollback(() =>
                                        next(error)
                                      );
                                    }
                                    if (results.length === 0) {
                                      connection.query(
                                        "INSERT INTO artist_tag SET ?",
                                        {
                                          artist_id: artistIds[a],
                                          tag_id: toutTagId,
                                        },
                                        (error, results, fields) => {
                                          if (error) {
                                            return connection.rollback(() =>
                                              next(error)
                                            );
                                          }
                                        }
                                      );
                                    }
                                  }
                                );
                              }
                            }
                          );
                        } else {
                          toutTagId = results[0]["id"];
                          return new Promise((resolve, reject) => {
                            // Vérifier si le tag "tout" existe dans les tabs
                            connection.query(
                              "SELECT * FROM song_tag WHERE song_id = ? AND tag_id = ?",
                              [songId, toutTagId],
                              (error, results, fields) => {
                                if (error) {
                                  return connection.rollback(() =>
                                    reject(error)
                                  );
                                } else {
                                  resolve();
                                }

                                if (results.length === 0) {
                                  // Insérer le tag "tout" dans la table song_tag pour cette musique
                                  connection.query(
                                    "INSERT INTO song_tag SET ?",
                                    { song_id: songId, tag_id: toutTagId },
                                    (error, results, fields) => {
                                      if (error) {
                                        return connection.rollback(() =>
                                          reject(error)
                                        );
                                      } else {
                                        resolve();
                                      }
                                    }
                                  );
                                }
                              }
                            );
                            console.log("no name", artistIds);
                            for (let a = 0; a < artistIds.length; a++) {
                              connection.query(
                                "SELECT * FROM artist_tag WHERE artist_id = ? AND tag_id = ?",
                                [artistIds[a], toutTagId],
                                (error, results, fields) => {
                                  if (error) {
                                    return connection.rollback(() =>
                                      reject(error)
                                    );
                                  } else {
                                    resolve();
                                  }
                                  if (results.length === 0) {
                                    connection.query(
                                      "INSERT INTO artist_tag SET ?",
                                      {
                                        artist_id: artistIds[a],
                                        tag_id: toutTagId,
                                      },
                                      (error, results, fields) => {
                                        if (error) {
                                          return connection.rollback(() =>
                                            reject(error)
                                          );
                                        } else {
                                          resolve();
                                        }
                                      }
                                    );
                                  }
                                }
                              );
                            }
                          });
                        }
                      }
                    );

                    // Boucle pour insérer chaque tag dans la table song_tag
                    const insertTagPromises = tagNames.map((tagName) => {
                      return new Promise((resolve, reject) => {
                        connection.query(
                          "INSERT INTO tags SET ? ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)",
                          { name: tagName },
                          (error, results, fields) => {
                            if (error) {
                              reject(error);
                            } else {
                              const tagId =
                                results.insertId || results.updateId;
                              connection.query(
                                "INSERT IGNORE INTO song_tag SET ?",
                                { song_id: songId, tag_id: tagId },
                                (error, results, fields) => {
                                  if (error) {
                                    reject(error);
                                  } else {
                                    resolve();
                                  }
                                }
                              );
                              for (let a = 0; a < artistIds.length; a++) {
                                connection.query(
                                  "SELECT * FROM artist_tag WHERE artist_id = ? AND tag_id = ?",
                                  [artistIds[a], tagId],
                                  (error, results, fields) => {
                                    if (error) {
                                      return connection.rollback(() =>
                                        reject(error)
                                      );
                                    } else {
                                      resolve();
                                    }
                                    if (results.length === 0) {
                                      connection.query(
                                        "INSERT INTO artist_tag SET ?",
                                        {
                                          artist_id: artistIds[a],
                                          tag_id: tagId,
                                        },
                                        (error, results, fields) => {
                                          if (error) {
                                            return connection.rollback(() =>
                                              reject(error)
                                            );
                                          } else {
                                            resolve();
                                          }
                                        }
                                      );
                                    }
                                  }
                                );
                              }
                            }
                          }
                        );
                      });
                    });

                    Promise.all(insertTagPromises)
                      .then(() => {
                        connection.commit((error) => {
                          if (error) {
                            return connection.rollback(() => next(error));
                          }
                          res.sendStatus(200);
                        });
                      })
                      .catch((error) => {
                        connection.rollback(() => next(error));
                      });
                  })
                  .catch((error) => {
                    connection.rollback(() => next(error));
                  });
              }
            );
          }
        );
      }
    );
  });
});

app.get("/songs/:id", (req, res) => {
  const songId = req.params.id;

  // Récupérer la chanson correspondant à l'ID fourni
  connection.query("SELECT * FROM songs WHERE  id = ?", songId, (err, songs) => {
    if (err) {
      return res.status(500).send(err.message);
    }

    if (!songs.length) {
      return res.status(404).send("Chanson non trouvée");
    }

    const song = songs[0];

    // Récupérer les paroles correspondant à l'ID de la chanson
    connection.query(
      "SELECT * FROM lyrics WHERE song_id = ?",
      songId,
      (err, lyrics) => {
        if (err) {
          return res.status(500).send(err.message);
        }

        // Récupérer la liste des artistes correspondant à l'ID de la chanson
        connection.query(
          "SELECT artists.* FROM artists JOIN song_artist ON artists.id = song_artist.artist_id WHERE song_artist.song_id = ?",
          songId,
          (err, artists) => {
            if (err) {
              return res.status(500).send(err.message);
            }

            // Récupérer la liste des tags correspondant à l'ID de la chanson
            connection.query(
              'SELECT tags.* FROM tags JOIN song_tag ON tags.id = song_tag.tag_id WHERE song_tag.song_id = ? AND tags.name != "tout"',
              songId,
              (err, tags) => {
                if (err) {
                  return res.status(500).send(err.message);
                }

                // Renvoyer la chanson, les paroles, la liste d'artistes et la liste de tags sous forme d'objet
                const lrc = lyrics[0];
                const response = {
                  ...song,
                  lyrics: lrc.lyrics || null,
                  remaining: lrc.remaining || null,

                  artist_names:
                    artists.length == 0 ? [] : artists.map((ar) => ar.name),
                  selectedArtists: artists.map((ar) => ({
                    id: ar.id,
                    name: ar.name,
                  })),
                  tag_names:
                    tags.length == 0 ? [] : tags.map((tag) => tag.name),
                };

                res.send(response);
              }
            );
          }
        );
      }
    );
  });
});
app.get("/get/after/:id", (req, res) => {
  const songId = req.params.id;
  const tagName = req.query.tagName;

  if (tagName) {
    connection.query(
      "SELECT id FROM tags WHERE name = ?",
      tagName,
      (err, tagResult) => {
        if (err) {
          return res.status(500).send(err.message);
        }
        if (tagResult && tagResult.length > 0) {
          const tagId = tagResult[0].id;
          connection.query(
            `SELECT COUNT(*) as nbafter FROM songs 
             JOIN song_tag ON songs.id = song_tag.song_id 
             WHERE songs.id > ? AND song_tag.tag_id = ?`,
            [songId, tagId],
            (err, songs) => {
              if (err) {
                return res.status(500).send(err.message);
              }
              if (songs[0]) {
                res.send(songs[0]);
              } else {
                res.send({
                  nbafter: 0,
                });
              }
            }
          );
        } else {
          res.send({
            nbafter: 0,
          });
        }
      }
    );
  } else {
    connection.query(
      "SELECT COUNT(*) as nbafter FROM songs WHERE id > ?",
      songId,
      (err, songs) => {
        if (err) {
          return res.status(500).send(err.message);
        }
        if (songs[0]) {
          res.send(songs[0]);
        } else {
          res.send({
            nbafter: 0,
          });
        }
      }
    );
  }
});
app.get("/statistic/:id", (req, res) => {
  const userId = req.params.id;
  // console.log(userId);
  connection.execute(
    "SELECT COUNT(id) as total_songs, SUM(popularite) as total_views FROM songs  WHERE user_id = ? AND status = 1",
    [userId],
    (error, results, fields) => {
      if (error) {
        console.error(error);
        res.status(500).json({ error: error.message });
      } else {
        // console.log("res", results);
        res.json(results[0]);
      }
    }
  );
});
app.get("/me", authenticateUser, checkIfSuspended, (req, res) => {
  const userId = req.user.id;
  // console.log(userId);
  connection.execute(
    "SELECT id,name as username,slug,email,photo,bio,created_at FROM users WHERE id = ?",
    [userId],
    (error, results, fields) => {
      if (error) {
        console.error(error);
        res.status(500).json({ error: error.message });
      } else {
        // console.log("res", results);
        res.json(results[0]);
      }
    }
  );
});


app.put("/me", authenticateUser, (req, res) => {
  const userId = req.user.id;
  const { name, email } = req.body;
  connection.query(
    "SELECT * FROM users WHERE id = ?",
    [userId],
    (error, results, fields) => {
      if (results.length > 0) {
        let currentEmail = results[0].email;
        let currentName = results[0].name;
        if ((name && name !== currentName) || (email && email !== currentEmail)) {
          const confirmationToken = randomUUID();
          const emailConfirmedExpiration = Date.now() + 10 * 60 * 1000;
          const confirmationLink = `${process.env.WEB_HOST_API}/confirmation/${confirmationToken}`;
          let updateFields = [];
          let updateParams = [];
          let updateQuery = "UPDATE users SET";
          if (name && name !== currentName) {
            updateFields.push(`name = ?,slug = ?`);
            updateParams.push(name, string_to_slug(name));
          }
          if (email && email !== currentEmail) {
            updateFields.push(`email_confirmed = 0,email = ?, email_confirmed_secret = ?, email_confirmed_expiration = ?,previous_email = ?`);
            updateParams.push(email, confirmationToken, emailConfirmedExpiration, currentEmail);
          }
          updateQuery += ` ${updateFields.join(',')} WHERE id = ?`;
          updateParams.push(userId);
          connection.execute(
            updateQuery,
            updateParams,
            async (error, results, fields) => {

              if (email && email !== currentEmail) {

                const currentEmailOptions = {
                  to: currentEmail,
                  subject: "Changement d'adresse e-mail",
                  text: `Votre adresse e-mail a été modifiée. Contactez-nous si vous n'avez pas encore effectué ce changement et nous vous enverrons un e-mail de confirmation.`,
                };
                await transporter.sendMail(currentEmailOptions);

                const newEmailOptions = {
                  to: email,
                  subject: "Confirmation du changement d'adresse e-mail",
                  text: `Cliquez sur le lien suivant pour confirmer votre nouvel e-mail: ${confirmationLink}`,
                };
                await transporter.sendMail(newEmailOptions);

              }


            }
          );

          if ((name && name !== currentName) && (email && email !== currentEmail)) {
            res.status(200).send(
              {
                token: confirmationToken,
                name,
                email,
                message:
                  "Un e-mail de confirmation a été envoyé à vos anciennes et nouvelles adresses e-mail.",
              }
            );
          } else {
            if (email && email !== currentEmail) {
              res.status(200).send(
                {
                  token: confirmationToken,
                  name,
                  email,
                  message:
                    "Un e-mail de confirmation a été envoyé à vos ancienne et nouvelle adresse e-mail.",
                }
              );
            }
            if (name && name !== currentName) {
              res.status(200).send(
                {
                  name,
                  email,
                  message:
                    "Le nom d'utilisateur a été changé avec succès.",
                }
              );
            }
          }
        } else {
          res.status(200).json({ message: "Aucun changement détecté." });
        }
      }
    }
  );
});
app.put("/update/bio", authenticateUser, (req, res) => {
  const userId = req.user.id;
  const { bio } = req.body;
  try {
    let updateQuery = "UPDATE users SET";
    let updateFields = [];
    let updateParams = [];
    if (bio) {
      updateFields.push(` bio = ?`);
      updateParams.push(bio);
    }
    updateQuery += ` ${updateFields.join(',')} WHERE id = ?`;
    updateParams.push(userId);
    connection.execute(
      updateQuery,
      updateParams,
      async (error, results, fields) => {

        if (error) {
          console.error(error);
          res.status(500).json({ error: "Erreur lors du traitement de la demande." });
        } else {
          // console.log("res", results);
          res.json({
            message: 'Biographie mise à jour avec succès'
          });
        }
      }
    );
  } catch (error) {
    console.error(error);
    res.status(500).send({
      message: 'Erreur lors du traitement de la demande.'
    });
  }
});


/**app.get('/confirmation/:token', async (req, res) => {
  const token = req.params.token;
  try {
    jwt.verify(token, JWT_SECRET, (err, user) => {
      if (err) {
        return res.sendStatus(403);
      }
      connection.execute(
        "UPDATE users SET email_confirmed = 1 WHERE id = ?",
        [user.id],
        async (error, results, fields) => {
          res.status(200).send('Email address confirmed successfully.');
        })
    })
  } catch (error) {
    console.error(error);
    res.status(400).send('The confirmation link is invalid or has expired.');
  }
});**/

app.get("/profile/info/:id", (req, res) => {
  const userId = req.params.id;
  // console.log(userId);
  connection.execute(
    "SELECT id,name as username,slug,email,photo,bio,created_at FROM users WHERE slug = ?",
    [userId],
    (error, results, fields) => {
      if (error) {
        console.error(error);
        res.status(500).json({ error: error.message });
      } else {
        // console.log("res", results);
        res.json(results[0]);
      }
    }
  );
});

// Add route for email confirmation
app.put('/email/confirmation', async (req, res) => {
  const confirmationId = req.body.confirmationId;

  try {

    connection.execute(
      "SELECT * FROM users WHERE email_confirmed_secret = ?",
      [confirmationId],
      async (error, results, fields) => {
        if (results.length > 0) {
          const userId = results[0].id;
          const emailConfirmedExpiration = results[0].email_confirmed_expiration;
          const isEmailConfirmed = results[0].email_confirmed;
          const previousEmail = results[0].previous_email;
          if (Date.now() <= emailConfirmedExpiration) {
            connection.execute(
              "UPDATE users SET email_confirmed = 1,email_confirmed_secret=NULL, email_confirmed_expiration=NULL, previous_email = NULL WHERE id = ?",
              [userId],
              async (error, results, fields) => {
                res.status(200).send({
                  message: "L'adresse e-mail a été confirmée avec succès."
                });
              })
          } else {

            if (!isEmailConfirmed) {
              console.log('previous_email', previousEmail);
              connection.execute(
                "UPDATE users SET email = ?, email_confirmed_secret = NULL, email_confirmed_expiration = NULL, previous_email = NULL WHERE id = ?",
                [previousEmail, userId],
                async (error, results, fields) => {
                  res.status(400).send({
                    message: "Le lien de confirmation de l'e-mail a expiré. Veuillez en demander un nouveau."
                  });
                })
            } else {
              res.status(400).send({
                message: "L'adresse e-mail est déjà confirmée."
              });
            }
          }
        } else {
          res.status(404).send({
            message: 'Identifiant de confirmation invalide.'
          });
        }
      })

  } catch (error) {
    console.error(error);
    res.status(500).send({
      message: 'Erreur lors du traitement de la demande.'
    });
  }
});

app.put('/change-password', authenticateUser, async (req, res) => {
  const userId = req.user.id;
  const { oldPassword, newPassword, confirmPassword } = req.body;
  try {
    connection.query(
      "SELECT password FROM users WHERE id = ?",
      [userId],
      async (error, results, fields) => {
        if (results.length > 0) {
          const currentPasswordHash = results[0].password;
          const passwordMatch = await bcrypt.compare(oldPassword, currentPasswordHash);
          if (passwordMatch) {
            if (newPassword === confirmPassword) {
              const hashedNewPassword = await bcrypt.hash(newPassword, 10);
              connection.execute(
                "UPDATE users SET password = ? WHERE id = ?",
                [hashedNewPassword, userId],
                async (error, results, fields) => {
                  res.status(200).send({
                    message: 'Password changed successfully.'
                  });
                })
            } else {
              res.status(400).send({
                message: 'New password and confirmation do not match.'
              });
            }
          } else {
            res.status(401).send({
              message: 'Incorrect old password.'
            });
          }
        } else {
          res.status(404).send({
            message: 'Aucun utilisateur trouvé.'
          });
        }
      })
  } catch (error) {
    console.error(error);
    res.status(500).send({
      message: 'Error changing the password.'
    });
  }
});

app.delete('/delete-account', authenticateUser, async (req, res) => {
  const userIdToDelete = req.user.id;
  const transferToUserId = 1;
  const { password } = req.body;

  try {
    connection.query(
      "SELECT * FROM users WHERE id = ?",
      [userIdToDelete],
      async (error, userResults, fields) => {
        if (userResults.length === 0) {
          return res.status(404).send({
            message: 'Aucun utilisateur trouvé.'
          });
        }

        const currentPasswordHash = userResults[0].password;
        const passwordMatch = await bcrypt.compare(password, currentPasswordHash);

        if (!passwordMatch) {
          return res.status(403).send({
            message: 'Incorrect password.'
          });
        }

        connection.execute(
          "UPDATE songs SET user_id = ? WHERE user_id = ?",
          [transferToUserId, userIdToDelete],
          async (updateError, updateResults, updateFields) => {
            if (updateError) {
              console.error(updateError);
              return res.status(500).send({
                message: 'Erreur lors de la mise à jour des chansons.'
              });
            }
            connection.execute(
              "DELETE FROM users WHERE id = ?",
              [userIdToDelete],
              async (deleteError, deleteResults, deleteFields) => {
                if (deleteError) {
                  console.error(deleteError);
                  return res.status(500).send({
                    message: 'Erreur lors de la suppression du compte.'
                  });
                }
                return res.status(200).send({
                  message: 'Compte supprimé avec succès.'
                });
              }
            );
          }
        );
      }
    );
  } catch (error) {
    console.error(error);
    return res.status(500).send({
      message: 'Erreur lors de la suppression du compte.'
    });
  }
});


app.post("/user/:id/suspend", (req, res) => {
  const userId = req.params.id;
  const { suspendedUntil } = req.body;

  connection.execute(
    "UPDATE users SET suspended_until = ? WHERE id = ?",
    [suspendedUntil, userId],
    (error, results, fields) => {
      if (error) {
        console.error(error);
        res.status(500).json({ error: error.message });
      } else if (results.affectedRows === 0) {
        res.status(404).json({ error: "Aucun utilisateur trouvé" });
      } else {
        res.status(200).json({ message: "Utilisateur suspendu avec succès" });
      }
    }
  );
});

app.delete("/songs/:id", authenticateUser, (req, res) => {
  const songId = req.params.id;
  connection.beginTransaction((err) => {
    if (err) throw err;

    // Supprimer les enregistrements de la table song_artist associés à la chanson
    connection.query(
      "DELETE FROM song_artist WHERE song_id = ?",
      songId,
      (error, results, fields) => {
        if (error) {
          return connection.rollback(() => {
            throw error;
          });
        }

        // Supprimer l'enregistrement de la table lyrics associé à la chanson
        connection.query(
          "DELETE FROM lyrics WHERE song_id = ?",
          songId,
          (error, results, fields) => {
            if (error) {
              return connection.rollback(() => {
                throw error;
              });
            }

            // Supprimer l'enregistrement de la table songs
            connection.query(
              "DELETE FROM songs WHERE id = ?",
              songId,
              (error, results, fields) => {
                if (error) {
                  return connection.rollback(() => {
                    throw error;
                  });
                }

                connection.commit((err) => {
                  if (err) {
                    return connection.rollback(() => {
                      throw err;
                    });
                  }

                  res.status(200).json({
                    message: `La chanson avec l'ID ${songId} a été supprimée.`,
                  });
                });
              }
            );
          }
        );
      }
    );
  });
});
app.post("/register", (req, res) => {
  const { username, email, password, confirmPassword } = req.body;
  const photo = "https://ui-avatars.com/?name=" + username;
  const verificationCode = generateRandomCode();

  connection.query(
    "SELECT * FROM users WHERE email = ?",
    [email],
    (error, results, fields) => {
      if (error) {
        console.error(error);
        res.status(500).json({ message: error.message });
      } else if (results.length > 0) {
        res
          .status(409)
          .json({ message: "L'adresse e-mail est déjà utilisé", code: 409 });
      } else if (password !== confirmPassword) {
        res.status(400).json({ message: "Les deux mots de passe ne sont pas identiques", code: 400 });
      } else {
        bcrypt.hash(password, 10, (err, hash) => {
          if (err) {
            console.error(err);
            res.status(500).json({ message: error.message, code: 500 });
          } else {
            const expirationDate = new Date();
            expirationDate.setMinutes(expirationDate.getMinutes() + 10);
            connection.query(
              "INSERT INTO users (name, slug, email, photo, password, is_verified, verification_token,verification_token_expires_at) VALUES (?, ?,?, ?, ?, ?, ?,?)",
              [
                username,
                string_to_slug(username),
                email,
                photo,
                hash,
                false,
                verificationCode,
                expirationDate,
              ],
              (error, results, fields) => {
                if (error) {
                  console.error(error);
                  res.status(500).json({ message: error.message, code: 500 });
                } else {
                  const mailOptions = {
                    to: email,
                    subject: "Vérification de compte",
                    text: `Votre code de vérification est : ${verificationCode}`,
                  };
                  transporter.sendMail(mailOptions, (error, info) => {
                    if (error) {
                      console.error(error);
                      res
                        .status(500)
                        .json({ message: error.message, code: 500 });
                    } else {
                      res.status(200).json({
                        message: `Un email de vérification a été envoyé à l'adresse ${email}.`,
                        code: 200,
                      });
                    }
                  });
                }
              }
            );
          }
        });
      }
    }
  );
});
app.post("/verify", (req, res) => {
  const { code, password } = req.body;
  connection.query(
    "SELECT * FROM users WHERE verification_token = ?  AND verification_token_expires_at > NOW()",
    [code],
    (error, results) => {
      if (error) {
        //  console.error("error verification token", error);
        res.status(500).json({ error: "Une erreur s'est produite" });
      } else if (results.length === 0) {
        res.status(400).json({ message: "Code de vérification incorrect" });
      } else {
        const user = results[0];
        const now = new Date();
        if (user.verification_token_expires_at < now) {
          const newCode = generateRandomCode(4);
          connection.query(
            "UPDATE users SET verification_token = ?, verification_token_expires_at = DATE_ADD(NOW(), INTERVAL 1 HOUR) WHERE id = ?",
            [newCode, user.id],
            (error, results, fields) => {
              if (error) throw error;
              const mailOptions = {
                to: email,
                subject: "Vérification de compte",
                text: `Votre code de vérification est : ${newCode}`,
              };
              transporter.sendMail(mailOptions, (error, info) => {
                if (error) throw error;
              });
              return res.status(404).json({
                message:
                  "La vérification a expiré. Un nouveau code a été envoyé à votre adresse e-mail.",
              });
            }
          );
        }
        connection.query(
          "UPDATE users SET is_verified = true, verification_token_expires_at= null WHERE id = ?",
          [user.id],
          (error, results) => {
            if (error) {
              //console.error("is_verified users", error);
              res.status(500).json({ message: "Une erreur s'est produite" });
            } else {
              bcrypt.compare(password, user.password, (err, result) => {
                if (err) {
                  console.error("error compare mdp", err);
                  res.status(500).send("Une erreur s'est produite");
                }
                if (!result && !user.is_blocked) {
                  res.status(401).json({
                    message: "L'email ou le mot de passe est incorrect.",
                  });
                  connection.query(
                    "UPDATE users SET failed_login_attempts = failed_login_attempts + 1 WHERE id = ?",
                    user.id,
                    (error, results, fields) => {
                      if (error) res.status(500).send("Erreur serveur");
                      if (
                        user.failed_login_attempts >= MAX_FAILED_LOGIN_ATTEMPTS
                      ) {
                        connection.query(
                          "UPDATE users SET is_blocked = true WHERE id = ?",
                          user.id,
                          (error, results, fields) => {
                            if (error) res.status(500).send("Une erreur s'est produite");
                          }
                        );
                      }
                    }
                  );
                  return;
                }
                if (user.is_blocked) {
                  res.status(403).json({ message: "Ce compte est bloqué." });
                  return;
                } else if (
                  user.suspended_until &&
                  new Date(user.suspended_until) > new Date()
                ) {
                  res.status(403).json({
                    message:
                      "Compte suspendu jusqu'à " +
                      new Date(user.suspended_until).toLocaleString(),
                  });
                } else {
                  connection.query(
                    "UPDATE users SET failed_login_attempts = 0 WHERE id = ?",
                    user.id,
                    (error, results, fields) => {
                      console.error("failed_login_attempts", error);
                      if (error) res.status(500).send("Erreur serveur");
                    }
                  );
                  connection.query(
                    "UPDATE users SET is_blocked = false WHERE id = ?",
                    user.id,
                    (error, results, fields) => {
                      if (error) res.status(500).send("Une erreur s'est produite");
                    }
                  );
                  const accessToken = jwt.sign(
                    {
                      id: user.id,
                      slug: user.slug,
                      email: user.email,
                      username: user.name,
                      photo: user.photo,
                    },
                    process.env.JWT_SECRET,
                    { expiresIn: "10s" }
                  );
                  const refreshToken = jwt.sign(
                    {
                      id: user.id,
                      slug: user.slug,
                      email: user.email,
                      username: user.name,
                      photo: user.photo,
                    },
                    process.env.REFRESH_TOKEN_SECRET,
                    { expiresIn: "7d" }
                  );
                  connection.query(
                    "UPDATE users SET refresh_token = ? WHERE id = ?",
                    [refreshToken, user.id],
                    (error, results, fields) => {
                      //   console.log("error refresh token", error);
                      if (error) res.status(500).send("Une erreur s'est produite");
                    }
                  );
                  res.status(200).json({
                    accessToken,
                    refreshToken,
                    isVerified: user.is_verified,
                  });
                }
              });
            }
          }
        );
      }
    }
  );
});
app.post("/regenerate/verify/code", (req, res) => {
  const email = req.body.email;
  connection.query(
    "SELECT * FROM users WHERE email = ?",
    email,
    (error, results) => {
      if (error) throw error;

      if (results.length === 0) {
        return res.status(404).json({ message: "L'utilisateur n'existe pas" });
      }
      const user = results[0];
      const newCode = generateRandomCode();
      const expirationDate = new Date();
      expirationDate.setMinutes(expirationDate.getMinutes() + 10);
      connection.query(
        "UPDATE users SET verification_token = ?, verification_token_expires_at = DATE_ADD(NOW(), INTERVAL 1 HOUR) WHERE id = ?",
        [newCode, user.id],
        (error, results, fields) => {
          if (error) throw error;
          const mailOptions = {
            to: email,
            subject: "Vérification de compte",
            text: `Votre code de vérification est : ${newCode}`,
          };
          transporter.sendMail(mailOptions, (error, info) => {
            if (error) throw error;
          });
          return res.status(404).json({
            message: "Un nouveau code a été envoyé à votre adresse e-mail.",
          });
        }
      );
    }
  );
});
app.post("/login", (req, res) => {
  const { email, password } = req.body;
  connection.query(
    "SELECT * FROM users WHERE email = ?",
    email,
    (error, results, fields) => {
      if (error) throw error;

      if (results.length === 0) {
        res
          .status(401)
          .json({ message: "L'email ou le mot de passe est incorrect." });
      } else {
        const user = results[0];
        bcrypt.compare(password, user.password, (err, result) => {
          if (err) res.status(500).send("Erreur serveur");
          if (!result && !user.is_blocked) {
            connection.query(
              "UPDATE users SET failed_login_attempts = failed_login_attempts + 1 WHERE id = ?",
              user.id,
              (error, results, fields) => {
                if (error) res.status(500).send("Erreur serveur");
                if (user.failed_login_attempts >= MAX_FAILED_LOGIN_ATTEMPTS) {
                  const blockedUntil = new Date(
                    Date.now() + BLOCKED_DURATION_SECONDS * 1000
                  );
                  blockedUntil.setHours(
                    blockedUntil.getHours() -
                    new Date().getTimezoneOffset() / 60
                  );
                  const blockedUntilString = blockedUntil
                    .toISOString()
                    .slice(0, 19)
                    .replace("T", " ");
                  connection.query(
                    "UPDATE users SET is_blocked = true, blocked_until = ? WHERE id = ?",
                    [blockedUntilString, user.id],
                    (error, results, fields) => {
                      if (error) res.status(500).send("Erreur serveur");
                    }
                  );

                  res.status(401).json({
                    message: `Trop de tentatives de connexion infructueuses. Ce compte est bloqué temporairement pendant 30 secondes.`,
                    blockedUntil: blockedUntil,
                    isBlocked: true,
                  });
                  return;
                }

                res.status(401).json({
                  message: "L'email ou le mot de passe est incorrect.",
                });
              }
            );
            return;
          }
          if (user.is_blocked) {
            if (new Date(user.blocked_until) > new Date()) {
              const timeLeft = Math.floor(
                (new Date(user.blocked_until) - new Date()) / 1000
              );
              res.status(401).json({
                message:
                  "Le compte est bloqué temporairement pour " +
                  timeLeft +
                  " secondes.",
                isBlocked: user.is_blocked,
                blockedUntil: timeLeft,
              });
            } else {
              connection.query(
                "UPDATE users SET is_blocked = false WHERE id = ?",
                user.id,
                (error, results, fields) => {
                  if (error) res.status(500).send("Erreur serveur");
                }
              );
              res
                .status(401)
                .json({ message: "L'email ou le mot de passe est incorrect." });
            }
            return;
          } else if (
            user.suspended_until &&
            new Date(user.suspended_until) > new Date()
          ) {
            res.status(403).json({
              message:
                "Compte suspendu jusqu'à " +
                new Date(user.suspended_until).toLocaleString(),
            });
          } else {
            connection.query(
              "UPDATE users SET failed_login_attempts = 0 WHERE id = ?",
              user.id,
              (error, results, fields) => {
                if (error) res.status(500).send("Erreur serveur");
              }
            );
            connection.query(
              "UPDATE users SET is_blocked = false WHERE id = ?",
              user.id,
              (error, results, fields) => {
                if (error) res.status(500).send("Erreur serveur");
              }
            );
            const accessToken = jwt.sign(
              {
                id: user.id,
                slug: user.slug,
                email: user.email,
                username: user.name,
                photo: user.photo,
              },
              process.env.JWT_SECRET,
              { expiresIn: "10s" }
            );
            const refreshToken = jwt.sign(
              {
                id: user.id,
                slug: user.slug,
                email: user.email,
                username: user.name,
                photo: user.photo,
              },
              process.env.REFRESH_TOKEN_SECRET,
              { expiresIn: "8d" }
            );
            connection.query(
              "UPDATE users SET refresh_token = ? WHERE id = ?",
              [refreshToken, user.id],
              (error, results, fields) => {
                if (error) res.status(500).send("Une erreur s'est produite.");
              }
            );
            res.status(200).json({
              user: {
                id: user.id,
                slug: user.slug,
                isBlocked: user.is_blocked,
                email: user.email,
                name: user.name,
                photo: user.photo,
                bio: user.bio,
                created_at: user.created_at
              },
              accessToken,
              refreshToken,
              isVerified: user.is_verified,
            });
          }
        });
      }
    }
  );
});

app.post("/refresh-token", (req, res) => {
  const { refreshToken } = req.body;
  jwt.verify(refreshToken, process.env.REFRESH_TOKEN_SECRET, (err, user) => {
    if (err) {
      return res.sendStatus(403);
    }
    connection.query(
      "SELECT * FROM users WHERE id = ? AND refresh_token = ?",
      [user.id, refreshToken],
      (error, results, fields) => {
        if (error) throw error;
        if (!results) {
          return res.sendStatus(403);
        } else {
          const token = jwt.sign(
            {
              id: user.id,
              slug: user.slug,
              email: user.email,
              username: user.username,
              photo: user.photo,
            },
            process.env.JWT_SECRET,
            { expiresIn: "1d" }
          );
          res.status(200).json({ token });
        }
      }
    );
  });
});

app.post("/password/reset", (req, res) => {
  const email = req.body.email;
  connection.query(
    "SELECT * FROM users WHERE email = ?",
    email,
    (error, results) => {
      if (error) throw error;

      if (results.length === 0) {
        // L'utilisateur n'existe pas
        return res.status(404).json({ code: 404, message: "L'utilisateur n'existe pas" });
      }


      const code = generateRandomCode();
      const expirationDate = new Date();
      expirationDate.setMinutes(expirationDate.getMinutes() + 10);
      connection.query(
        "INSERT INTO password_reset_tokens SET ?",
        { email, code, expires_at: expirationDate },
        (error, results) => {
          if (error) throw error;
          const mailOptions = {
            to: email,
            subject: "Réinitialisation de mot de passe",
            text: `Votre code de réinitialisation de mot de passe est : ${code}, expire dans 10 minutes`,
          };
          transporter.sendMail(mailOptions, (error, info) => {
            if (error) throw error;
            res.status(200).json({
              code: 200,
              message:
                "Un code de réinitialisation a été envoyé à votre adresse e-mail, expire dans 10 minutes",
            });
          });
        }
      );
    }
  );
});
app.post("/password/reset/verify", (req, res) => {
  const email = req.body.email;
  const code = req.body.code;
  connection.query(
    "SELECT * FROM password_reset_tokens WHERE email = ? AND code = ? AND expires_at > NOW()",
    [email, code],
    (error, results) => {
      if (error) throw error;

      if (results.length === 0) {
        return res
          .status(400)
          .json({ message: "Le code de réinitialisation n'est pas valide" });
      }

      res
        .status(200)
        .json({ message: "Le code de réinitialisation est valide" });
    }
  );
});
app.post("/password/new", (req, res) => {
  const email = req.body.email;
  const code = req.body.code;
  const newPassword = req.body.newPassword;
  console.log(req.body);
  connection.query(
    "SELECT * FROM password_reset_tokens WHERE email = ? AND code = ?",
    [email, code],
    (error, results, fields) => {
      if (error) throw error;

      if (results.length === 0) {
        return res.status(404).json({ message: "Invalid code." });
      }

      const reset = results[0];
      const now = new Date();

      if (reset.expires_at < now) {
        const newCode = generateRandomCode(4);
        connection.query(
          "UPDATE password_reset_tokens SET code = ?, expires_at = DATE_ADD(NOW(), INTERVAL 1 HOUR) WHERE id = ?",
          [newCode, reset.id],
          (error, results, fields) => {
            if (error) throw error;
            const mailOptions = {
              to: email,
              subject: "Réinitialisation de mot de passe",
              text: `Votre code de réinitialisation de mot de passe est : ${newCode}`,
            };
            transporter.sendMail(mailOptions, (error, info) => {
              if (error) throw error;
            });
            return res.status(404).json({
              message:
                "Le code a expiré. Un nouveau code a été envoyé à votre adresse e-mail.",
            });
          }
        );
      }

      bcrypt.hash(newPassword, 10, (err, hash) => {
        if (err) throw err;

        connection.query(
          "UPDATE users SET password = ? WHERE email = ?",
          [hash, email],
          (error, results, fields) => {
            if (error) throw error;
            connection.query(
              "DELETE FROM password_reset_tokens WHERE id = ?",
              [reset.id],
              (error, results, fields) => {
                if (error) throw error;

                return res
                  .status(200)
                  .json({ message: "Votre mot de passe a été réinitialisé." });
              }
            );
          }
        );
      });
    }
  );
});
app.post("/user/:id/block", (req, res) => {
  const userId = req.params.id;

  connection.execute(
    "UPDATE users SET is_blocked = ? WHERE id = ?",
    [true, userId],
    (error, results, fields) => {
      if (error) {
        console.error(error);
        res.status(500).json({ error: "Une erreur s'est produite" });
      } else if (results.affectedRows === 0) {
        res.status(404).json({ error: "Aucun utilisateur trouvé" });
      } else {
        res.status(200).json({ message: "Utilisateur bloqué avec succès." });
      }
    }
  );
});

// Débloquer un utilisateur
app.post("/user/:id/unblock", (req, res) => {
  const userId = req.params.id;

  connection.execute(
    "UPDATE users SET is_blocked = ? WHERE id = ?",
    [false, userId],
    (error, results, fields) => {
      if (error) {
        console.error(error);
        res.status(500).json({ error: "Une erreur s'est produite" });
      } else if (results.affectedRows === 0) {
        res.status(404).json({ error: "Aucun utilisateur trouvé" });
      } else {
        res.status(200).json({ message: "Utilisateur débloqué avec succès." });
      }
    }
  );
});

app.put("/users/:id", authenticateUser, async (req, res) => {
  const { id } = req.params;
  const { name, email, password } = req.body;

  // Vérifier que l'utilisateur est autorisé à modifier le compte
  if (req.user_id !== parseInt(id)) {
    return res.status(403).json({ message: "Accès interdit." });
  }

  // Mettre à jour le compte de l'utilisateur dans la base de données
  try {
    await db.query(
      "UPDATE users SET name = ?, email = ?, password = ? WHERE id = ?",
      [name, email, password, id]
    );
    res.status(204).send();
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Une erreur s'est produite" });
  }
});

// Mettre à jour la photo de profil de l'utilisateur
app.put(
  "/profilePicture",
  authenticateUser,
  upload.single("file"),
  function (req, res) {
    if (!req.user.id) {
      return res.status(401).json({
        message: "Vous devez être connecté pour effectuer cette action.",
      });
    }
    if (!req.file) {
      return res
        .status(400)
        .json({ message: "Vous devez télécharger une photo." });
    }
    const userId = req.user.id;
    const photoUrl = "https://" + req.get("host") + "/" + req.file.path;
    const sql = "UPDATE users SET photo = ? WHERE id = ?";
    connection.query(sql, [photoUrl, userId], function (err, result) {
      if (err) {
        return res.status(500).json({
          message:
            "Une erreur est survenue lors de la mise à jour de la photo de profil.",
        });
      }
      return res.status(200).json({
        photoUrl: photoUrl,
        message: "La photo de profil a été mise à jour avec succès.",
      });
    });
  }
);


// GET /songs?search=love&sort=play_count&page=1&pageSize=10
//GET /songs?artist=The%20Beatles&sort=title&page=1&pageSize=10
app.get("/songs", (req, res) => {
  const {
    page = 1,
    pageSize = 10,
    search,
    artistId,
    tags,
    direction = "desc",
    sortType = 1,
    dateFilter = 4,
  } = req.query;
  const offset = (page - 1) * pageSize;

  let songs = [];
  let total = 0;
  let totalPages = 0;
  let previousMonthYear = null;
  // Construction de la requête SQL en fonction des paramètres
  let query = `
  SELECT songs.*,users.name as user_name,  GROUP_CONCAT(DISTINCT CONCAT(tags.id, ':', tags.name)) as tags
  FROM songs 
  JOIN song_artist ON songs.id = song_artist.song_id 
  JOIN artists ON song_artist.artist_id = artists.id
  LEFT JOIN lyrics ON songs.id = lyrics.song_id
  LEFT JOIN song_tag ON songs.id = song_tag.song_id
  LEFT JOIN users ON songs.user_id = users.id
  LEFT JOIN tags ON song_tag.tag_id = tags.id`;

  let whereClauses = [];
  let params = [];
  /**if (!search) {
    query += ` ORDER BY songs.created_at DESC`;
  }**/
  if (search) {
    //if (req.query.lyrics == 1) {
    //whereClauses.push(`(lyrics.lyrics LIKE ?)`);
    //params.push(`%${search}%`);
    //} else {
    whereClauses.push(`(LOWER(songs.title) LIKE LOWER(?) OR LOWER(artists.name) LIKE LOWER(?))`);
    params.push(`%${search}%`, `%${search}%`);
    // }
  }

  if (artistId) {
    whereClauses.push(`artists.id = ?`);
    params.push(artistId);
  }
  /**if (dateFilter) {
    if (dateFilter == 1) {
      whereClauses.push(
        `songs.created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)`
      );
    } else if (dateFilter == 2) {
      whereClauses.push(`WEEK(songs.created_at) = WEEK(CURDATE())`);
    } else if (dateFilter == 3) {
      whereClauses.push(`MONTH(songs.created_at) = MONTH(CURDATE())`);
    } else if (dateFilter == 5) {
      whereClauses.push(
        `DATE(songs.created_at) = DATE(DATE_SUB(NOW(), INTERVAL 1 DAY))`
      );
    } else {
      whereClauses.push(`YEAR(songs.created_at) = YEAR(CURDATE())`);
    }
  }**/
  if (tags) {
    let tagList = tags.split(",");
    if (tagList.includes("Tous") || tagList.includes("tous")) {
      tagList = ["tout"];
    }
    const tagPlaceholders = tagList.map(() => "?").join(", ");
    whereClauses.push(`tags.name IN (${tagPlaceholders})`);
    params.push(...tagList);
  }

  if (whereClauses.length > 0) {
    query += ` WHERE ${whereClauses.join(" AND ")}`;
  }
  //query += `AND songs.status = 1`;
  query += ` AND songs.status = 1 GROUP BY songs.id`;
  /**switch (sort) {
    case "artist":
      query += ` ORDER BY artists.name`;
      break;
    case "title":
      query += ` ORDER BY songs.title`;
      break;
    case "play_count":
      query += ` ORDER BY songs.play_count DESC`;
      break;
    default:
      query += ` ORDER BY songs.created_at DESC`;
    break;
  }**/

  if (direction && sortType) {
    //console.log("dir", sortType);
    if (sortType == 1) {
      query += ` ORDER BY  songs.created_at ${direction}`;
    } else if (sortType == 2) {
      query += ` ORDER BY  songs.title ${direction}`;
    } else if (sortType == 3) {
      query += ` ORDER BY  songs.popularite ${direction}`;
    } else {
      query += ` ORDER BY  songs.created_at desc`;
    }
  } else {
    query += ` ORDER BY  songs.created_at desc`;
  }

  //console.log('query', query);
  connection.query(
    `SELECT COUNT(*) as total FROM (${query}) as q`,
    params,
    function (err, rows) {
      if (err) {
        console.log(err);
        res.status(500).send(err.message);
      } else {
        total = rows[0].total;
        totalPages = Math.ceil(total / pageSize);
        query += ` LIMIT ? OFFSET ?`;
        params.push(parseInt(pageSize), parseInt(offset));

        connection.query(query, params, function (err, songsResult) {
          if (err) {
            // console.log("eror", err);
            res.status(500).send(err.message);
          } else {
            songs = songsResult;

            // Ajouter les artistes pour chaque chanson
            // Ajouter les artistes et les tags pour chaque chanson
            Promise.all(
              songs.map((song, index) => {
                return new Promise((resolve, reject) => {
                  connection.query(
                    `SELECT artists.id AS artist_id, artists.name AS artist_name FROM song_artist JOIN artists ON song_artist.artist_id = artists.id WHERE song_artist.song_id = ?`,
                    [song.id],
                    function (err, artistsResult) {
                      if (err) {
                        reject(err);
                      } else {
                        const artistNames = artistsResult
                          .map((artist) => artist.artist_name)
                          .join(", ");
                        song.artists = artistNames;
                        connection.query(
                          `SELECT tags.id AS tag_id, tags.name AS tag_name FROM song_tag JOIN tags ON song_tag.tag_id = tags.id WHERE song_tag.song_id = ?`,
                          [song.id],
                          function (err, tagsResult) {
                            if (err) {
                              reject(err);
                            } else {
                              const tagNames = tagsResult
                                .map((tag) => tag.tag_name)
                                .join(", ");
                              song.tags = tagNames;
                              resolve();
                            }
                          }
                        );
                      }
                    }
                  );

                  connection.query(
                    `SELECT artists.id AS artist_id, artists.name AS artist_name FROM song_artist JOIN artists ON song_artist.artist_id = artists.id WHERE song_artist.song_id = ?`,
                    [song.id],
                    function (err, artistsResult) {
                      if (err) {
                        reject(err);
                      } else {
                        const artistNames = artistsResult
                          .map((artist) => artist.artist_name)
                          .join(", ");
                        song.artists = artistNames;

                        connection.query(
                          `SELECT tags.id AS tag_id, tags.name AS tag_name FROM song_tag JOIN tags ON song_tag.tag_id = tags.id WHERE song_tag.song_id = ?`,
                          [song.id],
                          function (err, tagsResult) {
                            if (err) {
                              reject(err);
                            } else {
                              const tagNames = tagsResult
                                .map((tag) => tag.tag_name)
                                .join(", ");
                              song.tags = tagNames;
                              resolve();
                            }
                          }
                        );
                      }
                    }
                  );
                  connection.query(
                    `SELECT artists.*, 
                    IFNULL(total_play_count, 0) AS total_play_count, 
                    COUNT(DISTINCT songs.id) AS song_count, 
                    GROUP_CONCAT(DISTINCT CONCAT(tags.id, ':', tags.name)) AS tags
                    FROM artists 
                    LEFT JOIN artist_tag ON artists.id = artist_tag.artist_id
                    LEFT JOIN tags ON artist_tag.tag_id = tags.id 
                    LEFT JOIN (
                      SELECT artist_id, SUM(songs.popularite) AS total_play_count
                      FROM song_artist
                      LEFT JOIN songs ON song_artist.song_id = songs.id
                      GROUP BY artist_id
                    ) play_counts ON artists.id = play_counts.artist_id
                    LEFT JOIN song_artist ON artists.id = song_artist.artist_id
                    LEFT JOIN songs ON song_artist.song_id = songs.id
                    WHERE artists.id = ? GROUP BY artists.id`,
                    [artistId],
                    function (err, artistsResult) {
                      if (err) {
                        reject(err);
                      } else {
                        if (artistsResult.length > 0) {
                          song.info = {
                            name: artistsResult[0]?.name,
                            img: "",
                            desc: artistsResult[0]?.bio,
                            author: "",
                            play_count: artistsResult[0]?.total_play_count * 1,
                            time: artistsResult[0]?.created_at,
                            total: artistsResult[0]?.song_count,
                          };
                        }
                      }
                    }
                  );
                  /**const currentDate = new Date(song.created_at);
                  const currentMonthYear = `${currentDate.getFullYear()}-${currentDate.getMonth() + 1}`;
                  console.log('currentMonthYear',currentMonthYear);
                  song.currentMonthYear = currentMonthYear;
                  if (index === 0) {
                    previousMonthYear = currentMonthYear;
                    song.group = currentMonthYear;
                  } else if (currentMonthYear !== previousMonthYear) {
                    previousMonthYear = currentMonthYear;
                    song.group = currentMonthYear;
                  } else {
                    song.group = "same";
                  }**/
                });
              })
            )
              .then(() => {
                res
                  .status(200)
                  .json({ songs, totalPages, total, page, pageSize, tags });
              })
              .catch((err) => {
                console.log(err);
                res.status(500).send(error.message);
              });
          }
        });
      }
    }
  );
});






app.get("/users/songs", authenticateUser, (req, res) => {
  const {
    page = 1,
    pageSize = 10,
    search,
    artistId,
    tags,
    direction = "desc",
    sortType = 1,
    dateFilter = 4,
  } = req.query;
  const offset = (page - 1) * pageSize;

  let songs = [];
  let total = 0;
  let totalPages = 0;

  // Construction de la requête SQL en fonction des paramètres
  let query = `
  SELECT songs.*,users.name as user_name,  GROUP_CONCAT(DISTINCT CONCAT(tags.id, ':', tags.name)) as tags
  FROM songs 
  JOIN song_artist ON songs.id = song_artist.song_id 
  JOIN artists ON song_artist.artist_id = artists.id
  LEFT JOIN lyrics ON songs.id = lyrics.song_id
  LEFT JOIN song_tag ON songs.id = song_tag.song_id
  LEFT JOIN users ON songs.user_id = users.id
  LEFT JOIN tags ON song_tag.tag_id = tags.id`;

  let whereClauses = [];
  let params = [];
  /**if (!search) {
    query += ` ORDER BY songs.created_at DESC`;
  }**/
  whereClauses.push(`songs.user_id = ?`);
  params.push(req.user.id);
  if (search) {
    if (req.query.lyrics == 1) {
      whereClauses.push(`(lyrics.lyrics LIKE ?)`);
      params.push(`%${search}%`);
    } else {
      whereClauses.push(`(songs.title LIKE ? OR artists.name LIKE ?)`);
      params.push(`%${search}%`, `%${search}%`);
    }
  }
  if (artistId) {
    whereClauses.push(`artists.id = ?`);
    params.push(artistId);
  }
  /**if (dateFilter) {
    if (dateFilter == 1) {
      whereClauses.push(
        `songs.created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)`
      );
    } else if (dateFilter == 2) {
      whereClauses.push(`WEEK(songs.created_at) = WEEK(CURDATE())`);
    } else if (dateFilter == 3) {
      whereClauses.push(`MONTH(songs.created_at) = MONTH(CURDATE())`);
    } else if (dateFilter == 5) {
      whereClauses.push(
        `DATE(songs.created_at) = DATE(DATE_SUB(NOW(), INTERVAL 1 DAY))`
      );
    } else {
      whereClauses.push(`YEAR(songs.created_at) = YEAR(CURDATE())`);
    }
  }**/
  if (tags) {
    let tagList = tags.split(",");
    if (tagList.includes("Tous") || tagList.includes("tous")) {
      tagList = ["tout"];
    }
    const tagPlaceholders = tagList.map(() => "?").join(", ");
    whereClauses.push(`tags.name IN (${tagPlaceholders})`);
    params.push(...tagList);
  }

  if (whereClauses.length > 0) {
    query += ` WHERE ${whereClauses.join(" AND ")}`;
  }
  query += ` GROUP BY songs.id`;
  /**switch (sort) {
    case "artist":
      query += ` ORDER BY artists.name`;
      break;
    case "title":
      query += ` ORDER BY songs.title`;
      break;
    case "play_count":
      query += ` ORDER BY songs.play_count DESC`;
      break;
    default:
      query += ` ORDER BY songs.created_at DESC`;
    break;
  }**/

  if (direction && sortType) {
    //console.log("dir", sortType);
    if (sortType == 1) {
      query += ` ORDER BY  songs.created_at ${direction}`;
    } else if (sortType == 2) {
      query += ` ORDER BY  songs.title ${direction}`;
    } else if (sortType == 3) {
      query += ` ORDER BY  songs.popularite ${direction}`;
    } else {
      query += ` ORDER BY  songs.created_at desc`;
    }
  }
  let previousMonthYear = null;
  // console.log(query);
  connection.query(
    `SELECT COUNT(*) as total FROM (${query}) as q`,
    params,
    function (err, rows) {
      if (err) {
        console.log(err);
        res.status(500).send(err.message);
      } else {
        total = rows[0].total;
        totalPages = Math.ceil(total / pageSize);
        query += ` LIMIT ? OFFSET ?`;
        params.push(parseInt(pageSize), parseInt(offset));

        connection.query(query, params, function (err, songsResult) {
          if (err) {
            // console.log("eror", err);
            res.status(500).send(err.message);
          } else {
            songs = songsResult;

            // Ajouter les artistes pour chaque chanson
            // Ajouter les artistes et les tags pour chaque chanson
            Promise.all(
              songs.map((song, index) => {
                return new Promise((resolve, reject) => {
                  connection.query(
                    `SELECT artists.id AS artist_id, artists.name AS artist_name FROM song_artist JOIN artists ON song_artist.artist_id = artists.id WHERE song_artist.song_id = ?`,
                    [song.id],
                    function (err, artistsResult) {
                      if (err) {
                        reject(err);
                      } else {
                        const artistNames = artistsResult
                          .map((artist) => artist.artist_name)
                          .join(", ");
                        song.artists = artistNames;
                        connection.query(
                          `SELECT tags.id AS tag_id, tags.name AS tag_name FROM song_tag JOIN tags ON song_tag.tag_id = tags.id WHERE song_tag.song_id = ?`,
                          [song.id],
                          function (err, tagsResult) {
                            if (err) {
                              reject(err);
                            } else {
                              const tagNames = tagsResult
                                .map((tag) => tag.tag_name)
                                .join(", ");
                              song.tags = tagNames;
                              resolve();
                            }
                          }
                        );
                      }
                    }
                  );

                  connection.query(
                    `SELECT artists.id AS artist_id, artists.name AS artist_name FROM song_artist JOIN artists ON song_artist.artist_id = artists.id WHERE song_artist.song_id = ?`,
                    [song.id],
                    function (err, artistsResult) {
                      if (err) {
                        reject(err);
                      } else {
                        const artistNames = artistsResult
                          .map((artist) => artist.artist_name)
                          .join(", ");
                        song.artists = artistNames;

                        connection.query(
                          `SELECT tags.id AS tag_id, tags.name AS tag_name FROM song_tag JOIN tags ON song_tag.tag_id = tags.id WHERE song_tag.song_id = ?`,
                          [song.id],
                          function (err, tagsResult) {
                            if (err) {
                              reject(err);
                            } else {
                              const tagNames = tagsResult
                                .map((tag) => tag.tag_name)
                                .join(", ");
                              song.tags = tagNames;
                              resolve();
                            }
                          }
                        );
                      }
                    }
                  );
                  connection.query(
                    `SELECT artists.*, 
                    IFNULL(total_play_count, 0) AS total_play_count, 
                    COUNT(DISTINCT songs.id) AS song_count, 
                    GROUP_CONCAT(DISTINCT CONCAT(tags.id, ':', tags.name)) AS tags
                    FROM artists 
                    LEFT JOIN artist_tag ON artists.id = artist_tag.artist_id
                    LEFT JOIN tags ON artist_tag.tag_id = tags.id 
                    LEFT JOIN (
                      SELECT artist_id, SUM(songs.popularite) AS total_play_count
                      FROM song_artist
                      LEFT JOIN songs ON song_artist.song_id = songs.id
                      GROUP BY artist_id
                    ) play_counts ON artists.id = play_counts.artist_id
                    LEFT JOIN song_artist ON artists.id = song_artist.artist_id
                    LEFT JOIN songs ON song_artist.song_id = songs.id
                    WHERE artists.id = ? GROUP BY artists.id`,
                    [artistId],
                    function (err, artistsResult) {
                      if (err) {
                        reject(err);
                      } else {
                        if (artistsResult.length > 0) {

                          song.info = {
                            name: artistsResult[0]?.name,
                            img: "",
                            desc: artistsResult[0]?.bio,
                            author: "",
                            play_count: artistsResult[0]?.total_play_count * 1,
                            time: artistsResult[0]?.created_at,
                            total: artistsResult[0]?.song_count,
                          };
                        }
                      }
                    }
                  );
                  const currentDate = new Date(song.created_at);
                  const currentMonthYear = `${currentDate.getFullYear()}-${currentDate.getMonth() + 1}`;
                  song.currentMonthYear = currentMonthYear;
                  if (index === 0) {
                    previousMonthYear = currentMonthYear;
                    song.group = currentMonthYear;
                  } else if (currentMonthYear !== previousMonthYear) {
                    previousMonthYear = currentMonthYear;
                    song.group = currentMonthYear;
                  } else {
                    song.group = "same";
                  }
                });
              })
            )
              .then(() => {
                res
                  .status(200)
                  .json({ songs, totalPages, total, page, pageSize, tags });
              })
              .catch((err) => {
                console.log(err);
                res.status(500).send(err.message);
              });
          }
        });
      }
    }
  );
});
app.get("/guest/songs", (req, res) => {
  const {
    page = 1,
    pageSize = 10,
    search,
    artistId,
    tags,
    direction = "desc",
    sortType = 1,
    dateFilter = 4,
    username,
  } = req.query;
  const offset = (page - 1) * pageSize;

  let songs = [];
  let total = 0;
  let totalPages = 0;

  // Construction de la requête SQL en fonction des paramètres
  let query = `
  SELECT songs.*,users.name as user_name,  GROUP_CONCAT(DISTINCT CONCAT(tags.id, ':', tags.name)) as tags
  FROM songs 
  JOIN song_artist ON songs.id = song_artist.song_id 
  JOIN artists ON song_artist.artist_id = artists.id
  LEFT JOIN lyrics ON songs.id = lyrics.song_id
  LEFT JOIN song_tag ON songs.id = song_tag.song_id
  LEFT JOIN users ON songs.user_id = users.id
  LEFT JOIN tags ON song_tag.tag_id = tags.id`;

  let whereClauses = [];
  let params = [];
  /**if (!search) {
    query += ` ORDER BY songs.created_at DESC`;
  }**/
  whereClauses.push(`users.slug = ?`);
  params.push(username);
  if (search) {
    if (req.query.lyrics == 1) {
      whereClauses.push(`(lyrics.lyrics LIKE ?)`);
      params.push(`%${search}%`);
    } else {
      whereClauses.push(`(songs.title LIKE ? OR artists.name LIKE ?)`);
      params.push(`%${search}%`, `%${search}%`);
    }
  }
  if (artistId) {
    whereClauses.push(`artists.id = ?`);
    params.push(artistId);
  }
  /**if (dateFilter) {
    if (dateFilter == 1) {
      whereClauses.push(
        `songs.created_at >= DATE_SUB(NOW(), INTERVAL 24 HOUR)`
      );
    } else if (dateFilter == 2) {
      whereClauses.push(`WEEK(songs.created_at) = WEEK(CURDATE())`);
    } else if (dateFilter == 3) {
      whereClauses.push(`MONTH(songs.created_at) = MONTH(CURDATE())`);
    } else if (dateFilter == 5) {
      whereClauses.push(
        `DATE(songs.created_at) = DATE(DATE_SUB(NOW(), INTERVAL 1 DAY))`
      );
    } else {
      whereClauses.push(`YEAR(songs.created_at) = YEAR(CURDATE())`);
    }
  }**/
  if (tags) {
    let tagList = tags.split(",");
    if (tagList.includes("Tous") || tagList.includes("tous")) {
      tagList = ["tout"];
    }
    const tagPlaceholders = tagList.map(() => "?").join(", ");
    whereClauses.push(`tags.name IN (${tagPlaceholders})`);
    params.push(...tagList);
  }

  if (whereClauses.length > 0) {
    query += ` WHERE ${whereClauses.join(" AND ")}`;
  }
  query += ` AND songs.status = 1 GROUP BY songs.id`;
  /**switch (sort) {
    case "artist":
      query += ` ORDER BY artists.name`;
      break;
    case "title":
      query += ` ORDER BY songs.title`;
      break;
    case "play_count":
      query += ` ORDER BY songs.play_count DESC`;
      break;
    default:
      query += ` ORDER BY songs.created_at DESC`;
    break;
  }**/

  if (direction && sortType) {
    //console.log("dir", sortType);
    if (sortType == 1) {
      query += ` ORDER BY  songs.created_at ${direction}`;
    } else if (sortType == 2) {
      query += ` ORDER BY  songs.title ${direction}`;
    } else if (sortType == 3) {
      query += ` ORDER BY  songs.popularite ${direction}`;
    } else {
      query += ` ORDER BY  songs.created_at desc`;
    }
  }
  let previousMonthYear = null;
  // console.log(query);
  connection.query(
    `SELECT COUNT(*) as total FROM (${query}) as q`,
    params,
    function (err, rows) {
      if (err) {
        console.log(err);
        res.status(500).send(err.message);
      } else {
        total = rows[0].total;
        totalPages = Math.ceil(total / pageSize);
        query += ` LIMIT ? OFFSET ?`;
        params.push(parseInt(pageSize), parseInt(offset));

        connection.query(query, params, function (err, songsResult) {
          if (err) {
            // console.log("eror", err);
            res.status(500).send(err.message);
          } else {
            songs = songsResult;

            // Ajouter les artistes pour chaque chanson
            // Ajouter les artistes et les tags pour chaque chanson
            Promise.all(
              songs.map((song, index) => {
                return new Promise((resolve, reject) => {
                  connection.query(
                    `SELECT artists.id AS artist_id, artists.name AS artist_name FROM song_artist JOIN artists ON song_artist.artist_id = artists.id WHERE song_artist.song_id = ?`,
                    [song.id],
                    function (err, artistsResult) {
                      if (err) {
                        reject(err);
                      } else {
                        const artistNames = artistsResult
                          .map((artist) => artist.artist_name)
                          .join(", ");
                        song.artists = artistNames;
                        connection.query(
                          `SELECT tags.id AS tag_id, tags.name AS tag_name FROM song_tag JOIN tags ON song_tag.tag_id = tags.id WHERE song_tag.song_id = ?`,
                          [song.id],
                          function (err, tagsResult) {
                            if (err) {
                              reject(err);
                            } else {
                              const tagNames = tagsResult
                                .map((tag) => tag.tag_name)
                                .join(", ");
                              song.tags = tagNames;
                              resolve();
                            }
                          }
                        );
                      }
                    }
                  );

                  connection.query(
                    `SELECT artists.id AS artist_id, artists.name AS artist_name FROM song_artist JOIN artists ON song_artist.artist_id = artists.id WHERE song_artist.song_id = ?`,
                    [song.id],
                    function (err, artistsResult) {
                      if (err) {
                        reject(err);
                      } else {
                        const artistNames = artistsResult
                          .map((artist) => artist.artist_name)
                          .join(", ");
                        song.artists = artistNames;

                        connection.query(
                          `SELECT tags.id AS tag_id, tags.name AS tag_name FROM song_tag JOIN tags ON song_tag.tag_id = tags.id WHERE song_tag.song_id = ?`,
                          [song.id],
                          function (err, tagsResult) {
                            if (err) {
                              reject(err);
                            } else {
                              const tagNames = tagsResult
                                .map((tag) => tag.tag_name)
                                .join(", ");
                              song.tags = tagNames;
                              resolve();
                            }
                          }
                        );
                      }
                    }
                  );
                  connection.query(
                    `SELECT artists.*, 
                    IFNULL(total_play_count, 0) AS total_play_count, 
                    COUNT(DISTINCT songs.id) AS song_count, 
                    GROUP_CONCAT(DISTINCT CONCAT(tags.id, ':', tags.name)) AS tags
                    FROM artists 
                    LEFT JOIN artist_tag ON artists.id = artist_tag.artist_id
                    LEFT JOIN tags ON artist_tag.tag_id = tags.id 
                    LEFT JOIN (
                      SELECT artist_id, SUM(songs.popularite) AS total_play_count
                      FROM song_artist
                      LEFT JOIN songs ON song_artist.song_id = songs.id
                      GROUP BY artist_id
                    ) play_counts ON artists.id = play_counts.artist_id
                    LEFT JOIN song_artist ON artists.id = song_artist.artist_id
                    LEFT JOIN songs ON song_artist.song_id = songs.id
                    WHERE artists.id = ? GROUP BY artists.id`,
                    [artistId],
                    function (err, artistsResult) {
                      if (err) {
                        reject(err);
                      } else {
                        if (artistsResult.length > 0) {

                          song.info = {
                            name: artistsResult[0]?.name,
                            img: "",
                            desc: artistsResult[0]?.bio,
                            author: "",
                            play_count: artistsResult[0]?.total_play_count * 1,
                            time: artistsResult[0]?.created_at,
                            total: artistsResult[0]?.song_count,
                          };
                        }
                      }
                    }
                  );
                  const currentDate = new Date(song.created_at);
                  const currentMonthYear = `${currentDate.getFullYear()}-${currentDate.getMonth() + 1}`;
                  song.currentMonthYear = currentMonthYear;
                  if (index === 0) {
                    previousMonthYear = currentMonthYear;
                    song.group = currentMonthYear;
                  } else if (currentMonthYear !== previousMonthYear) {
                    previousMonthYear = currentMonthYear;
                    song.group = currentMonthYear;
                  } else {
                    song.group = "same";
                  }
                });
              })
            )
              .then(() => {
                res
                  .status(200)
                  .json({ songs, totalPages, total, page, pageSize, tags });
              })
              .catch((err) => {
                console.log(err);
                res.status(500).send(err);
              });
          }
        });
      }
    }
  );
});
app.get("/exists/songs", (req, res) => {
  const songmid = req.query.songmid;
  connection.query(
    "SELECT * FROM songs WHERE songmid = ?",
    [songmid],
    function (err, rows, fields) {
      if (err) {
        return res.status(500).send("Error on check exist songs");
      }

      if (rows.length === 0) {
        return res.status(404).json({ exists: false });
      }

      res.status(200).json({ exists: true });
    }
  );
});
app.get("/songs/:id/lyrics", function (req, res) {
  const songId = req.params.id;
  connection.query(
    "SELECT lyrics.lyrics as lyrics,lyrics.remaining,songs.bgtype,songs.particule, songs.styles, songs.background FROM lyrics,songs WHERE  songs.id = lyrics.song_id and  lyrics.song_id = ?",
    [songId],
    function (err, rows, fields) {
      if (err) {
        //console.log(err);
        return res.status(500).send("Erreur lors de la récupération des paroles.");
      }

      if (rows.length === 0) {
        return res.status(404).json({ message: "Parole non trouvée" });
      }

      const lyrics = rows[0].lyrics;
      const remaining = rows[0].remaining;
      const styles = rows[0].styles || {
        fontSize: 16,
        fontFamily: 'Stars',
        align: 'center',
        fillEnabled: true,
        fillActive: 'rgba(255, 0, 0, 1)',
        fillInactive: 'rgba(255, 255, 255, 1)',
        borderActive: 'rgba(255, 0, 0, 1)',
        borderInactive: 'rgba(0, 0, 0, 1)',
        borderActiveWidth: 1,
        borderInActiveWidth: 1,
        lineHeight: 1,
        shadowEnabled: false,
        shadowColor: 'rgba(0, 0, 0, 0.5)',
        shadowBlur: 5,
        strokeEnabled: false,
        stroke: 'rgba(0, 0, 0, 1)',
        strokeWidth: 1,
        backgroundEnabled: true,
        background: {
          fill: 'rgba(0, 0, 0, 1)',
        },
      };
      const background = rows[0].background || 'rgba(0,0,0,1)';
      console.log(rows[0]);
      let tx = rows[0].bgtype || 'color';
      console.log('type', tx);
      res.status(200).json({
        lyrics: lyrics,
        remaining: remaining,
        lookFeel: {
          styles: styles,
          background: background,
          bgtype: tx
        },
        particule: rows[0].particule
      });
    }
  );
});

app.get("/youtube/search", async (req, res) => {
  try {
    let search = await ytsr(string_to_slug(req.query.q), {
      // safeSearch: true,
      limit: 20,
    }).then((result) => {
      let videos = [];
      if (result.items.length > 0) {
        result.items.forEach((video) => {
          videos.push({
            id: video.id,
            original_title: video.name,
            img: video.thumbnail,
            duration: video.duration,
            createdAt: video.uploadedAt,
            author: video.author.name,
            authorImg: video.author.bestAvatar.url,
            views: video.views,
          });
        });
      }
      return videos;
    });
    res.json({ videos: search });
  } catch (error) {
    res.json({
      videos: [],
    });
  }
});

app.get('/youtubex/streams/', async (req, res, next) => {
  let data;
  let filterURL;

  try {
    data = await ytdl.getInfo('https://www.youtube.com/watch?v=' + req.query.videoId);
  } catch (err) {
    next(err);
    return;
  }

  try {
    filterURL = ytdl.chooseFormat(data.formats, {
      filter: 'audioonly',
      quality: 'highest',
    });
    const base64Data = filterURL.toString('base64');
    const buffer = Buffer.from(base64Data, 'base64');
    const arrayBuffer = buffer.buffer;
    res.json(Buffer.from(arrayBuffer));
    
  } catch (err) {
    next(err);
    return;
  }

});
app.get('/servir',async(req,res,next)=> {
  
})

app.get('/youtube/streaming/v3', async (req, res, next) => {
  try {
    var ytUrl = 'https://www.youtube.com/watch?v=' + req.query.videoId;
    const info = await ytdl.getInfo(ytUrl);
    const audioFormat = ytdl.chooseFormat(info.formats, { filter: 'audioonly', quality: 'highest' });
    const audioBuffer = await ytdl.downloadFromInfo(info, audioFormat.url);

    res.json({ audioBuffer });
  } catch (err) {
    console.error(err);
  }
});


app.get("/youtube/streaming/v2/", async (req, res, next) => {
  let data;
  try {
    data = await crawlYoutubeToMp3(
      "https://www.youtube.com/watch?v=" + req.query.videoId
    );
  } catch (err) {
    next(err);
    return;
  }
  res.json({
    url: data,
  });
});
app.get("/tags", (req, res) => {
  try {
    const page = req.query.page ? parseInt(req.query.page) : 1;
    const limit = req.query.limit ? parseInt(req.query.limit) : 10;
    const offset = (page - 1) * limit;
    let dataQuery = "SELECT tags.id, tags.name FROM tags";
    let countQuery =
      "SELECT COUNT(DISTINCT song_tag.tag_id) AS count FROM song_tag";
    countQuery +=
      ' JOIN tags ON song_tag.tag_id = tags.id WHERE tags.name != "tout"';
    if (req.query.show_all && req.query.show_all.toLowerCase() === "true") {
      dataQuery +=
        ' LEFT JOIN song_tag AS st ON tags.id = st.tag_id JOIN songs ON st.song_id = songs.id WHERE songs.id IS NOT NULL AND tags.name != "tout"';
    } else {
      dataQuery +=
        ' LEFT JOIN song_tag AS st ON tags.id = st.tag_id WHERE tags.name != "tout"';
    }
    dataQuery += " GROUP BY tags.id ORDER BY tags.name ASC LIMIT ? OFFSET ?";

    connection.query(countQuery, [], (error, countResult, fields) => {
      if (error) {
        console.error(error);
        res
          .status(500)
          .send("Une erreur est survenue lors de la récupération des tags.");
        return;
      }

      const total = countResult[0].count;

      connection.query(
        dataQuery,
        [limit, offset],
        (error, dataResult, fields) => {
          if (error) {
            console.error(error);
            res
              .status(500)
              .send(
                "Une erreur est survenue lors de la récupération des tags."
              );
            return;
          }

          let dt = dataResult.map((row) => ({
            id: row.id,
            name: row.name === "tout" ? "Tous" : row.name,
          }));

          if (
            req.query.show_all &&
            req.query.show_all.toLowerCase() === "true"
          ) {
            const toutTag = dt.find((tag) => tag.name.toLowerCase() === "tout");

            if (toutTag) {
              dt = [toutTag, ...dt.filter((tag) => tag.id !== toutTag.id)];
            } else {
              dt.unshift({ id: 0, name: "Tous" });
            }

            dt = dt.filter((tag) => tag.id !== null);
          }

          res.json({
            page: page,
            limit: limit,
            total: total,
            tags: dt,
          });
        }
      );
    });
  } catch (error) {
    console.error(error);
    res
      .status(500)
      .send("Une erreur est survenue lors de la récupération des tags.");
  }
});

app.get("/search/tags", (req, res) => {
  try {
    const input = req.query.q;
    const page = req.query.page ? parseInt(req.query.page) : 1;
    const limit = req.query.limit ? parseInt(req.query.limit) : 10;
    const offset = (page - 1) * limit;
    const countQuery =
      "SELECT COUNT(*) AS count FROM tags" +
      (input
        ? ' WHERE name LIKE ? AND name != "tout"'
        : ' WHERE name != "tout"');
    const dataQuery =
      "SELECT * FROM tags" +
      (input
        ? ' WHERE name LIKE ? AND name != "tout"'
        : ' WHERE name != "tout"') +
      " LIMIT ? OFFSET ?";

    connection.query(
      countQuery,
      input ? [`%${input}%`] : [],
      (error, countResult) => {
        if (error) {
          console.error(error);
          res
            .status(500)
            .send("Une erreur est survenue lors de la récupération des tags.");
          return;
        }
        const total = countResult[0].count;
        connection.query(
          dataQuery,
          input ? [`%${input}%`, limit, offset] : [limit, offset],
          (error, dataResult) => {
            if (error) {
              console.error(error);
              res
                .status(500)
                .send(
                  "Une erreur est survenue lors de la récupération des tags."
                );
              return;
            }
            const tags = dataResult.map((row) => ({
              id: row.id,
              name: row.name,
            }));
            res.json({
              page: page,
              limit: limit,
              total: total,
              tags: tags,
            });
          }
        );
      }
    );
  } catch (error) {
    console.error(error);
    res
      .status(500)
      .send("Une erreur est survenue lors de la récupération des tags.");
  }
});

app.get("/popular/songs", (req, res) => {
  connection.query(
    "SELECT * FROM songs WHERE popularite >0 AND songs.status = 1 ORDER BY popularite DESC LIMIT 9",
    [],
    (error, results, fields) => {
      let data = [];
      if (error) {
        res.status(500).send({ error: "Error retrieving popular songs." });
      } else {
        const artistPromises = results.map((el, index) => {
          data[index] = { ...el };
          return new Promise((resolve, reject) => {
            connection.query(
              `SELECT artists.id AS artist_id, artists.name AS artist_name FROM song_artist JOIN artists ON song_artist.artist_id = artists.id WHERE song_artist.song_id = ?`,
              [el.id],
              function (err, artistsResult) {
                if (err) {
                  reject(err);
                } else {
                  const artistNames = artistsResult
                    .map((artist) => artist.artist_name)
                    .join(", ");

                  data[index].artists = artistNames;
                  resolve();
                }
              }
            );
          });
        });
        Promise.all(artistPromises)
          .then(() => {
            res.send(data);
          })
          .catch((err) => {
            console.error(err);
          });
      }
    }
  );
});
// Endpoint pour incrémenter la popularité d'une musique
app.post("/songs/popularity/:id", (req, res) => {
  const id = req.params.id;
  const sql = "UPDATE songs SET popularite = popularite + 1 WHERE id = ?";
  connection.query(sql, [id], (err, result) => {
    if (err) {
      console.error(err);
      res.sendStatus(500);
    } else {
      console.log(`Popularité de la musique avec l'ID ${id} incrémentée`);
      res.sendStatus(200);
    }
  });
});

app.get('/proxy-image', (req, res) => {
  const songmid = req.query.songmid;
  const imageUrl = `https://i.ytimg.com/vi/${songmid}/hqdefault.jpg`;

  const options = {
    url: imageUrl,
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/108.0.5359.125 Safari/537.36'
    }
  };

  request(options, (error, response, body) => {
    if (error) {
      console.error(error);
      res.sendFile('img/default.png', { root: __dirname });
      res.status(500);
      return;
    }

    if (response.statusCode !== 200) {
      res.sendFile('img/default.png', { root: __dirname });
      res.status(response.statusCode);
      return;
    }

    res.setHeader('Content-Type', response.headers['content-type']);
    res.send(body);
  });
});


function isMusicDownloaded(videoId) {
  const audioPath = path.join(__dirname, 'audios', `${videoId}.mp3`);
  return fs.existsSync(audioPath);
}

function isHLSAvailable(videoId) {
  const hlsPath = path.join(__dirname, 'audios', 'chunks', videoId, `${videoId}.m3u8`);
  return fs.existsSync(hlsPath);
}
async function transformToHLS(audioPath, videoId) {
  const dest = path.join(__dirname, 'audios', 'chunks', videoId);
  if (!fs.existsSync(dest)) {
    fs.mkdirSync(dest, { recursive: true });
  }

  const cmd = `ffmpeg -i "${audioPath}" -profile:v baseline -level 3.0 -s 640x360 -start_number 0 -hls_time 10 -hls_list_size 0 -f hls "${dest}/${videoId}.m3u8"`;
  
  try {
    const { stdout, stderr } = await exec(cmd);
    if (stdout) console.log(stdout);
    if (stderr) console.error(stderr);
  } catch (error) {
    console.error('Error during HLS transformation:', error);
    throw error;
  }
}
app.get('/youtube/stream', async (req, res) => {
  const videoId = req.query.videoId;
  const audioPath = path.join(__dirname, 'audios', `${videoId}.mp3`);

  if (isMusicDownloaded(videoId)) {
    if (isHLSAvailable(videoId)) {
      res.json({
        url: `${process.env.WEB_HOST_API}/audios/chunks/${videoId}/${videoId}.m3u8`
      });
    } else {
      try {
        await transformToHLS(audioPath, videoId);
        res.json({
          url: `${process.env.WEB_HOST_API}/audios/chunks/${videoId}/${videoId}.m3u8`
        });
      } catch (error) {
        res.json({
          error: "Une erreur s'est produite lors de la transformation en HLS"
        });
      }
    }
  } else {
    const y = new Ymp3();
    y.Download(`https://www.youtube.com/watch?v=${videoId}`)
      .then(async () => {
        try {
          await transformToHLS(audioPath, videoId);
          res.json({
            url: `${process.env.WEB_HOST_API}/audios/chunks/${videoId}/${videoId}.m3u8`
          });
        } catch (error) {
          res.json({
            error: "Une erreur s'est produite lors de la transformation en HLS"
          });
        }
      })
      .catch(() => {
        res.json({
          error: "Une erreur s'est produite lors du téléchargement"
        });
      });

    y.on('finish', async function (fileName) {
      try {
        await transformToHLS(fileName, videoId);
        res.json({
          url: `${process.env.WEB_HOST_API}/audios/chunks/${videoId}/${videoId}.m3u8`
        });
      } catch (error) {
        res.json({
          error: "Une erreur s'est produite lors de la transformation en HLS"
        });
      }
    });
  }
});

app.get('/comments', (req, res) => {
  const targetId = parseInt(req.query.target);
  const page = req.query.page ? parseInt(req.query.page) : 1;
  const limit = req.query.limit ? parseInt(req.query.limit) : 10;
  const offset = (page - 1) * limit;
  connection.query('SELECT comment.*, users.name as username, users.photo as avatar FROM comment,users WHERE comment.shared_by = users.id AND comment.target= ? ', [targetId], (err, results) => {
    if (err) {
      console.error('Erreur lors de la récupération des commentaires :', err);
      res.status(500).json({ error: 'Erreur lors de la récupération des commentaires' });
      return;
    }
    res.json(results);
  });
});
app.post('/comments', authenticateUser, (req, res) => {
  if (!req.user.id) {
    return res.status(401).json({
      message: "Vous devez être connecté pour effectuer cette action.",
    });
  }
  const userId = req.user.id;
  const { content, parent, target } = req.body;
  connection.query('INSERT INTO comment (content, parent, target, shared_by) VALUES (?, ?, ?, ?)', [content, parent, target, userId], (err, result) => {
    if (err) {
      console.error('Erreur lors de la création du commentaire :', err);
      res.status(500).json({ error: 'Erreur lors de la création du commentaire' });
      return;
    }

    res.json({
      id: result.insertId,
      content,
      parent,
      target,
      shared_by: userId,
      created_at: new Date()
    });
  });
});

app.get('/comments/:id', (req, res) => {
  const commentId = req.params.id;
  connection.query('SELECT * FROM comment WHERE id = ?', [commentId], (err, results) => {
    if (err) {
      console.error('Erreur lors de la récupération du commentaire :', err);
      res.status(500).json({ error: 'Erreur lors de la récupération du commentaire' });
      return;
    }
    if (results.length === 0) {
      res.status(404).json({ error: 'Commentaire non trouvé' });
      return;
    }
    res.json(results[0]);
  });
});
app.put('/comments/:id', authenticateUser, (req, res) => {
  auten
  if (!req.user.id) {
    return res.status(401).json({
      message: "Vous devez être connecté pour effectuer cette action.",
    });
  }
  const commentId = req.params.id;
  const { content } = req.body;
  connection.query('UPDATE comment SET content = ? WHERE id = ?', [content, commentId], (err, result) => {
    if (err) {
      console.error('Erreur lors de la mise à jour du commentaire :', err);
      res.status(500).json({ error: 'Erreur lors de la mise à jour du commentaire' });
      return;
    }
    res.json({
      id: commentId,
      content
    });
  });
});

app.delete('/comments/:id', authenticateUser, (req, res) => {

  if (!req.user.id) {
    return res.status(401).json({
      message: "Vous devez être connecté pour effectuer cette action.",
    });
  }
  const commentId = req.params.id;
  connection.query('DELETE FROM comment WHERE id = ?', [commentId], (err, result) => {
    if (err) {
      console.error('Erreur lors de la suppression du commentaire :', err);
      res.status(500).json({ error: 'Erreur lors de la suppression du commentaire' });
      return;
    }
    res.json({ message: 'Commentaire supprimé avec succès' });
  });
});
app.post('/notifications', authenticateUser, (req, res) => {
  const { postId, commentId, replyId, type, from, isUndo } = req.body;

  let sql = 'SELECT * FROM notifications WHERE postId = ?';
  const values = [postId];

  if (type === notificationTypes.COMMENT_MY_POST) {
    sql += ' AND commentId = ? AND replyId = ?';
    values.push(commentId, 0);
  } else if (type === notificationTypes.REPLY_MY_COMMENT) {
    sql += ' AND replyId = ?';
    values.push(replyId);
  }

  connection.query(sql, values, (err, results) => {
    if (err) {
      return res.status(500).json({ error: 'Erreur lors de la récupération des notifications' });
    }

    if (results.length === 0) {
      return res.status(404).json({ error: 'Aucune notification trouvée' });
    }

    const targetNotification = results[0];
    const notificationId = targetNotification.id;

    if (isUndo) {
      // Supprimer l'entrée correspondante dans la table notification_froms
      connection.query('DELETE FROM notification_froms WHERE notificationId = ? AND userId = ?', [notificationId, from], (err, deleteResult) => {
        if (err) {
          return res.status(500).json({ error: 'Erreur lors de la suppression de la relation dans notification_froms' });
        }
        // Supprimer la notification si elle n'a plus de destinataires
        if (deleteResult.affectedRows > 0) {
          updateNotification(notificationId);
        }
        res.status(200).json({ notifications: results });
      });
    } else {
      // Insérer une nouvelle entrée dans la table notification_froms
      connection.query('INSERT INTO notification_froms (notificationId, userId) VALUES (?, ?)', [notificationId, from], (err, insertResult) => {
        if (err) {
          return res.status(500).json({ error: 'Erreur lors de l\'insertion de la relation dans notification_froms' });
        }
        updateNotification(notificationId);
        res.status(200).json({ notifications: results });
      });
    }
  });
});

function updateNotification(notificationId) {
  connection.query('SELECT COUNT(*) AS count FROM notification_froms WHERE notificationId = ?', [notificationId], (err, countResult) => {
    if (err) {
      console.error('Erreur lors de la récupération du nombre de destinataires pour la notification', err);
    } else {
      const count = countResult[0].count;
      if (count === 0) {
        connection.query('DELETE FROM notifications WHERE id = ?', [notificationId], (err, deleteResult) => {
          if (err) {
            console.error('Erreur lors de la suppression de la notification', err);
          }
        });
      } else {
        connection.query('UPDATE notifications SET seen = ?, froms = ? WHERE id = ?', [seenTypes.NOTSEEN, count, notificationId], (err, updateResult) => {
          if (err) {
            console.error('Erreur lors de la mise à jour de la notification', err);
          }
        });
      }
    }
  });
}

server.listen(8100, () => {
  console.log("Le serveur écoute sur le port 8100");
});
module.exports = { app, connection };
