const express = require("express");
const bodyParser = require("body-parser");
const mysql = require("mysql2");
const bcrypt = require("bcrypt");
const ytdl = require("ytdl-core");
const ytsr = require("@distube/ytsr");
const jwt = require("jsonwebtoken");
const fs = require('fs');
const path = require('path');
const app = express();
const http = require("http");
const Ymp3 = require('./libs/streams/index');
const server = http.createServer(app);
const io = require("socket.io")(server, {
  cors: {
    origin: "*",
  },
});
const jsdiff = require("diff");
const nodemailer = require("nodemailer");
const cors = require("cors");
const multer = require("multer");
require("dotenv").config();
const crypto = require("crypto");
const puppeteer = require("puppeteer");
const MAX_FAILED_LOGIN_ATTEMPTS = 5;
const BLOCKED_DURATION_SECONDS = 30;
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

const connection = mysql.createConnection({
  host: "localhost",
  user: "root",
  password: "password",
  database: "tiakalo",
});

connection.connect((err) => {
  if (err) {
    // console.log(`Error connecting to database: ${err}`);
    return;
  }

  // console.log('Connected to database successfully!');
});
const transporter = nodemailer.createTransport({
  host: "0.0.0.0", // votre serveur SMTP
  port: 1025, // le port SMTP
  secure: false, // true si le port est 465, false si le port est 587
  auth: {
    user: "", // votre nom d'utilisateur SMTP
    pass: "", // votre mot de passe SMTP
  },
  tls: {
    rejectUnauthorized: false, // true si votre serveur SMTP utilise un certificat SSL/TLS valide, false sinon
  },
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

// Fonction qui attend que l'élément avec le sélecteur donné existe
function waitForElement(selector, $) {
  return new Promise((resolve) => {
    const intervalId = setInterval(() => {
      const element = $(selector);
      if (element.length > 0) {
        clearInterval(intervalId);
        resolve();
      }
    }, 100);
  });
}

// Vérifier si l'utilisateur a un rôle spécifique
function hasRole(req, roleName) {
  const user = req.user;
  return user && user.role === roleName;
}

// Vérifier si l'utilisateur a une autorisation spécifique
function hasPermission(req, permissionName) {
  const user = req.user;
  return user && user.permissions && user.permissions.includes(permissionName);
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
        res.status(500).json({ error: "Server error" });
      } else if (results.length === 0) {
        res.status(401).json({ error: "User not found" });
      } else {
        const suspendedUntil = results[0].suspended_until;
        if (suspendedUntil && new Date(suspendedUntil) > new Date()) {
          res.status(403).json({ error: "User is suspended" });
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

// Fonction pour fusionner les versions des paroles
async function mergeLyricsVersions(oldLyrics, newLyrics) {
  // Créer une copie de la nouvelle version
  let mergedLyrics = Object.assign({}, newLyrics);

  // Parcourir toutes les propriétés de l'ancienne version
  for (let prop in oldLyrics) {
    // Si la propriété existe dans la nouvelle version, fusionner les valeurs
    if (mergedLyrics.hasOwnProperty(prop)) {
      // Si les valeurs sont différentes, conserver la plus récente
      if (oldLyrics[prop] !== mergedLyrics[prop]) {
        let oldTimestamp = new Date(oldLyrics["created_at"]).getTime();
        let newTimestamp = new Date(mergedLyrics["created_at"]).getTime();
        if (newTimestamp > oldTimestamp) {
          mergedLyrics[prop] = oldLyrics[prop];
        }
      }
    } else {
      // Si la propriété n'existe pas dans la nouvelle version, la copier
      mergedLyrics[prop] = oldLyrics[prop];
    }
  }

  // Retourner la version fusionnée
  return mergedLyrics;
}
function generateRandomCode() {
  // Générer un nombre aléatoire entre 0 et 9999
  const code = Math.floor(Math.random() * 10000);

  // Ajouter des zéros au début du code pour avoir toujours 4 chiffres
  return code.toString().padStart(4, "0");
}

function findDifferenceIndex(text1, text2) {
  const minLength = Math.min(text1.length, text2.length);
  let index = 0;

  while (index < minLength && text1[index] === text2[index]) {
    index++;
  }

  if (index === minLength) {
    return -1;
  }

  return index;
}

const authenticateUser = (req, res, next) => {
  const authHeader = req.headers.authorization;
  const token = authHeader && authHeader.split(" ")[1];

  if (token == null)
    return res.status(401).json({ message: "Authorization header missing" });
  // Vérifier que le token est valide

  jwt.verify(token, process.env.JWT_SECRET, (err, user) => {
    if (err) return res.status(403).json({ message: "Token invalide" });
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

    if (dateFilter) {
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
    }
    if (input) {
      whereClauses.push(`(artists.name LIKE ? )`);
      params.push(`%${input}%`);
    }
    if (!showAll) {
      whereClauses.push(`songs.id IS NOT NULL`);
    }

    if (tags) {
      console.log("tags", tags);
      let tagList = tags.split(",");
      console.log("tagsList", tagList);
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
          res.status(500).send("Error retrieving songs");
        } else {
          total = rows[0].total;
          totalPages = Math.ceil(total / pageSize);
          query += ` LIMIT ? OFFSET ?`;
          params.push(parseInt(pageSize), parseInt(offset));

          connection.query(query, params, function (err, result) {
            if (err) {
              // console.log("eror", err);
              res.status(500).send("Error retrieving songs");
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
      .send("Une erreur est survenue lors de la récupération des tags.");
  }
});
app.post("/songs", authenticateUser, (req, res) => {
  const userId = req.user.id;
  const song = {
    title: req.body.title,
    img: req.body.img,
    songmid: req.body.songmid,
    youtube: req.body.youtube,
    duration: req.body.duration,
    user_id: userId,
    status: "",
  };
  const lyrics = req.body.lyrics;
  const artistNames = req.body.artist_names;
  const tagNames = req.body.tag_names;
  let artistIds = [];
  connection.beginTransaction((err) => {
    if (err) throw err;

    connection.query(
      "INSERT INTO songs SET ?",
      song,
      (error, results, fields) => {
        if (error) {
          return connection.rollback(() => {
            throw error;
          });
        }

        const songId = results.insertId;
        const songLyric = {
          song_id: songId,
          lyrics: lyrics,
        };

        connection.query(
          "INSERT INTO lyrics SET ?",
          songLyric,
          (error, results, fields) => {
            if (error) {
              return connection.rollback(() => {
                throw error;
              });
            }

            const lyricId = results.insertId;

            // Boucle pour insérer chaque artiste collaborateur dans la table song_artist
            for (let i = 0; i < artistNames.length; i++) {
              const artistName = artistNames[i];

              connection.query(
                "SELECT * FROM artists WHERE name = ?",
                [artistName],
                (error, results, fields) => {
                  if (error) {
                    return connection.rollback(() => {
                      throw error;
                    });
                  }

                  if (results.length === 0) {
                    // si l'artiste n'existe pas, l'ajouter à la base de données
                    const artist = {
                      name: artistName,
                    };

                    connection.query(
                      "INSERT INTO artists SET ?",
                      artist,
                      (error, results, fields) => {
                        if (error) {
                          return connection.rollback(() => {
                            throw error;
                          });
                        }
                        const artistId = results.insertId; // récupérer l'ID de l'artiste inséré
                        artistIds.push(artistId);
                        const songArtist = {
                          song_id: songId,
                          artist_id: artistId,
                        };
                        connection.query(
                          "INSERT INTO song_artist SET ?",
                          songArtist,
                          (error, results, fields) => {
                            if (error) {
                              return connection.rollback(() => {
                                throw error;
                              });
                            }
                          }
                        );

                        connection.query(
                          "SELECT id FROM tags WHERE name = ?",
                          ["tout"],
                          (error, results, fields) => {
                            if (error) {
                              return connection.rollback(() => {
                                throw error;
                              });
                            }

                            const toutTagId = results[0].id;
                            connection.query(
                              "SELECT * FROM artist_tag WHERE artist_id = ? AND tag_id = ?",
                              [artistId, toutTagId],
                              (error, results, fields) => {
                                if (error) {
                                  return connection.rollback(() => {
                                    throw error;
                                  });
                                }
                                if (results.length === 0) {
                                  connection.query(
                                    "INSERT INTO artist_tag SET ?",
                                    {
                                      artist_id: artistId,
                                      tag_id: toutTagId,
                                    },
                                    (error, results, fields) => {
                                      if (error) {
                                        return connection.rollback(() => {
                                          throw error;
                                        });
                                      }
                                      console.log(
                                        'Link between artist and "tout" tag created successfully'
                                      );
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
                    // si l'artiste existe, ajouter le lien avec le morceau
                    const artistId = results[0].id;
                    artistIds.push(artistId);
                    const songArtist = {
                      song_id: songId,
                      artist_id: artistId,
                    };

                    connection.query(
                      "INSERT INTO song_artist SET ?",
                      songArtist,
                      (error, results, fields) => {
                        if (error) {
                          return connection.rollback(() => {
                            throw error;
                          });
                        }
                      }
                    );

                    // tags

                    connection.query(
                      "SELECT id FROM tags WHERE name = ?",
                      ["tout"],
                      (error, results, fields) => {
                        if (error) {
                          return connection.rollback(() => {
                            throw error;
                          });
                        }

                        const toutTagId = results[0].id;

                        connection.query(
                          "SELECT * FROM artist_tag WHERE artist_id = ? AND tag_id = ?",
                          [artistId, toutTagId],
                          (error, results, fields) => {
                            if (error) {
                              return connection.rollback(() => {
                                throw error;
                              });
                            }
                            if (results.length === 0) {
                              connection.query(
                                "INSERT INTO artist_tag SET ?",
                                {
                                  artist_id: artistId,
                                  tag_id: toutTagId,
                                },
                                (error, results, fields) => {
                                  if (error) {
                                    return connection.rollback(() => {
                                      throw error;
                                    });
                                  }
                                  console.log(
                                    'Link between artist and "tout" tag created successfully'
                                  );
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
            /**connection.query(
              "SELECT * FROM tags WHERE name = ?",
              ["tout"],
              (error, results, fields) => {
                if (error) {
                  return connection.rollback(() => {
                    throw error;
                  });
                }

                if (results.length === 0) {
                  // si le tag n'existe pas, l'ajouter à la base de données
                  const tag = {
                    name: "tout",
                  };
                  connection.query(
                    "INSERT INTO tags SET ?",
                    tag,
                    (error, results, fields) => {
                      if (error) {
                        return connection.rollback(() => {
                          throw error;
                        });
                      }
                      console.log('Tag "tout" created successfully');
                    }
                  );
                }
              }
            );**/
            connection.query(
              "SELECT id FROM tags WHERE name = ?",
              ["tout"],
              (error, results, fields) => {
                if (error) {
                  return connection.rollback(() => {
                    throw error;
                  });
                }

                const toutTagId = results[0].id;

                const songTag = {
                  song_id: songId,
                  tag_id: toutTagId,
                };

                connection.query(
                  "INSERT INTO song_tag SET ?",
                  songTag,
                  (error, results, fields) => {
                    if (error) {
                      return connection.rollback(() => {
                        throw error;
                      });
                    }
                    console.log(
                      'Link between song and "tout" tag created successfully'
                    );
                  }
                );
              }
            );

            // Boucle pour insérer chaque tag dans la table song_tag
            for (let i = 0; i < tagNames.length; i++) {
              const tagName = tagNames[i];

              connection.query(
                "SELECT * FROM tags WHERE name = ?",
                [tagName],
                (error, results, fields) => {
                  if (error) {
                    return connection.rollback(() => {
                      throw error;
                    });
                  }

                  if (results.length === 0) {
                    // si le tag n'existe pas, l'ajouter à la base de données
                    const tag = {
                      name: tagName,
                    };
                    connection.query(
                      "INSERT INTO tags SET ?",
                      tag,
                      (error, results, fields) => {
                        if (error) {
                          return connection.rollback(() => {
                            throw error;
                          });
                        }

                        const tagId = results.insertId; // récupérer l'ID du tag inséré

                        const songTag = {
                          song_id: songId,
                          tag_id: tagId,
                        };

                        connection.query(
                          "INSERT INTO song_tag SET ?",
                          songTag,
                          (error, results, fields) => {
                            if (error) {
                              return connection.rollback(() => {
                                throw error;
                              });
                            }
                          }
                        );
                        for (let a = 0; a < artistIds.length; a++) {
                          connection.query(
                            "SELECT * FROM artist_tag WHERE artist_id = ? AND tag_id = ?",
                            [artistIds[a], tagId],
                            (error, results, fields) => {
                              if (error) {
                                return connection.rollback(() => {
                                  throw error;
                                });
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
                                      return connection.rollback(() => {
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

                    connection.query(
                      "INSERT INTO song_tag SET ?",
                      songTag,
                      (error, results, fields) => {
                        if (error) {
                          return connection.rollback(() => {
                            throw error;
                          });
                        }
                      }
                    );
                    for (let a = 0; a < artistIds.length; a++) {
                      connection.query(
                        "SELECT * FROM artist_tag WHERE artist_id = ? AND tag_id = ?",
                        [artistIds[a], tagId],
                        (error, results, fields) => {
                          if (error) {
                            return connection.rollback(() => {
                              throw error;
                            });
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
                                  return connection.rollback(() => {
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

            connection.commit((err) => {
              if (err) {
                return connection.rollback(() => {
                  throw err;
                });
              }

              console.log("Song created successfully");
              res.status(201).json({
                message: "Song created successfully",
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
    user_id: userId,
    status: "",
  };
  const lyrics = req.body.lyrics;
  const artistNames = req.body.artist_names; // tableau des noms d'artistes collaborateurs
  const tagNames = req.body.tag_names; // tableau des noms de tags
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
          [{ lyrics }, songId],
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
  connection.query("SELECT * FROM songs WHERE id = ?", songId, (err, songs) => {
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

// Endpoint pour récupérer le profil de l'utilisateur courant
app.get("/me", authenticateUser, checkIfSuspended, (req, res) => {
  const userId = req.user.id;
  // console.log(userId);
  connection.execute(
    "SELECT id,name as username,email,photo FROM users WHERE id = ?",
    [userId],
    (error, results, fields) => {
      if (error) {
        console.error(error);
        res.status(500).json({ error: "Server error" });
      } else {
        // console.log("res", results);
        res.json(results[0]);
      }
    }
  );
});

app.put("/me", authenticateUser, (req, res) => {
  const userId = req.user.id;
  //console.log('userId', userId);
  const { name, email } = req.body;

  // Vérifier que le nom et l'email sont fournis
  if (!name || !email) {
    return res.status(400).json({ error: "Le nom et l'email sont requis." });
  }

  // Mettre à jour les informations de l'utilisateur dans la base de données
  connection.execute(
    "UPDATE users SET name = ?, email = ? WHERE id = ?",
    [name, email, userId],
    (error, results, fields) => {
      if (error) {
        console.error(error);
        res.status(500).json({
          error:
            "Une erreur est survenue lors de la mise à jour des informations de compte.",
        });
      } else {
        // Générer un token JWT valide avec les informations d'identification de l'utilisateur
        const accessToken = jwt.sign(
          { id: userId, email: email, username: name, photo: req.user.photo },
          process.env.JWT_SECRET,
          { expiresIn: "15m" }
        );
        res.status(200).json({
          token: accessToken,
          message:
            "Les informations de compte ont été mises à jour avec succès.",
        });
      }
    }
  );
});

// Endpoint pour suspendre un utilisateur pour une certaine durée
app.post("/user/:id/suspend", (req, res) => {
  const userId = req.params.id;
  const { suspendedUntil } = req.body;

  connection.execute(
    "UPDATE users SET suspended_until = ? WHERE id = ?",
    [suspendedUntil, userId],
    (error, results, fields) => {
      if (error) {
        console.error(error);
        res.status(500).json({ error: "Server error" });
      } else if (results.affectedRows === 0) {
        res.status(404).json({ error: "User not found" });
      } else {
        res.status(200).json({ message: "User suspended successfully" });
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
  const photo = "https://ui-avatars.com/api/?name=" + username;
  const verificationCode = generateRandomCode();

  // Vérifier si l'utilisateur existe déjà
  connection.query(
    "SELECT * FROM users WHERE email = ?",
    [email],
    (error, results, fields) => {
      if (error) {
        console.error(error);
        res.status(500).json({ message: "Server error" });
      } else if (results.length > 0) {
        // L'utilisateur existe déjà, retourner une erreur
        res
          .status(409)
          .json({ message: "User with this email already exists", code: 409 });
      } else if (password !== confirmPassword) {
        // Les mots de passe ne correspondent pas, retourner une erreur
        res.status(400).json({ message: "Passwords don't match", code: 400 });
      } else {
        // L'utilisateur n'existe pas encore, hash le mot de passe
        bcrypt.hash(password, 10, (err, hash) => {
          if (err) {
            console.error(err);
            res.status(500).json({ message: "Server error", code: 500 });
          } else {
            // Ajouter l'utilisateur à la base de données
            const expirationDate = new Date(); // Récupérer la date actuelle
            //  expirationDate.setMinutes(expirationDate.getMinutes() + 10); // Ajouter 10 minutes à la date actuelle
            expirationDate.setMinutes(expirationDate.getMinutes() + 10); // Ajouter 10 minutes à la date actuelle

            connection.query(
              "INSERT INTO users (name, email, photo, password, is_verified, verification_token,verification_token_expires_at) VALUES (?, ?, ?, ?, ?, ?,?)",
              [
                username,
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
                  res.status(500).json({ message: "Server error", code: 500 });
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
                        .json({ message: "Server error", code: 500 });
                    } else {
                      res.status(200).json({
                        message: `Un email de vérification a été envoyé à l'adresse ${email}. Veuillez cliquer sur le lien dans l'email pour vérifier votre compte.`,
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
  console.log("code", code);
  // Vérifier si le code de vérification est correct
  connection.query(
    "SELECT * FROM users WHERE verification_token = ?  AND verification_token_expires_at > NOW()",
    [code],
    (error, results) => {
      if (error) {
        console.error("error verification token", error);
        res.status(500).json({ error: "Server error" });
      } else if (results.length === 0) {
        // Le code de vérification est incorrect
        res.status(400).json({ message: "Code de vérification incorrect" });
      } else {
        // Mettre à jour le champ is_verified pour l'utilisateur
        const user = results[0];
        const now = new Date();

        if (user.verification_token_expires_at < now) {
          // Générer un nouveau code d'activation et le stocker dans la base de données
          const newCode = generateRandomCode(4);
          connection.query(
            "UPDATE users SET verification_token = ?, verification_token_expires_at = DATE_ADD(NOW(), INTERVAL 1 HOUR) WHERE id = ?",
            [newCode, user.id],
            (error, results, fields) => {
              if (error) throw error;

              // Envoyer le nouveau code de  à l'utilisateur par e-mail
              const mailOptions = {
                to: email,
                subject: "Vérification de compte",
                text: `Votre code de vérification est : ${newCode}`,
              };
              transporter.sendMail(mailOptions, (error, info) => {
                if (error) throw error;
                //      console.log('Code de verification envoyé :', newCode);
              });
              return res.status(404).json({
                message:
                  "The verification has expired. A new code has been sent to your email.",
              });
            }
          );
        }
        connection.query(
          "UPDATE users SET is_verified = true, verification_token_expires_at= null WHERE id = ?",
          [user.id],
          (error, results) => {
            if (error) {
              console.error("is_verified users", error);
              res.status(500).json({ message: "Server error" });
            } else {
              // Comparer le mot de passe entré avec le mot de passe stocké hashé
              bcrypt.compare(password, user.password, (err, result) => {
                if (err) {
                  console.error("error compare mdp", err);
                  res.status(500).send("Erreur serveur");
                }
                if (!result && !user.is_blocked) {
                  res.status(401).json({
                    message: "L'email ou le mot de passe est incorrect.",
                  });
                  // Incrémenter le compteur de tentatives de connexion infructueuses
                  connection.query(
                    "UPDATE users SET failed_login_attempts = failed_login_attempts + 1 WHERE id = ?",
                    user.id,
                    (error, results, fields) => {
                      console.log("error failed_login_attempts", error);
                      if (error) res.status(500).send("Erreur serveur");

                      // Si le nombre de tentatives de connexion infructueuses dépasse le seuil, bloquer le compte
                      if (
                        user.failed_login_attempts >= MAX_FAILED_LOGIN_ATTEMPTS
                      ) {
                        connection.query(
                          "UPDATE users SET is_blocked = true WHERE id = ?",
                          user.id,
                          (error, results, fields) => {
                            console.log("is_blocked", error);
                            if (error) res.status(500).send("Erreur serveur");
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
                      "Account suspended until " +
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
                      console.log("error is_blocked", error);
                      if (error) res.status(500).send("Erreur serveur");
                    }
                  );
                  // Générer un token JWT valide avec les informations d'identification de l'utilisateur
                  const accessToken = jwt.sign(
                    {
                      id: user.id,
                      email: user.email,
                      username: user.name,
                      photo: user.photo,
                    },
                    process.env.JWT_SECRET,
                    { expiresIn: "15m" }
                  );
                  const refreshToken = jwt.sign(
                    {
                      id: user.id,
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
                      console.log("error refresh token", error);
                      if (error) res.status(500).send("Erreur serveur");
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

  // Vérifier si l'utilisateur existe
  connection.query(
    "SELECT * FROM users WHERE email = ?",
    email,
    (error, results) => {
      if (error) throw error;

      if (results.length === 0) {
        // L'utilisateur n'existe pas
        return res.status(404).json({ message: "L'utilisateur n'existe pas" });
      }
      const user = results[0];
      // Générer un nouveau code de réinitialisation
      const newCode = generateRandomCode(); // Générer un code aléatoire de 4 chiffres
      const expirationDate = new Date(); // Récupérer la date actuelle
      //  expirationDate.setMinutes(expirationDate.getMinutes() + 10); // Ajouter 10 minutes à la date actuelle
      expirationDate.setMinutes(expirationDate.getMinutes() + 10); // Ajouter 10 minutes à la date actuelle

      // Insérer le nouveau code de réinitialisation dans la base de données
      connection.query(
        "UPDATE users SET verification_token = ?, verification_token_expires_at = DATE_ADD(NOW(), INTERVAL 1 HOUR) WHERE id = ?",
        [newCode, user.id],
        (error, results, fields) => {
          if (error) throw error;

          // Envoyer le nouveau code de  à l'utilisateur par e-mail
          const mailOptions = {
            to: email,
            subject: "Vérification de compte",
            text: `Votre code de vérification est : ${newCode}`,
          };
          transporter.sendMail(mailOptions, (error, info) => {
            if (error) throw error;
            //      console.log('Code de verification envoyé :', newCode);
          });
          return res.status(404).json({
            message: "A new code has been sent to your email.",
          });
        }
      );
    }
  );
});
app.post("/login", (req, res) => {
  const { email, password } = req.body;
  console.log(req.body);
  // Vérifier si l'utilisateur existe dans la base de données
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

        // Comparer le mot de passe entré avec le mot de passe stocké hashé
        bcrypt.compare(password, user.password, (err, result) => {
          if (err) res.status(500).send("Erreur serveur");
          if (!result && !user.is_blocked) {
            // Incrémenter le compteur de tentatives de connexion infructueuses
            connection.query(
              "UPDATE users SET failed_login_attempts = failed_login_attempts + 1 WHERE id = ?",
              user.id,
              (error, results, fields) => {
                if (error) res.status(500).send("Erreur serveur");

                // Si le nombre de tentatives de connexion infructueuses dépasse le seuil, bloquer le compte temporairement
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
            // Vérifier si le compte est bloqué temporairement
            console.log(new Date(user.blocked_until), new Date());
            if (new Date(user.blocked_until) > new Date()) {
              const timeLeft = Math.floor(
                (new Date(user.blocked_until) - new Date()) / 1000
              );
              res.status(401).json({
                message:
                  "Le compte est bloqué temporairement pour " +
                  timeLeft +
                  " secondes.",
                blockedUntil: timeLeft,
              });
            } else {
              // Débloquer le compte si le temps de blocage est écoulé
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
                "Account suspended until " +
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
            // Générer un token JWT valide avec les informations d'identification de l'utilisateur
            const accessToken = jwt.sign(
              {
                id: user.id,
                email: user.email,
                username: user.name,
                photo: user.photo,
              },
              process.env.JWT_SECRET,
              { expiresIn: "15m" }
            );
            const refreshToken = jwt.sign(
              {
                id: user.id,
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
                if (error) res.status(500).send("Erreur serveur");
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
});

app.post("/refresh-token", (req, res) => {
  const { refreshToken } = req.body;
  // console.log("call refresh  token api", refreshToken);
  // Vérifier si le refresh token est valide
  console.log(req.body);
  jwt.verify(refreshToken, process.env.REFRESH_TOKEN_SECRET, (err, user) => {
    if (err) {
      return res.sendStatus(403);
    }

    // Vérifier si le refresh token correspond à l'utilisateur en base de données
    connection.query(
      "SELECT * FROM users WHERE id = ? AND refresh_token = ?",
      [user.id, refreshToken],
      (error, results, fields) => {
        if (error) throw error;
        if (!results) {
          return res.sendStatus(403);
        } else {
          // Générer un nouveau token JWT valide avec les informations d'identification de l'utilisateur
          const token = jwt.sign(
            {
              id: user.id,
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

  // Vérifier si l'utilisateur existe
  connection.query(
    "SELECT * FROM users WHERE email = ?",
    email,
    (error, results) => {
      if (error) throw error;

      if (results.length === 0) {
        // L'utilisateur n'existe pas
        return res.status(404).json({ message: "L'utilisateur n'existe pas" });
      }

      // Générer un nouveau code de réinitialisation
      const code = generateRandomCode(); // Générer un code aléatoire de 4 chiffres
      const expirationDate = new Date(); // Récupérer la date actuelle
      //  expirationDate.setMinutes(expirationDate.getMinutes() + 10); // Ajouter 10 minutes à la date actuelle
      expirationDate.setMinutes(expirationDate.getMinutes() + 10); // Ajouter 10 minutes à la date actuelle

      // Insérer le nouveau code de réinitialisation dans la base de données
      connection.query(
        "INSERT INTO password_reset_tokens SET ?",
        { email, code, expires_at: expirationDate },
        (error, results) => {
          if (error) throw error;

          // Envoyer le code de réinitialisation par e-mail
          const mailOptions = {
            to: email,
            subject: "Réinitialisation de mot de passe",
            text: `Votre code de réinitialisation de mot de passe est : ${code}`,
          };
          transporter.sendMail(mailOptions, (error, info) => {
            if (error) throw error;
            //console.log('Code de réinitialisation envoyé :', code);
            res.status(200).json({
              message:
                "Un code de réinitialisation a été envoyé à votre adresse e-mail",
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

  // Vérifier si le code de réinitialisation est valide
  connection.query(
    "SELECT * FROM password_reset_tokens WHERE email = ? AND code = ? AND expires_at > NOW()",
    [email, code],
    (error, results) => {
      if (error) throw error;

      if (results.length === 0) {
        // Le code de réinitialisation n'est pas valide
        return res
          .status(400)
          .json({ message: "Le code de réinitialisation n'est pas valide" });
      }

      // Le code de réinitialisation est valide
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
        // Générer un nouveau code de réinitialisation et le stocker dans la base de données
        const newCode = generateRandomCode(4);
        connection.query(
          "UPDATE password_reset_tokens SET code = ?, expires_at = DATE_ADD(NOW(), INTERVAL 1 HOUR) WHERE id = ?",
          [newCode, reset.id],
          (error, results, fields) => {
            if (error) throw error;

            // Envoyer le nouveau code de réinitialisation à l'utilisateur par e-mail
            const mailOptions = {
              to: email,
              subject: "Réinitialisation de mot de passe",
              text: `Votre code de réinitialisation de mot de passe est : ${newCode}`,
            };
            transporter.sendMail(mailOptions, (error, info) => {
              if (error) throw error;
              //      console.log('Code de réinitialisation envoyé :', newCode);
            });
            return res.status(404).json({
              message:
                "The code has expired. A new code has been sent to your email.",
            });
          }
        );
      }

      // Mettre à jour le mot de passe de l'utilisateur
      bcrypt.hash(newPassword, 10, (err, hash) => {
        if (err) throw err;

        connection.query(
          "UPDATE users SET password = ? WHERE email = ?",
          [hash, email],
          (error, results, fields) => {
            if (error) throw error;

            // Supprimer le code de réinitialisation de la base de données
            connection.query(
              "DELETE FROM password_reset_tokens WHERE id = ?",
              [reset.id],
              (error, results, fields) => {
                if (error) throw error;

                return res
                  .status(200)
                  .json({ message: "Your password has been reset." });
              }
            );
          }
        );
      });
    }
  );
});
// Bloquer un utilisateur
app.post("/user/:id/block", (req, res) => {
  const userId = req.params.id;

  connection.execute(
    "UPDATE users SET is_blocked = ? WHERE id = ?",
    [true, userId],
    (error, results, fields) => {
      if (error) {
        console.error(error);
        res.status(500).json({ error: "Server error" });
      } else if (results.affectedRows === 0) {
        res.status(404).json({ error: "User not found" });
      } else {
        res.status(200).json({ message: "User blocked successfully" });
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
        res.status(500).json({ error: "Server error" });
      } else if (results.affectedRows === 0) {
        res.status(404).json({ error: "User not found" });
      } else {
        res.status(200).json({ message: "User unblocked successfully" });
      }
    }
  );
});

app.put("/users/:id", authenticateUser, async (req, res) => {
  const { id } = req.params;
  const { name, email, password } = req.body;

  // Vérifier que l'utilisateur est autorisé à modifier le compte
  if (req.user_id !== parseInt(id)) {
    return res.status(403).json({ message: "Forbidden" });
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
    res.status(500).json({ message: "Internal server error" });
  }
});

// Mettre à jour la photo de profil de l'utilisateur
app.put(
  "/profilePicture",
  authenticateUser,
  upload.single("photo"),
  function (req, res) {
    // Vérifier que l'utilisateur est connecté
    if (!req.user.id) {
      return res.status(401).json({
        message: "Vous devez être connecté pour effectuer cette action.",
      });
    }

    // Vérifier que la photo a été téléchargée avec succès
    if (!req.file) {
      return res
        .status(400)
        .json({ message: "Vous devez télécharger une photo." });
    }

    // Mettre à jour la photo de profil de l'utilisateur dans la base de données
    const userId = req.user.id;
    //console.log("userId", userId);
    const photoUrl =
      req.protocol + "://" + req.get("host") + "/" + req.file.path;
    //console.log(photoUrl);
    const sql = "UPDATE users SET photo = ? WHERE id = ?";
    connection.query(sql, [photoUrl, userId], function (err, result) {
      //console.log("result", result);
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
  if (dateFilter) {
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
  }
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

  // console.log(query);
  connection.query(
    `SELECT COUNT(*) as total FROM (${query}) as q`,
    params,
    function (err, rows) {
      if (err) {
        console.log(err);
        res.status(500).send("Error retrieving songs");
      } else {
        total = rows[0].total;
        totalPages = Math.ceil(total / pageSize);
        query += ` LIMIT ? OFFSET ?`;
        params.push(parseInt(pageSize), parseInt(offset));

        connection.query(query, params, function (err, songsResult) {
          if (err) {
            // console.log("eror", err);
            res.status(500).send("Error retrieving songs");
          } else {
            songs = songsResult;

            // Ajouter les artistes pour chaque chanson
            // Ajouter les artistes et les tags pour chaque chanson
            Promise.all(
              songs.map((song) => {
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
                res.status(500).send("Error retrieving songs");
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
  if (dateFilter) {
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
  }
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

  // console.log(query);
  connection.query(
    `SELECT COUNT(*) as total FROM (${query}) as q`,
    params,
    function (err, rows) {
      if (err) {
        console.log(err);
        res.status(500).send("Error retrieving songs");
      } else {
        total = rows[0].total;
        totalPages = Math.ceil(total / pageSize);
        query += ` LIMIT ? OFFSET ?`;
        params.push(parseInt(pageSize), parseInt(offset));

        connection.query(query, params, function (err, songsResult) {
          if (err) {
            // console.log("eror", err);
            res.status(500).send("Error retrieving songs");
          } else {
            songs = songsResult;

            // Ajouter les artistes pour chaque chanson
            // Ajouter les artistes et les tags pour chaque chanson
            Promise.all(
              songs.map((song) => {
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
                res.status(500).send("Error retrieving songs");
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
    "SELECT lyrics FROM lyrics WHERE song_id = ?",
    [songId],
    function (err, rows, fields) {
      if (err) {
        //console.log(err);
        return res.status(500).send("Error retrieving lyrics");
      }

      if (rows.length === 0) {
        return res.status(404).json({ message: "Lyrics not found" });
      }

      const lyrics = rows[0].lyrics;
      res.status(200).json({ lyrics });
    }
  );
});

// POST /songs/:songId/lyrics/corrections
app.post("/songs/:songId/lyrics/corrections", (req, res) => {
  const { songId } = req.params;
  const { lyrics, userId } = req.body;

  // Vérifie que la song existe
  connection.query(
    "SELECT * FROM lyrics WHERE song_id = ?",
    [songId],
    (error, results) => {
      if (error) {
        console.error(error);
        return res.status(500).send("Error adding lyrics correction");
      }

      if (results.length === 0) {
        return res.status(404).send(`Song with id ${songId} not found`);
      }

      // Trouve l'offset et la longueur de la différence
      const originalLyrics = results[0].lyrics;
      const differenceIndex = findDifferenceIndex(originalLyrics, lyrics);
      const differenceLength =
        originalLyrics.length -
        differenceIndex -
        (originalLyrics.length - lyrics.length);

      // Ajoute la correction
      connection.query(
        "INSERT INTO lyric_corrections (song_id, lyrics, user_id, status, offset, length) VALUES (?, ?, ?, ?, ?, ?)",
        [songId, lyrics, userId, "pending", differenceIndex, differenceLength],
        (error, results) => {
          if (error) {
            console.error(error);
            return res.status(500).send("Error adding lyrics correction");
          }

          res
            .status(201)
            .send(`Lyrics correction added with id ${results.insertId}`);
        }
      );
    }
  );
});

/**
Ensuite, l'utilisateur peut aller sur l'endpoint /songs/:songId/lyrics/corrections/:correctionId pour voir le statut de sa proposition de correction. Si le statut est "pending", cela signifie que la correction n'a pas encore été validée ou rejetée. Si le statut est "accepted", cela signifie que la correction a été acceptée et fusionnée avec le texte original de la chanson.**/

app.get("/songs/:songId/lyrics/corrections/:correctionId", async (req, res) => {
  try {
    const { songId, correctionId } = req.params;
    const [rows] = await connection.query(
      `SELECT lc.id, lc.lyrics, lc.status, lc.created_at, lc.updated_at, lc.user_id, l.lyrics AS original_lyrics
       FROM lyric_corrections lc
       JOIN lyrics l ON lc.song_id = l.song_id
       WHERE lc.id = ? AND lc.song_id = ?`,
      [parseInt(correctionId), parseInt(songId)]
    );

    if (rows.length === 0) {
      res.status(404).send("Correction not found");
      return;
    }

    const correction = rows[0];

    res.status(200).json({ correction });
  } catch (err) {
    //console.log(err);
    res.status(500).send("Error retrieving correction");
  }
});
//merge

function applyCorrection(originalText, correctionText) {
  // Recherche la différence entre le texte original et la correction
  const difference = jsdiff.diffChars(originalText, correctionText);

  // Construit le nouveau texte en remplaçant la partie modifiée par la correction
  let newText = "";
  difference.forEach((part) => {
    if (part.added) {
      newText += part.value;
    } else if (part.removed) {
      // ignore removed part, meaning don't add anything to newText
    } else {
      newText += part.value;
    }
  });

  return newText;
}
app.put(
  "/songs/:songId/lyrics/corrections/:correctionId/status",
  (req, res) => {
    const { songId, correctionId } = req.params;
    const { status } = req.body;

    connection.query(
      "SELECT * FROM lyric_corrections WHERE id = ? AND song_id = ?",
      [correctionId, songId],
      (error, correctionRows) => {
        if (error) {
          console.error(error);
          res.status(500).send("Error updating correction status");
          return;
        }

        if (correctionRows.length === 0) {
          res
            .status(404)
            .send(`No correction with id ${correctionId} for song ${songId}`);
          return;
        }

        const correction = correctionRows[0];

        if (correction.status !== "pending") {
          res
            .status(400)
            .send("Correction is not pending and cannot be updated");
          return;
        }

        connection.query(
          "UPDATE lyric_corrections SET status = ? WHERE id = ?",
          [status, correctionId],
          (error) => {
            if (error) {
              console.error(error);
              res.status(500).send("Error updating correction status");
              return;
            }

            if (status === "approved") {
              connection.query(
                "SELECT * FROM lyrics WHERE song_id = ?",
                [songId],
                (error, songRows) => {
                  if (error) {
                    console.error(error);
                    res.status(500).send("Error updating correction status");
                    return;
                  }

                  const song = songRows[0];
                  const updatedLyrics = applyCorrection(
                    song.lyrics,
                    correction.lyrics
                  );

                  connection.query(
                    "UPDATE lyrics SET lyrics = ? WHERE song_id = ?",
                    [updatedLyrics, songId],
                    (error) => {
                      if (error) {
                        console.error(error);
                        res
                          .status(500)
                          .send("Error updating correction status");
                        return;
                      }

                      res
                        .status(200)
                        .send(
                          `Correction ${correctionId} for song ${songId} updated to status ${status}`
                        );
                    }
                  );
                }
              );
            } else {
              res
                .status(200)
                .send(
                  `Correction ${correctionId} for song ${songId} updated to status ${status}`
                );
            }
          }
        );
      }
    );
  }
);

// Endpoint pour voter pour une correction
app.post(
  "/songs/:songId/lyrics/corrections/:correctionId/vote",
  async (req, res) => {
    try {
      const { songId, correctionId } = req.params;
      const { userId, vote } = req.body;

      // Vérification que l'utilisateur existe
      const [userRows] = await connection.query(
        "SELECT id FROM users WHERE id = ?",
        [userId]
      );
      if (!userRows.length) {
        return res.status(404).send("User not found");
      }

      // Vérification que la chanson existe
      const [songRows] = await connection.query(
        "SELECT id FROM songs WHERE id = ?",
        [songId]
      );
      if (!songRows.length) {
        return res.status(404).send("Song not found");
      }

      // Vérification que la correction existe
      const [correctionRows] = await connection.query(
        "SELECT id, vote_count FROM lyric_corrections WHERE id = ?",
        [correctionId]
      );
      if (!correctionRows.length) {
        return res.status(404).send("Correction not found");
      }

      const correctionIdInt = parseInt(correctionId);
      const voteInt = parseInt(vote);

      // Vérification que le vote est valide (1 pour une upvote, -1 pour une downvote)
      if (![1, -1].includes(voteInt)) {
        return res.status(400).send("Invalid vote value");
      }

      // Vérification que l'utilisateur n'a pas déjà voté pour cette correction
      const [existingVoteRows] = await connection.query(
        "SELECT id FROM lyric_corrections_votes WHERE user_id = ? AND correction_id = ?",
        [userId, correctionIdInt]
      );
      if (existingVoteRows.length) {
        return res
          .status(400)
          .send("User has already voted for this correction");
      }

      // Enregistrement du vote
      await connection.query("INSERT INTO lyric_corrections_votes SET ?", {
        user_id: userId,
        correction_id: correctionIdInt,
        vote: voteInt,
      });

      // Mise à jour du vote count de la correction
      await connection.query(
        "UPDATE lyric_corrections SET vote_count = vote_count + ? WHERE id = ?",
        [voteInt, correctionIdInt]
      );

      res.status(200).send("Vote saved successfully");
    } catch (err) {
      //console.log(err);
      res.status(500).send("Error saving vote");
    }
  }
);

app.post("/lyrics/:lyric_id/versions", function (req, res) {
  var lyricId = req.params.lyric_id;
  var lyrics = req.body.lyrics;
  var author = req.body.author;
  var message = req.body.message || null;

  // Récupère l'entrée actuelle des paroles
  connection.query(
    "SELECT * FROM lyrics WHERE id = ?",
    [lyricId],
    function (error, results, fields) {
      if (error) {
        console.error(error);
        res.status(500).json({ error: "Error retrieving current lyrics" });
        return;
      }
      var currentLyrics = results[0].lyrics;

      // Ajoute une nouvelle entrée dans la table lyric_versions pour stocker la version précédente
      connection.query(
        "INSERT INTO lyric_versions (lyric_id, lyrics) VALUES (?, ?)",
        [lyricId, currentLyrics],
        function (error, results, fields) {
          if (error) {
            console.error(error);
            res.status(500).json({ error: "Error creating new lyric version" });
            return;
          }
          var newVersionId = results.insertId;

          // Met à jour l'entrée actuelle des paroles avec les nouvelles paroles
          connection.query(
            "UPDATE lyrics SET lyrics = ? WHERE id = ?",
            [lyrics, lyricId],
            function (error, results, fields) {
              if (error) {
                console.error(error);
                res
                  .status(500)
                  .json({ error: "Error updating current lyrics" });
                return;
              }

              // Ajoute un nouveau commit pour lier la version précédente et la nouvelle version
              connection.query(
                "INSERT INTO commits (previous_version_id, new_version_id, author, message) VALUES (?, ?, ?, ?)",
                [results.insertId, newVersionId, author, message],
                function (error, results, fields) {
                  if (error) {
                    console.error(error);
                    res
                      .status(500)
                      .json({ error: "Error creating new commit" });
                    return;
                  }

                  res.json({
                    versionId: newVersionId,
                    commitId: results.insertId,
                  });
                }
              );
            }
          );
        }
      );
    }
  );
});

app.post("/lyrics/:lyric_id/versions/:version_id/restore", (req, res) => {
  const lyricId = req.params.lyric_id;
  const versionId = req.params.version_id;

  connection.query(
    "SELECT * FROM lyric_versions WHERE id = ?",
    [versionId],
    (err, rows) => {
      if (err) {
        console.error(err);
        res.status(500).json({ error: "Error restoring lyric version" });
        return;
      }

      const lyrics = rows[0].lyrics;

      connection.query(
        "UPDATE lyrics SET lyrics = ? WHERE id = ?",
        [lyrics, lyricId],
        (err) => {
          if (err) {
            console.error(err);
            res.status(500).json({ error: "Error restoring lyric version" });
            return;
          }

          res.json({ success: true });
        }
      );
    }
  );
});

app.get(
  "/lyrics/:lyric_id/versions/:version1_id/:version2_id/compare",
  (req, res) => {
    const lyricId = req.params.lyric_id;
    const version1Id = req.params.version1_id;
    const version2Id = req.params.version2_id;

    // Récupère les paroles des deux versions à comparer
    connection.execute(
      "SELECT * FROM lyric_versions WHERE id = ?",
      [version1Id],
      (err, rows1) => {
        if (err) {
          console.error(err);
          res.status(500).json({ error: "Error comparing lyric versions" });
          return;
        }

        connection.execute(
          "SELECT * FROM lyric_versions WHERE id = ?",
          [version2Id],
          (err, rows2) => {
            if (err) {
              console.error(err);
              res.status(500).json({ error: "Error comparing lyric versions" });
              return;
            }

            const lyrics1 = rows1[0].lyrics;
            const lyrics2 = rows2[0].lyrics;

            // Utilise jsdiff pour obtenir les différences entre les deux versions
            const diff = jsdiff.diffWordsWithSpace(lyrics1, lyrics2);

            // Renvoie les différences sous forme de chaîne de caractères
            const diffString = diff
              .map((part) => {
                if (part.added) {
                  return `<ins>${part.value}</ins>`;
                } else if (part.removed) {
                  return `<del>${part.value}</del>`;
                } else {
                  return part.value;
                }
              })
              .join("");

            res.send(diffString);
          }
        );
      }
    );
  }
);

app.post(
  "/lyrics/:lyric_id/versions/:version_id/comments",
  async (req, res) => {
    const lyricId = req.params.lyric_id;
    const versionId = req.params.version_id;
    const comment = req.body.comment;

    try {
      // Insère un nouveau commentaire dans la base de données
      await connection.execute(
        "INSERT INTO lyric_comments (lyric_version_id, comment) VALUES (?, ?)",
        [versionId, comment]
      );

      res.status(201).json({ message: "Comment added" });
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: "Error adding comment" });
    } finally {
      //  connection.end();
    }
  }
);
// Endpoint pour récupérer une version des paroles
app.get("/lyrics/:id", (req, res) => {
  const lyricsId = req.params.id;

  // Requête pour récupérer la version des paroles correspondant à l'ID
  const selectQuery = "SELECT * FROM lyrics WHERE id = ?";
  connection.query(selectQuery, [lyricsId], (error, results) => {
    if (error) {
      console.log(error);
      res.status(500).send("Erreur serveur");
    } else {
      if (results.length === 0) {
        res.status(404).send("Version des paroles introuvable");
      } else {
        const lyrics = results[0];
        res.json(lyrics);
      }
    }
  });
});

// Endpoint pour fusionner les versions d'une chanson
app.post("/songs/:songId/lyrics/merge", (req, res) => {
  const songId = req.params.songId;
  const { currentVersionId, newVersionId } = req.body;

  // Récupérer les versions actuelle et nouvelle de la chanson
  const getCurrentVersionQuery =
    "SELECT * FROM lyrics WHERE id = ? AND song_id = ?";
  const getNewVersionQuery =
    "SELECT * FROM lyric_versions WHERE id = ? AND lyric_id = ?";
  connection.query(
    getCurrentVersionQuery,
    [currentVersionId, songId],
    function (error, currentVersionResults) {
      if (error) {
        return res.status(500).send({
          message:
            "Une erreur est survenue lors de la récupération de la version actuelle des paroles.",
        });
      }
      if (currentVersionResults.length === 0) {
        return res.status(404).send({
          message: "La version actuelle des paroles est introuvable.",
        });
      }

      connection.query(
        getNewVersionQuery,
        [newVersionId, currentVersionResults[0].lyric_id],
        function (error, newVersionResults) {
          if (error) {
            return res.status(500).send({
              message:
                "Une erreur est survenue lors de la récupération de la nouvelle version des paroles.",
            });
          }
          if (newVersionResults.length === 0) {
            return res.status(404).send({
              message: "La nouvelle version des paroles est introuvable.",
            });
          }

          const currentVersion = currentVersionResults[0];
          const newVersion = newVersionResults[0];

          // Fusionner les deux versions des paroles
          const mergedLyrics = mergeLyrics(
            currentVersion.lyrics,
            newVersion.lyrics
          );

          // Mettre à jour la version actuelle des paroles avec la fusion
          const updateCurrentVersionQuery =
            "UPDATE lyrics SET lyrics = ? WHERE id = ?";
          connection.query(
            updateCurrentVersionQuery,
            [mergedLyrics, currentVersionId],
            function (error, results) {
              if (error) {
                return res.status(500).send({
                  message:
                    "Une erreur est survenue lors de la mise à jour de la version actuelle des paroles.",
                });
              }
              return res.send({
                message: "Les paroles ont été fusionnées avec succès.",
              });
            }
          );
        }
      );
    }
  );
});
app.get("/roles", (req, res) => {
  connection.query("SELECT * FROM roles", (error, results, fields) => {
    if (error) {
      console.error(error);
      res.status(500).json({ error: "Server error" });
    } else {
      res.status(200).json(results);
    }
  });
});

app.get("/permissions", (req, res) => {
  connection.query("SELECT * FROM permissions", (error, results, fields) => {
    if (error) {
      console.error(error);
      res.status(500).json({ error: "Server error" });
    } else {
      res.status(200).json(results);
    }
  });
});
app.post("/roles", (req, res) => {
  const { name } = req.body;

  connection.query(
    "INSERT INTO roles (name) VALUES (?)",
    [name],
    (error, results, fields) => {
      if (error) {
        console.error(error);
        res.status(500).json({ error: "Server error" });
      } else {
        res.status(201).json({ id: results.insertId, name });
      }
    }
  );
});
app.delete("/roles/:roleId", (req, res) => {
  const roleId = req.params.roleId;

  connection.execute(
    "DELETE FROM roles WHERE id = ?",
    [roleId],
    (error, results, fields) => {
      if (error) {
        console.error(error);
        res.status(500).json({ error: "Server error" });
      } else if (results.affectedRows === 0) {
        res.status(404).json({ error: "Role not found" });
      } else {
        res.status(200).json({ message: "Role deleted successfully" });
      }
    }
  );
});

app.post("/permissions", (req, res) => {
  const { name } = req.body;

  // Vérifier si une autorisation avec le même nom existe déjà
  connection.execute(
    "SELECT * FROM permissions WHERE name = ?",
    [name],
    (error, results) => {
      if (error) {
        console.error(error);
        res.status(500).json({ error: "Server error" });
      } else if (results.length > 0) {
        // Une autorisation avec le même nom existe déjà
        res.status(409).json({ error: "Permission already exists" });
      } else {
        // Créer une nouvelle autorisation
        connection.execute(
          "INSERT INTO permissions (name) VALUES (?)",
          [name],
          (error, results) => {
            if (error) {
              console.error(error);
              res.status(500).json({ error: "Server error" });
            } else {
              res
                .status(201)
                .json({ message: "Permission created successfully" });
            }
          }
        );
      }
    }
  );
});
app.post("/roles/:roleId/permissions", (req, res) => {
  const roleId = req.params.roleId;
  const permissionId = req.body.permissionId;

  // Vérifier que le rôle existe
  connection.execute(
    "SELECT * FROM roles WHERE id = ?",
    [roleId],
    (error, results, fields) => {
      if (error) {
        console.error(error);
        res.status(500).json({ error: "Server error" });
      } else if (results.length === 0) {
        res.status(404).json({ error: "Role not found" });
      } else {
        const role = results[0];

        // Vérifier que l'autorisation existe
        connection.execute(
          "SELECT * FROM permissions WHERE id = ?",
          [permissionId],
          (error, results, fields) => {
            if (error) {
              console.error(error);
              res.status(500).json({ error: "Server error" });
            } else if (results.length === 0) {
              res.status(404).json({ error: "Permission not found" });
            } else {
              const permission = results[0];

              // Vérifier que l'autorisation n'est pas déjà associée au rôle
              connection.execute(
                "SELECT * FROM role_permissions WHERE role_id = ? AND permission_id = ?",
                [roleId, permissionId],
                (error, results, fields) => {
                  if (error) {
                    console.error(error);
                    res.status(500).json({ error: "Server error" });
                  } else if (results.length > 0) {
                    res.status(400).json({
                      error: "Permission already associated with role",
                    });
                  } else {
                    // Ajouter l'autorisation au rôle
                    connection.execute(
                      "INSERT INTO role_permissions (role_id, permission_id) VALUES (?, ?)",
                      [roleId, permissionId],
                      (error, results, fields) => {
                        if (error) {
                          console.error(error);
                          res.status(500).json({ error: "Server error" });
                        } else {
                          res.status(201).json({
                            message: "Permission added to role successfully",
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
      }
    }
  );
});
app.get("/roles/:roleId", (req, res) => {
  const roleId = req.params.roleId;

  connection.query(
    "SELECT * FROM roles WHERE id = ?",
    roleId,
    (error, results, fields) => {
      if (error) {
        console.error(error);
        res.status(500).json({ error: "Server error" });
      } else if (results.length === 0) {
        res.status(404).json({ error: "Role not found" });
      } else {
        const role = results[0];

        connection.query(
          "SELECT p.id, p.name FROM permissions p JOIN role_permissions rp ON p.id = rp.permission_id WHERE rp.role_id = ?",
          roleId,
          (error, results, fields) => {
            if (error) {
              console.error(error);
              res.status(500).json({ error: "Server error" });
            } else {
              const permissions = results.map((row) => ({
                id: row.id,
                name: row.name,
              }));

              role.permissions = permissions;

              res.status(200).json(role);
            }
          }
        );
      }
    }
  );
});

app.delete("/roles/:roleId/permissions/:permissionId", (req, res) => {
  const roleId = req.params.roleId;
  const permissionId = req.params.permissionId;

  connection.execute(
    "DELETE FROM role_permissions WHERE role_id = ? AND permission_id = ?",
    [roleId, permissionId],
    (error, results, fields) => {
      if (error) {
        console.error(error);
        res.status(500).json({ error: "Server error" });
      } else if (results.affectedRows === 0) {
        res.status(404).json({ error: "Role or permission not found" });
      } else {
        res
          .status(200)
          .json({ message: "Permission removed from role successfully" });
      }
    }
  );
});
app.get("/users", function (req, res) {
  connection.query("SELECT * FROM users", function (error, results, fields) {
    if (error) {
      console.log(error);
      res.status(500).send("Erreur serveur");
    } else {
      res.status(200).json(results);
    }
  });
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
    "SELECT * FROM songs WHERE popularite >0  ORDER BY popularite DESC LIMIT 30",
    [],
    (error, results, fields) => {
      if (error) {
        res.status(500).send({ error: "Error retrieving popular songs." });
      } else {
        console.log(results);
        let data = [];
        if (results.length > 0) {
          results.forEach((element) => {
            data.push(element.title);
          });
        }
        res.send(data);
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
app.get("/tkn", async (req, res) => {
  const browser = await puppeteer.launch();
  const page = await browser.newPage();

  // Naviguer vers la page de la chanson
  await page.goto(
    "https://tononkira.serasera.org/hira/erick-manana/zakeliny-mama"
  );

  // Attendre que la classe .print.my-3.fst-italic apparaisse dans le DOM
  await page.waitForSelector("#main > div.row.g-3.py-3 > div.col-md-8");

  // Récupérer tous les éléments <br> de la classe .print.my-3.fst-italic
  const brElements = await page.$$("#main > div.row.g-3.py-3 > div.col-md-8");
  console.log(brElements);
  // Extraire le texte de chaque élément <br>
  const lyrics = await Promise.all(
    brElements.map(async (brElement) => {
      const textHandle = await brElement.getProperty("nextSibling");
      const text = await textHandle.jsonValue();
      return text.trim();
    })
  );

  console.log(lyrics.join("\n"));

  await browser.close();
});
const connectedUsers = {};
app.get("/send", (req, res) => {
  // Envoyer une notification à tous les utilisateurs connectés
  const userId = 16;
  io.to(userId).emit("notification", {
    title: "Nouvelle musique en attente de validation",
    message: `La musique haja a été ajoutée et est en attente de validation.`,
  });
  res.send("Notification envoyée.");
});

app.post("/notifications", (req, res) => {
  const { userId, message, type } = req.body;

  if (!userId || !message || !type) {
    return res.status(400).json({ error: "Missing required parameters" });
  }

  const sql =
    "INSERT INTO notifications (user_id, message, type) VALUES (?, ?, ?)";
  connection.query(sql, [userId, message, type], (err, result) => {
    if (err) {
      console.error(err);
      return res
        .status(500)
        .json({ error: "An error occurred while adding the notification" });
    }
    return res.status(201).json({ message: "Notification added successfully" });
  });
});

// get unread notification
app.get("/notifications", authenticateUser, (req, res) => {
  const userId = req.user.id;
  connection.query(
    "SELECT * FROM notifications WHERE user_id = ? AND is_read = 0",
    [userId],
    (error, results, fields) => {
      if (error) {
        res.status(500).send({ error: "Error retrieving notifications." });
      } else {
        res.send(results);
      }
    }
  );
});
//marquer comme lu
app.put("/notifications/:id", (req, res) => {
  const id = req.params.id;
  connection.query(
    "UPDATE notifications SET is_read = 1 WHERE id = ?",
    [id],
    (error, results, fields) => {
      if (error) {
        res.status(500).send({ error: "Error updating notification." });
      } else {
        res.send({ message: "Notification marked as read." });
      }
    }
  );
});
//supprimer une notification
app.delete("/notifications/:id", (req, res) => {
  const id = req.params.id;
  connection.query(
    "DELETE FROM notifications WHERE id = ?",
    [id],
    (error, results, fields) => {
      if (error) {
        res.status(500).send({ error: "Error deleting notification." });
      } else {
        res.send({ message: "Notification deleted." });
      }
    }
  );
});
app.get("/user/list", (req, res) => {
  try {
    const input = req.query.q;
    const page = req.query.page ? parseInt(req.query.page) : 1;
    const limit = req.query.limit ? parseInt(req.query.limit) : 10;
    const offset = (page - 1) * limit;
    const countQuery =
      "SELECT COUNT(*) AS count FROM users" +
      (input ? " WHERE name LIKE ?" : "");
    const dataQuery =
      "SELECT * FROM users" +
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
            .send("Une erreur est survenue lors de la récupération des users.");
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
                  "Une erreur est survenue lors de la récupération des users."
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
      .send("Une erreur est survenue lors de la récupération des users.");
  }
});
app.get('/my/notifications', authenticateUser, (req, res) => {
  const userId = req.user.id;
  const limit = req.query.pageSize || 20; // Nombre de résultats par page, 10 par défaut
  const page = req.query.page || 1; // Numéro de la page, 1 par défaut
  const offset = (page - 1) * limit; // Calcul de l'offset en fonction du numéro de la page

  const query = `
    SELECT songs.title as songTitle, songs.id as songId, notifs.*
    FROM notifs, songs
    WHERE JSON_CONTAINS(notifs.userIds, CAST(? AS JSON), '$')
      AND notifs.songId = songs.id
    ORDER BY notifs.created_at DESC
    LIMIT ? OFFSET ?
  `;

  connection.query(query, [userId, limit, offset], (err, results) => {
    if (err) {
      console.error(err);
      return res.status(500).json({ error: 'Failed to fetch notifications' });
    }

    const artistPromises = results.map((el) => {
      return new Promise((resolve, reject) => {
        connection.query(
          `SELECT artists.id AS artist_id, artists.name AS artist_name FROM song_artist JOIN artists ON song_artist.artist_id = artists.id WHERE song_artist.song_id = ?`,
          [el.songId],
          function (err, artistsResult) {
            if (err) {
              reject(err);
            } else {
              const artistNames = artistsResult
                .map((artist) => artist.artist_name)
                .join(", ");

              el["song"] = `${artistNames} - ${el.songTitle}`;
              resolve();
            }
          }
        );
      });
    });

    Promise.all(artistPromises)
      .then(() => {
        res.json({
          page,
          limit,
          data: results
        });
      })
      .catch((err) => {
        console.error(err);
      });
  });
});

app.get('/count/notifications', authenticateUser, (req, res) => {
  const userId = req.user.id;
  const query = `
    SELECT notifs.*
    FROM notifs
    WHERE notifs.seen = 0
  `;

  connection.query(query, [userId], (err, results) => {
    if (err) {
      console.error(err);
      return res.status(500).json({ error: 'Failed to fetch notifications' });
    }
    res.json(results);
  });
});

function isMusicDownloaded(videoId) {
  const filePath = path.join(__dirname, 'audios', videoId + '.mp3');
  return fs.existsSync(filePath);
}
// Endpoint pour le streaming et le téléchargement de musique
app.get('/youtube/stream', (req, res) => {
  const videoId = req.query.videoId;

  if (isMusicDownloaded(videoId)) {
    // Si la musique est déjà téléchargée, renvoyer l'URL existante
    res.json({
      url: req.protocol + "://" + req.get("host") + "/audios/" + videoId + '.mp3'
    });
  } else {
    // Si la musique n'est pas encore téléchargée, procéder au téléchargement
    const y = new Ymp3();
    y.Download('https://www.youtube.com/watch?v=' + videoId)
      .then(videoInfo => {

      })
      .catch(e => res.json({
        error: "Une erreur s'est produite lors du téléchargement"
      }));
    y.on('finish', function (fileName) {
      const downloadedFilePath = req.protocol + "://" + req.get("host") + "/audios/" + videoId + '.mp3';
      res.json({
        url: downloadedFilePath
      });
    })

  }
});


// Lancement du serveur
server.listen(8100, () => {
  console.log("Le serveur écoute sur le port 8100");
});
module.exports = { app, connection };
