# AI-Enhanced Academic Knowledge Hub

A MERN application for organizing academic PDFs and asking questions grounded in uploaded study material. The project is being built incrementally for the Frigga Cloud Labs Software Developer Intern assessment.

## Current status

- [x] Day 1 scaffold: Vite + React + TypeScript client
- [x] Day 1 scaffold: Express API with health endpoint
- [x] Client-to-server health check
- [x] User authentication API
- [x] Authenticated PDF upload and page-aware text extraction
- [ ] Page-aware chunking and Gemini embeddings
- [ ] MongoDB Atlas Vector Search
- [ ] Grounded Q&A with source references

## Technology

- React, TypeScript, Vite
- Node.js, Express
- MongoDB Atlas + Mongoose
- bcrypt password hashing and JWT authentication
- Google Gemini API via `@google/genai` (planned)

## Requirements

- Node.js 20.19+ or 22.12+
- npm

## Setup

1. Copy `.env.example` to `server/.env` and adjust values when needed.
2. Install root dependencies: `npm install`.
3. Install API dependencies: `npm install --prefix server`.
4. Install frontend dependencies: `npm install --prefix client`.
5. Start both applications: `npm run dev`.

Frontend: http://localhost:5173  
API health: http://localhost:5000/api/health

## Authentication API

- `POST /api/auth/register` — submit an email and password (minimum 12 characters); the generic acknowledgment does not reveal whether the email already has an account.
- `POST /api/auth/login` — authenticate and receive a short-lived bearer token.
- `GET /api/auth/me` — return the authenticated user's public profile; requires `Authorization: Bearer <token>`.

Set `JWT_SECRET` to a random value of at least 32 bytes and optionally set `JWT_EXPIRES_IN` (defaults to `1h`). Never use a production database URI for tests; set `MONGODB_TEST_URI` to a dedicated isolated database before running `npm test --prefix server`.

## Documents API

Authenticated users can upload PDFs up to 10 MB using `POST /api/documents/upload` as `multipart/form-data` with a `file` field and optional `title` and `subject` fields. Uploads are validated as PDFs, stored in `server/uploads`, and processed for page-numbered text extraction. Processing is limited to 300 pages, 2 MiB of extracted text, 15 seconds per PDF, and two concurrent extractions.

- `GET /api/documents` — list the authenticated user's documents.
- `GET /api/documents/:id` — retrieve an owned document and its extracted text.
- `DELETE /api/documents/:id` — delete an owned document and its uploaded file.

All document endpoints require `Authorization: Bearer <token>`. Document responses omit local storage filenames and filesystem paths.

## Security

Never commit `.env` files, API keys, database credentials, uploaded private documents, or personal data. The Gemini API key will be used only by the backend.

## Assessment evidence

Code0 usage activities, tests, screenshots, known limitations and deployment links will be added as they are genuinely completed.
