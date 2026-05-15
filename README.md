# Контрольная работа №4 — Фронтенд и бэкенд разработка

**Практические занятия 19–23**

## Описание проекта

Полноценное бэкенд-приложение, объединяющее результаты выполнения практических занятий 19–23:

| Практика | Тема | Реализация |
|----------|------|------------|
| 19 | PostgreSQL REST API | `service_postgres` — Node.js + Sequelize + PostgreSQL |
| 20 | MongoDB REST API | `service_mongo` — Node.js + Mongoose + MongoDB |
| 21 | Кэширование Redis | Middleware кэша в обоих сервисах (TTL 1 мин) |
| 22 | Балансировка нагрузки | Nginx с двумя экземплярами каждого сервиса |
| 23 | Контейнеризация Docker | Docker Compose — весь стек в одной команде |

---

## Структура проекта

```
kr4/
├── docker-compose.yml        # Весь стек (Практика 23)
├── nginx/
│   └── nginx.conf            # Балансировщик нагрузки (Практика 22)
├── service_postgres/         # REST API + PostgreSQL + Redis (Практики 19, 21)
│   ├── Dockerfile
│   ├── package.json
│   └── index.js
└── service_mongo/            # REST API + MongoDB + Redis (Практики 20, 21)
    ├── Dockerfile
    ├── package.json
    └── index.js
```

---

## Запуск (WSL / Linux / macOS)

```bash
# Клонировать репозиторий
git clone <url>
cd kr4

# Запустить весь стек
docker compose up --build

# Или в фоновом режиме
docker compose up -d --build
```

После запуска:
- **Nginx** слушает на `http://localhost:80`
- PostgreSQL API доступен через `/pg/...`
- MongoDB API доступен через `/mongo/...`

---

## API — PostgreSQL (Практика 19)

Базовый путь: `http://localhost/pg`

| Метод | Адрес | Описание |
|-------|-------|----------|
| POST | `/api/users` | Создать пользователя |
| GET | `/api/users` | Список пользователей (кэш 1 мин) |
| GET | `/api/users/:id` | Получить пользователя (кэш 1 мин) |
| PATCH | `/api/users/:id` | Обновить пользователя |
| DELETE | `/api/users/:id` | Удалить пользователя |

### Поля сущности User (PostgreSQL)

| Поле | Тип | Описание |
|------|-----|----------|
| id | Integer | Уникальный идентификатор |
| first_name | Varchar | Имя |
| last_name | Varchar | Фамилия |
| age | Integer | Возраст |
| created_at | Timestamp | Дата создания |
| updated_at | Timestamp | Дата обновления |

---

## API — MongoDB (Практика 20)

Базовый путь: `http://localhost/mongo`

| Метод | Адрес | Описание |
|-------|-------|----------|
| POST | `/api/users` | Создать пользователя |
| GET | `/api/users` | Список пользователей (кэш 1 мин) |
| GET | `/api/users/:id` | Получить пользователя (кэш 1 мин) |
| PATCH | `/api/users/:id` | Обновить пользователя |
| DELETE | `/api/users/:id` | Удалить пользователя |
| GET | `/api/users/stats/avg-age` | Средний возраст (агрегация) |

---

## Примеры запросов

### Создать пользователя (PostgreSQL)
```bash
curl -X POST http://localhost/pg/api/users \
  -H "Content-Type: application/json" \
  -d '{"first_name": "Иван", "last_name": "Иванов", "age": 25}'
```

### Получить список (MongoDB, с кэшированием)
```bash
# Первый запрос — source: "server"
curl http://localhost/mongo/api/users

# Повторный запрос — source: "cache"
curl http://localhost/mongo/api/users
```

### Проверить балансировку (round-robin)
```bash
# Поочерёдно отвечают postgres-1 и postgres-2
for i in {1..6}; do curl -s http://localhost/ | python3 -m json.tool; done
```

### Обновить пользователя
```bash
curl -X PATCH http://localhost/pg/api/users/1 \
  -H "Content-Type: application/json" \
  -d '{"age": 30}'
```

### Удалить пользователя
```bash
curl -X DELETE http://localhost/mongo/api/users/<mongo_id>
```

---

## Кэширование Redis (Практика 21)

Маршруты GET кэшируются автоматически:

| Маршрут | TTL | Ключ Redis |
|---------|-----|------------|
| `GET /api/users` (pg) | 1 мин | `users:all` |
| `GET /api/users/:id` (pg) | 1 мин | `users:<id>` |
| `GET /api/users` (mongo) | 1 мин | `mongo_users:all` |
| `GET /api/users/:id` (mongo) | 1 мин | `mongo_users:<id>` |

При `PATCH` / `DELETE` соответствующий ключ инвалидируется.

Ответ содержит поле `source`:
- `"server"` — данные получены из базы данных
- `"cache"` — данные получены из Redis

---

## Балансировка нагрузки (Практика 22)

Nginx настроен в режиме **Round Robin** с проверкой отказоустойчивости:

```nginx
upstream postgres_backend {
    server service_postgres_1:3000 max_fails=2 fail_timeout=30s;
    server service_postgres_2:3000 max_fails=2 fail_timeout=30s;
}
```

### Тест отказоустойчивости
```bash
# Остановить один из сервисов
docker compose stop service_postgres_2

# Nginx продолжает обслуживать запросы через service_postgres_1
curl http://localhost/

# Восстановить сервис
docker compose start service_postgres_2
```

---

## Полезные команды Docker (Практика 23)

```bash
# Просмотр запущенных контейнеров
docker ps

# Логи конкретного сервиса
docker compose logs service_postgres_1
docker compose logs -f nginx

# Зайти внутрь контейнера
docker compose exec service_postgres_1 sh

# Остановить стек (данные сохраняются)
docker compose stop

# Остановить и удалить контейнеры
docker compose down

# Полная очистка (удалить тома с данными БД)
docker compose down -v
```

---

## Технологии

- **Node.js 18** + **Express** — бэкенд-сервисы
- **PostgreSQL 17** + **Sequelize** — реляционная БД (Практика 19)
- **MongoDB 7** + **Mongoose** — документоориентированная БД (Практика 20)
- **Redis 7** — кэширование (Практика 21)
- **Nginx Alpine** — балансировщик нагрузки (Практика 22)
- **Docker / Docker Compose** — контейнеризация (Практика 23)
