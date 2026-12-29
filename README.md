# AI-Enhanced Academic Knowledge Hub

A MERN application for organizing academic PDFs and asking questions grounded in uploaded study material. The project is being built incrementally for the Frigga Cloud Labs Software Developer Intern assessment.

## Current status

- [x] Day 1 scaffold: Vite + React + TypeScript client
- [x] Day 1 scaffold: Express API with health endpoint
- [x] Client-to-server health check
- [ ] Authentication
- [ ] PDF upload and text extraction
- [ ] Page-aware chunking and Gemini embeddings
- [ ] MongoDB Atlas Vector Search
- [ ] Grounded Q&A with source references

## Technology

- React, TypeScript, Vite
- Node.js, Express
- MongoDB Atlas + Mongoose (planned)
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

## Security

Never commit `.env` files, API keys, database credentials, uploaded private documents, or personal data. The Gemini API key will be used only by the backend.

## Assessment evidence

Code0 usage activities, tests, screenshots, known limitations and deployment links will be added as they are genuinely completed.
