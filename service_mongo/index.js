const express = require('express');
const mongoose = require('mongoose');
const { createClient } = require('redis');

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 3001;
const SERVER_ID = process.env.SERVER_ID || 'mongo-1';


const userSchema = new mongoose.Schema(
  {
    first_name: { type: String, required: true },
    last_name:  { type: String, required: true },
    age:        { type: Number, required: true, min: 0 },
    created_at: { type: Date, default: Date.now },
    updated_at: { type: Date, default: Date.now },
  },
  { versionKey: false }
);

userSchema.index({ last_name: 1 });

const User = mongoose.model('User', userSchema);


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
  res.json({ server: SERVER_ID, service: 'MongoDB Users API' });
});

app.get('/health', (req, res) => res.json({ status: 'ok', server: SERVER_ID }));

app.post('/api/users', async (req, res) => {
  try {
    const { first_name, last_name, age } = req.body;
    if (!first_name || !last_name || age === undefined) {
      return res.status(400).json({ error: 'first_name, last_name and age are required' });
    }
    const user = await User.create({ first_name, last_name, age });
    await delCache('mongo_users:all');
    res.status(201).json(user);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get(
  '/api/users',
  cacheMiddleware(() => 'mongo_users:all', CACHE_TTL_USERS_LIST),
  async (req, res) => {
    try {
      const users = await User.find();
      await setCache(req._cacheKey, users, req._cacheTTL);
      res.json({ source: 'server', server: SERVER_ID, data: users });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }
);

app.get(
  '/api/users/:id',
  cacheMiddleware((req) => `mongo_users:${req.params.id}`, CACHE_TTL_USER_ITEM),
  async (req, res) => {
    try {
      const user = await User.findById(req.params.id);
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
    const update = { ...req.body, updated_at: new Date() };
    const user = await User.findByIdAndUpdate(req.params.id, update, { new: true });
    if (!user) return res.status(404).json({ error: 'User not found' });
    await delCache('mongo_users:all', `mongo_users:${user._id}`);
    res.json(user);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/users/:id', async (req, res) => {
  try {
    const user = await User.findByIdAndDelete(req.params.id);
    if (!user) return res.status(404).json({ error: 'User not found' });
    await delCache('mongo_users:all', `mongo_users:${user._id}`);
    res.json({ message: 'User deleted' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/users/stats/avg-age', async (req, res) => {
  try {
    const stats = await User.aggregate([
      { $group: { _id: null, averageAge: { $avg: '$age' }, count: { $sum: 1 } } },
    ]);
    res.json(stats[0] || { averageAge: 0, count: 0 });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

async function start() {
  await initRedis();

  let retries = 10;
  while (retries > 0) {
    try {
      await mongoose.connect(process.env.MONGO_URL || 'mongodb://mongo:27017/usersdb');
      console.log('MongoDB connected');
      break;
    } catch (err) {
      retries--;
      console.log(`MongoDB not ready, retries left: ${retries}`);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[${SERVER_ID}] MongoDB service running on port ${PORT}`);
  });
}

start();
