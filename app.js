const express = require('express')
const path = require('path')
const sqlite3 = require('sqlite3')
const {open} = require('sqlite')
const bcrypt = require('bcrypt')
const jwt = require('jsonwebtoken')

const app = express()
app.use(express.json())

const dbPath = path.join(__dirname, 'twitterClone.db')
let db = null

const initializeDB = async () => {
  try {
    db = await open({
      filename: dbPath,
      driver: sqlite3.Database,
    })
    app.listen(3000, () => {
      console.log('Server Running at http://localhost:3000/')
    })
  } catch (e) {
    console.log(`DB Error: ${e.message}`)
    process.exit(1)
  }
}
initializeDB()

const authenticateToken = (request, response, next) => {
  let jwtToken
  const authHeader = request.headers['authorization']

  if (authHeader !== undefined) {
    jwtToken = authHeader.split(' ')[1]
  }

  if (jwtToken === undefined) {
    response.status(401).send('Invalid JWT Token')
  } else {
    jwt.verify(jwtToken, 'SECRET_KEY', (error, payload) => {
      if (error) {
        response.status(401).send('Invalid JWT Token')
      } else {
        request.userId = payload.userId
        next()
      }
    })
  }
}

// API 1
app.post('/register/', async (req, res) => {
  const {username, password, name, gender} = req.body

  const userQuery = `SELECT * FROM user WHERE username='${username}'`
  const dbUser = await db.get(userQuery)

  if (dbUser !== undefined) {
    res.status(400).send('User already exists')
  } else {
    if (password.length < 6) {
      res.status(400).send('Password is too short')
    } else {
      const hashedPassword = await bcrypt.hash(password, 10)

      const createUserQuery = `
        INSERT INTO user (username, password, name, gender)
        VALUES ('${username}', '${hashedPassword}', '${name}', '${gender}')
      `
      await db.run(createUserQuery)

      res.send('User created successfully')
    }
  }
})

// API 2 - Login
app.post('/login/', async (req, res) => {
  const {username, password} = req.body

  const userQuery = `SELECT * FROM user WHERE username='${username}'`
  const dbUser = await db.get(userQuery)

  if (dbUser === undefined) {
    res.status(400).send('Invalid user')
  } else {
    const isPasswordMatched = await bcrypt.compare(password, dbUser.password)

    if (isPasswordMatched) {
      const payload = {userId: dbUser.user_id}
      const jwtToken = jwt.sign(payload, 'SECRET_KEY')
      res.send({jwtToken})
    } else {
      res.status(400).send('Invalid password')
    }
  }
})

// API 3 - Feed
app.get('/user/tweets/feed/', authenticateToken, async (req, res) => {
  const userId = req.userId

  const query = `
    SELECT u.username, t.tweet, t.date_time as dateTime
    FROM follower f
    JOIN tweet t ON f.following_user_id = t.user_id
    JOIN user u ON u.user_id = t.user_id
    WHERE f.follower_user_id = ${userId}
    ORDER BY t.date_time DESC
    LIMIT 4;
  `

  const data = await db.all(query)
  res.send(data)
})

// API 4 - Following
app.get('/user/following/', authenticateToken, async (req, res) => {
  const userId = req.userId

  const query = `
    SELECT name FROM user
    WHERE user_id IN (
      SELECT following_user_id FROM follower
      WHERE follower_user_id = ${userId}
    );
  `
  const data = await db.all(query)
  res.send(data)
})

// API 5 - Followers
app.get('/user/followers/', authenticateToken, async (req, res) => {
  const userId = req.userId

  const query = `
    SELECT name FROM user
    WHERE user_id IN (
      SELECT follower_user_id FROM follower
      WHERE following_user_id = ${userId}
    );
  `
  const data = await db.all(query)
  res.send(data)
})

// Helper function (Check following)
const checkFollowing = async (userId, tweetId) => {
  const query = `
    SELECT * FROM tweet t
    JOIN follower f ON t.user_id = f.following_user_id
    WHERE t.tweet_id = ${tweetId}
    AND f.follower_user_id = ${userId};
  `
  return await db.get(query)
}

// API 6 - Tweet details
app.get('/tweets/:tweetId/', authenticateToken, async (req, res) => {
  const {tweetId} = req.params
  const userId = req.userId

  const valid = await checkFollowing(userId, tweetId)

  if (!valid) {
    res.status(401).send('Invalid Request')
  } else {
    const query = `
      SELECT 
        t.tweet,
        (SELECT COUNT(*) FROM like WHERE tweet_id = t.tweet_id) AS likes,
        (SELECT COUNT(*) FROM reply WHERE tweet_id = t.tweet_id) AS replies,
        t.date_time as dateTime
      FROM tweet t
      WHERE t.tweet_id = ${tweetId};
    `
    const data = await db.get(query)
    res.send(data)
  }
})

// API 7 - Likes
app.get('/tweets/:tweetId/likes/', authenticateToken, async (req, res) => {
  const {tweetId} = req.params
  const userId = req.userId

  const valid = await checkFollowing(userId, tweetId)

  if (!valid) {
    res.status(401).send('Invalid Request')
  } else {
    const query = `
      SELECT u.username 
      FROM like l
      JOIN user u ON l.user_id = u.user_id
      WHERE l.tweet_id = ${tweetId};
    `
    const data = await db.all(query)
    res.send({likes: data.map(e => e.username)})
  }
})

// API 8 - Replies
app.get('/tweets/:tweetId/replies/', authenticateToken, async (req, res) => {
  const {tweetId} = req.params
  const userId = req.userId

  const valid = await checkFollowing(userId, tweetId)

  if (!valid) {
    res.status(401).send('Invalid Request')
  } else {
    const query = `
      SELECT u.name, r.reply
      FROM reply r
      JOIN user u ON r.user_id = u.user_id
      WHERE r.tweet_id = ${tweetId};
    `
    const data = await db.all(query)
    res.send({replies: data})
  }
})

// API 9 - User tweets
app.get('/user/tweets/', authenticateToken, async (req, res) => {
  const userId = req.userId

  const query = `
    SELECT 
      t.tweet,
      (SELECT COUNT(*) FROM like WHERE tweet_id = t.tweet_id) AS likes,
      (SELECT COUNT(*) FROM reply WHERE tweet_id = t.tweet_id) AS replies,
      t.date_time as dateTime
    FROM tweet t
    WHERE t.user_id = ${userId};
  `
  const data = await db.all(query)
  res.send(data)
})

// API 10 - Create Tweet
app.post('/user/tweets/', authenticateToken, async (req, res) => {
  const userId = req.userId
  const {tweet} = req.body

  const query = `
    INSERT INTO tweet (tweet, user_id, date_time)
    VALUES ('${tweet}', ${userId}, datetime('now'));
  `
  await db.run(query)

  res.send('Created a Tweet')
})

// API 11 - Delete Tweet
app.delete('/tweets/:tweetId/', authenticateToken, async (req, res) => {
  const {tweetId} = req.params
  const userId = req.userId

  const query = `
    SELECT * FROM tweet
    WHERE tweet_id = ${tweetId} AND user_id = ${userId};
  `
  const tweet = await db.get(query)

  if (!tweet) {
    res.status(401).send('Invalid Request')
  } else {
    await db.run(`DELETE FROM tweet WHERE tweet_id = ${tweetId}`)
    res.send('Tweet Removed')
  }
})

module.exports = app
