const express = require('express');
const { Sequelize, DataTypes } = require('sequelize');
const { createClient } = require('redis');

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 3000;
const SERVER_ID = process.env.SERVER_ID || 'postgres-1';


const sequelize = new Sequelize(
  process.env.DB_NAME || 'usersdb',
  process.env.DB_USER || 'admin',
  process.env.DB_PASS || 'secret',
  {
    host: process.env.DB_HOST || 'postgres',
    dialect: 'postgres',
    logging: false,
  }
);

const User = sequelize.define(
  'User',
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },
    first_name: { type: DataTypes.STRING(100), allowNull: false },
    last_name:  { type: DataTypes.STRING(100), allowNull: false },
    age:        { type: DataTypes.INTEGER, allowNull: false },
    created_at: {
      type: DataTypes.DATE,
      defaultValue: DataTypes.NOW,
    },
    updated_at: {
      type: DataTypes.DATE,
      defaultValue: DataTypes.NOW,
    },
  },
  {
    tableName: 'users',
    timestamps: false,
  }
);


const CACHE_TTL_USERS_LIST = 60;  
const CACHE_TTL_USER_ITEM  = 60;   

let redisClient = null;

async function initRedis() {
  try {
    redisClient = createClient({ url: process.env.REDIS_URL || 'redis://redis:6379' });
    redisClient.on('error', (err) => console.error('Redis error:', err));
    await redisClient.connect();
    console.log('Redis connected');
  } catch (err) {
    console.error('Redis connection failed, caching disabled:', err.message);
    redisClient = null;
  }
}

async function getCache(key) {
  if (!redisClient) return null;
  try {
    const val = await redisClient.get(key);
    return val ? JSON.parse(val) : null;
  } catch { return null; }
}

async function setCache(key, data, ttl) {
  if (!redisClient) return;
  try {
    await redisClient.set(key, JSON.stringify(data), { EX: ttl });
  } catch (err) { console.error('Cache set error:', err); }
}

async function delCache(...keys) {
  if (!redisClient) return;
  try {
    for (const k of keys) await redisClient.del(k);
  } catch (err) { console.error('Cache del error:', err); }
}


function cacheMiddleware(keyBuilder, ttl) {
  return async (req, res, next) => {
    const key = keyBuilder(req);
    const cached = await getCache(key);
    if (cached) {
      return res.json({ source: 'cache', server: SERVER_ID, data: cached });
    }
    req._cacheKey = key;
    req._cacheTTL = ttl;
    next();
  };
}

app.get('/', (req, res) => {
  res.json({ server: SERVER_ID, service: 'PostgreSQL Users API' });
});

app.get('/health', (req, res) => res.json({ status: 'ok', server: SERVER_ID }));

app.post('/api/users', async (req, res) => {
  try {
    const { first_name, last_name, age } = req.body;
    if (!first_name || !last_name || age === undefined) {
      return res.status(400).json({ error: 'first_name, last_name and age are required' });
    }
    const user = await User.create({
      first_name,
      last_name,
      age,
      created_at: new Date(),
      updated_at: new Date(),
    });
    await delCache('users:all');
    res.status(201).json(user);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get(
  '/api/users',
  cacheMiddleware(() => 'users:all', CACHE_TTL_USERS_LIST),
  async (req, res) => {
    try {
      const users = await User.findAll();
      await setCache(req._cacheKey, users, req._cacheTTL);
      res.json({ source: 'server', server: SERVER_ID, data: users });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }
);

app.get(
  '/api/users/:id',
  cacheMiddleware((req) => `users:${req.params.id}`, CACHE_TTL_USER_ITEM),
  async (req, res) => {
    try {
      const user = await User.findByPk(req.params.id);
      if (!user) return res.status(404).json({ error: 'User not found' });
      await setCache(req._cacheKey, user, req._cacheTTL);
      res.json({ source: 'server', server: SERVER_ID, data: user });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }
);

app.patch('/api/users/:id', async (req, res) => {
  try {
    const user = await User.findByPk(req.params.id);
    if (!user) return res.status(404).json({ error: 'User not found' });

    const { first_name, last_name, age } = req.body;
    if (first_name !== undefined) user.first_name = first_name;
    if (last_name  !== undefined) user.last_name  = last_name;
    if (age        !== undefined) user.age        = age;
    user.updated_at = new Date();
    await user.save();

    await delCache('users:all', `users:${user.id}`);
    res.json(user);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/users/:id', async (req, res) => {
  try {
    const user = await User.findByPk(req.params.id);
    if (!user) return res.status(404).json({ error: 'User not found' });
    await user.destroy();
    await delCache('users:all', `users:${user.id}`);
    res.json({ message: 'User deleted' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});


async function start() {
  await initRedis();

  let retries = 10;
  while (retries > 0) {
    try {
      await sequelize.authenticate();
      console.log('PostgreSQL connected');
      break;
    } catch (err) {
      retries--;
      console.log(`PostgreSQL not ready, retries left: ${retries}`);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }

  await sequelize.sync({ alter: true });
  console.log('Tables synced');

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[${SERVER_ID}] PostgreSQL service running on port ${PORT}`);
  });
}

start();
