# StudyCopilot

An all-in-one AI learning and exam-prep workspace with configurable dual-engine routing and a printed exam paper UI:

- **Extraction & Vision (`@google/genai` + `pdfjs-dist`)**: Instant text extraction for digital PDFs, chunked Gemini Vision OCR for scanned/handwritten PDFs and images, diagram descriptions, formula extraction, and past-year paper transcription.
- **Processing & Generation Engine** *(free-tier friendly)*: Syllabus vs. notes coverage analysis, structured subtopic study notes with inline follow-up Q&A and figures, master formula sheet, flashcards, custom tests & AI grading, and past-paper pattern & question prediction.
  - **Default**: **Gemini API (Free Tier)** using `GEMINI_API_KEY` (`gemini-3.5-flash-lite` with automatic fallback to `gemini-3.5-flash` / `gemini-4-hydrogen`).
  - **Supported alternatives in Settings**: **Groq (Free Tier)**, **OpenRouter (Free models)**, **Ollama (Local & Free)**, or **OpenAI**.

## Run Locally

```bash
npm install
npm run dev
```

Open `http://localhost:3001`.

## Deploy to Vercel

1. Push this directory (`study-copilot`) to a GitHub repository (`.gitignore` excludes `data/` and `.env` so local keys aren't committed).
2. Import the repository in **Vercel** (uses [vercel.json](vercel.json) and [api/index.ts](api/index.ts)).
3. Add **Environment Variables** in Vercel Project Settings:
   - `GEMINI_API_KEY` (required)
   - *(Recommended for persistent subjects/notes)* Add an **Upstash Redis** (or Vercel KV) integration so `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` are set. Without Redis, Vercel uses ephemeral `/tmp` storage.
4. Deploy! Large PDFs (`> 3.2 MB`) are automatically chunked in the browser before upload so they stay within Vercel's `4.5 MB` serverless body limit.
